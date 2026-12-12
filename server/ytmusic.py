"""
Armony - catalogo aperto YouTube Music, streaming audio con cache LRU e account YTM per utente (capacità "ytm").

  GET  /api/ytm/cerca           ?q=…&filtro=songs|albums|artists|playlists: ricerca catalogo YouTube Music
  GET  /api/ytm/home            scaffali di scoperta YouTube Music (cache 30 min)
  GET  /api/ytm/album/<id>      tracce di un album YouTube Music (browseId)
  GET  /api/ytm/playlist/<id>   tracce di una playlist YouTube / YouTube Music
  GET  /api/ytm/artista/<id>    pagina artista YouTube Music (brani popolari e album)
  GET  /api/ytm/stream          ?vid=<id>&q=…: stream audio HTTP Range (cache LRU su disco, compatibile Live/DLNA/Jam)
  GET  /api/ytm/cover           ?id=<vid>&u=<url>: proxy copertina same-origin con cache su disco (zero SSRF)
  POST /api/ytm/resolve         {title, artist, album?, duration?}: abbina un brano esterno al miglior video YouTube Music
  POST /api/ytm/match           {k, vid, title?, artist?, duration?}: ricorda la scelta manuale ("Versione sbagliata?")
  POST /api/ytm/salva           {vid, title, artist, album?, duration?}: promuove lo stream YTM in libreria Navidrome
  GET/POST/DELETE /api/ytm/account          collega/verifica/scollega cookie music.youtube.com (cifrati per utente)
  GET  /api/ytm/account/libreria            Mi piace e playlist dell'account YouTube Music collegato
  POST /api/ytm/account/sync                importa playlist/like da YTM o sincronizza additivamente verso YTM
  POST /api/ytm/seguite                     segue una playlist YouTube/YTM da URL (salvata in ext_playlists)
"""
import hashlib
import json
import mimetypes
import os
import re
import subprocess
import tempfile
import threading
import time
import urllib.parse

from cryptography.fernet import Fernet, InvalidToken
from flask import Blueprint, Response, g, jsonify, request, send_file
import yt_dlp

import db
import diagnosi
import importa

bp = Blueprint("ytmusic", __name__)
A = None

VID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
ID_RE = re.compile(r"^[A-Za-z0-9_-]{2,80}$")
COVER_HOSTS = ("i.ytimg.com", "img.youtube.com", "lh3.googleusercontent.com", "yt3.ggpht.com", "yt3.googleusercontent.com")
YTM_ORIGIN = "https://music.youtube.com"
YTM_CTX = {"client": {"clientName": "WEB_REMIX", "clientVersion": "1.20250115.01.00", "hl": "it", "gl": "IT"}}

CACHE_DIR = os.path.join(os.path.dirname(db.PATH), "ytcache")
COVER_DIR = os.path.join(CACHE_DIR, "covers")
CACHE_MB = int(os.environ.get("ARMONY_YTCACHE_MB", "2048"))

_fernet_lock = threading.Lock()
_fernet_inst = None
_vid_locks = {}
_vid_locks_g = threading.Lock()
_mem_cache = {}
_mem_lock = threading.Lock()


def _user():
    return g.who.get("user") or "admin"


# ================= cifratura credenziali esterne per utente (Fernet su chiave locale) =================
def fernet():
    global _fernet_inst
    if _fernet_inst is not None:
        return _fernet_inst
    with _fernet_lock:
        if _fernet_inst is not None:
            return _fernet_inst
        row = db.one("SELECT value FROM settings WHERE key = 'conn_key'")
        if row:
            key = row["value"].encode()
        else:
            key = Fernet.generate_key()
            db.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('conn_key', ?)", key.decode())
            row = db.one("SELECT value FROM settings WHERE key = 'conn_key'")
            key = row["value"].encode()
        _fernet_inst = Fernet(key)
        return _fernet_inst


def save_auth(user, svc, obj):
    tok = fernet().encrypt(json.dumps(obj).encode()).decode()
    db.run("INSERT OR REPLACE INTO conn_auth (user, svc, data, updated) VALUES (?, ?, ?, ?)",
           user, svc, tok, time.time())


def load_auth(user, svc):
    if not user:
        return None
    row = db.one("SELECT data FROM conn_auth WHERE user = ? AND svc = ?", user, svc)
    if not row:
        return None
    try:
        return json.loads(fernet().decrypt(row["data"].encode()).decode())
    except (InvalidToken, ValueError):
        return None


def del_auth(user, svc):
    db.run("DELETE FROM conn_auth WHERE user = ? AND svc = ?", user, svc)


# ================= parser cookie browser / "Copia come cURL" (stile ShadeTube YtmHistory) =================
def parse_cookies(raw):
    text = str(raw or "").strip()
    if not text:
        return {}
    # Estrae da comando cURL (-H 'cookie: ...' o -b '...') o intestazione HTTP
    m = re.search(r"(?:-H\s+['\"]cookie:\s*|-b\s+['\"]|^cookie:\s*)([^'\"\r\n]+)", text, re.I | re.M)
    if m:
        text = m.group(1).strip()
    jar = {}
    for part in text.split(";"):
        if "=" not in part:
            continue
        k, v = part.split("=", 1)
        k, v = k.strip(), v.strip()
        if k and v and not re.search(r"\s", k):
            jar[k] = v
    return jar


def sapisid_header(jar):
    sap = jar.get("SAPISID") or jar.get("__Secure-3PAPISID") or jar.get("__Secure-1PAPISID")
    if not sap:
        return None
    ts = str(int(time.time()))
    h = hashlib.sha1(f"{ts} {sap} {YTM_ORIGIN}".encode()).hexdigest()
    return f"SAPISIDHASH {ts}_{h}"


def cookies_netscape(jar):
    lines = ["# Netscape HTTP Cookie File"]
    for k, v in jar.items():
        lines.append(f".youtube.com\tTRUE\t/\tTRUE\t0\t{k}\t{v}")
    return "\n".join(lines) + "\n"


# ================= client InnerTube YouTube Music =================
def innertube(endpoint, payload, user=None, timeout=12):
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Origin": YTM_ORIGIN,
        "Referer": YTM_ORIGIN + "/",
        "Content-Type": "application/json",
        "Accept-Language": "it-IT,it;q=0.9,en;q=0.7",
        "X-YouTube-Client-Name": "67",
        "X-YouTube-Client-Version": YTM_CTX["client"]["clientVersion"],
    }
    auth = load_auth(user, "ytm") if user else None
    if auth and auth.get("cookies"):
        jar = auth["cookies"]
        headers["Cookie"] = "; ".join(f"{k}={v}" for k, v in jar.items())
        sh = sapisid_header(jar)
        if sh:
            headers["Authorization"] = sh
            headers["X-Origin"] = YTM_ORIGIN
    body = {"context": YTM_CTX, **payload}
    r = A.http.post(f"{YTM_ORIGIN}/youtubei/v1/{endpoint}?prettyPrint=false", json=body, headers=headers, timeout=timeout)
    if not r.ok:
        raise RuntimeError(f"YouTube Music ha risposto {r.status_code}")
    return r.json()


def _txt(obj):
    if not obj:
        return ""
    if isinstance(obj, str):
        return obj
    if "simpleText" in obj:
        return obj["simpleText"]
    return "".join(x.get("text", "") for x in (obj.get("runs") or []))


def _dur(s):
    m = re.match(r"^(?:(\d+):)?(\d+):(\d{2})$", str(s or "").strip())
    if not m:
        return 0
    return int(m.group(1) or 0) * 3600 + int(m.group(2)) * 60 + int(m.group(3))


def _thumb(obj):
    ts = obj if isinstance(obj, list) else (obj or {}).get("thumbnails") or (obj or {}).get("musicThumbnailRenderer", {}).get("thumbnail", {}).get("thumbnails") or []
    return ts[-1].get("url", "") if ts else ""


def _walk(node, key):
    if isinstance(node, dict):
        if key in node:
            yield node[key]
        for v in node.values():
            yield from _walk(v, key)
    elif isinstance(node, list):
        for v in node:
            yield from _walk(v, key)


def _parse_item(it, lib=None):
    """Estrae una traccia / album / artista / playlist da un musicResponsiveListItemRenderer."""
    cols = it.get("flexColumns") or []
    t0 = _txt(cols[0].get("musicResponsiveListItemFlexColumnRenderer", {}).get("text")) if cols else ""
    r1 = (cols[1].get("musicResponsiveListItemFlexColumnRenderer", {}).get("text", {}).get("runs") or []) if len(cols) > 1 else []
    parts = [x.get("text", "").strip() for x in r1 if x.get("text", "").strip() and x.get("text", "").strip() not in ("•", "·", ",")]
    nav = it.get("navigationEndpoint") or (cols[0].get("musicResponsiveListItemFlexColumnRenderer", {}).get("text", {}).get("runs") or [{}])[0].get("navigationEndpoint") or {}
    vid = (it.get("playlistItemData") or {}).get("videoId") or (nav.get("watchEndpoint") or {}).get("videoId")
    if not vid:
        for w in _walk(it.get("overlay") or {}, "watchEndpoint"):
            if w.get("videoId"):
                vid = w["videoId"]
                break
    browse = (nav.get("browseEndpoint") or {}).get("browseId") or ""
    page_type = ((nav.get("browseEndpoint") or {}).get("browseEndpointContextSupportedConfigs") or {}).get("browseEndpointContextMusicConfig", {}).get("pageType", "")
    th = _thumb(it.get("thumbnail"))

    if vid and VID_RE.match(vid):
        dur = 0
        for p in reversed(parts):
            d = _dur(p)
            if d:
                dur = d
                break
        if not dur:
            for fc in it.get("fixedColumns") or []:
                d = _dur(_txt(fc.get("musicResponsiveListItemFixedColumnRenderer", {}).get("text")))
                if d:
                    dur = d
                    break
        meta_parts = [p for p in parts if not _dur(p) and p.lower() not in ("brano", "song", "video", "singolo", "single") and not re.search(r"riproduzioni|visualizzazioni|views|ascolti|plays", p, re.I)]
        artist = meta_parts[0] if meta_parts else ""
        album = meta_parts[1] if len(meta_parts) > 1 else ""
        in_lib = lib.match({"title": t0, "artists": [artist], "duration": dur}) if lib and t0 else None
        return "song", {
            "id": "ytm:" + vid, "ytm": {"vid": vid}, "title": t0, "artist": artist, "album": album,
            "duration": dur, "coverArt": "ytm|" + vid, "coverUrl": th, "inLib": in_lib or None,
        }
    if browse:
        if "ARTIST" in page_type or browse.startswith("UC"):
            return "artist", {"id": browse, "name": t0, "sub": " · ".join(parts[:2]), "coverUrl": th}
        if "ALBUM" in page_type or browse.startswith("MPRE"):
            return "album", {"id": browse, "title": t0, "artist": " · ".join(parts[:2]), "coverUrl": th}
        if "PLAYLIST" in page_type or browse.startswith("VL"):
            return "playlist", {"id": browse[2:] if browse.startswith("VL") else browse, "title": t0, "sub": " · ".join(parts[:2]), "coverUrl": th}
    return None, None


def _parse_two_row(it):
    title = _txt(it.get("title"))
    sub = _txt(it.get("subtitle"))
    nav = it.get("navigationEndpoint") or {}
    th = _thumb(it.get("thumbnailRenderer"))
    vid = (nav.get("watchEndpoint") or {}).get("videoId")
    browse = (nav.get("browseEndpoint") or {}).get("browseId") or ""
    pt = ((nav.get("browseEndpoint") or {}).get("browseEndpointContextSupportedConfigs") or {}).get("browseEndpointContextMusicConfig", {}).get("pageType", "")
    if vid and VID_RE.match(vid):
        return "song", {"id": "ytm:" + vid, "ytm": {"vid": vid}, "title": title, "artist": sub, "album": "", "duration": 0, "coverArt": "ytm|" + vid, "coverUrl": th}
    if browse:
        if "ARTIST" in pt or browse.startswith("UC"):
            return "artist", {"id": browse, "name": title, "sub": sub, "coverUrl": th}
        if "ALBUM" in pt or browse.startswith("MPRE"):
            return "album", {"id": browse, "title": title, "artist": sub, "coverUrl": th}
        if "PLAYLIST" in pt or browse.startswith("VL"):
            return "playlist", {"id": browse[2:] if browse.startswith("VL") else browse, "title": title, "sub": sub, "coverUrl": th}
    return None, None


def _cached(key, ttl, fn):
    now = time.time()
    with _mem_lock:
        hit = _mem_cache.get(key)
        if hit and now - hit[0] < ttl:
            return hit[1]
    val = fn()
    with _mem_lock:
        _mem_cache[key] = (now, val)
        if len(_mem_cache) > 120:
            oldest = min(_mem_cache, key=lambda k: _mem_cache[k][0])
            _mem_cache.pop(oldest, None)
    return val


# ================= ricerca e sfoglia catalogo aperto =================
SEARCH_PARAMS = {
    "songs": "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D",
    "albums": "EgWKAQIYAWoKEAkQBRAKEAMQBA%3D%3D",
    "artists": "EgWKAQIgAWoKEAkQBRAKEAMQBA%3D%3D",
    "playlists": "Eg-KAQwIABAAGAAgACgBMABqChAEEAMQCRAFEAo%3D",
}


def search_ytm(q, filtro="", user=None, limit=20):
    payload = {"query": q}
    if filtro in SEARCH_PARAMS:
        payload["params"] = urllib.parse.unquote(SEARCH_PARAMS[filtro])
    data = innertube("search", payload, user=user)
    lib = None
    try:
        lib = importa.lib()
    except Exception:
        pass
    out = {"songs": [], "albums": [], "artists": [], "playlists": []}
    seen = set()
    for it in _walk(data, "musicResponsiveListItemRenderer"):
        kind, obj = _parse_item(it, lib)
        if not kind or not obj:
            continue
        k = (kind, obj["id"])
        if k in seen:
            continue
        seen.add(k)
        bucket = out[kind + "s"]
        if len(bucket) < limit:
            bucket.append(obj)
    return out


def browse_collection(browse_id, user=None):
    if browse_id.startswith(("PL", "OLAK", "RDCLAK", "LM")) and not browse_id.startswith("VL"):
        browse_id = "VL" + browse_id
    data = innertube("browse", {"browseId": browse_id}, user=user)
    lib = None
    try:
        lib = importa.lib()
    except Exception:
        pass
    title, sub, cover = "", "", ""
    for h in _walk(data, "musicResponsiveHeaderRenderer"):
        title = _txt(h.get("title")) or title
        sub = _txt(h.get("subtitle")) or _txt(h.get("straplineTextOne")) or sub
        cover = _thumb(h.get("thumbnail")) or cover
    for h in _walk(data, "musicDetailHeaderRenderer"):
        title = _txt(h.get("title")) or title
        sub = _txt(h.get("subtitle")) or sub
        cover = _thumb(h.get("thumbnail")) or cover
    tracks, seen = [], set()
    for it in _walk(data, "musicResponsiveListItemRenderer"):
        kind, obj = _parse_item(it, lib)
        if kind == "song" and obj and obj["id"] not in seen:
            if not obj["album"] and browse_id.startswith("MPRE") and title:
                obj["album"] = title
            if not obj["artist"] and sub:
                obj["artist"] = sub.split("•")[0].strip()
            seen.add(obj["id"])
            tracks.append(obj)
    return {"id": browse_id, "title": title or "YouTube Music", "sub": sub, "coverUrl": cover, "tracks": tracks}


def browse_artist(browse_id, user=None):
    data = innertube("browse", {"browseId": browse_id}, user=user)
    lib = None
    try:
        lib = importa.lib()
    except Exception:
        pass
    name, desc, cover = "", "", ""
    for h in _walk(data, "musicImmersiveHeaderRenderer"):
        name = _txt(h.get("title")) or name
        desc = _txt(h.get("description")) or desc
        cover = _thumb(h.get("thumbnail")) or cover
    for h in _walk(data, "musicVisualHeaderRenderer"):
        name = _txt(h.get("title")) or name
        cover = _thumb(h.get("foregroundThumbnail")) or _thumb(h.get("thumbnail")) or cover
    songs, albums, seen = [], [], set()
    for it in _walk(data, "musicResponsiveListItemRenderer"):
        kind, obj = _parse_item(it, lib)
        if kind == "song" and obj and obj["id"] not in seen:
            seen.add(obj["id"])
            songs.append(obj)
    for it in _walk(data, "musicTwoRowItemRenderer"):
        kind, obj = _parse_two_row(it)
        if kind == "album" and obj and obj["id"] not in seen:
            seen.add(obj["id"])
            albums.append(obj)
    return {"id": browse_id, "name": name, "desc": desc, "coverUrl": cover, "songs": songs[:20], "albums": albums[:30]}


def resolve_track(title, artist="", album="", duration=0, user=None):
    """Trova il miglior video YouTube Music per un brano (con cache persistente in ytm_matches)."""
    k = importa.nt(f"{artist} {title}")
    if not k:
        return None
    hit = db.one("SELECT vid, title, artist, album, duration FROM ytm_matches WHERE k = ?", k)
    if hit and VID_RE.match(hit["vid"]):
        return {"id": "ytm:" + hit["vid"], "ytm": {"vid": hit["vid"]}, "title": hit["title"] or title,
                "artist": hit["artist"] or artist, "album": hit["album"] or album,
                "duration": hit["duration"] or duration, "coverArt": "ytm|" + hit["vid"]}
    q = f"{artist} {title}".strip()
    res = search_ytm(q, "songs", user=user, limit=6)
    cands = res.get("songs") or []
    if not cands:
        res = search_ytm(q, "", user=user, limit=6)
        cands = res.get("songs") or []
    if not cands:
        return None
    want_t, want_a = importa.nt(title), importa.nt(artist)
    def score(c):
        sc = 0
        ct, ca = importa.nt(c.get("title")), importa.nt(c.get("artist"))
        if want_t and (want_t == ct or want_t in ct):
            sc += 5
        if want_a and (want_a == ca or want_a in ca):
            sc += 4
        if duration and c.get("duration"):
            diff = abs(int(c["duration"]) - int(duration))
            sc += 3 if diff <= 4 else (1 if diff <= 12 else -3)
        if any(w in (c.get("title") or "").lower() for w in ("live", "cover", "karaoke", "slowed", "sped up")) and not any(w in title.lower() for w in ("live", "cover", "slowed", "remix")):
            sc -= 4
        return sc
    best = max(cands, key=score)
    vid = best["ytm"]["vid"]
    db.run("INSERT OR REPLACE INTO ytm_matches (k, vid, title, artist, album, duration, updated) VALUES (?, ?, ?, ?, ?, ?, ?)",
           k, vid, best["title"], best["artist"], best.get("album") or album, best.get("duration") or duration, time.time())
    return best


# ================= streaming audio diretto + cache disco LRU =================
def _vid_lock(vid):
    with _vid_locks_g:
        lk = _vid_locks.get(vid)
        if lk is None:
            lk = _vid_locks[vid] = threading.Lock()
        return lk


def _cached_audio(vid):
    os.makedirs(CACHE_DIR, exist_ok=True)
    for ext in ("m4a", "webm", "opus", "ogg", "mp3"):
        p = os.path.join(CACHE_DIR, f"{vid}.{ext}")
        if os.path.isfile(p) and os.path.getsize(p) > 4096:
            try:
                os.utime(p, None)
            except OSError:
                pass
            return p
    return None


def _prune_cache():
    if CACHE_MB <= 0 or not os.path.isdir(CACHE_DIR):
        return
    files = []
    tot = 0
    for fn in os.listdir(CACHE_DIR):
        p = os.path.join(CACHE_DIR, fn)
        if not os.path.isfile(p):
            continue
        try:
            st = os.stat(p)
            files.append((st.st_atime, st.st_size, p))
            tot += st.st_size
        except OSError:
            pass
    limit = CACHE_MB * 1024 * 1024
    if tot <= limit:
        return
    files.sort()
    for _, sz, p in files:
        if tot <= limit * 0.85:
            break
        try:
            os.remove(p)
            tot -= sz
        except OSError:
            pass


_STREAM_URL_CACHE = {}  # vid -> (url, headers, mime, expires_at)
_BG_CACHING = set()
_BG_LOCK = threading.Lock()


def _bg_cache_audio(vid, user=None):
    """Scarica in background il file in CACHE_DIR così i riascolti e i cambi traccia sono istantanei."""
    with _BG_LOCK:
        if vid in _BG_CACHING or _cached_audio(vid):
            return
        _BG_CACHING.add(vid)
    def _run():
        try:
            ensure_audio(vid, user=user)
        except Exception:
            pass
        finally:
            with _BG_LOCK:
                _BG_CACHING.discard(vid)
    threading.Thread(target=_run, daemon=True).start()


def resolve_stream_url(vid, user=None):
    """Estrae solo l'URL audio diretto (download=False, ~1s) senza aspettare il download su disco."""
    if not VID_RE.match(vid):
        raise ValueError("Identificativo YouTube non valido")
    now = time.time()
    cached = _STREAM_URL_CACHE.get(vid)
    if cached and cached[3] > now:
        return cached[0], cached[1], cached[2]
    if A.yt["pausa"] > now:
        raise RuntimeError(A.YT_BLOCCO)
    tmp_cookie = None
    auth = load_auth(user, "ytm") if user else None
    if auth and auth.get("cookies"):
        fd, tmp_cookie = tempfile.mkstemp(prefix="ytm_", suffix=".txt")
        with os.fdopen(fd, "w") as f:
            f.write(cookies_netscape(auth["cookies"]))
        os.chmod(tmp_cookie, 0o600)
    try:
        opts = A.yt_opts(
            format="bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best",
            noplaylist=True,
            retries=1,
            socket_timeout=15,
            quiet=True,
            no_warnings=True,
        )
        if tmp_cookie:
            opts["cookiefile"] = tmp_cookie
        with yt_dlp.YoutubeDL(opts) as y:
            info = y.extract_info(f"https://music.youtube.com/watch?v={vid}", download=False)
        url = (info or {}).get("url") or ""
        if not url:
            raise RuntimeError("Flusso audio non disponibile")
        ext = str((info or {}).get("ext") or "m4a").lower()
        mime = "audio/mp4" if ext in ("m4a", "mp4") else "audio/webm" if ext in ("webm", "opus") else "audio/mpeg"
        hdrs = dict((info or {}).get("http_headers") or {})
        _STREAM_URL_CACHE[vid] = (url, hdrs, mime, now + 1200)
        return url, hdrs, mime
    except Exception as e:
        if A.yt_bloccato(e):
            A.yt["pausa"] = time.time() + 1800
        raise
    finally:
        if tmp_cookie:
            try:
                os.remove(tmp_cookie)
            except OSError:
                pass


def ensure_audio(vid, user=None):
    """Restituisce il percorso del file audio in cache per vid, scaricandolo via yt-dlp + pot se assente."""
    if not VID_RE.match(vid):
        raise ValueError("Identificativo YouTube non valido")
    hit = _cached_audio(vid)
    if hit:
        return hit
    with _vid_lock(vid):
        hit = _cached_audio(vid)
        if hit:
            return hit
        if A.yt["pausa"] > time.time():
            raise RuntimeError(A.YT_BLOCCO)
        os.makedirs(CACHE_DIR, exist_ok=True)
        # Se l'utente ha collegato cookie YTM propri, li usiamo in un file temporaneo (es. per qualità Max 256k Premium)
        tmp_cookie = None
        auth = load_auth(user, "ytm") if user else None
        if auth and auth.get("cookies"):
            fd, tmp_cookie = tempfile.mkstemp(prefix="ytm_", suffix=".txt")
            with os.fdopen(fd, "w") as f:
                f.write(cookies_netscape(auth["cookies"]))
            os.chmod(tmp_cookie, 0o600)
        try:
            part = os.path.join(CACHE_DIR, f".{vid}.%(ext)s")
            opts = A.yt_opts(
                format="bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best",
                outtmpl=part,
                noplaylist=True,
                retries=2,
                socket_timeout=20,
            )
            if tmp_cookie:
                opts["cookiefile"] = tmp_cookie
            with yt_dlp.YoutubeDL(opts) as y:
                info = y.extract_info(f"https://music.youtube.com/watch?v={vid}", download=True)
                fn = y.prepare_filename(info)
            ext = os.path.splitext(fn)[1].lstrip(".").lower() or "m4a"
            final = os.path.join(CACHE_DIR, f"{vid}.{ext}")
            os.replace(fn, final)
            threading.Thread(target=_prune_cache, daemon=True).start()
            return final
        except Exception as e:
            if A.yt_bloccato(e):
                A.yt["pausa"] = time.time() + 1800
            diagnosi.avviso("ytmusic", f"Stream YouTube fallito per {vid}", str(e), user=user)
            raise
        finally:
            if tmp_cookie:
                try:
                    os.remove(tmp_cookie)
                except OSError:
                    pass


def stream_casa(vid, user=None):
    """Restituisce un flusso MP3 per TV DLNA / Chromecast / Snapcast (server/casa.py)."""
    path = ensure_audio(vid, user=user)
    if path.endswith(".mp3"):
        return send_file(path, mimetype="audio/mpeg", conditional=True)
    proc = subprocess.Popen(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", path, "-vn", "-c:a", "libmp3lame", "-b:a", "192k", "-f", "mp3", "pipe:1"],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL
    )
    def gen():
        try:
            while True:
                ch = proc.stdout.read(64 * 1024)
                if not ch:
                    break
                yield ch
        finally:
            try:
                proc.kill()
            except OSError:
                pass
            proc.wait()
    return Response(gen(), mimetype="audio/mpeg", headers={"transferMode.dlna.org": "Streaming", "contentFeatures.dlna.org": "DLNA.ORG_PN=MP3;DLNA.ORG_OP=01"})


def cover_bytes(vid, raw_url=""):
    os.makedirs(COVER_DIR, exist_ok=True)
    key = vid if VID_RE.match(vid or "") else hashlib.sha1(raw_url.encode()).hexdigest()[:16]
    p = os.path.join(COVER_DIR, key + ".jpg")
    if os.path.isfile(p) and os.path.getsize(p) > 256:
        with open(p, "rb") as f:
            return f.read(), "image/jpeg"
    urls = []
    if raw_url:
        u = urllib.parse.urlparse(raw_url)
        if u.scheme == "https" and any(u.hostname == h or (u.hostname or "").endswith("." + h) for h in COVER_HOSTS):
            urls.append(raw_url)
    if VID_RE.match(vid or ""):
        urls.extend([f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg", f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg"])
    for u in urls:
        try:
            r = A.http.get(u, timeout=8)
            if r.ok and len(r.content) > 512 and "image/" in r.headers.get("Content-Type", ""):
                tmp = p + ".tmp"
                with open(tmp, "wb") as f:
                    f.write(r.content)
                os.replace(tmp, p)
                return r.content, r.headers.get("Content-Type", "image/jpeg")
        except Exception:
            continue
    return None, None


# ================= rotte HTTP (/api/ytm/*) =================
@bp.get("/api/ytm/cerca")
def api_cerca():
    q = (request.args.get("q") or "").strip()
    filtro = (request.args.get("filtro") or "").strip()
    if len(q) < 2:
        return jsonify(songs=[], albums=[], artists=[], playlists=[])
    try:
        res = _cached(("ytm_s", q.lower(), filtro, _user()), 300, lambda: search_ytm(q, filtro, user=_user()))
        return jsonify(res)
    except Exception as e:
        return jsonify(error=str(e)), 502


@bp.get("/api/ytm/home")
def api_home():
    def load():
        data = innertube("browse", {"browseId": "FEmusic_home"}, user=_user())
        shelves = []
        for sh in _walk(data, "musicCarouselShelfRenderer"):
            hdr = sh.get("header", {}).get("musicCarouselShelfBasicHeaderRenderer", {})
            title = _txt(hdr.get("title"))
            items = []
            for c in sh.get("contents") or []:
                if "musicTwoRowItemRenderer" in c:
                    k, o = _parse_two_row(c["musicTwoRowItemRenderer"])
                    if k and o:
                        items.append({"kind": k, **o})
                elif "musicResponsiveListItemRenderer" in c:
                    k, o = _parse_item(c["musicResponsiveListItemRenderer"])
                    if k and o:
                        items.append({"kind": k, **o})
            if title and items:
                shelves.append({"title": title, "items": items[:14]})
        return {"shelves": shelves[:8]}
    try:
        return jsonify(_cached(("ytm_home", _user()), 1800, load))
    except Exception as e:
        return jsonify(error=str(e)), 502


@bp.get("/api/ytm/album/<bid>")
def api_album(bid):
    if not ID_RE.match(bid):
        return jsonify(error="ID album non valido"), 400
    try:
        return jsonify(_cached(("ytm_alb", bid), 1800, lambda: browse_collection(bid, user=_user())))
    except Exception as e:
        return jsonify(error=str(e)), 502


@bp.get("/api/ytm/playlist/<pid>")
def api_playlist(pid):
    if not ID_RE.match(pid):
        return jsonify(error="ID playlist non valido"), 400
    try:
        return jsonify(_cached(("ytm_pl", pid, _user()), 600, lambda: browse_collection(pid, user=_user())))
    except Exception as e:
        return jsonify(error=str(e)), 502


@bp.get("/api/ytm/artista/<bid>")
def api_artista(bid):
    if not ID_RE.match(bid):
        return jsonify(error="ID artista non valido"), 400
    try:
        return jsonify(_cached(("ytm_ar", bid), 1800, lambda: browse_artist(bid, user=_user())))
    except Exception as e:
        return jsonify(error=str(e)), 502


@bp.get("/api/ytm/stream")
def api_stream():
    vid = (request.args.get("vid") or "").strip()
    if not VID_RE.match(vid):
        return jsonify(error="Video non valido"), 400
    u = _user()
    hit = _cached_audio(vid)
    if hit:
        mt = mimetypes.guess_type(hit)[0] or ("audio/mp4" if hit.endswith(".m4a") else "audio/webm")
        return send_file(hit, mimetype=mt, conditional=True)
    # Streaming immediato a blocchi (senza attendere il 100% del download su disco), con caching in background
    try:
        url, base_hdrs, mime = resolve_stream_url(vid, user=u)
        _bg_cache_audio(vid, user=u)
        hdrs = dict(base_hdrs)
        rng = request.headers.get("Range")
        if rng:
            hdrs["Range"] = rng
        up = A.http.get(url, headers=hdrs, stream=True, timeout=20)
        if up.status_code in (403, 410):
            _STREAM_URL_CACHE.pop(vid, None)
            url, base_hdrs, mime = resolve_stream_url(vid, user=u)
            hdrs = dict(base_hdrs)
            if rng:
                hdrs["Range"] = rng
            up = A.http.get(url, headers=hdrs, stream=True, timeout=20)
        out_hdrs = {"Accept-Ranges": "bytes", "Cache-Control": "private, max-age=600"}
        for h in ("Content-Type", "Content-Length", "Content-Range"):
            if up.headers.get(h):
                out_hdrs[h] = up.headers[h]
        if "Content-Type" not in out_hdrs:
            out_hdrs["Content-Type"] = mime
        return Response(up.iter_content(chunk_size=65536), status=up.status_code, headers=out_hdrs)
    except Exception:
        # Fallback sicuro: download completo in cache
        try:
            path = ensure_audio(vid, user=u)
            mt = mimetypes.guess_type(path)[0] or ("audio/mp4" if path.endswith(".m4a") else "audio/webm")
            return send_file(path, mimetype=mt, conditional=True)
        except Exception as e:
            return jsonify(error=str(e)), 502


@bp.post("/api/ytm/prefetch")
def api_prefetch():
    """Prepara in background il brano successivo (risoluzione + cache audio) per cambio traccia istantaneo."""
    j = request.get_json(silent=True) or {}
    vid = (j.get("vid") or "").strip()
    title = (j.get("title") or "").strip()
    artist = (j.get("artist") or "").strip()
    album = (j.get("album") or "").strip()
    dur = int(j.get("duration") or 0)
    u = _user()

    def _work():
        try:
            target = vid if VID_RE.match(vid) else ""
            if not target and title:
                r = resolve_track(title, artist, album, dur, user=u)
                target = (r or {}).get("vid") or ""
            if target:
                _bg_cache_audio(target, user=u)
        except Exception:
            pass

    threading.Thread(target=_work, daemon=True).start()
    return jsonify(ok=True)


@bp.get("/api/ytm/cover")
def api_cover():
    vid = (request.args.get("id") or "").strip()
    u = (request.args.get("u") or "").strip()
    data, mt = cover_bytes(vid, u)
    if not data:
        return jsonify(error="Copertina non trovata"), 404
    return Response(data, mimetype=mt, headers={"Cache-Control": "public, max-age=604800"})


@bp.post("/api/ytm/resolve")
def api_resolve():
    j = request.get_json(silent=True) or {}
    title = (j.get("title") or "").strip()
    if not title:
        return jsonify(error="Titolo mancante"), 400
    try:
        t = resolve_track(title, j.get("artist") or "", j.get("album") or "", int(j.get("duration") or 0), user=_user())
        if not t:
            return jsonify(error="Nessuna corrispondenza su YouTube Music"), 404
        return jsonify(t)
    except Exception as e:
        return jsonify(error=str(e)), 502


@bp.post("/api/ytm/match")
def api_match():
    j = request.get_json(silent=True) or {}
    vid = (j.get("vid") or "").strip()
    if not VID_RE.match(vid):
        m = re.search(r"(?:v=|youtu\.be/)([A-Za-z0-9_-]{11})", vid)
        vid = m.group(1) if m else ""
    if not VID_RE.match(vid):
        return jsonify(error="Indirizzo o ID YouTube non valido"), 400
    k = importa.nt(j.get("k") or f"{j.get('artist', '')} {j.get('title', '')}")
    if not k:
        return jsonify(error="Chiave brano mancante"), 400
    db.run("INSERT OR REPLACE INTO ytm_matches (k, vid, title, artist, album, duration, updated) VALUES (?, ?, ?, ?, ?, ?, ?)",
           k, vid, j.get("title") or "", j.get("artist") or "", j.get("album") or "", int(j.get("duration") or 0), time.time())
    return jsonify(ok=True, vid=vid)


@bp.post("/api/ytm/salva")
def api_salva():
    j = request.get_json(silent=True) or {}
    vid = (j.get("vid") or "").strip()
    if not VID_RE.match(vid):
        return jsonify(error="Video non valido"), 400
    url = f"https://music.youtube.com/watch?v={vid}"
    meta = {k: str(j[k])[:200] for k in ("title", "artist", "album") if j.get(k)}
    job = A.nuovo_download(dict(url=url, mode="audio", format="m4a", quality="best", folder="YouTube Music", meta=meta), _user())
    return jsonify(ok=True, job=job["id"])


def _google_creds():
    cid = (os.environ.get("GOOGLE_CLIENT_ID") or "").strip()
    sec = (os.environ.get("GOOGLE_CLIENT_SECRET") or "").strip()
    if cid and sec:
        return cid, sec, True
    r1 = db.one("SELECT value FROM settings WHERE key = 'google_oauth_cid'")
    r2 = db.one("SELECT value FROM settings WHERE key = 'google_oauth_sec'")
    c = (r1["value"] or "").strip() if r1 else ""
    s = ""
    if r2 and r2["value"]:
        try:
            s = fernet().decrypt(r2["value"].encode()).decode()
        except Exception:
            s = ""
    return c, s, False


def _google_token(user):
    auth = load_auth(user, "ytm_oauth")
    if not auth:
        return None
    if auth.get("exp", 0) > time.time() + 60 and auth.get("access_token"):
        return auth["access_token"]
    cid, sec, _ = _google_creds()
    if not cid or not sec or not auth.get("refresh_token"):
        return None
    r = A.http.post("https://oauth2.googleapis.com/token", data={
        "client_id": cid, "client_secret": sec,
        "refresh_token": auth["refresh_token"], "grant_type": "refresh_token",
    }, timeout=12)
    if not r.ok:
        return None
    j = r.json()
    auth["access_token"] = j.get("access_token") or ""
    auth["exp"] = time.time() + int(j.get("expires_in") or 3600)
    save_auth(user, "ytm_oauth", auth)
    return auth["access_token"]


def _yt_api_playlist_items(user, pid):
    tok = _google_token(user)
    if not tok:
        return None
    items = []
    page = ""
    while len(items) < 500:
        params = {"part": "snippet,contentDetails", "playlistId": pid, "maxResults": 50}
        if page:
            params["pageToken"] = page
        r = A.http.get("https://www.googleapis.com/youtube/v3/playlistItems",
                       params=params, headers={"Authorization": "Bearer " + tok}, timeout=15)
        if not r.ok:
            break
        j = r.json()
        for row in j.get("items") or []:
            sn = row.get("snippet") or {}
            vid = (sn.get("resourceId") or {}).get("videoId") or ""
            title = (sn.get("title") or "").strip()
            if not vid or not title or title in ("Deleted video", "Private video"):
                continue
            ch = (sn.get("videoOwnerChannelTitle") or sn.get("channelTitle") or "").replace(" - Topic", "").strip()
            th = sn.get("thumbnails") or {}
            cov = (th.get("high") or th.get("medium") or th.get("default") or {}).get("url") or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
            items.append({
                "id": "ytm:" + vid, "ytm": {"vid": vid}, "title": title, "artist": ch or "YouTube Music",
                "album": "", "duration": 0, "coverArt": "ytm|" + vid, "coverUrl": cov,
            })
        page = j.get("nextPageToken") or ""
        if not page:
            break
    return items


@bp.put("/api/ytm/oauth/config")
def api_ytm_oauth_config():
    if not g.who.get("admin"):
        return jsonify(error="Solo l'amministratore può configurare Google OAuth"), 403
    j = request.get_json(silent=True) or {}
    cid = (j.get("client_id") or "").strip()
    sec = (j.get("client_secret") or "").strip()
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('google_oauth_cid', ?)", cid)
    enc = fernet().encrypt(sec.encode()).decode() if sec else ""
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('google_oauth_sec', ?)", enc)
    c, s, _ = _google_creds()
    return jsonify(ok=True, oauth_available=bool(c and s))


@bp.post("/api/ytm/oauth/start")
def api_ytm_oauth_start():
    cid, sec, _ = _google_creds()
    if not cid or not sec:
        return jsonify(error="Google OAuth non configurato sul server"), 400
    r = A.http.post("https://oauth2.googleapis.com/device/code", data={
        "client_id": cid, "scope": "https://www.googleapis.com/auth/youtube.readonly",
    }, timeout=12)
    if not r.ok:
        return jsonify(error=f"Avvio login Google fallito ({r.status_code}): verifica che il Client ID sia di tipo 'TV e dispositivi a input limitato'"), 400
    j = r.json()
    return jsonify(
        device_code=j.get("device_code"), user_code=j.get("user_code"),
        verification_url=j.get("verification_url") or "https://www.google.com/device",
        expires_in=int(j.get("expires_in") or 1800), interval=int(j.get("interval") or 5),
    )


@bp.post("/api/ytm/oauth/poll")
def api_ytm_oauth_poll():
    cid, sec, _ = _google_creds()
    j = request.get_json(silent=True) or {}
    dcode = (j.get("device_code") or "").strip()
    if not cid or not sec or not dcode:
        return jsonify(error="Richiesta non valida"), 400
    r = A.http.post("https://oauth2.googleapis.com/token", data={
        "client_id": cid, "client_secret": sec, "device_code": dcode,
        "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
    }, timeout=12)
    data = r.json() if r.content else {}
    if not r.ok:
        err = data.get("error") or ""
        if err in ("authorization_pending", "slow_down"):
            return jsonify(status="pending")
        return jsonify(status="error", error=data.get("error_description") or err or "Login rifiutato o scaduto"), 400
    tok = data.get("access_token") or ""
    nome = "Account Google"
    try:
        ch = A.http.get("https://www.googleapis.com/youtube/v3/channels",
                        params={"part": "snippet", "mine": "true"},
                        headers={"Authorization": "Bearer " + tok}, timeout=10)
        if ch.ok:
            items = (ch.json() or {}).get("items") or []
            if items:
                nome = (items[0].get("snippet") or {}).get("title") or nome
    except Exception:
        pass
    save_auth(_user(), "ytm_oauth", {
        "access_token": tok, "refresh_token": data.get("refresh_token") or "",
        "exp": time.time() + int(data.get("expires_in") or 3600), "name": nome, "at": time.time(),
    })
    return jsonify(status="ok", collegato=True, name=nome)


@bp.route("/api/ytm/account", methods=["GET", "POST", "DELETE"])
def api_account():
    u = _user()
    if request.method == "DELETE":
        del_auth(u, "ytm")
        del_auth(u, "ytm_oauth")
        return jsonify(ok=True, collegato=False)
    if request.method == "POST":
        j = request.get_json(silent=True) or {}
        if "sync_history" in j and not j.get("cookies"):
            cur = load_auth(u, "ytm")
            if not cur:
                return jsonify(error="Account YouTube Music (browser) non collegato"), 400
            cur["sync_history"] = bool(j["sync_history"])
            save_auth(u, "ytm", cur)
            return jsonify(ok=True, collegato=True, sync_history=cur["sync_history"])
        jar = parse_cookies(j.get("cookies") or "")
        if not sapisid_header(jar):
            return jsonify(error="Cookie non validi: manca SAPISID (copia i cookie di music.youtube.com o usa 'Copia come cURL')"), 400
        save_auth(u, "ytm", {"cookies": jar, "sync_history": bool(j.get("sync_history", False)), "at": time.time()})
        try:
            data = innertube("account/account_menu", {}, user=u, timeout=10)
            nome = ""
            for h in _walk(data, "activeAccountHeaderRenderer"):
                nome = _txt(h.get("accountName")) or nome
            if not nome:
                del_auth(u, "ytm")
                return jsonify(error="Sessione YouTube Music non riconosciuta o scaduta"), 401
            cur = load_auth(u, "ytm")
            cur["name"] = nome
            save_auth(u, "ytm", cur)
            return jsonify(ok=True, collegato=True, name=nome, sync_history=cur["sync_history"])
        except Exception as e:
            del_auth(u, "ytm")
            return jsonify(error=f"Verifica fallita: {e}"), 502
    cur = load_auth(u, "ytm")
    oa = load_auth(u, "ytm_oauth")
    cid, sec, from_env = _google_creds()
    return jsonify(
        collegato=bool(cur or oa),
        mode="cookie" if cur else ("oauth" if oa else ""),
        name=(cur or oa or {}).get("name", ""),
        sync_history=bool((cur or {}).get("sync_history")),
        cache_mb=CACHE_MB,
        oauth_available=bool(cid and sec),
        can_config=bool(g.who.get("admin")),
        from_env=from_env,
    )


@bp.get("/api/ytm/account/libreria")
def api_account_lib():
    u = _user()
    if load_auth(u, "ytm"):
        try:
            pls_data = innertube("browse", {"browseId": "FEmusic_liked_playlists"}, user=u)
            pls = []
            seen = set()
            for it in _walk(pls_data, "musicTwoRowItemRenderer"):
                k, o = _parse_two_row(it)
                if k == "playlist" and o and o["id"] not in seen:
                    seen.add(o["id"])
                    pls.append(o)
            if "LM" not in seen:
                pls.insert(0, {"id": "LM", "title": "Brani che ti piacciono (YouTube Music)", "sub": "Mi piace", "coverUrl": ""})
            return jsonify(playlists=pls)
        except Exception as e:
            return jsonify(error=str(e)), 502
    tok = _google_token(u)
    if tok:
        try:
            r = A.http.get("https://www.googleapis.com/youtube/v3/playlists",
                           params={"part": "snippet,contentDetails", "mine": "true", "maxResults": 50},
                           headers={"Authorization": "Bearer " + tok}, timeout=15)
            if not r.ok:
                return jsonify(error=f"YouTube API ha risposto {r.status_code}"), 502
            pls = [{"id": "LL", "title": "Brani e video che ti piacciono", "sub": "Mi piace YouTube", "coverUrl": ""}]
            for p in (r.json() or {}).get("items") or []:
                sn = p.get("snippet") or {}
                cnt = (p.get("contentDetails") or {}).get("itemCount")
                th = sn.get("thumbnails") or {}
                cov = (th.get("medium") or th.get("default") or {}).get("url") or ""
                pls.append({"id": p["id"], "title": sn.get("title") or "Playlist",
                            "sub": f"{cnt} brani" if cnt is not None else "", "coverUrl": cov})
            return jsonify(playlists=pls)
        except Exception as e:
            return jsonify(error=str(e)), 502
    return jsonify(error="Collega prima il tuo account YouTube Music in Impostazioni → YouTube Music e Spotify"), 400


@bp.post("/api/ytm/seguite")
def api_segui():
    j = request.get_json(silent=True) or {}
    raw = (j.get("url") or j.get("id") or "").strip()
    m = re.search(r"[?&]list=([A-Za-z0-9_-]+)", raw)
    lid = m.group(1) if m else (raw if ID_RE.match(raw) else "")
    if not lid:
        return jsonify(error="Link o ID playlist YouTube non valido"), 400
    mode = j.get("mode") if j.get("mode") in ("stream", "download") else "stream"
    auto = 1 if j.get("auto_sync", True) else 0
    try:
        col = None
        if load_auth(_user(), "ytm_oauth") and not load_auth(_user(), "ytm"):
            trs = _yt_api_playlist_items(_user(), lid)
            if trs:
                col = {"title": (j.get("name") or ("Mi piace YouTube" if lid == "LL" else "Playlist YouTube")),
                       "sub": "Account Google", "coverUrl": trs[0].get("coverUrl") or "", "tracks": trs}
        if not col:
            col = browse_collection(lid, user=_user())
        if not col["tracks"]:
            return jsonify(error="Playlist vuota o privata (collega il tuo account YouTube Music se è privata)"), 404
        eid = "ytm_" + hashlib.sha1(f"{_user()}:{lid}".encode()).hexdigest()[:12]
        db.run("""INSERT OR REPLACE INTO ext_playlists (id, user, svc, ext_id, name, desc, cover, mode, pid, auto_sync, items, last_sync, error, created)
                  VALUES (?, ?, 'ytm', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, coalesce((SELECT created FROM ext_playlists WHERE id = ?), ?))""",
               eid, _user(), lid, col["title"], col["sub"], col["coverUrl"], mode, j.get("pid") or None,
               auto, json.dumps(col["tracks"]), time.time(), eid, time.time())
        return jsonify(ok=True, id=eid, name=col["title"], count=len(col["tracks"]))
    except Exception as e:
        return jsonify(error=str(e)), 502


def init(app, core):
    global A
    A = core
    app.register_blueprint(bp)
