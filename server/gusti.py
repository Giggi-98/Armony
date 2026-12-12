# Scoperta intelligente, Video Sync & Video Mode (capacità "gusti", calibrata su ShadeTube):
# - VPos sync per utente fra dispositivi + metadati video (capitoli ffprobe e sottotitoli sidecar .vtt/.srt)
# - Video Mode: risoluzione stream video muto per YouTube Music sincronizzato al motore audio
# - Daylist (4 fasce orarie: Mattina, Pomeriggio, Sera, Notte) dallo storico SQLite dell'utente
# - TasteModel locale (apprendimento ascolto/skip/like, rerank con cursore Familiare <-> Scoperta + "Perché questo brano?")
# - Custom Radio Builder (fino a 5 seed, cursore Familiare <-> Scoperta, decennio)
# - Customize Home (ordine scaffali, nascosti e elementi fissati sincronizzati per utente)
# - Crediti MusicBrainz (autori, etichetta, anno, ISRC)
import collections
import datetime
import json
import os
import random
import re
import subprocess
import time
import urllib.parse
import uuid

from flask import Response, g, jsonify, request

import db
import diagnosi
import importa
import ytmusic

A = None
VID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
_CREDS_CACHE = {}
_VM_CACHE = {}  # vid -> (url, headers, expires_at)

SLOTS = (
    ("mattina", range(6, 12), "Daylist del mattino", "Partenza morbida e luminosa per iniziare bene"),
    ("pomeriggio", range(12, 18), "Daylist del pomeriggio", "Ritmo costante scelto dai tuoi pomeriggi"),
    ("sera", range(18, 23), "Daylist della sera", "Atmosfera serale calibrata sui tuoi ascolti"),
    ("notte", (23, 0, 1, 2, 3, 4, 5), "Daylist notturna", "Suoni profondi e rilassati per la notte"),
)


def _user():
    return g.who.get("user") or "admin"


def _cur_slot():
    h = datetime.datetime.now().hour
    for key, hrs, title, sub in SLOTS:
        if h in hrs:
            return key, hrs, title, sub
    return SLOTS[0]


def _srt_to_vtt(text):
    lines = ["WEBVTT", ""]
    for line in text.replace("\r\n", "\n").splitlines():
        if "-->" in line:
            line = re.sub(r"(\d{2}:\d{2}:\d{2}),(\d{3})", r"\1.\2", line)
        lines.append(line)
    return "\n".join(lines)


def _safe_video_path(rel):
    base = os.path.realpath(A.VIDEO_DIR)
    full = os.path.realpath(os.path.join(base, rel.lstrip("/")))
    if not (full == base or full.startswith(base + os.sep)):
        return None
    return full if os.path.isfile(full) else None


def _load_taste(u):
    row = db.one("SELECT data FROM taste_weights WHERE user = ?", u)
    if row and row["data"]:
        try:
            d = json.loads(row["data"])
            if isinstance(d, dict):
                return d
        except ValueError:
            pass
    return {"artists": {}, "genres": {}, "tracks": {}, "plays": 0}


def _save_taste(u, d):
    # Mantiene solo le voci più rilevanti per evitare crescita infinita
    for k, lim in (("artists", 400), ("genres", 120), ("tracks", 800)):
        if len(d.get(k) or {}) > lim:
            top = sorted(d[k].items(), key=lambda x: abs(x[1]), reverse=True)[:lim]
            d[k] = dict(top)
    db.run("INSERT OR REPLACE INTO taste_weights (user, data, updated) VALUES (?, ?, ?)",
           u, json.dumps(d, ensure_ascii=False), time.time())


def _user_history(u, limit=2500):
    rows = db.all_("SELECT ts, data FROM history WHERE user = ? ORDER BY ts DESC LIMIT ?", u, limit)
    out = []
    for r in rows:
        try:
            d = json.loads(r["data"] or "{}")
            d["_ts"] = float(r["ts"] or 0)
            out.append(d)
        except ValueError:
            continue
    return out


def _lib_songs():
    """Restituisce i brani della libreria locale dal DB Navidrome (in sola lettura)."""
    try:
        lib = importa.lib()
        return list(lib.by_id.values()) if hasattr(lib, "by_id") else []
    except Exception:
        return []


def _norm_nav_song(s):
    return {
        "id": s.get("id") or "",
        "title": s.get("title") or "",
        "artist": s.get("artist") or "",
        "artistId": s.get("artist_id") or s.get("artistId") or "",
        "album": s.get("album") or "",
        "albumId": s.get("album_id") or s.get("albumId") or "",
        "coverArt": s.get("id") or "",
        "duration": int(s.get("duration") or 0),
        "genre": s.get("genre") or "",
        "year": int(s.get("year") or 0),
    }


def init(app, app_mod):
    global A
    A = app_mod

    # ==================== 1. Video Sync (VPos) + Capitoli & Sottotitoli ====================
    @app.route("/api/gusti/vpos", methods=["GET", "PUT"])
    def gusti_vpos():
        u = _user()
        if request.method == "PUT":
            j = request.get_json(silent=True) or {}
            path = str(j.get("path") or "").strip()[:400]
            if not path:
                return jsonify(error="Percorso video mancante"), 400
            pos = float(j.get("pos") or 0)
            dur = float(j.get("dur") or 0)
            if not dur or pos < 10 or pos > dur * 0.95:
                db.run("DELETE FROM video_pos WHERE user = ? AND path = ?", u, path)
            else:
                db.run("INSERT OR REPLACE INTO video_pos (user, path, pos, dur, updated) VALUES (?, ?, ?, ?, ?)",
                       u, path, round(pos, 1), round(dur, 1), time.time())
            return jsonify(ok=True)
        rows = db.all_("SELECT path, pos, dur, updated FROM video_pos WHERE user = ? ORDER BY updated DESC LIMIT 120", u)
        return jsonify(pos={r["path"]: [r["pos"], r["dur"], int(r["updated"] * 1000)] for r in rows})

    @app.get("/api/gusti/vmeta")
    def gusti_vmeta():
        rel = (request.args.get("p") or "").strip()
        full = _safe_video_path(rel)
        if not full:
            return jsonify(chapters=[], subtitles=[])
        chapters = []
        try:
            raw = subprocess.check_output(
                ["ffprobe", "-v", "error", "-print_format", "json", "-show_chapters", full], timeout=6
            )
            for ch in (json.loads(raw.decode() or "{}").get("chapters") or []):
                st = float(ch.get("start_time") or 0)
                title = ((ch.get("tags") or {}).get("title") or "").strip() or f"Capitolo {len(chapters) + 1}"
                chapters.append({"start": round(st, 1), "title": title[:120]})
        except Exception:
            pass
        # Sottotitoli sidecar (.vtt / .srt) accanto al video
        stem = os.path.splitext(full)[0]
        subs = []
        folder = os.path.dirname(full)
        base_stem = os.path.basename(stem)
        try:
            for fn in sorted(os.listdir(folder)):
                if not fn.startswith(base_stem):
                    continue
                ext = os.path.splitext(fn)[1].lower()
                if ext in (".vtt", ".srt"):
                    lang = fn[len(base_stem):-len(ext)].strip(".-_ ") or "Predefiniti"
                    subs.append({"label": lang, "file": os.path.relpath(os.path.join(folder, fn), os.path.realpath(A.VIDEO_DIR))})
        except OSError:
            pass
        return jsonify(chapters=chapters, subtitles=subs)

    @app.get("/api/gusti/vsub")
    def gusti_vsub():
        rel = (request.args.get("p") or "").strip()
        full = _safe_video_path(rel)
        if not full or os.path.splitext(full)[1].lower() not in (".vtt", ".srt"):
            return jsonify(error="Sottotitoli non trovati"), 404
        with open(full, "r", encoding="utf-8", errors="replace") as f:
            txt = f.read()
        if full.lower().endswith(".srt"):
            txt = _srt_to_vtt(txt)
        return Response(txt, mimetype="text/vtt; charset=utf-8")

    # ==================== 2. Video Mode sincronizzato (risoluzione MP4 video-only/muxed per brano) ====================
    def _vm_resolve_url(vid, title=""):
        import yt_dlp
        now = time.time()
        cached = _VM_CACHE.get(vid)
        if cached and cached[2] > now:
            return cached
        # Preferisce H.264 MP4 video-only (itag 136/135/134 via TVHTML5: 200 OK senza 403 PO-token, muto in <video>)
        opts = {**A.yt_opts(), "quiet": True, "no_warnings": True, "noplaylist": True,
                "format": "bestvideo[ext=mp4][vcodec^=avc1][height<=720]/bestvideo[ext=mp4][height<=720]/best[ext=mp4][height<=720]/18"}
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(f"https://www.youtube.com/watch?v={vid}", download=False)
            url = (info or {}).get("url") or ""
            if not url:
                return None
            hdrs = dict((info or {}).get("http_headers") or {})
            entry = (url, hdrs, now + 1200, (info or {}).get("title") or title, int((info or {}).get("duration") or 0))
            _VM_CACHE[vid] = entry
            return entry

    @app.get("/api/gusti/videomode")
    def gusti_videomode():
        vid = (request.args.get("vid") or "").strip()
        title = (request.args.get("title") or "").strip()
        artist = (request.args.get("artist") or "").strip()
        if not VID_RE.match(vid):
            if not title:
                return jsonify(error="Parametri mancanti"), 400
            try:
                res = ytmusic.search_ytm(f"{artist} {title} official video", "videos", user=_user())
                cands = res.get("videos") or res.get("songs") or []
                if not cands:
                    res = ytmusic.search_ytm(f"{artist} {title}", "songs", user=_user())
                    cands = res.get("songs") or []
                if cands:
                    vid = (cands[0].get("ytm") or {}).get("vid") or str(cands[0].get("id") or "").replace("ytm:", "")
            except Exception:
                vid = ""
            if not VID_RE.match(vid):
                # Fallback yt-dlp ytsearch1 se la ricerca YTM non ha dato video
                try:
                    import yt_dlp
                    with yt_dlp.YoutubeDL({**A.yt_opts(), "quiet": True, "no_warnings": True, "extract_flat": True, "noplaylist": True}) as ydl:
                        s = ydl.extract_info(f"ytsearch1:{artist} {title} official music video", download=False)
                        ent = (s or {}).get("entries") or []
                        if ent and ent[0].get("id"):
                            vid = str(ent[0]["id"])
                except Exception:
                    pass
        if not VID_RE.match(vid):
            return jsonify(error="Nessun video trovato per questo brano"), 404
        try:
            entry = _vm_resolve_url(vid, title)
            if not entry:
                return jsonify(error="Flusso video non disponibile"), 404
            url, _, _, vtitle, vdur = entry
            return jsonify(vid=vid, url=url, proxy=f"/api/gusti/videomode/stream?vid={vid}", title=vtitle, duration=vdur)
        except Exception as e:
            return jsonify(error=f"Video non disponibile: {e}"), 502

    @app.get("/api/gusti/videomode/stream")
    def gusti_videomode_stream():
        vid = (request.args.get("vid") or "").strip()
        if not VID_RE.match(vid):
            return jsonify(error="ID video non valido"), 400
        try:
            entry = _vm_resolve_url(vid)
        except Exception as e:
            return jsonify(error=f"Flusso video non disponibile: {e}"), 502
        if not entry:
            return jsonify(error="Flusso video non disponibile"), 404
        url, base_hdrs = entry[0], dict(entry[1])
        rng = request.headers.get("Range")
        if rng:
            base_hdrs["Range"] = rng
        try:
            up = A.http.get(url, headers=base_hdrs, stream=True, timeout=20)
            out_hdrs = {"Accept-Ranges": "bytes", "Cache-Control": "private, max-age=600"}
            for h in ("Content-Type", "Content-Length", "Content-Range"):
                if up.headers.get(h):
                    out_hdrs[h] = up.headers[h]
            if "Content-Type" not in out_hdrs:
                out_hdrs["Content-Type"] = "video/mp4"
            return Response(up.iter_content(chunk_size=65536), status=up.status_code, headers=out_hdrs)
        except Exception as e:
            return jsonify(error=f"Errore streaming video: {e}"), 502

    # ==================== 3. Daylist (4 fasce orarie dallo storico utente) ====================
    @app.get("/api/gusti/daylist")
    def gusti_daylist():
        u = _user()
        slot_key, hrs, base_title, base_sub = _cur_slot()
        hist = _user_history(u, 2000)
        slot_hist = [h for h in hist if datetime.datetime.fromtimestamp(h["_ts"]).hour in hrs]
        pool = slot_hist if len(slot_hist) >= 8 else hist

        art_cnt = collections.Counter()
        gen_cnt = collections.Counter()
        seen_ids = set()
        picks = []
        for h in pool:
            a = (h.get("artist") or "").strip()
            g_ = (h.get("genre") or "").strip()
            if a:
                art_cnt[a.lower()] += 1
            if g_:
                gen_cnt[g_.lower()] += 1

        top_genres = [g_.title() for g_, _ in gen_cnt.most_common(2)]
        top_artists = [a for a, _ in art_cnt.most_common(12)]
        title = f"{base_title} · {' & '.join(top_genres)}" if top_genres else base_title

        # Prima prende brani della fascia oraria dallo storico (evitando duplicati e artisti troppo ripetuti)
        art_used = collections.Counter()
        for h in pool:
            tid = h.get("id") or ""
            if not tid or tid in seen_ids or h.get("web"):
                continue
            al = (h.get("artist") or "").lower()
            if art_used[al] >= 2:
                continue
            seen_ids.add(tid)
            art_used[al] += 1
            reason = f"Molto ascoltato di {slot_key}" if h in slot_hist else "Fra i tuoi ascolti recenti"
            picks.append({
                "id": tid, "serverId": h.get("serverId") or "", "title": h.get("title") or "",
                "artist": h.get("artist") or "", "artistId": h.get("artistId") or "",
                "album": h.get("album") or "", "albumId": h.get("albumId") or "",
                "coverArt": h.get("coverArt") or tid, "duration": int(h.get("duration") or 0),
                "genre": h.get("genre") or "", "reason": reason,
            })
            if len(picks) >= 18:
                break

        # Completa con brani affini dalla libreria Navidrome (stesso artista o genere della fascia)
        lib = _lib_songs()
        if lib and len(picks) < 30:
            random.shuffle(lib)
            top_a_set = set(top_artists)
            top_g_set = {g_.lower() for g_, _ in gen_cnt.most_common(4)}
            for s in lib:
                tid = s.get("id") or ""
                if not tid or tid in seen_ids:
                    continue
                al = (s.get("artist") or "").lower()
                gl = (s.get("genre") or "").lower()
                if al in top_a_set or (gl and gl in top_g_set):
                    if art_used[al] >= 2:
                        continue
                    seen_ids.add(tid)
                    art_used[al] += 1
                    nt = _norm_nav_song(s)
                    nt["reason"] = f"Artista che ascolti spesso di {slot_key}" if al in top_a_set else f"Genere {s.get('genre')} per la tua {slot_key}"
                    picks.append(nt)
                    if len(picks) >= 30:
                        break
        return jsonify(slot=slot_key, title=title, subtitle=base_sub, genres=top_genres, tracks=picks)

    # ==================== 4. TasteModel locale (apprendimento & rerank + "Perché questo brano?") ====================
    @app.post("/api/gusti/taste/learn")
    def gusti_learn():
        u = _user()
        j = request.get_json(silent=True) or {}
        ev = str(j.get("event") or "complete")  # complete | skip | like | block
        w = {"like": 2.0, "complete": 1.0, "skip": -0.8, "block": -3.0}.get(ev, 0.0)
        if not w:
            return jsonify(ok=True)
        d = _load_taste(u)
        tid = str(j.get("id") or "")[:120]
        art = str(j.get("artist") or "").strip().lower()[:120]
        gen = str(j.get("genre") or "").strip().lower()[:80]
        if tid:
            d["tracks"][tid] = round(max(-10.0, min(15.0, d["tracks"].get(tid, 0.0) + w)), 2)
        if art:
            d["artists"][art] = round(max(-10.0, min(20.0, d["artists"].get(art, 0.0) + w * 0.6)), 2)
        if gen:
            d["genres"][gen] = round(max(-10.0, min(20.0, d["genres"].get(gen, 0.0) + w * 0.4)), 2)
        d["plays"] = int(d.get("plays") or 0) + 1
        _save_taste(u, d)
        return jsonify(ok=True, plays=d["plays"])

    @app.post("/api/gusti/taste/rerank")
    def gusti_rerank():
        u = _user()
        j = request.get_json(silent=True) or {}
        tracks = j.get("tracks") or []
        disc = max(0.0, min(1.0, float(j.get("discovery", 0.5))))
        d = _load_taste(u)
        scored = []
        for idx, t in enumerate(tracks[:200]):
            tid = str(t.get("id") or "")
            art = str(t.get("artist") or "").strip().lower()
            gen = str(t.get("genre") or "").strip().lower()
            ts = d["tracks"].get(tid, 0.0)
            as_ = d["artists"].get(art, 0.0)
            gs = d["genres"].get(gen, 0.0)
            fam = ts * 0.5 + as_ * 0.35 + gs * 0.2
            novelty = (1.0 if ts == 0 else 0.0) * 1.4 + random.random() * 0.4
            sc = fam * (1.0 - disc * 0.65) + novelty * disc
            reason = "In linea coi tuoi ascolti"
            if ts >= 1.5:
                reason = "Un brano che ascolti volentieri fino in fondo"
            elif as_ >= 1.2:
                reason = f"Perché ascolti spesso {t.get('artist')}"
            elif gs >= 1.0 and t.get("genre"):
                reason = f"Affine al tuo genere preferito ({t.get('genre')})"
            elif disc >= 0.6 and ts == 0:
                reason = "Nuova scoperta vicina ai tuoi gusti"
            scored.append((sc, idx, reason))
        scored.sort(key=lambda x: -x[0])
        return jsonify(order=[x[1] for x in scored], reasons={str(tracks[x[1]].get("id") or x[1]): x[2] for x in scored})

    # ==================== 5. Custom Radio Builder (ShadeTube Stations.h) ====================
    @app.route("/api/gusti/stazioni", methods=["GET", "POST"])
    def gusti_stazioni():
        u = _user()
        if request.method == "POST":
            j = request.get_json(silent=True) or {}
            sid = str(j.get("id") or "").strip()[:40] or ("st_" + uuid.uuid4().hex[:10])
            name = str(j.get("name") or "").strip()[:120]
            seeds = [s for s in (j.get("seeds") or [])[:5] if isinstance(s, dict) and s.get("label")]
            if not name or not seeds:
                return jsonify(error="Inserisci un nome e almeno 1 seed (artista, brano o genere)"), 400
            data = {
                "seeds": seeds,
                "discovery": max(0.0, min(1.0, float(j.get("discovery", 0.5)))),
                "decade": str(j.get("decade") or "")[:16],
            }
            db.run("INSERT OR REPLACE INTO custom_stations (id, user, name, data, updated) VALUES (?, ?, ?, ?, ?)",
                   sid, u, name, json.dumps(data, ensure_ascii=False), time.time())
            return jsonify(ok=True, id=sid, name=name, **data)
        rows = db.all_("SELECT id, name, data, updated FROM custom_stations WHERE user = ? ORDER BY updated DESC LIMIT 50", u)
        out = []
        for r in rows:
            try:
                d = json.loads(r["data"] or "{}")
            except ValueError:
                d = {}
            out.append({"id": r["id"], "name": r["name"], "updated": r["updated"], **d})
        return jsonify(stations=out)

    @app.delete("/api/gusti/stazioni/<sid>")
    def gusti_stazione_del(sid):
        db.run("DELETE FROM custom_stations WHERE id = ? AND user = ?", sid, _user())
        return jsonify(ok=True)

    @app.post("/api/gusti/stazioni/<sid>/genera")
    def gusti_stazione_gen(sid):
        u = _user()
        row = db.one("SELECT name, data FROM custom_stations WHERE id = ? AND user = ?", sid, u)
        if not row:
            return jsonify(error="Stazione non trovata"), 404
        d = json.loads(row["data"] or "{}")
        seeds = d.get("seeds") or []
        disc = float(d.get("discovery", 0.5))
        decade = str(d.get("decade") or "")
        dec_start = int(decade[:4]) if re.match(r"^\d{4}", decade) else 0

        seed_words = [s.get("label", "").lower() for s in seeds if s.get("label")]
        lib = _lib_songs()
        fam_pool, extra_pool = [], []
        for s in lib:
            yr = int(s.get("year") or 0)
            if dec_start and yr and not (dec_start <= yr < dec_start + 10):
                continue
            al = (s.get("artist") or "").lower()
            gl = (s.get("genre") or "").lower()
            tl = (s.get("title") or "").lower()
            if any(w in al or w in gl or w in tl for w in seed_words):
                fam_pool.append(_norm_nav_song(s))
            else:
                extra_pool.append(_norm_nav_song(s))

        random.shuffle(fam_pool)
        random.shuffle(extra_pool)
        # Aggiunge scoperte da YouTube Music se discovery > 0.25
        ytm_pool = []
        if disc >= 0.25:
            for sw in seed_words[:3]:
                try:
                    q = f"{sw} {decade}".strip()
                    res = ytmusic.search_ytm(q, "songs", user=u)
                    for it in (res.get("songs") or [])[:8]:
                        ytm_pool.append({**it, "reason": f"Scoperta da seed «{sw}»"})
                except Exception:
                    pass
        random.shuffle(ytm_pool)

        want_disc = int(round(30 * disc))
        want_fam = 30 - want_disc
        picks = []
        seen = set()
        for src_list, lim, rsn in ((fam_pool, want_fam, "Dalla tua libreria"), (ytm_pool, want_disc, "Scoperta YouTube Music"), (extra_pool, 30, "Suggerito")):
            cnt = 0
            for t in src_list:
                k = f"{(t.get('artist') or '').lower()}:{(t.get('title') or '').lower()}"
                if k in seen:
                    continue
                seen.add(k)
                t.setdefault("reason", rsn)
                picks.append(t)
                cnt += 1
                if cnt >= lim or len(picks) >= 35:
                    break
            if len(picks) >= 35:
                break
        random.shuffle(picks)
        return jsonify(id=sid, name=row["name"], tracks=picks[:35])

    # ==================== 6. Customize Home & Fissati ====================
    @app.route("/api/gusti/home", methods=["GET", "PUT"])
    def gusti_home():
        u = _user()
        if request.method == "PUT":
            j = request.get_json(silent=True) or {}
            data = {
                "order": [str(x)[:40] for x in (j.get("order") or [])[:30]],
                "hidden": [str(x)[:40] for x in (j.get("hidden") or [])[:30]],
                "pins": [p for p in (j.get("pins") or [])[:24] if isinstance(p, dict) and p.get("href") and p.get("title")],
            }
            db.run("INSERT OR REPLACE INTO home_layout (user, data, updated) VALUES (?, ?, ?)",
                   u, json.dumps(data, ensure_ascii=False), time.time())
            return jsonify(ok=True, data=data)
        row = db.one("SELECT data FROM home_layout WHERE user = ?", u)
        d = {"order": [], "hidden": [], "pins": []}
        if row and row["data"]:
            try:
                d.update(json.loads(row["data"]))
            except ValueError:
                pass
        return jsonify(data=d)

    # ==================== 7. Crediti MusicBrainz ====================
    @app.get("/api/gusti/crediti")
    def gusti_crediti():
        title = (request.args.get("title") or "").strip()
        artist = (request.args.get("artist") or "").strip()
        if not title:
            return jsonify(credits=None)
        ck = f"{artist.lower()}|{title.lower()}"
        if ck in _CREDS_CACHE and time.time() - _CREDS_CACHE[ck][0] < 86400:
            return jsonify(credits=_CREDS_CACHE[ck][1])
        info = None
        try:
            q = f'recording:"{title}"' + (f' AND artist:"{artist}"' if artist else "")
            r = A.http.get("https://musicbrainz.org/ws/2/recording/",
                           params={"query": q, "fmt": "json", "limit": 1},
                           headers={"User-Agent": f"Armony/{A.VERSION} (https://github.com/Giggi-98/Armony)"}, timeout=8)
            if r.ok:
                recs = (r.json() or {}).get("recordings") or []
                if recs:
                    rec = recs[0]
                    rels = rec.get("releases") or []
                    rel0 = rels[0] if rels else {}
                    isrcs = rec.get("isrcs") or []
                    tags = [t.get("name") for t in (rec.get("tags") or [])[:6] if t.get("name")]
                    info = {
                        "mbid": rec.get("id") or "",
                        "title": rec.get("title") or title,
                        "artist": ", ".join((c.get("name") or "") for c in (rec.get("artist-credit") or []) if isinstance(c, dict)),
                        "release": rel0.get("title") or "",
                        "date": rel0.get("date") or rec.get("first-release-date") or "",
                        "country": rel0.get("country") or "",
                        "isrc": isrcs[0] if isrcs else "",
                        "tags": tags,
                    }
        except Exception:
            pass
        _CREDS_CACHE[ck] = (time.time(), info)
        return jsonify(credits=info)

    # ==================== 8. Mappa del Mondo Artisti (MusicBrainz country cache, ShadeTube WorldMap.h) ====================
    @app.post("/api/gusti/mappa")
    def gusti_mappa():
        j = request.get_json(silent=True) or {}
        names = [str(x or "").strip()[:120] for x in (j.get("artists") or [])[:80] if str(x or "").strip()]
        resolve = bool(j.get("resolve", True))
        now = time.time()
        ttl = 90 * 86400
        out = {}
        missing = []
        for raw in names:
            k = raw.lower()
            if k in out:
                continue
            row = db.one("SELECT code, updated FROM artist_countries WHERE artist = ?", k)
            if row and now - float(row["updated"] or 0) < ttl:
                out[raw] = row["code"] or ""
            else:
                missing.append(raw)
        # Risolve fino a 3 artisti nuovi per chiamata rispettando il limite 1 req/s di MusicBrainz
        resolved = 0
        if resolve and missing:
            for idx_m, raw in enumerate(missing[:3]):
                if idx_m > 0:
                    time.sleep(1.2)
                code = ""
                try:
                    r = A.http.get("https://musicbrainz.org/ws/2/artist/",
                                   params={"query": f'artist:"{raw}"', "fmt": "json", "limit": 1},
                                   headers={"User-Agent": f"Armony/{A.VERSION} (https://github.com/Giggi-98/Armony)"}, timeout=8)
                    if r.ok:
                        arts = (r.json() or {}).get("artists") or []
                        if arts:
                            a0 = arts[0]
                            iso = ((a0.get("area") or {}).get("iso-3166-1-codes") or [""])[0]
                            c = str(a0.get("country") or iso or "").upper()
                            if c in ("XG", "DD"):
                                c = "DE"
                            if len(c) == 2 and c.isalpha() and c not in ("XW", "XE", "XU", "SU", "YU", "CS"):
                                code = c
                        db.run("INSERT OR REPLACE INTO artist_countries (artist, code, updated) VALUES (?, ?, ?)",
                               raw.lower(), code, now)
                        out[raw] = code
                        resolved += 1
                except Exception:
                    pass
        return jsonify(countries=out, pending=max(0, len(missing) - resolved))
