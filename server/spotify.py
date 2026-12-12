"""
Armony - sincronizzazione dati da Spotify e gestione unificata delle playlist esterne (capacità "spotifysync").

  POST /api/spotify/zip            upload my_spotify_data.zip (o JSON): preferiti, playlist, album, artisti + storico ascolti
  POST /api/spotify/link           {url, mode, auto_sync}: importa e sincronizza playlist/album pubblico Spotify senza API key
  GET  /api/spotify/oauth/info     stato collegamento OAuth PKCE opzionale (attivo se SPOTIFY_CLIENT_ID è in .env)
  POST /api/spotify/oauth/token    scambia codice PKCE Spotify e salva token cifrati per utente
  DELETE /api/spotify/oauth        scollega account Spotify dell'utente
  GET  /api/spotify/oauth/libreria elenco playlist (anche private) e Mi piace dell'account Spotify collegato
  POST /api/spotify/oauth/sync     sincronizza una o più playlist (o "liked") dall'account Spotify collegato
  GET  /api/ext/playlists          tutte le playlist esterne (Spotify + YouTube Music) dell'utente
  GET  /api/ext/playlists/<id>     brani della playlist esterna risolti contro Navidrome e cache YouTube Music
  POST /api/ext/playlists/<id>/sync     aggiorna subito una playlist esterna dalla sorgente
  POST /api/ext/playlists/<id>/sync-desktop  riceve la sola playlist Spotify richiesta dall'app Desktop
  POST /api/ext/playlists/<id>/scarica  accoda tutti i mancanti o il singolo brano indicato da track_key (permesso "download")
  DELETE /api/ext/playlists/<id>   rimuove la playlist esterna
"""
import datetime
import hashlib
import io
import json
import os
import re
import threading
import time
import urllib.parse
import zipfile

from flask import Blueprint, g, jsonify, request

import db
import diagnosi
import importa
import ytmusic

bp = Blueprint("spotify", __name__)
A = None

SP_LINK_RE = re.compile(r"open\.spotify\.com/(?:intl-[a-z-]+/)?(playlist|album)/([A-Za-z0-9]{10,40})")
SP_PLAYLIST_ID = re.compile(r"liked|[A-Za-z0-9]{10,40}")
MAX_BRIDGE_TRACKS = 2500
SYNC_EVERY = 12 * 3600
MAX_ZIP_BYTES = 120 * 1024 * 1024


def _user():
    return g.who.get("user") or "admin"


def sp_client_id():
    env = (os.environ.get("SPOTIFY_CLIENT_ID") or "").strip()
    if env:
        return env
    row = db.one("SELECT value FROM settings WHERE key = 'spotify_client_id'")
    return (row["value"] or "").strip() if row else ""


def _parse_local_uri(uri):
    """spotify:local:<artist>:<album>:<title>:<seconds> -> item dict."""
    parts = str(uri or "").split(":")
    if len(parts) < 6 or parts[0] != "spotify" or parts[1] != "local":
        return None
    dec = lambda s: urllib.parse.unquote_plus(s or "").strip()
    artist, album, title = dec(parts[2]), dec(parts[3]), dec(parts[4])
    try:
        dur = int(parts[5])
    except ValueError:
        dur = 0
    if not title:
        return None
    return {"title": title, "artist": artist, "album": album, "duration": dur, "uri": uri}


def _norm_item(title, artist="", album="", duration=0, uri="", vid="", cover="", streams=None):
    raw_count = str(streams)
    count = int(raw_count) if len(raw_count) <= 16 and raw_count.isdecimal() else None
    return {
        "title": str(title or "").strip()[:300],
        "artist": str(artist or "").strip()[:240],
        "album": str(album or "").strip()[:240],
        "duration": int(duration or 0),
        "uri": str(uri or "").strip()[:120],
        **({"ytm": {"vid": vid}, "id": "ytm:" + vid, "coverArt": "ytm|" + vid} if vid else {}),
        **({"coverUrl": cover} if cover else {}),
        **({"spotifyStreams": count} if count is not None and count <= 2**53 - 1 else {}),
    }


def _item_key(it):
    return it.get("uri") or importa.nt(f"{it.get('artist', '')} {it.get('title', '')}")


def _merge_items(old_items, new_items):
    """Mantiene l'ordine precedente e aggiunge in coda solo le novità (idempotente, zero duplicati)."""
    seen = {_item_key(x) for x in old_items if _item_key(x)}
    out = list(old_items)
    added = 0
    for x in new_items:
        k = _item_key(x)
        if k and k not in seen:
            seen.add(k)
            out.append(x)
            added += 1
    return out, added


def _mirror_items(old_items, new_items):
    """Rispecchia esattamente la sorgente (aggiunte, rimozioni e ordine), conservando i match YTM già risolti."""
    old_by_k = {}
    for x in old_items:
        k = _item_key(x)
        if k and k not in old_by_k:
            old_by_k[k] = x
    seen = set()
    out = []
    added = 0
    for x in new_items:
        k = _item_key(x)
        if not k or k in seen:
            continue
        seen.add(k)
        prev = old_by_k.get(k)
        if prev:
            row = dict(x)
            if "spotifyStreams" not in row and "spotifyStreams" in prev:
                row["spotifyStreams"] = prev["spotifyStreams"]
            if not (row.get("ytm") or {}).get("vid") and (prev.get("ytm") or {}).get("vid"):
                row["ytm"] = prev["ytm"]
                row["id"] = prev.get("id") or ("ytm:" + prev["ytm"]["vid"])
                if not row.get("coverArt") and prev.get("coverArt"):
                    row["coverArt"] = prev["coverArt"]
            out.append(row)
        else:
            out.append(x)
            added += 1
    removed = sum(1 for k in old_by_k if k not in seen)
    return out, added, removed


def _upsert_ext(user, svc, ext_id, name, items, desc="", cover="", mode="stream", auto_sync=1, replace=False):
    eid = f"{svc}_{hashlib.sha1(f'{user}:{ext_id}'.encode()).hexdigest()[:12]}"
    cur = db.one("SELECT items, mode, auto_sync, pid FROM ext_playlists WHERE id = ?", eid)
    if cur:
        old = json.loads(cur["items"] or "[]")
        if replace:
            merged, added, _removed = _mirror_items(old, items)
        else:
            merged, added = _merge_items(old, items)
        db.run("UPDATE ext_playlists SET name = ?, desc = ?, cover = ?, items = ?, last_sync = ?, error = NULL WHERE id = ?",
               name or "Playlist", desc or "", cover or "", json.dumps(merged), time.time(), eid)
        return eid, len(merged), added
    db.run("""INSERT INTO ext_playlists (id, user, svc, ext_id, name, desc, cover, mode, pid, auto_sync, items, last_sync, error, created)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, ?)""",
           eid, user, svc, ext_id, name or "Playlist", desc or "", cover or "", mode, int(bool(auto_sync)),
           json.dumps(items), time.time(), time.time())
    return eid, len(items), len(items)


# ================= Canale 1: Import privacy archive my_spotify_data.zip =================
def _parse_spotify_doc(fname, raw_bytes, out):
    base = os.path.basename(fname)
    try:
        data = json.loads(raw_bytes.decode("utf-8-sig"))
    except (UnicodeDecodeError, ValueError):
        return
    if base == "YourLibrary.json" and isinstance(data, dict):
        for t in data.get("tracks") or []:
            if t.get("track"):
                out["liked"].append(_norm_item(t.get("track"), t.get("artist"), t.get("album"), 0, t.get("uri")))
        for a in data.get("albums") or []:
            if a.get("album"):
                out["albums"].append({"title": a.get("album"), "artist": a.get("artist", ""), "uri": a.get("uri", "")})
        for ar in data.get("artists") or []:
            if ar.get("name"):
                out["artists"].append({"name": ar.get("name"), "uri": ar.get("uri", "")})
    elif re.match(r"^Playlist\d*\.json$", base) and isinstance(data, dict):
        for pl in data.get("playlists") or []:
            name = (pl.get("name") or "").strip()
            if not name:
                continue
            tracks = []
            for row in pl.get("items") or []:
                tr = row.get("track")
                lt = row.get("localTrack")
                if isinstance(tr, dict) and tr.get("trackName"):
                    tracks.append(_norm_item(tr.get("trackName"), tr.get("artistName"), tr.get("albumName"), 0, tr.get("trackUri")))
                elif isinstance(lt, dict) and lt.get("uri"):
                    loc = _parse_local_uri(lt.get("uri"))
                    if loc:
                        tracks.append(_norm_item(loc["title"], loc["artist"], loc["album"], loc["duration"], loc["uri"]))
            if tracks:
                out["playlists"].append({"name": name, "desc": (pl.get("description") or "").strip(), "items": tracks})
    elif re.match(r"^(Streaming_History_Audio_|StreamingHistory_music_|endsong_).*\.json$", base) and isinstance(data, list):
        for row in data:
            if not isinstance(row, dict):
                continue
            ms = int(row.get("ms_played") or row.get("msPlayed") or 0)
            if ms < 30000:
                continue  # solo ascolti reali >= 30s (come ShadeTube e Armony)
            title = (row.get("master_metadata_track_name") or row.get("trackName") or "").strip()
            artist = (row.get("master_metadata_album_artist_name") or row.get("artistName") or "").strip()
            album = (row.get("master_metadata_album_album_name") or "").strip()
            ts_s = row.get("ts") or row.get("endTime") or ""
            if not title or not ts_s:
                continue
            try:
                if "T" in ts_s:
                    ts = datetime.datetime.fromisoformat(ts_s.replace("Z", "+00:00")).timestamp() * 1000
                else:
                    ts = datetime.datetime.strptime(ts_s[:16], "%Y-%m-%d %H:%M").replace(tzinfo=datetime.timezone.utc).timestamp() * 1000
            except ValueError:
                continue
            uri = str(row.get("spotify_track_uri") or "")
            out["history"].append({"ts": int(ts), "title": title, "artist": artist, "album": album, "ms": ms,
                                   "uri": uri if uri.startswith("spotify:track:") else ""})


def _import_history(user, rows):
    if not rows:
        return 0
    added = 0
    c = db.conn()
    c.execute("BEGIN")
    try:
        for r in rows:
            hid = "sp:" + hashlib.sha1(f"{r['ts']}:{r['artist'].lower()}:{r['title'].lower()}".encode()).hexdigest()[:20]
            payload = json.dumps({
                "id": hid, "hid": hid, "ts": r["ts"], "title": r["title"],
                "artist": r["artist"], "album": r["album"], "duration": round(r["ms"] / 1000),
                "source": "spotify", **({"uri": r["uri"]} if r.get("uri") else {})
            })
            cur = c.execute("INSERT OR IGNORE INTO history (user, hid, ts, data) VALUES (?, ?, ?, ?)",
                            (user, hid, r["ts"] / 1000.0, payload))
            added += cur.rowcount
        c.execute("COMMIT")
    except Exception:
        c.execute("ROLLBACK")
        raise
    return added


@bp.post("/api/spotify/zip")
def api_zip():
    f = request.files.get("file")
    if not f:
        return jsonify(error="Nessun file inviato"), 400
    raw = f.read(MAX_ZIP_BYTES + 1)
    if len(raw) > MAX_ZIP_BYTES:
        return jsonify(error="Archivio troppo grande (max 120 MB)"), 413
    mode = request.form.get("mode") if request.form.get("mode") in ("stream", "download") else "stream"
    out = {"liked": [], "playlists": [], "albums": [], "artists": [], "history": []}
    name_low = (f.filename or "").lower()
    if name_low.endswith(".zip") or raw[:2] == b"PK":
        try:
            with zipfile.ZipFile(io.BytesIO(raw)) as zf:
                for info in zf.infolist():
                    if info.is_dir() or not info.filename.lower().endswith(".json") or info.file_size > 40 * 1024 * 1024:
                        continue
                    _parse_spotify_doc(info.filename, zf.read(info.filename), out)
        except zipfile.BadZipFile:
            return jsonify(error="File ZIP non valido"), 400
    elif name_low.endswith(".json"):
        _parse_spotify_doc(f.filename, raw, out)
    else:
        return jsonify(error="Carica my_spotify_data.zip oppure un file .json dell'esportazione Spotify"), 400

    u = _user()
    saved_pls = []
    if out["liked"]:
        eid, tot, added = _upsert_ext(u, "spotify", "zip:liked", "Brani che ti piacciono (Spotify)", out["liked"],
                                      desc="Importati da my_spotify_data.zip", mode=mode, auto_sync=0)
        saved_pls.append({"id": eid, "name": "Brani che ti piacciono (Spotify)", "total": tot, "added": added})
    for pl in out["playlists"]:
        eid, tot, added = _upsert_ext(u, "spotify", "zip:" + pl["name"].lower(), pl["name"], pl["items"],
                                      desc=pl["desc"], mode=mode, auto_sync=0)
        saved_pls.append({"id": eid, "name": pl["name"], "total": tot, "added": added})
    hist_added = _import_history(u, out["history"])

    # Se richiesto download immediato e l'utente ha il permesso, accodiamo i mancanti
    queued = 0
    if mode == "download" and (g.who["admin"] or g.who["perm"].get("download", True)):
        for sp in saved_pls:
            queued += _queue_missing(sp["id"], u) or 0
    return jsonify(ok=True, playlists=saved_pls, liked=len(out["liked"]), albums=len(out["albums"]),
                   artists=len(out["artists"]), history_added=hist_added, queued=queued)


# ================= Canale 2: Link pubblico playlist/album Spotify (zero API key) =================
def fetch_spotify_public(kind, sp_id):
    r = A.http.get(f"https://open.spotify.com/embed/{kind}/{sp_id}",
                   headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"},
                   timeout=15)
    if not r.ok:
        raise RuntimeError(f"Spotify ha risposto {r.status_code} (verifica che la playlist sia pubblica)")
    m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', r.text, re.S)
    if not m:
        raise RuntimeError("Impossibile leggere i brani dalla pagina pubblica di Spotify")
    data = json.loads(m.group(1))
    ent = (data.get("props", {}).get("pageProps", {}).get("state", {}).get("data", {}).get("entity") or {})
    name = ent.get("name") or ent.get("title") or f"Spotify {sp_id}"
    desc = ent.get("description") or ""
    cover = ""
    imgs = (ent.get("coverArt") or {}).get("sources") or (ent.get("visualIdentity") or {}).get("image") or []
    if imgs:
        cover = imgs[0].get("url", "")
    items = []
    for t in ent.get("trackList") or []:
        title = t.get("title") or ""
        artist = t.get("subtitle") or ""
        dur = round((t.get("duration") or 0) / 1000)
        uri = t.get("uri") or ""
        if title:
            items.append(_norm_item(title, artist, name if kind == "album" else "", dur, uri,
                                    streams=t.get("playcount", t.get("playCount"))))
    if not items:
        raise RuntimeError("Nessun brano trovato (la playlist potrebbe essere vuota o privata)")
    return {"name": name, "desc": desc, "cover": cover, "items": items}


@bp.post("/api/spotify/link")
def api_link():
    j = request.get_json(silent=True) or {}
    raw = (j.get("url") or "").strip()
    m = SP_LINK_RE.search(raw)
    if not m:
        return jsonify(error="Incolla un link pubblico di una playlist o album Spotify (open.spotify.com/playlist/…)"), 400
    kind, sp_id = m.group(1), m.group(2)
    mode = j.get("mode") if j.get("mode") in ("stream", "download") else "stream"
    auto = 1 if j.get("auto_sync", True) else 0
    try:
        info = fetch_spotify_public(kind, sp_id)
        eid, tot, added = _upsert_ext(_user(), "spotify", f"{kind}:{sp_id}", info["name"], info["items"],
                                      desc=info["desc"], cover=info["cover"], mode=mode, auto_sync=auto)
        queued = _queue_missing(eid, _user()) if mode == "download" and (g.who["admin"] or g.who["perm"].get("download", True)) else 0
        return jsonify(ok=True, id=eid, name=info["name"], total=tot, added=added, queued=queued)
    except Exception as e:
        return jsonify(error=str(e)), 502


# ================= Canale 3: Ponte App Desktop Armony (zero Client ID, 1 account Spotify per utente) =================
@bp.get("/api/spotify/bridge/status")
def api_bridge_status():
    auth = ytmusic.load_auth(_user(), "spotify_bridge") or {}
    return jsonify(
        collegato=bool(auth.get("name")),
        name=auth.get("name") or "",
        last_sync=auth.get("last_sync") or 0,
        playlists=auth.get("playlists") or 0,
    )


@bp.post("/api/spotify/bridge/sync")
def api_bridge_sync():
    """Riceve playlist e Mi piace sincronizzati dalla WebView dell'App Desktop Armony (zero Client ID)."""
    j = request.get_json(silent=True) or {}
    u = _user()
    acc_name = str(j.get("account_name") or "Account Spotify").strip()[:120]
    mode = j.get("mode") if j.get("mode") in ("stream", "download") else "stream"
    playlists = j.get("playlists") or []
    if not isinstance(playlists, list):
        return jsonify(error="Formato playlist non valido"), 400
    saved = []
    for pl in playlists[:200]:
        if not isinstance(pl, dict):
            continue
        pid = str(pl.get("id") or "").strip()[:80]
        name = str(pl.get("name") or "").strip()[:200]
        if not pid or not name:
            continue
        try:
            items = _bridge_items(pl.get("tracks"))
        except ValueError:
            continue
        if not items:
            continue
        eid, tot, added = _upsert_ext(u, "spotify", "desk:" + pid, name, items,
                                      desc=str(pl.get("desc") or "")[:300], cover=str(pl.get("cover") or "")[:400],
                                      mode=mode, auto_sync=0, replace=True)
        saved.append({"id": eid, "name": name, "total": tot, "added": added})
    if saved:
        keep_ids = {s["id"] for s in saved}
        for row in db.all_("SELECT id FROM ext_playlists WHERE user = ? AND svc = 'spotify' AND ext_id LIKE 'desk:%'", u):
            if row["id"] not in keep_ids:
                db.run("DELETE FROM ext_playlists WHERE id = ?", row["id"])
    ytmusic.save_auth(u, "spotify_bridge", {"name": acc_name, "last_sync": time.time(), "playlists": len(saved)})
    try:
        A.pres_put({"type": "libreria", "playlists": True})
    except Exception:
        pass
    return jsonify(ok=True, account=acc_name, synced=len(saved), playlists=saved)


def _bridge_items(tracks):
    if not isinstance(tracks, list) or len(tracks) > MAX_BRIDGE_TRACKS:
        raise ValueError("Elenco dei brani Spotify non valido o troppo lungo.")
    items = []
    for tr in tracks:
        if not isinstance(tr, dict) or not isinstance(tr.get("title"), str) or not tr["title"].strip():
            raise ValueError("Spotify ha restituito un brano senza titolo.")
        duration = tr.get("duration")
        if type(duration) is not int or not 0 <= duration < 100000:
            duration = 0
        items.append(_norm_item(tr["title"], tr.get("artist"), tr.get("album"), duration, tr.get("uri"),
                                cover=str(tr.get("cover") or "")[:400], streams=tr.get("spotifyStreams")))
    return items


@bp.post("/api/ext/playlists/<eid>/sync-desktop")
def api_bridge_playlist_sync(eid):
    """Il ponte aggiorna solo una playlist già collegata all'utente, anche se ora è vuota."""
    pl = request.get_json(silent=True)
    if not isinstance(pl, dict) or not isinstance(pl.get("id"), str) or not SP_PLAYLIST_ID.fullmatch(pl["id"]):
        return jsonify(error="Identificativo playlist Spotify non valido."), 400
    u, ext_id = _user(), "desk:" + pl["id"]
    try:
        items = _bridge_items(pl.get("tracks"))
    except ValueError as e:
        return jsonify(error=str(e)), 400
    c = db.conn()
    c.execute("BEGIN IMMEDIATE")
    try:
        cur = db.one("SELECT * FROM ext_playlists WHERE id = ? AND user = ? AND svc = 'spotify' AND ext_id = ?", eid, u, ext_id)
        if not cur:
            c.execute("ROLLBACK")
            return jsonify(error="Playlist Spotify non trovata o diversa da quella richiesta."), 404
        merged, added, removed = _mirror_items(json.loads(cur["items"] or "[]"), items)
        name = str(pl.get("name") or cur["name"]).strip()[:200] or cur["name"]
        desc = str(pl.get("desc", cur["desc"]) or "")[:300]
        cover = str(pl.get("cover", cur["cover"]) or "")[:400]
        db.run("UPDATE ext_playlists SET name = ?, desc = ?, cover = ?, items = ?, last_sync = ?, error = NULL WHERE id = ?",
               name, desc, cover, json.dumps(merged), time.time(), eid)
        c.execute("COMMIT")
    except Exception:
        c.execute("ROLLBACK")
        raise
    try:
        A.pres_put({"type": "libreria", "playlists": True})
    except Exception:
        pass
    return jsonify(ok=True, id=eid, total=len(merged), added=added, removed=removed)


@bp.delete("/api/spotify/bridge")
def api_bridge_del():
    ytmusic.del_auth(_user(), "spotify_bridge")
    return jsonify(ok=True, collegato=False)


# ================= OAuth PKCE Spotify (legacy/opzionale se SPOTIFY_CLIENT_ID è in .env) =================
def _sp_token(user):
    auth = ytmusic.load_auth(user, "spotify")
    if not auth:
        return None
    if auth.get("exp", 0) > time.time() + 60:
        return auth["access_token"]
    cid = sp_client_id()
    if not cid or not auth.get("refresh_token"):
        return None
    r = A.http.post("https://accounts.spotify.com/api/token", data={
        "grant_type": "refresh_token", "refresh_token": auth["refresh_token"], "client_id": cid
    }, timeout=12)
    if not r.ok:
        return None
    j = r.json()
    auth["access_token"] = j["access_token"]
    if j.get("refresh_token"):
        auth["refresh_token"] = j["refresh_token"]
    auth["exp"] = time.time() + int(j.get("expires_in") or 3600)
    ytmusic.save_auth(user, "spotify", auth)
    return auth["access_token"]


def _sp_get(user, path, params=None):
    tok = _sp_token(user)
    if not tok:
        raise RuntimeError("Sessione Spotify scaduta o non collegata")
    url = path if path.startswith("https://") else "https://api.spotify.com/v1" + path
    r = A.http.get(url, params=params, headers={"Authorization": "Bearer " + tok}, timeout=15)
    if not r.ok:
        raise RuntimeError(f"Spotify API ha risposto {r.status_code}")
    return r.json()


def _sp_fetch_oauth_tracks(user, target):
    items = []
    url = "/me/tracks?limit=50" if target == "liked" else f"/playlists/{target}/tracks?limit=100"
    while url and len(items) < 2000:
        j = _sp_get(user, url)
        for row in j.get("items") or []:
            tr = row.get("track") or {}
            if not tr or not tr.get("name"):
                continue
            arts = ", ".join(a.get("name", "") for a in (tr.get("artists") or []) if a.get("name"))
            alb = (tr.get("album") or {}).get("name") or ""
            imgs = (tr.get("album") or {}).get("images") or []
            items.append(_norm_item(tr["name"], arts, alb, round((tr.get("duration_ms") or 0) / 1000),
                                    tr.get("uri") or "", cover=imgs[0]["url"] if imgs else "",
                                    streams=tr.get("playcount", tr.get("playCount"))))
        url = j.get("next")
    return items


@bp.get("/api/spotify/oauth/info")
def api_oauth_info():
    cid = sp_client_id()
    auth = ytmusic.load_auth(_user(), "spotify")
    return jsonify(available=bool(cid), client_id=cid or None, collegato=bool(auth),
                   name=(auth or {}).get("name", ""), can_config=bool(g.who.get("admin")),
                   from_env=bool((os.environ.get("SPOTIFY_CLIENT_ID") or "").strip()))


@bp.put("/api/spotify/oauth/config")
def api_oauth_config():
    if not g.who.get("admin"):
        return jsonify(error="Solo l'amministratore può impostare il Client ID Spotify"), 403
    j = request.get_json(silent=True) or {}
    cid = (j.get("client_id") or "").strip()
    if cid and not re.match(r"^[A-Za-z0-9]{20,64}$", cid):
        return jsonify(error="Client ID Spotify non valido (di solito 32 caratteri esadecimali)"), 400
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('spotify_client_id', ?)", cid)
    return jsonify(ok=True, available=bool(sp_client_id()), client_id=sp_client_id() or None)


@bp.post("/api/spotify/oauth/token")
def api_oauth_token():
    cid = sp_client_id()
    if not cid:
        return jsonify(error="SPOTIFY_CLIENT_ID non configurato nel .env del server"), 400
    j = request.get_json(silent=True) or {}
    r = A.http.post("https://accounts.spotify.com/api/token", data={
        "grant_type": "authorization_code",
        "code": j.get("code") or "",
        "redirect_uri": j.get("redirect_uri") or "",
        "client_id": cid,
        "code_verifier": j.get("verifier") or "",
    }, timeout=15)
    if not r.ok:
        return jsonify(error=f"Scambio codice Spotify fallito ({r.status_code})"), 400
    tok = r.json()
    me = A.http.get("https://api.spotify.com/v1/me", headers={"Authorization": "Bearer " + tok["access_token"]}, timeout=10).json()
    ytmusic.save_auth(_user(), "spotify", {
        "access_token": tok["access_token"], "refresh_token": tok.get("refresh_token", ""),
        "exp": time.time() + int(tok.get("expires_in") or 3600), "name": me.get("display_name") or me.get("id") or "Spotify"
    })
    return jsonify(ok=True, collegato=True, name=me.get("display_name") or me.get("id") or "Spotify")


@bp.delete("/api/spotify/oauth")
def api_oauth_del():
    ytmusic.del_auth(_user(), "spotify")
    return jsonify(ok=True, collegato=False)


@bp.get("/api/spotify/oauth/libreria")
def api_oauth_lib():
    try:
        j = _sp_get(_user(), "/me/playlists", {"limit": 50})
        pls = [{"id": "liked", "name": "Brani che ti piacciono", "count": None, "cover": ""}]
        for p in j.get("items") or []:
            imgs = p.get("images") or []
            pls.append({"id": p["id"], "name": p["name"], "count": (p.get("tracks") or {}).get("total", 0),
                        "cover": imgs[0]["url"] if imgs else ""})
        return jsonify(playlists=pls)
    except Exception as e:
        return jsonify(error=str(e)), 502


@bp.post("/api/spotify/oauth/sync")
def api_oauth_sync():
    j = request.get_json(silent=True) or {}
    pid = (j.get("id") or "").strip()
    name = (j.get("name") or ("Brani che ti piacciono (Spotify)" if pid == "liked" else "Playlist Spotify")).strip()
    mode = j.get("mode") if j.get("mode") in ("stream", "download") else "stream"
    if not pid:
        return jsonify(error="ID playlist mancante"), 400
    try:
        items = _sp_fetch_oauth_tracks(_user(), pid)
        eid, tot, added = _upsert_ext(_user(), "spotify", "oauth:" + pid, name, items,
                                      cover=j.get("cover") or "", mode=mode, auto_sync=1, replace=True)
        queued = _queue_missing(eid, _user()) if mode == "download" and (g.who["admin"] or g.who["perm"].get("download", True)) else 0
        return jsonify(ok=True, id=eid, name=name, total=tot, added=added, queued=queued)
    except Exception as e:
        return jsonify(error=str(e)), 502


# ================= Gestione unificata playlist esterne (Spotify + YouTube Music) =================
def _fed_index():
    """Indice leggero dei brani presenti sui server federati attivi (trabocco automatico quando mancano in locale)."""
    nodes = {r["id"]: (r["name"] or "Server", r["owner"] or "") for r in db.all_("SELECT id, name, owner FROM fed_nodes WHERE state = 'attivo'")}
    if not nodes:
        return {}
    idx = {}
    for r in db.all_("SELECT node, id, data FROM fed_catalog"):
        if r["node"] not in nodes:
            continue
        try:
            d = json.loads(r["data"] or "{}")
        except ValueError:
            continue
        k = importa.nt(f"{d.get('artist', '')} {d.get('title', '')}")
        if k and k not in idx:
            nname, nowner = nodes[r["node"]]
            idx[k] = {
                "id": f"rete:{r['node']}:{r['id']}",
                "coverArt": f"rete|{r['node']}|{r['id']}" if d.get("cover") else "",
                "duration": int(d.get("duration") or 0),
                "fed": {"id": r["id"], "r": r["node"], "node": nname, "owner": nowner, "via": [], "off": False},
            }
    return idx


def _resolve_ext_items(items):
    """Confronta i brani della playlist esterna con Navidrome (locale), federazione (trabocco) e ytm_matches (streaming)."""
    lib = None
    try:
        lib = importa.lib()
    except Exception:
        pass
    fed_idx = {}
    try:
        fed_idx = _fed_index()
    except Exception:
        pass
    out = []
    in_lib = 0
    for it in items:
        row = dict(it)
        row["downloadKey"] = _item_key(row)
        artists = [a.strip() for a in (row.get("artist") or "").split(",") if a.strip()]
        nav_id = lib.match({"title": row.get("title"), "artists": artists, "duration": row.get("duration")}) if lib else None
        if nav_id:
            row["navId"] = nav_id
            in_lib += 1
        else:
            k = importa.nt(f"{row.get('artist', '')} {row.get('title', '')}")
            fhit = fed_idx.get(k) if k else None
            if fhit:
                row["id"] = fhit["id"]
                row["fed"] = fhit["fed"]
                if fhit["coverArt"]:
                    row["coverArt"] = fhit["coverArt"]
                if not row.get("duration") and fhit["duration"]:
                    row["duration"] = fhit["duration"]
            if not (row.get("ytm") or {}).get("vid"):
                hit = db.one("SELECT vid, duration FROM ytm_matches WHERE k = ?", k) if k else None
                if hit:
                    row["ytm"] = {"vid": hit["vid"]}
                    if not fhit:
                        row["id"] = "ytm:" + hit["vid"]
                        row["coverArt"] = "ytm|" + hit["vid"]
                    if not row.get("duration") and hit["duration"]:
                        row["duration"] = hit["duration"]
        out.append(row)
    return out, in_lib


def _annotate_spotify_history(user, items):
    """Conta gli ascolti Spotify importati dall'utente, tenendoli distinti dagli stream del catalogo."""
    by_uri, legacy = {}, {}
    rows = db.all_("""SELECT json_extract(data, '$.uri') AS uri, json_extract(data, '$.title') AS title,
                             json_extract(data, '$.artist') AS artist, count(*) AS total
                      FROM history WHERE user = ? AND json_extract(data, '$.source') = 'spotify'
                      GROUP BY uri, title, artist""", user)
    for r in rows:
        dest, key = (by_uri, r["uri"]) if r["uri"] else (legacy, importa.nt(f"{r['artist'] or ''} {r['title'] or ''}"))
        dest[key] = dest.get(key, 0) + r["total"]
    for t in items:
        artist = (t.get("artist") or "").split(",", 1)[0].strip()
        key = importa.nt(f"{artist} {t.get('title') or ''}")
        count = by_uri.get(t.get("uri"), 0) + legacy.get(key, 0)
        if count:
            t["spotifyListens"] = count


def _queue_missing(eid, user, track_key=None):
    row = db.one("SELECT name, items FROM ext_playlists WHERE id = ? AND user = ?", eid, user)
    if not row:
        return None
    items = json.loads(row["items"] or "[]")
    if track_key is not None:
        items = [it for it in items if _item_key(it) == track_key][:1]
        if not items:
            return None
    resolved, _ = _resolve_ext_items(items)
    folder = (row["name"] or "Spotify")[:60]
    bulk_tracks = []
    for t in resolved:
        if t.get("navId"):
            continue
        artists = [a.strip() for a in str(t.get("artist") or "").split(",") if a.strip()]
        ct = A.clean_track({
            "title": t.get("title") or "", "artists": artists, "album": t.get("album") or "",
            "duration": t.get("duration"), "cover": t.get("coverUrl") or "", "spotify": t.get("uri") or "",
            "ytm_vid": (t.get("ytm") or {}).get("vid"),
        })
        if ct:
            bulk_tracks.append(ct)
    if not bulk_tracks:
        return 0
    return A.accoda(bulk_tracks, "m4a", folder, row["name"][:120] or "Spotify", user)["added"]


def sync_one(row):
    svc, ext_id, user = row["svc"], row["ext_id"], row["user"]
    try:
        if svc == "ytm":
            col = ytmusic.browse_collection(ext_id, user=user)
            if not col["tracks"]:
                raise RuntimeError("YouTube Music non ha restituito brani per questa playlist.")
            _upsert_ext(user, "ytm", ext_id, col["title"], col["tracks"], desc=col["sub"], cover=col["coverUrl"], replace=True)
        elif svc == "spotify" and ext_id.startswith(("playlist:", "album:")):
            kind, sp_id = ext_id.split(":", 1)
            info = fetch_spotify_public(kind, sp_id)
            _upsert_ext(user, "spotify", ext_id, info["name"], info["items"], desc=info["desc"], cover=info["cover"], replace=True)
        elif svc == "spotify" and ext_id.startswith("oauth:"):
            target = ext_id.split(":", 1)[1]
            items = _sp_fetch_oauth_tracks(user, target)
            _upsert_ext(user, "spotify", ext_id, row["name"], items, desc=row["desc"] or "", cover=row["cover"] or "", replace=True)
        else:
            return False, "Usa la sorgente originale per aggiornare questa playlist."
        return True, None
    except Exception as e:
        db.run("UPDATE ext_playlists SET error = ? WHERE id = ?", str(e)[:300], row["id"])
        return False, str(e)


def _bg_sync():
    while True:
        time.sleep(3600)
        try:
            due = db.all_("SELECT * FROM ext_playlists WHERE auto_sync = 1 AND coalesce(last_sync, 0) < ?", time.time() - SYNC_EVERY)
            for row in due:
                sync_one(row)
                time.sleep(2)
        except Exception as e:
            diagnosi.avviso("spotify", "Giro sync playlist esterne", str(e))


@bp.get("/api/ext/playlists")
def api_ext_list():
    rows = db.all_("SELECT id, svc, ext_id, name, desc, cover, mode, auto_sync, items, last_sync, error FROM ext_playlists WHERE user = ? ORDER BY created DESC", _user())
    lib = None
    try:
        lib = importa.lib()
    except Exception:
        pass
    out = []
    for r in rows:
        its = json.loads(r["items"] or "[]")
        in_lib = sum(1 for it in its if lib and lib.match({"title": it.get("title"), "artists": [it.get("artist") or ""], "duration": it.get("duration")}))
        out.append({
            "id": r["id"], "svc": r["svc"], "ext_id": r["ext_id"], "name": r["name"], "desc": r["desc"] or "",
            "cover": r["cover"] or "", "mode": r["mode"], "auto_sync": bool(r["auto_sync"]),
            "total": len(its), "in_lib": in_lib, "last_sync": r["last_sync"], "error": r["error"] or ""
        })
    return jsonify(playlists=out)


@bp.get("/api/ext/playlists/<eid>")
def api_ext_get(eid):
    r = db.one("SELECT * FROM ext_playlists WHERE id = ? AND user = ?", eid, _user())
    if not r:
        return jsonify(error="Playlist non trovata"), 404
    items, in_lib = _resolve_ext_items(json.loads(r["items"] or "[]"))
    if r["svc"] == "spotify" and items:
        _annotate_spotify_history(r["user"], items)
    return jsonify(id=r["id"], svc=r["svc"], ext_id=r["ext_id"], name=r["name"], desc=r["desc"] or "",
                   cover=r["cover"] or "", mode=r["mode"], auto_sync=bool(r["auto_sync"]),
                   last_sync=r["last_sync"], error=r["error"] or "", total=len(items), in_lib=in_lib, tracks=items)


@bp.post("/api/ext/playlists/<eid>/sync")
def api_ext_sync(eid):
    r = db.one("SELECT * FROM ext_playlists WHERE id = ? AND user = ?", eid, _user())
    if not r:
        return jsonify(error="Playlist non trovata"), 404
    ok, err = sync_one(r)
    if not ok:
        return jsonify(error=err), 502
    return api_ext_get(eid)


@bp.post("/api/ext/playlists/<eid>/scarica")
def api_ext_scarica(eid):
    if not (g.who["admin"] or g.who["perm"].get("download", True)):
        return jsonify(error="I download non sono abilitati per il tuo utente."), 403
    j = request.get_json(silent=True) if request.get_data() else {}
    track_key = j.get("track_key") if isinstance(j, dict) else None
    if not isinstance(j, dict) or ("track_key" in j and (not isinstance(track_key, str) or not track_key)):
        return jsonify(error="Brano non valido."), 400
    n = _queue_missing(eid, _user(), track_key)
    if n is None:
        return jsonify(error="Playlist o brano non trovato."), 404
    return jsonify(ok=True, queued=n)


@bp.delete("/api/ext/playlists/<eid>")
def api_ext_del(eid):
    db.run("DELETE FROM ext_playlists WHERE id = ? AND user = ?", eid, _user())
    return jsonify(ok=True)


def init(app, core):
    global A
    A = core
    app.register_blueprint(bp)
    threading.Thread(target=_bg_sync, daemon=True).start()
