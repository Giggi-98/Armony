# Filtri contenuti e privacy per utente (capacità "filtri"):
# - Snooze 30 giorni, Blocklist (brani e artisti), filtro Explicit e filtro musica AI salvati in SQLite e sincronizzati
#   fra tutti i dispositivi abbinati dello stesso utente
# - Cache server (24 h) delle liste community di artisti AI (stesse fonti calibrate di ShadeTube:
#   CennoxX/spotify-ai-blocker + loved.music), così i client non interrogano GitHub uno per uno.
import csv
import io
import json
import re
import threading
import time
import unicodedata

from flask import g, jsonify, request

import db
import diagnosi

A = None
_LOCK = threading.Lock()
_MEM_AI = {"names": [], "updated": 0.0, "sources": []}
AI_TTL = 86400  # 24 ore

# Stesse fonti open-source usate da ShadeTube (src/app/ContentFilter.cpp)
AI_SOURCES = (
    ("CennoxX/spotify-ai-blocker", "https://raw.githubusercontent.com/CennoxX/spotify-ai-blocker/main/SpotifyAiArtists.csv"),
    ("loved.music", "https://raw.githubusercontent.com/gounetmusic/loved-music-ai-artists/main/ai-artists.csv"),
)

_WS_RE = re.compile(r"\s+")
_DEF_DATA = {
    "snoozed": [],
    "blockedTracks": [],
    "blockedArtists": [],
    "explicit": "allow",  # allow | badge | hide
    "aiMode": "off",      # off | badge | hide
}


def _user():
    return g.who.get("user") or "admin"


def _fold(s):
    if not s:
        return ""
    s = unicodedata.normalize("NFKD", str(s))
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    return _WS_RE.sub(" ", s.lower()).strip()


def _parse_csv_names(text):
    out = set()
    reader = csv.reader(io.StringIO(text))
    header = None
    name_idx = None
    for row in reader:
        if not row:
            continue
        if header is None:
            low = [c.strip().lower() for c in row]
            if any(k in low for k in ("name", "artist", "artist_name", "artist name")):
                header = low
                for k in ("name", "artist", "artist_name", "artist name"):
                    if k in low:
                        name_idx = low.index(k)
                        break
                continue
            header = []
        cand = ""
        if name_idx is not None and name_idx < len(row):
            cand = row[name_idx]
        else:
            # colonna testuale più probabile (salta ID Spotify 22 char o URL)
            for cell in row:
                c = cell.strip()
                if not c or c.startswith("http") or c.startswith("spotify:"):
                    continue
                if len(c) == 22 and c.isalnum() and " " not in c:
                    continue
                cand = c
                break
        f = _fold(cand)
        if len(f) >= 3:
            out.add(f)
    return out


def _refresh_ai(force=False):
    now = time.time()
    with _LOCK:
        if not force and _MEM_AI["names"] and now - _MEM_AI["updated"] < AI_TTL:
            return _MEM_AI
        rows = db.all_("SELECT src, names, count, updated FROM ai_cache")
        if not force and rows and all(now - float(r["updated"] or 0) < AI_TTL for r in rows):
            merged = set()
            sources = []
            latest = 0.0
            for r in rows:
                try:
                    merged.update(json.loads(r["names"] or "[]"))
                except ValueError:
                    pass
                sources.append({"name": r["src"], "count": int(r["count"] or 0), "updated": float(r["updated"] or 0)})
                latest = max(latest, float(r["updated"] or 0))
            if merged:
                _MEM_AI.update({"names": sorted(merged), "updated": latest, "sources": sources})
                return _MEM_AI

    merged = set()
    sources = []
    for label, url in AI_SOURCES:
        try:
            r = A.http.get(url, timeout=12, headers={"User-Agent": f"Armony/{A.VERSION}"})
            if r.ok and r.text:
                names = sorted(_parse_csv_names(r.text))
                if names:
                    db.run("INSERT OR REPLACE INTO ai_cache (src, names, count, updated) VALUES (?, ?, ?, ?)",
                           label, json.dumps(names, ensure_ascii=False), len(names), now)
                    merged.update(names)
                    sources.append({"name": label, "count": len(names), "updated": now})
                    continue
        except Exception as e:
            diagnosi.avviso("filtri", f"Lista artisti AI non scaricata ({label})", detail=str(e))
        # fallback a cache precedente su disco per questa fonte
        old = db.one("SELECT names, count, updated FROM ai_cache WHERE src=?", label)
        if old:
            try:
                merged.update(json.loads(old["names"] or "[]"))
            except ValueError:
                pass
            sources.append({"name": label, "count": int(old["count"] or 0), "updated": float(old["updated"] or 0)})

    with _LOCK:
        _MEM_AI.update({"names": sorted(merged), "updated": now if merged else _MEM_AI["updated"], "sources": sources})
        return _MEM_AI


def _sanitize(d):
    now = time.time()
    out = dict(_DEF_DATA)
    if not isinstance(d, dict):
        return out
    sn = []
    for x in (d.get("snoozed") or [])[:2000]:
        if not isinstance(x, dict):
            continue
        until = float(x.get("until") or 0)
        if until <= now:
            continue
        sn.append({
            "id": str(x.get("id") or "")[:120],
            "title": str(x.get("title") or "")[:200],
            "artist": str(x.get("artist") or "")[:200],
            "duration": int(x.get("duration") or 0),
            "at": float(x.get("at") or now),
            "until": until,
        })
    out["snoozed"] = sn
    bt = []
    for x in (d.get("blockedTracks") or [])[:2000]:
        if not isinstance(x, dict):
            continue
        bt.append({
            "id": str(x.get("id") or "")[:120],
            "title": str(x.get("title") or "")[:200],
            "artist": str(x.get("artist") or "")[:200],
            "duration": int(x.get("duration") or 0),
            "at": float(x.get("at") or now),
        })
    out["blockedTracks"] = bt
    ba = []
    seen_a = set()
    for x in (d.get("blockedArtists") or [])[:1000]:
        if isinstance(x, str):
            name = x.strip()[:200]
            aid = ""
            at = now
        elif isinstance(x, dict):
            name = str(x.get("name") or "").strip()[:200]
            aid = str(x.get("id") or "")[:120]
            at = float(x.get("at") or now)
        else:
            continue
        k = _fold(name)
        if not k or k in seen_a:
            continue
        seen_a.add(k)
        ba.append({"id": aid, "name": name, "at": at})
    out["blockedArtists"] = ba
    exp = str(d.get("explicit") or "allow")
    out["explicit"] = exp if exp in ("allow", "badge", "hide") else "allow"
    aim = str(d.get("aiMode") or "off")
    out["aiMode"] = aim if aim in ("off", "badge", "hide") else "off"
    return out


def init(app, app_mod):
    global A
    A = app_mod

    @app.get("/api/filtri")
    def filtri_get():
        u = _user()
        row = db.one("SELECT data, updated FROM user_filters WHERE user=?", u)
        raw = {}
        if row:
            try:
                raw = json.loads(row["data"] or "{}")
            except ValueError:
                raw = {}
        data = _sanitize(raw)
        # stato rapido della cache AI senza forzare download bloccanti
        ai_rows = db.all_("SELECT src, count, updated FROM ai_cache")
        ai_count = sum(int(r["count"] or 0) for r in ai_rows)
        ai_upd = max((float(r["updated"] or 0) for r in ai_rows), default=0.0)
        return jsonify(data=data, updated=float(row["updated"]) if row else 0.0,
                       aiCount=ai_count, aiUpdated=ai_upd)

    @app.put("/api/filtri")
    def filtri_put():
        u = _user()
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            return jsonify(error="Dati non validi"), 400
        data = _sanitize(body.get("data") if isinstance(body.get("data"), dict) else body)
        now = time.time()
        db.run("INSERT OR REPLACE INTO user_filters (user, data, updated) VALUES (?, ?, ?)",
               u, json.dumps(data, ensure_ascii=False), now)
        return jsonify(ok=True, data=data, updated=now)

    @app.get("/api/filtri/ai")
    def filtri_ai():
        force = request.args.get("refresh") in ("1", "true", "yes")
        info = _refresh_ai(force=force)
        return jsonify(names=info["names"], count=len(info["names"]),
                       updated=info["updated"], sources=info["sources"])
