# Motore Audio Pro lato server (capacità "audiopro"):
# - AutoEq cuffie: indice e profili ParametricEQ da jaakkopasanen/AutoEq (stessa fonte e parser di ShadeTube AutoEq.cpp)
# - SponsorBlock: k-anonymity SHA-256 prefisso 4 hex su sponsor.ajay.app (stesse costanti di ShadeTube SponsorBlock.cpp)
# - Analisi BPM / Tonalità Camelot / Energia (da tag audio mutagen + stima PCM ffmpeg leggera) e Riordino Armonico
import array
import hashlib
import json
import math
import os
import re
import subprocess
import threading
import time
import unicodedata
import urllib.parse

from flask import jsonify, request

import db
import diagnosi

A = None
_LOCK = threading.Lock()
_AEQ_INDEX = {"items": [], "updated": 0.0}

AEQ_BASE = "https://raw.githubusercontent.com/jaakkopasanen/AutoEq/master/results/"
AEQ_TTL = 7 * 86400
SB_TTL = 7 * 86400
VID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
SB_CATS = ("music_offtopic", "sponsor", "intro", "outro", "selfpromo")

# Mappa tonalità standard -> Ruota di Camelot (1A..12B)
_KEY_TO_CAMELOT = {
    "abm": "1A", "g#m": "1A", "b": "1B", "cb": "1B",
    "ebm": "2A", "d#m": "2A", "f#": "2B", "gb": "2B",
    "bbm": "3A", "a#m": "3A", "db": "3B", "c#": "3B",
    "fm": "4A", "ab": "4B", "g#": "4B",
    "cm": "5A", "eb": "5B", "d#": "5B",
    "gm": "6A", "bb": "6B", "a#": "6B",
    "dm": "7A", "f": "7B",
    "am": "8A", "c": "8B",
    "em": "9A", "g": "9B",
    "bm": "10A", "d": "10B",
    "f#m": "11A", "gbm": "11A", "a": "11B",
    "c#m": "12A", "dbm": "12A", "e": "12B",
}
_CAMELOT_RE = re.compile(r"^(1[0-2]|[1-9])([AB])$", re.I)
# Profili armonici Krumhansl-Schmuckler per stima tonalità da croma
_MAJ_PROF = (6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88)
_MIN_PROF = (6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17)
_PC_MAJ_CAM = ("8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", "11B", "6B", "1B")
_PC_MIN_CAM = ("5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", "10A")


def _fold(s):
    s = unicodedata.normalize("NFKD", str(s or ""))
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", s.lower()).strip()


def norm_camelot(raw):
    s = str(raw or "").strip()
    if not s:
        return ""
    m = _CAMELOT_RE.match(s)
    if m:
        return f"{m.group(1)}{m.group(2).upper()}"
    s = s.lower().replace("minor", "m").replace("min", "m").replace("major", "").replace("maj", "").replace(" ", "")
    return _KEY_TO_CAMELOT.get(s, "")


# ==================== AutoEq (ShadeTube AutoEq.cpp) ====================
def _parse_autoeq_index(md):
    out = []
    for line in md.splitlines():
        if not line.startswith("- ["):
            continue
        link = line.find("](./")
        by = line.rfind(") by ")
        if link < 0 or by < link:
            continue
        model = line[3:link].strip()
        path = line[link + 4:by].strip()
        src = line[by + 5:].strip()
        rig = ""
        if " on " in src:
            src, rig = [x.strip() for x in src.split(" on ", 1)]
        if not model or not path or ".." in path:
            continue
        parts = path.split("/")
        form = urllib.parse.unquote(parts[1]).split()[-1] if len(parts) >= 3 else ""
        out.append({"model": model, "path": path, "source": src, "rig": rig, "form": form, "_f": _fold(model + " " + src)})
    return out


def _get_autoeq_index(force=False):
    now = time.time()
    with _LOCK:
        if not force and _AEQ_INDEX["items"] and now - _AEQ_INDEX["updated"] < AEQ_TTL:
            return _AEQ_INDEX["items"]
        row = db.one("SELECT data, updated FROM autoeq_cache WHERE k = 'INDEX'")
        if not force and row and now - float(row["updated"] or 0) < AEQ_TTL and row["data"]:
            items = _parse_autoeq_index(row["data"])
            if items:
                _AEQ_INDEX.update({"items": items, "updated": float(row["updated"])})
                return items
    try:
        r = A.http.get(AEQ_BASE + "INDEX.md", timeout=20, headers={"User-Agent": f"Armony/{A.VERSION}"})
        if r.ok and len(r.text) > 1000:
            db.run("INSERT OR REPLACE INTO autoeq_cache (k, data, updated) VALUES ('INDEX', ?, ?)", r.text, now)
            items = _parse_autoeq_index(r.text)
            with _LOCK:
                _AEQ_INDEX.update({"items": items, "updated": now})
            return items
    except Exception as e:
        diagnosi.avviso("audiopro", "Indice AutoEq non scaricato", detail=str(e))
    row = db.one("SELECT data FROM autoeq_cache WHERE k = 'INDEX'")
    return _parse_autoeq_index(row["data"]) if row and row["data"] else []


def parse_parametric_eq(text):
    """Parser Equalizer APO / AutoEq ParametricEQ.txt (Preamp + Filter N: ON PK/LSC/HSC Fc X Hz Gain Y dB Q Z)."""
    preamp = 0.0
    filters = []
    for raw in str(text or "").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        mp = re.match(r"^Preamp:\s*([+-]?\d+(?:\.\d+)?)\s*dB", line, re.I)
        if mp:
            preamp = max(-24.0, min(12.0, float(mp.group(1))))
            continue
        mf = re.match(
            r"^Filter\s+\d+:\s*ON\s+(PK|LSC|HSC|LP|HP)\s+Fc\s+(\d+(?:\.\d+)?)\s*Hz\s+Gain\s+([+-]?\d+(?:\.\d+)?)\s*dB(?:\s+Q\s+(\d+(?:\.\d+)?))?",
            line, re.I
        )
        if mf:
            kind = mf.group(1).upper()
            btype = {"PK": "peaking", "LSC": "lowshelf", "HSC": "highshelf", "LP": "lowpass", "HP": "highpass"}.get(kind, "peaking")
            fc = max(20.0, min(20000.0, float(mf.group(2))))
            gain = max(-24.0, min(24.0, float(mf.group(3))))
            q = max(0.1, min(18.0, float(mf.group(4) or 0.71)))
            filters.append({"type": btype, "fc": fc, "gain": gain, "q": q})
    return {"preamp": round(preamp, 2), "filters": filters[:16]}


def _fetch_autoeq_profile(path):
    if not path or ".." in path or path.startswith("/") or len(path) > 300:
        raise ValueError("Percorso profilo AutoEq non valido")
    key = "P:" + path
    now = time.time()
    row = db.one("SELECT data, updated FROM autoeq_cache WHERE k = ?", key)
    if row and row["data"] and now - float(row["updated"] or 0) < 30 * 86400:
        return json.loads(row["data"])
    last = path.rsplit("/", 1)[-1]
    url = f"{AEQ_BASE}{path}/{last}%20ParametricEQ.txt"
    r = A.http.get(url, timeout=15, headers={"User-Agent": f"Armony/{A.VERSION}"})
    if not r.ok:
        raise RuntimeError(f"Profilo AutoEq non trovato ({r.status_code})")
    prof = parse_parametric_eq(r.text)
    if not prof["filters"]:
        raise RuntimeError("Profilo ParametricEQ vuoto")
    prof["raw"] = r.text
    db.run("INSERT OR REPLACE INTO autoeq_cache (k, data, updated) VALUES (?, ?, ?)", key, json.dumps(prof), now)
    return prof


# ==================== SponsorBlock k-anonymity (ShadeTube SponsorBlock.cpp) ====================
def fetch_sponsorblock(vid):
    if not VID_RE.match(vid or ""):
        return []
    now = time.time()
    row = db.one("SELECT segments, updated FROM sponsor_cache WHERE vid = ?", vid)
    if row and now - float(row["updated"] or 0) < SB_TTL:
        try:
            return json.loads(row["segments"] or "[]")
        except ValueError:
            pass
    pref = hashlib.sha256(vid.encode()).hexdigest()[:4]
    cats = json.dumps(list(SB_CATS))
    url = f"https://sponsor.ajay.app/api/skipSegments/{pref}?categories={urllib.parse.quote(cats)}"
    segs = []
    try:
        r = A.http.get(url, timeout=8, headers={"User-Agent": f"Armony/{A.VERSION}"})
        if r.status_code == 200:
            for item in (r.json() or []):
                if item.get("videoID") != vid:
                    continue
                for s in item.get("segments") or []:
                    if s.get("actionType", "skip") != "skip":
                        continue
                    pair = s.get("segment") or []
                    if len(pair) < 2:
                        continue
                    a, b = float(pair[0]), float(pair[1])
                    if (b - a) < 1.0:
                        continue  # kMinSegmentMs = 1000
                    segs.append({"start": round(a, 2), "end": round(b, 2), "cat": s.get("category") or "music_offtopic"})
        # Ordina e fondi segmenti vicini (kMergeGapMs = 500 ms)
        segs.sort(key=lambda x: x["start"])
        merged = []
        for s in segs:
            if merged and s["start"] - merged[-1]["end"] <= 0.5:
                merged[-1]["end"] = max(merged[-1]["end"], s["end"])
            else:
                merged.append(s)
        segs = merged
        if r.status_code in (200, 404):
            db.run("INSERT OR REPLACE INTO sponsor_cache (vid, segments, updated) VALUES (?, ?, ?)",
                   vid, json.dumps(segs), now)
    except Exception as e:
        diagnosi.avviso("audiopro", f"SponsorBlock non raggiungibile per {vid}", detail=str(e))
    return segs


# ==================== Analisi BPM / Camelot / Energia ====================
def _estimate_from_file(filepath):
    """Legge tag BPM/Key con mutagen; se mancanti stima BPM + energia su 35s di PCM mono 11025 Hz via ffmpeg."""
    bpm, cam, energy = 0.0, "", 0.5
    try:
        import mutagen
        mf = mutagen.File(filepath, easy=True)
        if mf:
            tb = (mf.get("bpm") or [""])[0]
            if tb:
                try:
                    v = float(str(tb).replace(",", "."))
                    if 45 <= v <= 220:
                        bpm = round(v, 1)
                except ValueError:
                    pass
            tk = (mf.get("initialkey") or mf.get("key") or [""])[0]
            if tk:
                cam = norm_camelot(tk)
    except Exception:
        pass

    # Stima leggera con ffmpeg (mono 11025 Hz, 35 s dal secondo 20)
    if not bpm or not cam:
        try:
            cmd = ["ffmpeg", "-v", "error", "-ss", "20", "-t", "35", "-i", filepath,
                   "-ac", "1", "-ar", "11025", "-f", "s16le", "-"]
            raw = subprocess.check_output(cmd, timeout=10)
            if len(raw) >= 11025 * 4:
                samples = array.array("h")
                samples.frombytes(raw)
                n = len(samples)
                # Energia RMS normalizzata (0..1)
                step = max(1, n // 4000)
                rms = math.sqrt(sum((samples[i] / 32768.0) ** 2 for i in range(0, n, step)) / (n // step))
                energy = round(max(0.05, min(1.0, rms * 3.2)), 2)

                # Inviluppo onset (frame da 256 campioni = ~23 ms, ~43.07 Hz)
                if not bpm:
                    hop = 256
                    env = []
                    prev_e = 0.0
                    for i in range(0, n - hop, hop):
                        e = sum(abs(samples[j]) for j in range(i, i + hop, 4)) / (hop // 4)
                        env.append(max(0.0, e - prev_e))
                        prev_e = e
                    fps = 11025.0 / hop
                    best_lag, best_val = 0, -1.0
                    min_lag = int(fps * 60.0 / 175.0)
                    max_lag = int(fps * 60.0 / 72.0)
                    m = len(env)
                    for lag in range(max(4, min_lag), min(max_lag, m // 2)):
                        acc = sum(env[i] * env[i + lag] for i in range(0, m - lag, 2))
                        if acc > best_val:
                            best_val = acc
                            best_lag = lag
                    if best_lag > 0:
                        bpm = round(60.0 * fps / best_lag, 1)

                # Croma approssimato via Goertzel sui 12 semitoni (ottave 3 e 4) per stima Camelot
                if not cam:
                    sr = 11025.0
                    seg = [samples[i] / 32768.0 for i in range(0, min(n, 44100), 2)]
                    sr2 = sr / 2.0
                    chroma = [0.0] * 12
                    for pc in range(12):
                        tot = 0.0
                        for octv in (3, 4):
                            midi = 12 * (octv + 1) + pc
                            freq = 440.0 * (2.0 ** ((midi - 69) / 12.0))
                            w = 2.0 * math.pi * freq / sr2
                            coeff = 2.0 * math.cos(w)
                            s1 = s2 = 0.0
                            for x in seg:
                                s0 = x + coeff * s1 - s2
                                s2, s1 = s1, s0
                            tot += max(0.0, s1 * s1 + s2 * s2 - coeff * s1 * s2)
                        chroma[pc] = math.sqrt(tot)
                    c_sum = sum(chroma) or 1.0
                    chroma = [x / c_sum for x in chroma]
                    best_sc, best_cam = -1e9, "8A"
                    for pc in range(12):
                        sm = sum(chroma[(pc + k) % 12] * _MAJ_PROF[k] for k in range(12))
                        if sm > best_sc:
                            best_sc, best_cam = sm, _PC_MAJ_CAM[pc]
                        sn = sum(chroma[(pc + k) % 12] * _MIN_PROF[k] for k in range(12))
                        if sn > best_sc:
                            best_sc, best_cam = sn, _PC_MIN_CAM[pc]
                    cam = best_cam
        except Exception:
            pass
    return bpm, cam, energy


def _get_track_audio(tid, compute=False):
    row = db.one("SELECT bpm, camelot, energy FROM track_audio WHERE k = ?", tid)
    if row and (row["bpm"] or row["camelot"]):
        return {"bpm": row["bpm"] or 0, "camelot": row["camelot"] or "", "energy": row["energy"] or 0.5}
    if not compute:
        return {"bpm": 0, "camelot": "", "energy": 0.5}
    # Cerca percorso su Navidrome DB se brano locale
    path = None
    if tid and not tid.startswith("ytm:") and A.ID_RE.match(tid):
        try:
            paths, _ = A.track_paths([tid])
            path = paths.get(tid)
        except Exception:
            path = None
    if path and os.path.isfile(path):
        bpm, cam, energy = _estimate_from_file(path)
        if bpm or cam:
            db.run("INSERT OR REPLACE INTO track_audio (k, bpm, camelot, energy, updated) VALUES (?, ?, ?, ?, ?)",
                   tid, bpm, cam, energy, time.time())
            return {"bpm": bpm, "camelot": cam, "energy": energy}
    return {"bpm": 0, "camelot": "", "energy": 0.5}


# ==================== Smart Reorder Armonico (ShadeTube SmartReorder.h) ====================
def _camelot_compat(a, b):
    if not a or not b:
        return 0.0
    ma, mb = _CAMELOT_RE.match(a), _CAMELOT_RE.match(b)
    if not ma or not mb:
        return 0.0
    na, la = int(ma.group(1)), ma.group(2).upper()
    nb, lb = int(mb.group(1)), mb.group(2).upper()
    diff = min((na - nb) % 12, (nb - na) % 12)
    if diff == 0 and la == lb:
        return 1.0  # stessa tonalità
    if diff == 0 and la != lb:
        return 0.9  # relativo maggiore/minore (8A <-> 8B)
    if diff == 1 and la == lb:
        return 0.95  # +/-1 sulla ruota di Camelot
    if diff == 2 and la == lb:
        return 0.45  # salto energia (+2)
    return 0.0


def _bpm_compat(a, b):
    if not a or not b:
        return 0.0
    ratios = (a / b, (a * 2.0) / b, a / (b * 2.0))
    best = min(abs(r - 1.0) for r in ratios)
    if best <= 0.06:
        return 1.0 - best * 4.0
    if best <= 0.14:
        return max(0.0, 0.7 - (best - 0.06) * 6.0)
    return 0.0


def _trans_score(a, b):
    return _camelot_compat(a.get("camelot"), b.get("camelot")) * 0.6 + _bpm_compat(a.get("bpm"), b.get("bpm")) * 0.4


def smart_reorder(tracks_meta, anchor=None):
    n = len(tracks_meta)
    if n < 2:
        return list(range(n)), 0, 0
    known = [i for i, m in enumerate(tracks_meta) if m.get("bpm") or m.get("camelot")]
    unknown = [i for i, m in enumerate(tracks_meta) if not (m.get("bpm") or m.get("camelot"))]

    def count_good(seq):
        pts = ([anchor] if anchor else []) + [tracks_meta[i] for i in seq]
        return sum(1 for k in range(len(pts) - 1) if _trans_score(pts[k], pts[k + 1]) >= 0.55)

    before = count_good(list(range(n)))
    if len(known) < 2:
        return list(range(n)), before, before

    # Greedy nearest-neighbor con leggera curva di energia (parte calmo, cresce al centro, cala in chiusura)
    rem = set(known)
    order = []
    if anchor:
        cur = anchor
    else:
        first = min(known, key=lambda i: (tracks_meta[i].get("energy", 0.5), tracks_meta[i].get("bpm") or 999))
        order.append(first)
        rem.remove(first)
        cur = tracks_meta[first]
    total_k = len(known)
    while rem:
        pos = len(order) / max(1, total_k - 1)
        target_e = 0.35 + 0.55 * math.sin(math.pi * min(1.0, pos))
        nxt = max(rem, key=lambda i: _trans_score(cur, tracks_meta[i]) - 0.18 * abs(tracks_meta[i].get("energy", 0.5) - target_e))
        order.append(nxt)
        rem.remove(nxt)
        cur = tracks_meta[nxt]
    order.extend(unknown)
    after = count_good(order)
    return order, before, after


def init(app, app_mod):
    global A
    A = app_mod

    @app.get("/api/audiopro/autoeq/cerca")
    def aeq_cerca():
        q = _fold(request.args.get("q") or "")
        items = _get_autoeq_index()
        if not q:
            return jsonify(items=[{k: v for k, v in x.items() if k != "_f"} for x in items[:30]], total=len(items))
        words = [w for w in re.split(r"[\s\-_/(),]+", q) if w]
        hits = []
        for x in items:
            f = x["_f"]
            if all(w in f for w in words):
                sc = 100 if f.startswith(q) else (60 if q in f else 30)
                if "oratory1990" in f:
                    sc += 8
                hits.append((sc, x))
        hits.sort(key=lambda t: (-t[0], len(t[1]["model"])))
        return jsonify(items=[{k: v for k, v in x.items() if k != "_f"} for _, x in hits[:40]], total=len(items))

    @app.get("/api/audiopro/autoeq/profilo")
    def aeq_profilo():
        path = (request.args.get("path") or "").strip()
        try:
            return jsonify(_fetch_autoeq_profile(path))
        except ValueError as e:
            return jsonify(error=str(e)), 400
        except Exception as e:
            return jsonify(error=str(e)), 502

    @app.post("/api/audiopro/autoeq/parse")
    def aeq_parse():
        j = request.get_json(silent=True) or {}
        prof = parse_parametric_eq(j.get("text") or "")
        if not prof["filters"]:
            return jsonify(error="Nessun filtro ParametricEQ valido trovato (formato Equalizer APO)"), 400
        return jsonify(prof)

    @app.get("/api/audiopro/sponsorblock/<vid>")
    def sb_get(vid):
        if not VID_RE.match(vid):
            return jsonify(error="ID video non valido"), 400
        return jsonify(vid=vid, segments=fetch_sponsorblock(vid))

    @app.post("/api/audiopro/analisi")
    def ap_analisi():
        j = request.get_json(silent=True) or {}
        ids = [str(x)[:120] for x in (j.get("ids") or [])[:40]]
        compute = bool(j.get("compute", False))
        out = {}
        # Limita l'analisi CPU a max 12 file per richiesta così resta reattivo
        computed = 0
        for tid in ids:
            do_c = compute and computed < 12
            res = _get_track_audio(tid, compute=do_c)
            if do_c and (res["bpm"] or res["camelot"]):
                computed += 1
            out[tid] = res
        return jsonify(meta=out)

    @app.post("/api/audiopro/riordina")
    def ap_riordina():
        j = request.get_json(silent=True) or {}
        ids = [str(x)[:120] for x in (j.get("ids") or [])[:250]]
        anchor_id = str(j.get("anchor") or "")[:120]
        compute = bool(j.get("compute", True))
        meta = []
        computed = 0
        for tid in ids:
            do_c = compute and computed < 20
            m = _get_track_audio(tid, compute=do_c)
            if do_c and (m["bpm"] or m["camelot"]):
                computed += 1
            meta.append({"id": tid, **m})
        anchor = _get_track_audio(anchor_id, compute=bool(anchor_id)) if anchor_id else None
        order, before, after = smart_reorder(meta, anchor=anchor)
        return jsonify(order=order, before=before, after=after, meta=meta)
