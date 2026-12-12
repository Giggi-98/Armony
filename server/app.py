"""
Armony - server di supporto.

  /                     client web (cartella client)
  /rest/*, /share/*     proxy verso Navidrome: tutto su un'unica porta e un'unica origine. /rest vuole un
                        dispositivo fidato (gettone ?k= o X-Token); /share resta pubblica
  /api/jam/*            segnalazione per la Jam, e nel modo "tramite il server" tutti i suoi messaggi;
                        /api/jam/ora è l'orologio comune. Il server inoltra solo messaggi cifrati
                        dai client con la chiave della stanza: non può leggerli né falsificarli
  /api/lan/*            scoperta di altri server Armony e Jam vicine via multicast UDP
  /api/info            pubblica: nome, versione, livello di API, capacità e indirizzo pubblico del server
  /api/indirizzo        l'indirizzo pubblico del server, deciso dall'amministratore (vale per tutti i dispositivi)
  /api/login, /api/logout, /api/me   accesso con le credenziali Navidrome (token + sale
                        Subsonic) e la chiave del dispositivo; la sessione va nell'intestazione X-Token
  /api/chiave/*         pubbliche: sfida, sessione con la firma del dispositivo, abbinamento con codice (dispositivi.py)
  /api/dispositivi      i miei dispositivi: approva, rinomina, revoca, rigenera, codice di abbinamento
  /api/sicurezza        solo amministratori: registro degli eventi, client senza chiave (sempre/locale/mai)
                        Tutte le rotte "admin" di RULES (e le azioni sui dispositivi degli altri) cambiano qualcosa solo
                        da un dispositivo con chiave o da casa/Tailscale: da internet senza chiave GET sì, il resto 403
                        con code "impserver" (capacità "impserver"; /api/me dice srvedit)
  /api/users            utenti, permessi, creazione con link di benvenuto, eliminazione (solo amministratori, utenti.py);
                        /api/benvenuto è pubblica: chi apre il link sceglie la sua password (capacità "permessi")
  /api/register         un amico si crea l'account (pubblica: info e registrazione con invito);
                        /api/register/settings e /invites solo amministratori
  /api/tracks/delete    elimina file dalla libreria (permesso "delete"); il percorso vero viene dal DB di
                        Navidrome, letto in sola lettura, mai dal client
  /api/tracks/tags, /api/tracks/cover, /api/cover/search   modifica dei tag e della copertina dei brani
                        (stesso permesso "delete": «Modifica ed eliminazione»); i file non si spostano
  /api/history, /api/prefs   storico d'ascolto e preferenze dell'utente, condivisi fra i suoi dispositivi
  /api/live             riproduzione condivisa fra i dispositivi di un utente: canale SSE, stato, comandi;
                        /api/live/beat è il battito dei client con hb=1 (capacità "livehb").
                        /api/live/stato: dispositivi e stati in quel momento, per riallinearsi (capacità "livestato")
                        e i comandi in attesa (?device=), lo stato di un comando (?cmd=); /api/live/ack conferma,
                        DELETE /api/live/cmd/<id> annulla: i comandi restano 30 s finché non arrivano (capacità "livecmd")
                        comandi "enqueue"/"playnext" con {"tracks": [...]}: in coda sul dispositivo che suona (capacità "liveq")
                        Sullo stesso canale arrivano a tutti gli utenti "presence" (chi ascolta cosa sul server) e
                        "activity" (download, caricamenti, playlist pubbliche, Jam); /api/live/privacy li spegne
                        per il proprio utente (capacità "presenza"). E "libreria": brani nuovi visti da Navidrome
                        (a tutti) e playlist completate dal server (a chi le possiede)
  /api/download, /api/jobs, /api/search, /api/videos   download con yt-dlp (permesso "download");
                        /api/jobs?grouped=1 riunisce i brani di un'importazione in un gruppo con l'avanzamento,
                        /api/jobs?ids=a,b solo lo stato di quei lavori (le barre di avanzamento delle pagine)
  /api/videos (elenco con durata), /api/videos/<file> (Range), /api/videos-mini?p= (anteprima): sezione Video
  /api/youtube          stato di YouTube per i download (solo amministratori): cookie di un account secondario
                        (PUT/DELETE /api/youtube/cookies, in data/armony/youtube-cookies.txt), servizio PO Token,
                        pausa dopo un blocco; POST /api/youtube/prova scarica un video di 19 secondi come prova
  /api/novita           uscite degli ultimi 60 giorni degli artisti più ascoltati, non ancora in libreria (Deezer)
  /api/popolari         i brani più ascoltati di un artista (Deezer) che sono in libreria, se Navidrome non ha Last.fm
  /api/catalogo         ricerca fuori dalla libreria (Deezer): brani con anteprima e "già in libreria", album (permesso "download")
  /api/discografia      tutta la discografia di un artista e un suo album, da Deezer (permesso "download")
  /api/import           brani da Spotify (Exportify): metadati completati, ricerca per durata, tag e cartelle per album.
                        Con "pids" per brano (capacità "plserver") il server li aggiunge da sé alle playlist quando entrano
                        in libreria. Ogni file nuovo (download, caricamento) arriva a tutti sul canale /api/live
                        ({"type": "libreria"}) appena Navidrome lo vede; se serve la scansione la chiede il server
  /api/upload           caricamento di file audio dal client nella libreria (permesso "upload"); un brano che c'è
                        già (titolo, artista, durata) non entra, salvo ?doppio=1; senza album lo completa Deezer
  /api/spazio           disco del server: totale, occupato, libero, peso di musica e video
  /api/update           versione installata contro l'ultimo tag su GitHub; la richiesta di
                        aggiornamento la esegue l'host (deploy/armony-update.sh), non il container
  /fed/hello, /fed/v1/*  federazione fra server (federazione.py): richieste firmate Ed25519 dai nodi collegati
  /api/fed/*            collegamenti fra server, solo amministratori (federazione.py)
  /api/playlist/intelligente   playlist che si aggiornano da sole (regole di Navidrome); /api/salute: doppioni,
                        tag mancanti, album spezzati, testi cercati dal server (libreria.py, solo amministratori)
  /api/trasferimento/*  trasferimento del server a un altro, solo amministratori; /trasf/v1/* fra i due server,
                        firmate con una chiave usa e getta (trasferimento.py, docs/TRASFERIMENTO.md); nella rete di
                        casa il nuovo si trova dall'elenco o si scrive il suo indirizzo, senza codice
  /api/rete/*           ricerca, ascolto e mappa delle librerie collegate; /api/rete/copia col permesso "download";
                        /api/rete/playlist e /api/rete/abbonati: abbonamenti a playlist pubbliche (capacità "abbonamenti").
                        Fra i server, /fed/v1/canale: canale inverso per chi è dietro NAT (federazione.py)
  /api/profilo/avatar, /api/avatar/<utente>   foto profilo (amici.py, capacità "avatar"): solo a chi è collegato
  /api/amici/utenti, /api/collab, /api/manda, /api/blend, /api/password   fra amici (amici.py): playlist collaborative,
                        «Manda a un amico», il mix di due amici, cambio password. Capacità "amici"
  /api/webradio         radio da internet salvate sul server, ricerca nel catalogo Radio Browser (anche per nazione), ascolto passando dal
                        server (webradio.py; capacità "webradio")
  /api/notifiche        notifiche dell'utente (notifiche.py): elenco, non lette, segnate come lette, gettone e nuove
                        per l'app Android chiusa (/api/notifiche/nuove è pubblica: vale il gettone); arrivano anche sul
                        canale /api/live ({"type": "notifica"}). Capacità "notifiche"; /api/notifiche/attivita accende
                        o spegne gli avvisi sugli amici (in linea, cosa ascoltano, playlist condivise): "notattivita"
  /api/bot              bot di Telegram e Discord (bot.py): codice per collegare una chat al proprio utente, chat
                        collegate, notifiche anche lì; per l'amministratore token e canali (gruppi dove il bot
                        racconta cosa fanno gli utenti scelti). Capacità "bot"
  /api/casa             TV e casse di casa (casa.py): DLNA e Chromecast trovati in rete, che diventano dispositivi del
                        canale dal vivo; /api/casa/flusso e /copertina pubbliche ma solo dalla rete di casa, col gettone.
                        Capacità "casa". /api/casa/bluetooth (admin): casse Bluetooth del server da cercare,
                        abbinare, collegare; capacità "bluetooth" solo dopo deploy/bluetooth.sh sull'host. /api/casa/stanze:
                        le stanze di «Tutta la casa» (Snapcast, profilo "snapcast"; capacità "snapcast" quando risponde)
  /api/sveglia          le sveglie dell'utente (sveglia.py): all'ora scelta il server manda il mix del giorno o una
                        playlist a una TV, una cassa o un dispositivo, con il volume che sale. Capacità "sveglia"
  /api/homeassistant    il gettone dell'utente per Home Assistant e il YAML da incollare (homeassistant.py); /api/ha/<gettone>/…
                        pubbliche ma solo dalla rete di casa e col gettone: stato e comandi. Capacità "homeassistant"
  /api/chiavi          chiavi API per i programmi di casa (chiavi.py): valgono come una sessione dell'utente su /api/*, con
                        «Authorization: Bearer arm_…», solo da casa o da Tailscale, anche di sola lettura; su /api/live
                        osservano senza essere un dispositivo. Capacità "chiaviapi"
  /api/playlist/ordina  nuovo ordine di una playlist, riscritta in modo sicuro (importa.py, capacità "plordina")
  /api/playlist/togli   toglie un brano da una playlist per id, non per posizione (importa.py, capacità "pltogli")
  /api/import/playlist, /api/import/stato   importazioni ricordate dal server (importa.py): riconoscimento sul DB di
                        Navidrome, playlist completata e riordinata a ogni brano nuovo; capacità "importsrv"
  /api/scelta          candidati per un brano e sostituzione con un'altra versione (permesso "download", scelta.py);
                        /api/scelta/sospetti i brani da controllare con la versione proposta, /api/scelta/proposte le usa in blocco. /api/origine da dove viene un file (capacità "scelta")
  /api/ascolti/*        ascolti contati dal server, per brano, per utente, gli ultimi (ascolti.py); capacità "ascolti"
  /api/log, /api/stato  registro eventi (POST da ogni client, lettura dell'amministratore) e risorse del server
                        (diagnosi.py); capacità "diagnosi". Le eccezioni non gestite delle rotte finiscono nel registro
  /api/fed/nodes/<id>/verso   verso di un collegamento fra server: entrambi, offro, ricevo (federazione.py)
  /api/radio/*          Jam Radio (radio.py): stazioni che girano sul server, a orario; ci si sintonizza.
                        /api/rete/radio/* quelle dei server collegati, /fed/v1/radio* e /fed/v1/ora fra i nodi;
                        ascoltatori e stazioni in tempo reale sul canale /api/live ({"type": "radio"})
  /api/ytm/*            catalogo aperto YouTube Music, streaming audio HTTP Range con cache LRU e account YTM
                        per utente cifrato (ytmusic.py, capacità "ytm"): /api/ytm/salva col permesso "download"
  /api/spotify/*, /api/ext/playlists   sincronizzazione dati Spotify (my_spotify_data.zip + storico, link pubblico
                        auto-sync, OAuth PKCE opzionale) e playlist esterne (spotify.py, "spotifysync"). La route /sync-desktop
                        aggiorna una sola lista collegata e /scarica accoda tutti i mancanti o un brano specifico.
  /api/testi, /api/testi/cerca   offset sincronia testi, .lrc personalizzati/Tap-to-Sync e ricerca LRCLIB (libreria.py, "testi")
  /api/filtri, /api/filtri/ai    filtri contenuti per utente (Snooze 30gg, Blocklist, Explicit, lista AI in cache server; filtri.py, "filtri")
  /api/audiopro/*        motore audio Pro (audiopro.py, "audiopro"): AutoEq cuffie, SponsorBlock k-anonymity, analisi BPM/Camelot e Smart Reorder armonico
  /api/gusti/*           scoperta intelligente e video sync (gusti.py, "gusti"): VPos sync, capitoli/sottotitoli, Video Mode, Daylist, TasteModel, Custom Radio Builder, Customize Home, crediti MusicBrainz
"""
import collections
import gzip
import hashlib
import ipaddress
import sqlite3
import queue
import json
import os
import re
import unicodedata
import secrets
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import uuid

import mutagen
import requests
import yt_dlp
from flask import Flask, Response, abort, g, jsonify, request, send_from_directory, stream_with_context
from yt_dlp.postprocessor.metadataparser import MetadataParserPP

import db
import ascolti
import diagnosi
import dispositivi
import importa
import amici
import notifiche
import webradio
import scelta
import utenti
import federazione
import metadati
import radio
import trasferimento
import libreria
import bot
import casa
import sveglia
import homeassistant
import chiavi
import ytmusic
import spotify
import filtri
import audiopro
import gusti

MUSIC_DIR = os.environ.get("MUSIC_DIR", "/music")
VIDEO_DIR = os.environ.get("VIDEO_DIR", "/videos")
CLIENT_DIR = os.environ.get("CLIENT_DIR", "/app/client")
TOKEN = os.environ.get("ARMONY_TOKEN", "")
# il valore d'esempio di .env.example è pubblico (il repo è pubblico), e uno corto si indovina: accesso d'emergenza spento
WEAK_TOKEN = TOKEN in ("cambiami-con-una-password-lunga", "cambiami") or len(TOKEN) < 20
if WEAK_TOKEN:
    print("[armony] ARMONY_TOKEN è quello d'esempio o più corto di 20 caratteri: accesso d'emergenza disattivato", flush=True)
    TOKEN = ""
NAVIDROME_URL = os.environ.get("NAVIDROME_URL", "http://127.0.0.1:4533").rstrip("/")
PORT = int(os.environ.get("ARMONY_PORT", "8080"))
NAME = os.environ.get("ARMONY_NAME", socket.gethostname())
MULTICAST = os.environ.get("ARMONY_MULTICAST", "1") == "1"
REPO = os.environ.get("ARMONY_REPO", "").strip("/")
UPDATE_DIR = os.environ.get("UPDATE_DIR", "/updates")
try:
    VERSION = open(os.environ.get("VERSION_FILE", "/app/VERSION")).read().strip()
except OSError:
    VERSION = "sviluppo"
MCAST_GRP, MCAST_PORT = "239.255.77.77", 47777
INSTANCE = uuid.uuid4().hex[:12]
STARTED = time.time()
THREADS = 160  # thread di waitress: ogni dispositivo collegato ne tiene uno (/api/live), più flussi audio, Jam, canali

AUDIO_FORMATS = {"mp3", "m4a", "opus", "flac"}
AUDIO_QUALITIES = {"best": "0", "320": "320", "256": "256", "192": "192", "128": "128"}
VIDEO_QUALITIES = {"best", "2160", "1080", "720", "480", "360"}
VIDEO_EXT = (".mp4", ".webm", ".mkv", ".mov")
# livello dell'API di Armony: sale solo con modifiche che un client vecchio non regge.
# I client controllano API_LEVEL e CAPS per sapere cosa possono usare su questo server.
API_LEVEL = 1
CAPS = ["login", "upload", "download", "update", "jam", "lan", "history", "prefs", "live", "livehb", "delete", "scaletta", "register", "edit", "discografia", "spazio", "jobgroups", "federazione", "presenza", "indirizzo", "radio", "youtube", "dispositivi", "impserver", "diagnosi", "importsrv", "ascolti", "abbonamenti", "permessi", "scelta", "livestato", "livecmd", "pltogli", "liveq", "notifiche", "catalogo", "plordina", "novita", "amici", "avatar", "fedofferta", "notifondo", "webradio", "webradio-paese", "fedfoglia", "fedcollab", "fedpresenza", "fedtopologia", "trasferimento", "intelligenti", "salute", "sanifica", "trasfcasa", "notattivita", "bot", "casa", "livevol", "sveglia", "homeassistant", "chiaviapi", "ytm", "spotifysync", "testi", "filtri", "audiopro", "gusti"]
# prefisso → permesso richiesto. "user" = qualsiasi sessione valida
# None = pubblica di proposito, con controlli suoi (firme, codici monouso, limiti di tentativi): dispositivi.py
RULES = (("/api/notifiche/nuove", None), ("/api/ytm/salva", "download"), ("/api/ytm", "user"), ("/api/spotify", "user"), ("/api/ext/playlists", "user"), ("/api/testi", "user"), ("/api/filtri", "user"), ("/api/audiopro", "user"), ("/api/gusti", "user"), ("/api/webradio", "user"), ("/api/chiave", None), ("/api/scelta", "download"), ("/api/origine", "user"), ("/api/benvenuto", None), ("/api/ascolti/server", "stats"), ("/api/ascolti", "user"), ("/api/import/playlist", "user"), ("/api/import/stato", "user"), ("/api/playlist/intelligente", "user"), ("/api/playlist/togli", "user"), ("/api/playlist/ordina", "user"), ("/api/notifiche", "user"), ("/api/bot", "user"), ("/api/casa/flusso", None), ("/api/casa/copertina", None), ("/api/casa/bluetooth", "admin"), ("/api/casa/dispositivo", "admin"), ("/api/casa", "user"), ("/api/sveglia", "user"), ("/api/homeassistant", "user"), ("/api/chiavi", "user"), ("/api/ha/", None), ("/api/amici", "user"), ("/api/collab", "user"), ("/api/manda", "user"), ("/api/blend", "user"), ("/api/password", "user"), ("/api/profilo", "user"), ("/api/avatar", "user"), ("/api/catalogo", "download"), ("/api/popolari", "user"), ("/api/novita", "user"), ("/api/stato", "admin"), ("/api/login", None), ("/api/logout", "user"), ("/api/log", "user"), ("/api/sicurezza", "admin"), ("/api/dispositivi", "user"), ("/api/update", "admin"), ("/api/youtube", "admin"), ("/api/indirizzo", "admin"), ("/api/users", "admin"), ("/api/fed", "admin"), ("/api/trasferimento", "admin"), ("/api/salute", "admin"), ("/api/rete/copia", "download"), ("/api/rete", "rete"), ("/api/radio", "user"), ("/api/register/settings", "admin"), ("/api/register/invites", "admin"), ("/api/upload", "upload"), ("/api/tracks", "delete"), ("/api/cover", "delete"),
         ("/api/download", "download"), ("/api/import", "download"), ("/api/album/scaletta", "download"), ("/api/discografia", "download"), ("/api/jobs", "download"), ("/api/search", "download"),
         ("/api/videos", "download"), ("/api/health", "user"), ("/api/spazio", "user"), ("/api/me", "user"), ("/api/logout", "user"),
         ("/api/history", "user"), ("/api/prefs", "user"), ("/api/live", "user"))
SESSION_DAYS = 180
ID_RE = re.compile(r"^[A-Za-z0-9_-]{6,48}$")

app = Flask(__name__, static_folder=None)
http = requests.Session()
# verso Navidrome partono molte richieste insieme (copertine di una pagina, flussi, la rete): il pool di 10 scartava connessioni
http.mount("http://", requests.adapters.HTTPAdapter(pool_connections=4, pool_maxsize=64))


# ------------------------------------------------------------------ base
# intestazioni di sicurezza per tutte le risposte (anche senza Caddy): niente pagine di Armony dentro un riquadro di un
# altro sito, tipi dei file presi alla lettera, l'indirizzo completo non esce verso altri siti; fotocamera (QR) e
# microfono solo per la pagina stessa. HSTS lo mette Caddy, che è il solo a parlare in HTTPS
SICUREZZA = {"X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin",
             "Content-Security-Policy": "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
             "Permissions-Policy": "camera=(self), microphone=(self), geolocation=()"}


@app.after_request
def sicurezza(resp):
    for k, v in SICUREZZA.items():
        resp.headers.setdefault(k, v)
    return resp


@app.after_request
def cors(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type, X-Token, Range"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS"
    resp.headers["Access-Control-Expose-Headers"] = "Content-Range, Content-Length, Accept-Ranges"
    return resp


# gzip per JSON e file del client: in 5G l'app (570 kB di HTML e JS) e gli elenchi lunghi pesano un quarto.
# Anche il JSON di Navidrome dal proxy (/rest: una playlist da 900 brani sono 600 kB). Mai su audio, video, copertine e
# canali in streaming (non sono fra i tipi). I file statici compressi restano in memoria finché non cambiano
GZ_TYPES = ("application/json", "text/javascript", "application/javascript", "text/css", "text/html", "text/plain", "image/svg+xml", "application/manifest+json")
gz_cache = {}


@app.after_request
def comprimi(resp):
    if (resp.status_code != 200 or resp.is_streamed and (not resp.direct_passthrough or request.path.startswith("/rest/"))
            or "gzip" not in request.headers.get("Accept-Encoding", "")
            or resp.headers.get("Content-Encoding") or resp.mimetype not in GZ_TYPES or request.path.startswith("/share/")
            or int(resp.headers.get("Content-Length") or 0) > 8_000_000):
        return resp
    tag = resp.headers.get("ETag")
    if resp.direct_passthrough:  # file del client (send_from_directory)
        hit = gz_cache.get(request.path)
        if hit and hit[0] == tag:
            body = hit[1]
        else:
            resp.direct_passthrough = False
            body = gzip.compress(resp.get_data(), 6)
            if tag:
                gz_cache[request.path] = (tag, body)
    else:
        raw = resp.get_data()
        if len(raw) < 1400:
            return resp
        body = gzip.compress(raw, 5)
    resp.direct_passthrough = False
    resp.set_data(body)
    resp.headers["Content-Encoding"] = "gzip"
    resp.headers["Vary"] = "Accept-Encoding"
    resp.headers.pop("Accept-Ranges", None)
    if tag and not tag.startswith("W/"):
        resp.headers["ETag"] = "W/" + tag
    return resp


def identity(tok=None, k=None):
    # sessione del dispositivo (X-Token, ?token=) o gettone per audio e copertine (?k=): dispositivi.py
    return dispositivi.identity(tok, k)


def client_ip():
    return dispositivi.client_ip()


@app.before_request
def guard():
    if request.method == "OPTIONS":
        return ("", 204)
    need = next((r for p, r in RULES if request.path.startswith(p)), None)
    if not need:
        return None
    g.who = identity()
    if not g.who:
        return dispositivi.deny()
    # "admin", oppure un permesso dell'utente (utenti.PERMS): l'amministratore li ha tutti
    if need != "user" and not (g.who["admin"] if need == "admin" else g.who["admin"] or g.who["perm"].get(need, True)):
        return jsonify(error={"admin": "Serve un amministratore.", "upload": "Il caricamento non è abilitato per il tuo utente.",
                              "download": "I download non sono abilitati per il tuo utente.",
                              "delete": "Modifica ed eliminazione non sono abilitate per il tuo utente."}.get(need)
                       or f"«{utenti.PERMS[need][0]}» non è abilitato per il tuo utente: chiedilo a chi gestisce il server."), 403
    # impostazioni del server: da internet senza chiave un amministratore le legge ma non le cambia (dispositivi.py)
    if need == "admin" and request.method not in ("GET", "HEAD") and not dispositivi.can_change(g.who):
        return dispositivi.refuse_change()
    return None


# ------------------------------------------------------------------ accesso
# /api/login, sfide, rinnovo con la firma del dispositivo e abbinamenti: dispositivi.py
@app.get("/api/info")
def info():
    return jsonify(name=NAME, version=VERSION, api=API_LEVEL, caps=caps(), armony=True, public=public_url() or None)


# indirizzo pubblico del server (es. https://armony.nome.ts.net): lo decide l'amministratore una volta e vale per tutti
# i dispositivi, per i link condivisi, gli inviti, il QR dell'app e la federazione. ARMONY_PUBLIC_URL fa da valore iniziale.
# Con ARMONY_DOMAIN (Caddy, HTTPS) l'indirizzo è quello e basta: un valore rimasto nel database (imparato dal browser di
# casa, portato da un trasferimento) non può sostituirlo
def dominio_url():
    d = os.environ.get("ARMONY_DOMAIN", "").strip().strip("/")
    return f"https://{d}" if d else ""


def public_url():
    if dominio_url():
        return dominio_url()
    r = db.one("SELECT value FROM settings WHERE key = 'public_url'")
    return (r["value"] if r else os.environ.get("ARMONY_PUBLIC_URL", "")).strip().rstrip("/")


def me_payload():
    return dict(user=g.who["user"], admin=g.who["admin"], upload=g.who["upload"], download=g.who["download"], delete=g.who["delete"], perm=g.who["perm"],
                name=NAME, version=VERSION, api=API_LEVEL, caps=caps(), public=public_url(), public_fisso=bool(dominio_url()),
                **dispositivi.me_extra(g.who))


def caps():
    # "plserver": le playlist dei brani importati le completa il server (serve l'amministratore di Navidrome e il suo DB)
    return CAPS + (["plserver"] if nd_admin() and os.path.exists(NAVIDROME_DB) else []) + (["bluetooth"] if casa.bt_ok() else []) + (["snapcast"] if casa.SNAP["ok"] else [])


@app.put("/api/indirizzo")
def set_public_url():
    u = str((request.get_json(silent=True) or {}).get("url") or "").strip().rstrip("/")
    if dominio_url():
        return jsonify(error=f"L'indirizzo è {dominio_url()}, deciso da ARMONY_DOMAIN nel file .env del server: si cambia lì"), 409
    if u and not re.match(r"^https?://[^\s/]+(:\d+)?$", u):
        return jsonify(error="Scrivi solo l'indirizzo, per esempio https://armony.nome.ts.net"), 400
    prima = public_url()
    db.run("INSERT INTO settings (key, value) VALUES ('public_url', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", u)
    if u and federazione.setting("url", "") in ("", prima):  # l'indirizzo per gli altri server lo seguiva: lo segue ancora
        federazione.set_setting("url", u)
        federazione.annuncia()
    return jsonify(ok=True, public=public_url())


@app.get("/api/me")
def me():
    return jsonify(me_payload())


@app.post("/api/logout")
def logout():
    db.run("DELETE FROM sessions WHERE token = ?", dispositivi.th(request.headers.get("X-Token") or ""))
    return jsonify(ok=True)


# ------------------------------------------------------------------ registrazione degli amici
# Gli account sono utenti di Navidrome, quindi per crearli serve il suo amministratore: le sue credenziali
# le inserisce una volta l'admin di Armony e restano solo qui (file 600 in /data, mai mandate al client),
# oppure arrivano da NAVIDROME_ADMIN_USER/NAVIDROME_ADMIN_PASS, che hanno la precedenza.
# Gli account creati sono sempre utenti normali: l'amministratore di un server è uno solo.
ND_ADMIN_FILE = os.path.join(os.path.dirname(db.PATH), "navidrome-admin.json")
REG_MODES = ("chiusa", "invito", "aperta")
INVITE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # niente 0/O, 1/I/L: si detta e si copia a mano
INVITE_DAYS = 7
USER_RE = re.compile(r"^[A-Za-z0-9._-]{3,32}$")
nd_jwt = {"token": None, "at": 0}
reg_failed, reg_done = {}, {}  # ip -> istanti: tentativi falliti e account creati


def nd_admin():
    if os.environ.get("NAVIDROME_ADMIN_USER") and os.environ.get("NAVIDROME_ADMIN_PASS"):
        return {"user": os.environ["NAVIDROME_ADMIN_USER"], "pass": os.environ["NAVIDROME_ADMIN_PASS"], "source": "env"}
    c = read_json(ND_ADMIN_FILE)
    return dict(c, source="file") if c and c.get("user") and c.get("pass") else None


def nd_login(user, password):
    """JWT dell'API nativa di Navidrome, e se l'utente è amministratore."""
    r = http.post(f"{NAVIDROME_URL}/auth/login", json={"username": user, "password": password}, timeout=10)
    if r.status_code == 401:
        return None, False
    r.raise_for_status()
    d = r.json()
    return d.get("token"), bool(d.get("isAdmin"))


def nd_create_user(username, password):
    """Crea un utente normale su Navidrome. Il JWT dell'amministratore si rinnova se scaduto."""
    adm = nd_admin()
    if not adm:
        raise PermissionError("Registrazione non configurata")
    for attempt in (0, 1):
        if not nd_jwt["token"] or attempt:
            nd_jwt["token"], is_admin = nd_login(adm["user"], adm["pass"])
            if not nd_jwt["token"] or not is_admin:
                raise PermissionError("Le credenziali dell'amministratore di Navidrome non valgono più")
        r = http.post(f"{NAVIDROME_URL}/api/user", timeout=10, headers={"X-ND-Authorization": f"Bearer {nd_jwt['token']}"},
                      json={"userName": username, "name": username, "password": password, "isAdmin": False})
        if r.status_code == 401 and not attempt:
            continue
        if r.status_code == 400 and "unique" in r.text:
            raise ValueError("Questo nome utente esiste già: scegline un altro, oppure accedi.")
        r.raise_for_status()
        return
    raise PermissionError("Navidrome rifiuta le credenziali dell'amministratore")


def reg_mode():
    if not nd_admin():
        return "chiusa"
    r = db.one("SELECT value FROM settings WHERE key = 'register_mode'")
    return r["value"] if r and r["value"] in REG_MODES else "invito"


def norm_code(c):
    return re.sub(r"[^A-Z0-9]", "", str(c or "").upper())[:16]


@app.get("/api/register/info")
def register_info():
    m = reg_mode()
    return jsonify(mode=m, open=m != "chiusa", needsCode=m == "invito", name=NAME)


@app.post("/api/register")
def register():
    ip, now = client_ip(), time.time()
    recent = [t for t in reg_failed.get(ip, []) if now - t < 600]
    if len(recent) >= 10:
        return jsonify(error="Troppi tentativi: riprova fra qualche minuto."), 429
    made = [t for t in reg_done.get(ip, []) if now - t < 3600]
    if len(made) >= 20:  # gli amici sulla stessa Wi-Fi escono con lo stesso indirizzo
        return jsonify(error="Troppi account creati da qui: riprova più tardi."), 429

    def fail(msg, code=400):
        reg_failed[ip] = recent + [now]
        return jsonify(error=msg), code

    mode = reg_mode()
    if mode == "chiusa":
        return jsonify(error="La registrazione su questo server è chiusa: chiedi un account a chi lo gestisce."), 403
    d = request.get_json(silent=True) or {}
    username, password = str(d.get("username") or "").strip(), str(d.get("password") or "")
    if not USER_RE.match(username):
        return fail("Il nome utente va da 3 a 32 caratteri: lettere, cifre, punto, trattino e trattino basso.")
    if len(password) < 8 or len(password) > 200:
        return fail("La password deve avere almeno 8 caratteri.")
    code = norm_code(d.get("code"))
    if mode == "invito":
        if not code:
            return fail("Serve un codice d'invito: chiedilo a chi gestisce il server.")
        # l'invito si prenota prima di creare l'utente: due amici con lo stesso codice, ne passa uno solo
        took = db.conn().execute("UPDATE invites SET used_by = ?, used_at = ? WHERE code = ? AND used_by IS NULL "
                                 "AND revoked = 0 AND expires > ?", (username, now, code, now)).rowcount
        if not took:
            inv = db.one("SELECT used_by, revoked, expires FROM invites WHERE code = ?", code)
            why = ("Questo invito è già stato usato." if inv and inv["used_by"] else "Questo invito è stato revocato." if inv and inv["revoked"]
                   else "Questo invito è scaduto: chiedine uno nuovo." if inv else "Codice d'invito non valido.")
            return fail(why, 403)
    try:
        nd_create_user(username, password)
    except ValueError as e:
        if mode == "invito":
            db.run("UPDATE invites SET used_by = NULL, used_at = NULL WHERE code = ?", code)
        return fail(str(e), 409)
    except (PermissionError, requests.RequestException) as e:
        if mode == "invito":
            db.run("UPDATE invites SET used_by = NULL, used_at = NULL WHERE code = ?", code)
        msg = str(e) if isinstance(e, PermissionError) else "Il server musicale non risponde"
        return jsonify(error=msg + ": avvisa chi gestisce il server."), 502
    reg_done[ip] = made + [now]
    # con l'invito il primo accesso entra fidato, senza aspettare l'approvazione
    return jsonify(ok=True, username=username, **({"grant": dispositivi.registered(username)} if mode == "invito" else {})), 201


@app.get("/api/register/settings")
def register_settings():
    adm = nd_admin()
    stored = db.one("SELECT value FROM settings WHERE key = 'register_mode'")
    return jsonify(mode=reg_mode(), chosen=stored["value"] if stored else "invito", configured=bool(adm),
                   source=adm["source"] if adm else None, adminUser=adm["user"] if adm else None)


@app.put("/api/register/settings")
def register_settings_put():
    d = request.get_json(silent=True) or {}
    if d.get("user") or d.get("password"):
        if nd_admin() and nd_admin()["source"] == "env":
            return jsonify(error="Le credenziali arrivano dalle variabili d'ambiente del server: cambiale lì."), 409
        user, password = str(d.get("user") or "").strip(), str(d.get("password") or "")
        try:
            tok, is_admin = nd_login(user, password)
        except (requests.RequestException, ValueError):
            return jsonify(error="Il server musicale non risponde"), 502
        if not tok:
            return jsonify(error="Utente o password di Navidrome errati."), 400
        if not is_admin:
            return jsonify(error="Questo utente non è amministratore di Navidrome."), 400
        fd = os.open(ND_ADMIN_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump({"user": user, "pass": password}, f)
        os.chmod(ND_ADMIN_FILE, 0o600)
        nd_jwt.update(token=tok, at=time.time())
    if d.get("clear") and os.path.exists(ND_ADMIN_FILE):
        os.remove(ND_ADMIN_FILE)
        nd_jwt.update(token=None)
    if d.get("mode") in REG_MODES:
        db.run("INSERT INTO settings VALUES ('register_mode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", d["mode"])
    return register_settings()


@app.get("/api/register/invites")
def invites_list():
    now = time.time()
    rows = db.all_("SELECT * FROM invites ORDER BY created DESC LIMIT 50")
    out = []
    for r in rows:
        state = ("usato" if r["used_by"] else "revocato" if r["revoked"] else "scaduto" if r["expires"] <= now else "attivo")
        out.append(dict(code=r["code"], created=r["created"], expires=r["expires"], usedBy=r["used_by"], usedAt=r["used_at"], state=state))
    return jsonify(out)


@app.post("/api/register/invites")
def invites_create():
    code = "".join(secrets.choice(INVITE_ALPHABET) for _ in range(8))
    now = time.time()
    db.run("INSERT INTO invites (code, created, expires, by) VALUES (?, ?, ?, ?)", code, now, now + INVITE_DAYS * 86400, g.who["user"])
    return jsonify(code=code, expires=now + INVITE_DAYS * 86400, state="attivo"), 201


@app.delete("/api/register/invites/<code>")
def invites_revoke(code):
    db.run("UPDATE invites SET revoked = 1 WHERE code = ? AND used_by IS NULL", norm_code(code))
    return jsonify(ok=True)


def clean_segment(s, fallback):
    s = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", (s or "").strip()).strip(". ")
    return s[:80] or fallback


# ------------------------------------------------------------------ proxy Navidrome
PASS_REQ = ("range", "if-range", "if-none-match", "if-modified-since", "user-agent", "accept", "content-type")
PASS_RESP = ("content-type", "content-length", "content-range", "accept-ranges", "cache-control",
             "etag", "last-modified", "content-disposition", "x-content-duration")


# ─── PERCHÉ credenziali sbagliate si fermano qui ───
# Navidrome blocca un utente dopo pochi accessi falliti dallo stesso indirizzo, e per Navidrome tutti i dispositivi
# arrivano da Armony: un telefono rimasto con la password vuota (voce revocata) che salta un brano dopo l'altro ha
# bloccato "gg" anche sul computer ("Too many failed login attempts", 10/10). Credenziali vuote non arrivano mai a
# Navidrome; quelle già rifiutate più volte (stesso indirizzo, utente e credenziali) si rifiutano qui per 5 minuti
BAD_AUTH = {}  # (ip, utente, impronta delle credenziali) -> [rifiuti confermati, ultimo]
BAD_AUTH_MAX, BAD_AUTH_TTL = 3, 300
BAD_USER_MAX = 5  # rifiuti per (indirizzo, utente) con credenziali qualsiasi: chi prova password diverse si ferma qui
bad_lock = threading.Lock()


def auth_key(val):
    t, salt, pw = val("t"), val("s"), val("p")
    if not val("u") or not ((t and salt) or (pw and pw != "enc:")):
        return None  # niente da provare: si rifiuta senza chiedere a Navidrome
    return (client_ip(), val("u").lower(), hashlib.sha1(f"{t}|{salt}|{pw}".encode()).hexdigest()[:16])


def auth_bad(k, add=False):
    now = time.time()
    with bad_lock:
        if add:
            e = BAD_AUTH.setdefault(k, [0, now])
            e[0], e[1] = e[0] + 1, now
            if len(BAD_AUTH) > 5000:
                for x in [x for x, v in BAD_AUTH.items() if now - v[1] > BAD_AUTH_TTL]:
                    BAD_AUTH.pop(x, None)
            return e[0]
        e = BAD_AUTH.get(k)
        if e and now - e[1] > BAD_AUTH_TTL:
            BAD_AUTH.pop(k, None)
            return 0
        return e[0] if e else 0


@app.route("/rest/<path:p>", methods=["GET", "POST"])
@app.route("/share/<path:p>", methods=["GET"])
def proxy(p):
    prefix = request.path.split("/")[1]
    dev, args, pm, who, ak = None, request.args, None, None, None
    m = p.rsplit("/", 1)[-1].removesuffix(".view")
    if prefix == "rest":
        # /share resta pubblica (link condivisi di Navidrome); /rest vuole un dispositivo fidato: gettone k (audio e
        # copertine non mandano intestazioni) o X-Token. Le credenziali Subsonic da sole valgono solo per i client
        # senza chiave, se l'amministratore li accetta da qui, e mai col sale di un dispositivo revocato o con chiave
        form = urllib.parse.parse_qs(request.get_data(cache=True, as_text=True)) if request.method == "POST" and "form" in (request.content_type or "") else {}
        val = lambda n: args.get(n) or (form.get(n) or [""])[0]
        who = identity(request.headers.get("X-Token"), val("k"))
        if who:
            g.who = who  # per il registro della sessione (diagnosi.req_seen)
            if who["user"] and val("u") and val("u").lower() != who["user"].lower():
                return jsonify(error="Questo dispositivo è di un altro utente."), 403
            dev = who["dev"]
        elif g.why or val("k") or dispositivi.rest_salt_blocked(val("s")):  # un gettone che non vale non ripiega sulle credenziali
            return dispositivi.deny()
        elif not dispositivi.legacy_ok():
            g.why = dispositivi.legacy_why()
            return dispositivi.deny()
        # permessi dell'utente (utenti.py): anche per le app Subsonic senza chiave, riconosciute dal nome utente
        user = (who or {}).get("user") or val("u")
        pm = who["perm"] if who and who.get("user") else utenti.perms(user) if user else None
        is_json = val("f") == "json"
        if pm and m in utenti.WRITE and not pm.get(utenti.WRITE[m], True):
            body, mt = utenti.subsonic_error(is_json, 50, f"«{utenti.PERMS[utenti.WRITE[m]][0]}» non è abilitato per il tuo utente")
            return Response(body, mimetype=mt)
        hide_pl = bool(pm and not pm.get("vedipl", True) and m in ("getPlaylists", "getPlaylist"))
        ak = auth_key(val)
        uk = ak and (ak[0], ak[1], "*")
        # il limite per utente vale per chi entra con le sole credenziali: un dispositivo con chiave (who) non viene
        # fermato dagli errori di un'app vecchia dello stesso utente dietro lo stesso indirizzo di casa
        if not ak or auth_bad(ak) >= BAD_AUTH_MAX or (not who and auth_bad(uk) >= BAD_USER_MAX):
            if ak is None or auth_bad(ak) == BAD_AUTH_MAX:
                diagnosi.log("avviso", "accesso", f"credenziali {'vuote' if ak is None else 'rifiutate più volte'} fermate prima di Navidrome",
                             f"utente {val('u') or '?'}, client {val('c') or '?'}, {m}", user=val("u") or None, dev=dev)
            body, mt = utenti.subsonic_error(is_json, 40, "Wrong username or password")
            return Response(body, mimetype=mt, status=401 if m in ("stream", "download", "getCoverArt", "hls") else 200)
        args = [(a, b) for a, b in request.args.items(multi=True) if a not in ("k", "_r")]  # né il gettone né il numero della richiesta
    headers = {k: v for k, v in request.headers.items() if k.lower() in PASS_REQ}
    headers["Accept-Encoding"] = "identity"
    headers["X-Forwarded-For"] = client_ip()
    headers["X-Forwarded-Host"] = request.host
    headers["X-Forwarded-Proto"] = request.scheme
    # audio e scaricamenti possono durare (transcodifica lenta, file grandi); il resto no: una chiamata JSON appesa a un
    # Navidrome bloccato tiene un thread, e con il limite di 10 minuti un riavvio di Navidrome esauriva tutti i thread
    long = m in ("stream", "download", "getCoverArt", "hls") or prefix == "share"
    for attempt in (0, 1):
        try:
            r = http.request(request.method, f"{NAVIDROME_URL}/{prefix}/{p}", params=args,
                             data=request.get_data() if request.method == "POST" else None,
                             headers=headers, stream=True, timeout=(5, 600 if long else 30))
        except requests.RequestException:
            return jsonify(error="Il server musicale non risponde"), 502
        # ─── PERCHÉ un secondo tentativo ───
        # Con il suo database occupato (scansioni, playlist riscritte) Navidrome risponde per un attimo "credenziali
        # errate" (codice 40) anche a credenziali giuste: il brano saltava e l'app diceva "utente o password errati".
        # Solo per le risposte d'errore brevi in JSON o XML, una volta, dopo un attimo
        ct = r.headers.get("content-type") or ""
        if attempt or prefix != "rest" or not ("json" in ct or "xml" in ct) or int(r.headers.get("content-length") or 0) > 2000:
            break
        body = r.content
        if b'"code":40' not in body and b'code="40"' not in body:
            r._content_consumed, r._content = True, body
            break
        if ak and auth_bad(ak):  # già rifiutate prima: non è Navidrome occupato, niente secondo tentativo
            r._content_consumed, r._content = True, body
            break
        r.close()
        time.sleep(0.8)
    if prefix == "rest" and r.status_code == 200 and int(r.headers.get("content-length") or 0) <= 2000 and \
            ("json" in (r.headers.get("content-type") or "") or "xml" in (r.headers.get("content-type") or "")):
        b40 = r.content
        r._content_consumed, r._content = True, b40
        if ak and (b'"code":40' in b40 or b'code="40"' in b40):
            auth_bad(ak, add=True)
            if not who and auth_bad((ak[0], ak[1], "*"), add=True) == BAD_USER_MAX:
                diagnosi.log("avviso", "accesso", f"troppi accessi falliti per {ak[1]} da {ak[0]}: fermati per 5 minuti", user=ak[1])  # rifiuto confermato (anche dopo il secondo tentativo)
    out = {k: v for k, v in r.headers.items() if k.lower() in PASS_RESP}
    if prefix == "rest" and hide_pl and r.status_code == 200:  # solo le sue playlist, in JSON o in XML
        body = utenti.filter_playlists(m, r.content, "json" in (r.headers.get("content-type") or ""), user)
        r.close()
        out.pop("content-length", None)
        return Response(body, status=200, headers=out)
    if prefix == "rest" and m in ("createPlaylist", "updatePlaylist") and r.status_code == 200:
        # risposta piccola: letta intera per sapere se è andata, poi l'attività in un thread a parte
        body = r.content
        q = urllib.parse.parse_qs(request.query_string.decode(errors="replace"))
        if request.method == "POST" and "form" in (request.content_type or ""):
            for k, v in urllib.parse.parse_qs(request.get_data(as_text=True)).items():
                q.setdefault(k, []).extend(v)
        threading.Thread(target=pl_attivita, args=(m, q, body), daemon=True).start()
        return Response(body, status=r.status_code, headers=out)
    # JSON (risposte Subsonic): letto intero, così comprimi() lo può comprimere; audio e copertine restano in streaming
    if prefix == "rest" and "json" in (r.headers.get("content-type") or ""):
        body = r.content
        r.close()
        out.pop("content-length", None)
        return Response(body, status=r.status_code, headers=out)
    # flussi audio in corso, per lo stato del server (chi ascolta, a che qualità, quanti byte)
    who = (g.get("who") or {}).get("user") or request.args.get("u")

    def body():
        # aperto qui dentro: con HEAD o 304 il generatore non parte e il flusso non deve restare contato
        fk = diagnosi.flusso_apri(who, request.args.get("id"), request.args.get("format") or "raw") if m in ("stream", "download") and prefix == "rest" else None
        try:
            for chunk in r.iter_content(64 * 1024):
                if dev and dev in dispositivi.CUT:
                    break  # revocato mentre ascoltava: l'audio si ferma qui, non a fine brano
                if fk:
                    diagnosi.flusso_byte(fk, len(chunk))
                yield chunk
        finally:
            r.close()
            if fk:
                diagnosi.flusso_chiudi(fk)
    return Response(stream_with_context(body()), status=r.status_code, headers=out, direct_passthrough=True)


# ------------------------------------------------------------------ Jam: segnalazione
rooms = {}
cond = threading.Condition()


def same_net(a, b):
    try:
        x, y = ipaddress.ip_address(a), ipaddress.ip_address(b)
    except ValueError:
        return False
    if x == y:
        return True
    if x.version != y.version:
        return False
    if (x.is_private or x.is_loopback) and (y.is_private or y.is_loopback):
        bits = 24 if x.version == 4 else 64
        return ipaddress.ip_network(f"{x}/{bits}", strict=False) == ipaddress.ip_network(f"{y}/{bits}", strict=False)
    return False


def room_or_404(rid):
    if not ID_RE.match(rid):
        abort(400)
    r = rooms.get(rid)
    if not r:
        abort(410)
    return r


JAM_ROOMS_MAX, JAM_RECV_IP, JAM_ROOM_BYTES = 500, 8, 8_000_000
jam_recv_open = collections.Counter()  # indirizzo -> attese /recv in corso (ognuna tiene un thread di waitress)


@app.post("/api/jam/<rid>/open")
def jam_open(rid):
    if not ID_RE.match(rid):
        abort(400)
    if dispositivi.ip_limit("jam-open", 20, 60):
        return dispositivi.too_many(60)
    d = request.get_json(silent=True) or {}
    host = d.get("host", "")
    if not ID_RE.match(host):
        abort(400)
    with cond:
        if rid in rooms and rooms[rid]["host"] != host:
            abort(409)
        if rid not in rooms and len(rooms) >= JAM_ROOMS_MAX:
            return jsonify(error="Troppe Jam aperte sul server: riprova fra poco."), 503
        new = rid not in rooms
        rooms[rid] = dict(id=rid, host=host, name=str(d.get("name", "Jam"))[:60],
                          hostName=str(d.get("hostName", ""))[:40], visible=bool(d.get("visible")),
                          ip=client_ip(), created=time.time(), seen=time.time(),
                          queues=rooms.get(rid, {}).get("queues", {}))
    # il server non conosce il segreto (sta dopo il # del link): annuncia al più il nome di una Jam visibile
    who = identity() if new and request.headers.get("X-Token") else None
    if who:
        vis = bool(d.get("visible"))
        attivita(who["user"], "jam", f"ha aperto la Jam «{str(d.get('name', 'Jam'))[:60]}»" if vis else "ha avviato una Jam",
                 {"amici": 1} if vis else None)
        # una Jam visibile: avviso agli altri utenti del server (chi la apre ha scelto di mostrarsi agli amici)
        if vis and who["user"] and pres_who(who["user"])[0]:
            for r in db.all_("SELECT DISTINCT user FROM devices WHERE state = 'fidato' AND lower(user) != lower(?)", who["user"]):
                notifiche.notifica(r["user"], "jam", f"{pres_who(who['user'])[1]} ha aperto una Jam", f"«{str(d.get('name', 'Jam'))[:60]}»: entra da Jam → Jam vicine",
                                   "#/jam", only_once=f"jam:{rid}")
    return jsonify(ok=True)


@app.post("/api/jam/<rid>/close")
def jam_close(rid):
    d = request.get_json(silent=True) or {}
    with cond:
        r = rooms.get(rid)
        if r and r["host"] == d.get("host"):
            del rooms[rid]
        cond.notify_all()
    return jsonify(ok=True)


@app.post("/api/jam/<rid>/send")
def jam_send(rid):
    d = request.get_json(silent=True) or {}
    frm, to, data = d.get("from", ""), d.get("to", ""), d.get("data")
    if not ID_RE.match(frm) or not isinstance(data, str) or len(data) > 200_000:
        abort(400)
    if dispositivi.ip_limit("jam-send", 1200, 60):
        return dispositivi.too_many(60)
    with cond:
        r = room_or_404(rid)
        to = r["host"] if to == "host" else to
        if not ID_RE.match(to):
            abort(400)
        # code per destinatari e byte totali della stanza limitati: la memoria del server non si riempie di messaggi
        if to not in r["queues"] and len(r["queues"]) >= 100:
            abort(429)
        if sum(len(m["data"]) for qq in r["queues"].values() for m in qq) + len(data) > JAM_ROOM_BYTES:
            abort(429)
        q = r["queues"].setdefault(to, [])
        if len(q) < 400:
            q.append({"from": frm, "data": data})
        cond.notify_all()
    return jsonify(ok=True)


@app.get("/api/jam/<rid>/recv")
def jam_recv(rid):
    peer = request.args.get("peer", "")
    if not ID_RE.match(peer):
        abort(400)
    timeout = min(float(request.args.get("timeout", 25)), 25)
    end, ip = time.time() + timeout, client_ip()
    with cond:
        if jam_recv_open[ip] >= JAM_RECV_IP:
            abort(429)
        jam_recv_open[ip] += 1
    try:
        return jam_wait(rid, peer, end)
    finally:
        with cond:
            jam_recv_open[ip] -= 1
            if jam_recv_open[ip] <= 0:
                del jam_recv_open[ip]


def jam_wait(rid, peer, end):
    with cond:
        while True:
            r = room_or_404(rid)
            if peer == r["host"]:
                r["seen"] = time.time()
            q = r["queues"].get(peer)
            if q:
                r["queues"][peer] = []
                return jsonify(messages=q)
            left = end - time.time()
            if left <= 0:
                return jsonify(messages=[])
            cond.wait(left)


@app.get("/api/jam/ora")
def jam_ora():
    # orologio comune per la Jam "tramite il server": ogni partecipante stima lo scarto col server (stile NTP)
    resp = jsonify(t=time.time() * 1000)
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.get("/api/jam/nearby")
def jam_nearby():
    me = client_ip()  # dal Funnel tutte le richieste vengono da 127.0.0.1: conta l'indirizzo vero
    if not dispositivi.is_local():
        return jsonify([])  # da internet nessuna Jam è «vicina», e gli indirizzi di casa degli altri server non si mostrano
    with cond:
        local = [dict(id=r["id"], name=r["name"], hostName=r["hostName"], base="")
                 for r in rooms.values() if r["visible"] and same_net(me, r["ip"])]
    remote = []
    for s in lan_peers.values():
        if time.time() - s["seen"] < 20:
            remote += [dict(r, base=s["url"], server=s["name"]) for r in s.get("rooms", [])]
    return jsonify(local + remote)


def gc_rooms():
    while True:
        time.sleep(30)
        with cond:
            for rid in [k for k, r in rooms.items() if time.time() - r["seen"] > 90]:
                del rooms[rid]
            cond.notify_all()


# ------------------------------------------------------------------ multicast LAN
lan_peers = {}


def mcast_sender():
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 1)
    while True:
        with cond:
            vis = [dict(id=r["id"], name=r["name"], hostName=r["hostName"]) for r in rooms.values() if r["visible"]]
        msg = json.dumps(dict(armony=1, id=INSTANCE, name=NAME, port=PORT, rooms=vis[:20])).encode()
        try:
            sock.sendto(msg, (MCAST_GRP, MCAST_PORT))
        except OSError:
            pass
        time.sleep(5)


def mcast_listener():
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind(("", MCAST_PORT))
    mreq = struct.pack("4sl", socket.inet_aton(MCAST_GRP), socket.INADDR_ANY)
    sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, mreq)
    while True:
        try:
            data, addr = sock.recvfrom(16384)
            m = json.loads(data)
            if m.get("armony") == 1 and m.get("id") != INSTANCE:
                lan_peers[m["id"]] = dict(name=str(m.get("name"))[:60], url=f"http://{addr[0]}:{int(m.get('port', 8080))}",
                                          rooms=m.get("rooms", [])[:20], seen=time.time())
        except (OSError, ValueError, KeyError):
            continue


@app.get("/api/lan/servers")
def lan_servers():
    # gli indirizzi della rete di casa solo a chi è in casa (o su Tailscale)
    return jsonify({"self": dict(name=NAME, multicast=MULTICAST),
                    "peers": [dict(name=s["name"], url=s["url"]) for s in lan_peers.values() if time.time() - s["seen"] < 20] if dispositivi.is_local() else []})


# ------------------------------------------------------------------ storico e preferenze per utente
HIST_FIELDS = ("id", "title", "artist", "artistId", "album", "albumId", "coverArt", "duration", "genre")


def user_or_400():
    # l'accesso di emergenza (ARMONY_TOKEN) non è un utente: non ha storico né preferenze
    if not g.who["user"]:
        abort(app.make_response((jsonify(error="Serve l'accesso di un utente, non il codice di emergenza"), 400)))
    return g.who["user"]


@app.post("/api/history")
def history_add():
    # idempotente: lo stesso ascolto (hid = dispositivo:istante) mandato due volte resta uno
    u, items = user_or_400(), request.get_json(silent=True) or []
    if not isinstance(items, list) or len(items) > 1000:
        return jsonify(error="Al massimo 1000 ascolti per richiesta"), 400
    rows = []
    for x in items:
        if not isinstance(x, dict) or not isinstance(x.get("hid"), str) or not isinstance(x.get("ts"), (int, float)):
            continue
        data = {k: x[k] for k in HIST_FIELDS if isinstance(x.get(k), (str, int, float))}
        rows.append((u, x["hid"][:80], float(x["ts"]), json.dumps(data)[:4000]))
    db.conn().executemany("INSERT OR IGNORE INTO history (user, hid, ts, data) VALUES (?, ?, ?, ?)", rows)
    return jsonify(ok=True, received=len(rows))


@app.get("/api/history")
def history_list():
    # a pagine per numero progressivo: il client chiede solo ciò che non ha ancora visto
    u, since = user_or_400(), int(request.args.get("since", 0) or 0)
    rows = db.all_("SELECT seq, hid, ts, data FROM history WHERE user = ? AND seq > ? ORDER BY seq LIMIT 2000", u, since)
    items = [dict(json.loads(r["data"]), hid=r["hid"], ts=r["ts"]) for r in rows]
    return jsonify(items=items, next=rows[-1]["seq"] if rows else since, more=len(rows) == 2000)


@app.delete("/api/history")
def history_clear():
    db.run("DELETE FROM history WHERE user = ?", user_or_400())
    return jsonify(ok=True)


@app.get("/api/prefs")
def prefs_get():
    r = db.one("SELECT data, updated FROM prefs WHERE user = ?", user_or_400())
    return jsonify(data=json.loads(r["data"]) if r else None, updated=r["updated"] if r else 0)


@app.put("/api/prefs")
def prefs_put():
    # vince la modifica più recente: il client manda l'istante in cui ha cambiato le preferenze
    u, d = user_or_400(), request.get_json(silent=True) or {}
    if not isinstance(d.get("data"), dict) or not isinstance(d.get("updated"), (int, float)):
        return jsonify(error="Preferenze non valide"), 400
    data = json.dumps(d["data"])
    if len(data) > 20000:
        return jsonify(error="Preferenze troppo grandi"), 400
    db.run("INSERT INTO prefs VALUES (?, ?, ?) ON CONFLICT(user) DO UPDATE SET data = excluded.data, "
           "updated = excluded.updated WHERE excluded.updated > prefs.updated", u, data, float(d["updated"]))
    pcache.pop(u, None)  # il nome da mostrare agli altri (nick) può essere cambiato
    return prefs_get()


# ------------------------------------------------------------------ dal vivo: un solo dispositivo suona, gli altri sono telecomandi
# Ogni dispositivo di un utente tiene aperto un canale SSE. Lo stato (brano, play/pausa, posizione)
# va a tutti gli altri suoi dispositivi; un comando va solo al dispositivo indicato.
# Tutto in memoria: dopo un riavvio i dispositivi si ricollegano da soli (EventSource) e ripubblicano.
lconns = {}    # utente -> {id connessione: {"device", "name", "q"}}
lstates = {}   # utente -> {dispositivo: ultimo stato}
llock = threading.Lock()
# ─── PERCHÉ una casella dei comandi ───
# Un comando ("suona qui la mia coda") mandato mentre il canale del destinatario si sta riaprendo (Funnel che cade,
# telefono che torna dallo sfondo) andava perso, e chi lo mandava suonava anche lui. Ora resta qui finché il
# destinatario non lo conferma (/api/live/ack) per LIVE_CMD_TTL secondi: arriva nel "hello" del canale riaperto o
# con /api/live/stato?device=…; chi lo ha mandato ne chiede lo stato e, se lo annulla (DELETE), non parte più
lcmds = {}     # utente -> {id: {"to", "cmd", "value", "from", "ts", "done"}}
LIVE_CMD_TTL = 30
LIVE_MAX_USER = 8  # canali dal vivo per utente (ognuno tiene un thread di waitress)
LIVE_BEAT_MAX = 120  # secondi senza battito prima di dare per sparito un dispositivo (Android in sottofondo batte anche 1/min)
LIVE_FIELDS = ("playing", "position", "duration", "rate", "track", "solo", "shuffle", "repeat", "next", "left", "radio", "since", "volume")


def cmd_pending(u, dev, now):
    """I comandi per quel dispositivo non ancora confermati né annullati (da chiamare con llock)."""
    box = lcmds.get(u, {})
    for i in [i for i, c in box.items() if now - c["ts"] > 120]:
        box.pop(i, None)
    return [{"type": "cmd", "id": i, "cmd": c["cmd"], "value": c["value"], "from": c["from"]}
            for i, c in box.items() if c["to"] == dev and not c["done"] and now - c["ts"] < LIVE_CMD_TTL]


def live_put(user, msg, only=None, skip=None):
    data = json.dumps(msg)
    with llock:
        for c in lconns.get(user, {}).values():
            if (only and c["device"] != only) or (skip and c["device"] == skip):
                continue
            try:
                c["q"].put_nowait(data)
            except queue.Full:
                pass  # un dispositivo che non legge non deve bloccare gli altri


def live_kick(match, msg):
    """Chiude subito i canali dal vivo che corrispondono (dispositivo revocato): ricevono msg e non si ricollegano."""
    data = json.dumps(msg)
    with llock:
        for conns in lconns.values():
            for c in conns.values():
                if match(c):
                    c["stop"] = True
                    try:
                        c["q"].put_nowait(data)
                    except queue.Full:
                        pass


def live_notify(user, msg):
    # ai dispositivi dell'utente e a quelli degli amministratori
    data = json.dumps(msg)
    with llock:
        for u, conns in lconns.items():
            for c in conns.values():
                if u == user or c.get("admin"):
                    try:
                        c["q"].put_nowait(data)
                    except queue.Full:
                        pass


@app.get("/api/live")
def live_stream():
    u = user_or_400()
    dev = (request.args.get("device") or "")[:40]
    if not ID_RE.match(dev):
        return jsonify(error="Dispositivo non valido"), 400
    name = (request.args.get("name") or "Dispositivo")[:40]
    # hb=1: il client manda battiti (/api/live/beat) e riceve {"type":"ping"} al posto del commento
    hb = request.args.get("hb") == "1"
    cid, q = uuid.uuid4().hex, queue.Queue(maxsize=200)
    primo = not live_connesso(u)  # nessun dispositivo di questo utente era collegato: per l'avviso «è in linea»
    # con una chiave API (chiavi.py) il programma osserva: riceve tutto ma non è un dispositivo per gli altri
    oss = g.who.get("chiave")
    me = {"device": dev, "name": name, "q": q, "hb": hb, "seen": time.time(), "chiave": oss,
          "dev": g.who.get("dev"), "admin": g.who["admin"], "keyed": g.who.get("keyed", True), "net": dispositivi.net(), "t0": time.time()}
    with llock:
        old = [c for c in lconns.get(u, {}).values() if c["device"] == dev]
        if hb:
            # lo stesso dispositivo si ricollega: le connessioni vecchie sono fantasmi (app uccisa, rete cambiata)
            # o un'altra scheda dello stesso browser, che riceve "kicked" e non si ricollega da sola
            for c in old:
                c["stop"] = True
                try:
                    c["q"].put_nowait(json.dumps({"type": "kicked"}))
                except queue.Full:
                    pass
            if old:
                lstates.get(u, {}).pop(dev, None)  # lo stato era della sessione di prima
        lconns.setdefault(u, {})[cid] = me
        # un utente con troppi canali aperti (schede dimenticate, un client difettoso) occupa i thread di tutti: oltre
        # LIVE_MAX_USER si chiude il più vecchio, che riceve "kicked" come un'altra scheda dello stesso dispositivo
        mine = sorted((c for c in lconns[u].values() if not c.get("stop")), key=lambda c: c["t0"])
        for c in mine[:max(0, len(mine) - LIVE_MAX_USER)]:
            c["stop"] = True
            try:
                c["q"].put_nowait(json.dumps({"type": "kicked"}))
            except queue.Full:
                pass
        others = {c["device"]: c["name"] for c in lconns[u].values() if c["device"] != dev and not c.get("chiave")}
        hello = {"type": "hello", "devices": [{"device": d, "name": n} for d, n in others.items()] + casa.per(me),
                 "states": [s for d, s in lstates.get(u, {}).items() if d != dev], "cmds": cmd_pending(u, dev, time.time())}
    if old and hb and not oss:
        pres_gone(u, dev)
    # presenza e attività di tutto il server: chi si collega vede subito chi sta ascoltando
    with alock:
        recent = [act_pub(a) for a in acts]
    san_ts, san_full = sanifica_meta()
    hello = json.dumps({**hello, "presence": pres_all(), "activity": [a for a in recent if pres_who(a["user"])[0]],
                        "share": pres_who(u)[0], "now": time.time(), "radio": radio.all_summaries(),
                        "sanifica_ts": san_ts, "sanifica_full": san_full})
    if (not old or hb) and not oss:  # dopo un fantasma "join" dice agli altri di dimenticare lo stato vecchio
        live_put(u, {"type": "join", "device": dev, "name": name}, skip=dev)
    if primo and not oss:
        notifiche.collegato(u, name)

    def gen():
        try:
            yield f"retry: 3000\ndata: {hello}\n\n"
            while True:
                try:
                    yield f"data: {q.get(timeout=15)}\n\n"
                except queue.Empty:
                    # tiene viva la connessione attraverso proxy e NAT; il ping arriva anche al codice del client
                    yield 'data: {"type": "ping"}\n\n' if hb else ": ancora qui\n\n"
                if me.get("stop"):
                    break  # sostituita da una connessione nuova dello stesso dispositivo
                if hb and time.time() - me["seen"] > LIVE_BEAT_MAX:
                    break  # nessun battito: il dispositivo è sparito senza chiudere (TCP mezzo aperto)
        finally:
            with llock:
                lconns.get(u, {}).pop(cid, None)
                gone = not oss and not any(c["device"] == dev for c in lconns.get(u, {}).values())
                if gone:
                    lstates.get(u, {}).pop(dev, None)
            if gone:
                live_put(u, {"type": "gone", "device": dev})
                pres_gone(u, dev)
                radio.device_gone(u, dev)
            if not oss and not live_connesso(u):
                notifiche.scollegato(u)

    return Response(stream_with_context(gen()), mimetype="text/event-stream",
                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.post("/api/live/beat")
def live_beat():
    # battito dei client con hb=1; 404 = il server non ha più il loro canale: il client si ricollega
    u, d = user_or_400(), request.get_json(silent=True) or {}
    dev, n = str(d.get("device") or ""), 0
    with llock:
        for c in lconns.get(u, {}).values():
            if c["device"] == dev and not c.get("stop"):
                c["seen"], n = time.time(), n + 1
    return jsonify(ok=True) if n else (jsonify(error="Canale non aperto"), 404)


@app.post("/api/live/state")
def live_state():
    u, d = user_or_400(), request.get_json(silent=True) or {}
    dev = str(d.get("device") or "")
    if not ID_RE.match(dev):
        return jsonify(error="Dispositivo non valido"), 400
    st = {k: d[k] for k in LIVE_FIELDS if k in d}
    st.update(device=dev, name=str(d.get("name") or "Dispositivo")[:40], at=time.time())
    if len(json.dumps(st)) > 48000:  # con i prossimi 50 brani della coda
        return jsonify(error="Stato troppo grande"), 400
    with llock:
        lstates.setdefault(u, {})[dev] = st
    live_put(u, {"type": "state", "state": st}, skip=dev)
    pres_update(u, st)
    return jsonify(ok=True)


@app.get("/api/live/stato")
def live_stato():
    """Dispositivi collegati e stati di questo utente, come nel "hello": per chi teme di aver perso dei messaggi
    (canale caduto in silenzio) e deve decidere se un comando è arrivato prima di suonare in due (capacità "livestato")."""
    u, now = user_or_400(), time.time()
    dev, cid = request.args.get("device") or "", request.args.get("cmd") or ""
    with llock:
        devs = {c["device"]: c["name"] for c in lconns.get(u, {}).values() if not c.get("stop") and not c.get("chiave")}
    devs.update({x["device"]: x["name"] for x in casa.per({"net": dispositivi.net(), "admin": g.who["admin"]})})
    with llock:
        states = list(lstates.get(u, {}).values())
        cmds = cmd_pending(u, dev, now) if dev else []  # canale che non regge: i comandi arrivano anche così
        c = lcmds.get(u, {}).get(cid)
        cmd = {"id": cid, "done": c["done"], "age": now - c["ts"]} if c else None
    return jsonify(devices=[{"device": d, "name": n} for d, n in devs.items()], states=states, cmds=cmds, cmd=cmd, now=now)


@app.post("/api/live/ack")
def live_ack():
    """Il destinatario ha eseguito il comando: non si consegna più."""
    u, i = user_or_400(), str((request.get_json(silent=True) or {}).get("id") or "")
    with llock:
        c = lcmds.get(u, {}).get(i)
        if c and not c["done"]:
            c["done"] = "eseguito"
    return jsonify(ok=bool(c), done=c["done"] if c else None)


@app.delete("/api/live/cmd/<i>")
def live_cmd_cancel(i):
    """Chi lo ha mandato ci rinuncia (suona lui): se non era ancora arrivato, non arriverà più."""
    u = user_or_400()
    with llock:
        c = lcmds.get(u, {}).get(i)
        was = c["done"] if c else None
        if c and not c["done"]:
            c["done"] = "annullato"
    return jsonify(ok=bool(c), done=was or ("annullato" if c else None))


@app.post("/api/live/cmd")
def live_cmd():
    u, d = user_or_400(), request.get_json(silent=True) or {}
    to, cmd = str(d.get("to") or ""), str(d.get("cmd") or "")
    # transfer: "suona questa coda da qui"; handoff: "passa la tua coda a quel dispositivo"; skipto: "suona l'n-esimo dei prossimi"
    # enqueue/playnext: brani in coda da un telecomando (capacità "liveq"), value = {"tracks": [...]}
    if cmd not in ("play", "pause", "toggle", "next", "prev", "seek", "shuffle", "repeat", "transfer", "handoff", "skipto", "enqueue", "playnext", "volume"):
        return jsonify(error="Comando non valido"), 400
    if casa.esiste(to):
        try:
            return jsonify(ok=True, id=manda_cmd(u, to, cmd, d.get("value"), str(d.get("from") or "")[:40]))
        except (ValueError, RuntimeError, requests.RequestException) as e:
            return jsonify(error=str(e)[:200]), 409
    with llock:
        present = any(c["device"] == to and not c.get("chiave") for c in lconns.get(u, {}).values())
    if not present:
        return jsonify(error="Quel dispositivo non è più collegato."), 404
    value = d.get("value")
    if not isinstance(value, (int, float, dict)) or len(json.dumps(value)) > 600_000:  # una coda di 1000 brani
        value = None
    return jsonify(ok=True, id=manda_cmd(u, to, cmd, value, str(d.get("from") or "")[:40]))


def manda_cmd(u, to, cmd, value=None, frm="bot"):
    """Un comando a un dispositivo dell'utente (da un telecomando o dal bot): arriva dal canale dal vivo. Le TV di casa
    lo eseguono subito sul server (casa.py), e il comando risulta già eseguito."""
    i = uuid.uuid4().hex[:12]
    if casa.esiste(to):
        casa.comando(u, to, cmd, value)
        with llock:
            lcmds.setdefault(u, {})[i] = {"to": to, "cmd": cmd, "value": None, "from": frm, "ts": time.time(), "done": "eseguito"}
        return i
    with llock:
        lcmds.setdefault(u, {})[i] = {"to": to, "cmd": cmd, "value": value, "from": frm, "ts": time.time(), "done": None}
    live_put(u, {"type": "cmd", "id": i, "cmd": cmd, "value": value, "from": frm}, only=to)
    return i


# ------------------------------------------------------------------ presenza e attività: chi ascolta cosa, su tutto il server
# Niente canale nuovo: ogni dispositivo collegato tiene già un thread per /api/live. A tutti gli utenti collegati
# arriva {"type":"presence"} quando qualcuno cambia brano, mette play o pausa o salta (non a ogni pubblicazione)
# e {"type":"activity"} per download finiti, caricamenti, playlist pubbliche e Jam. Chi spegne "Mostra agli altri
# cosa ascolto" (/api/live/privacy) non compare: lo filtra il server, non il client di chi guarda.
PRES_TRACK = ("id", "title", "artist", "album", "albumId", "artistId", "coverArt", "duration", "serverUrl")
PRES_JUMP = 8  # secondi di scarto dalla posizione attesa che contano come un salto
psent = {}     # (utente, dispositivo) -> (brano, suona, posizione, istante) dell'ultima presenza inoltrata
acts = collections.deque(maxlen=50)  # attività recenti, solo in memoria
alock = threading.Lock()
pcache = {}    # utente -> (condivide, nome da mostrare, istante della lettura)


def pres_who(u):
    # (condivide?, nome da mostrare): il nome è il "nick" delle preferenze, se c'è
    c = pcache.get(u)
    if c and time.time() - c[2] < 60:
        return c[0], c[1]
    hide = db.one("SELECT value FROM settings WHERE key = ?", "nascondi:" + u)
    r = db.one("SELECT data FROM prefs WHERE user = ?", u)
    try:
        nick = str((json.loads(r["data"]) if r else {}).get("nick") or "").strip()[:30]
    except (ValueError, AttributeError):
        nick = ""
    pcache[u] = (not hide, nick or u, time.time())
    return pcache[u][0], pcache[u][1]


def pres_entry(u, st, now=None):
    # la posizione è portata ad "adesso": chi riceve non deve conoscere l'orologio del server
    now = now or time.time()
    t = st["track"] if isinstance(st.get("track"), dict) else {}
    rd = st["radio"] if isinstance(st.get("radio"), dict) else None  # sta ascoltando una Jam Radio
    rate = st.get("rate") if isinstance(st.get("rate"), (int, float)) else 1
    pos = (st.get("position") if isinstance(st.get("position"), (int, float)) else 0) + ((now - st["at"]) * rate if st.get("playing") else 0)
    return {"user": u, "name": pres_who(u)[1], "device": st["device"], "devName": st.get("name"), "playing": bool(st.get("playing")),
            "position": round(pos, 1), "duration": st.get("duration") or t.get("duration") or 0, "rate": rate,
            "track": {k: t[k] for k in PRES_TRACK if k in t}, "since": round(now - st["at"]),
            "radio": {k: str(rd[k])[:200] for k in ("id", "name", "r") if rd.get(k)} if rd else None}


def reset_live_state():
    """Svuota lo stato di ascolto in corso («In ascolto ora») e il feed attività dopo una sanificazione completa."""
    with llock:
        lstates.clear()
    with alock:
        acts.clear()


def sanifica_meta():
    r_ts = db.one("SELECT value FROM settings WHERE key = 'sanifica_ts'")
    r_full = db.one("SELECT value FROM settings WHERE key = 'sanifica_full'")
    try:
        ts = float(r_ts["value"]) if r_ts and r_ts["value"] else 0.0
    except ValueError:
        ts = 0.0
    return ts, (r_full["value"] == "1") if r_full else False


def pres_all():
    with llock:
        items = [(u, dict(st)) for u, d in lstates.items() for st in d.values() if isinstance(st.get("track"), dict)]
    return [pres_entry(u, st) for u, st in items if pres_who(u)[0]]


def pres_put(msg):
    # a tutti gli utenti collegati, non solo ai dispositivi di chi suona
    with llock:
        users = list(lconns)
    for u in users:
        live_put(u, msg)


def live_connesso(u):
    with llock:
        return any(not c.get("stop") and not c.get("chiave") for c in lconns.get(u, {}).values())


def live_suona(u):
    with llock:
        return any(s.get("playing") for s in lstates.get(u, {}).values())


def pres_update(u, st):
    t = st.get("track") if isinstance(st.get("track"), dict) else {}
    tid, playing, now = t.get("id"), bool(st.get("playing")), time.time()
    pos = st.get("position") if isinstance(st.get("position"), (int, float)) else 0
    last = psent.get((u, st["device"]))
    if last and last[0] == tid and last[1] == playing:
        rate = st.get("rate") if isinstance(st.get("rate"), (int, float)) else 1
        if abs(last[2] + ((now - last[3]) * rate if playing else 0) - pos) < PRES_JUMP:
            return  # stesso brano, stesso stato, nessun salto: gli altri stimano l'avanzamento da soli
    psent[(u, st["device"])] = (tid, playing, pos, now)
    if tid and playing and (not last or last[0] != tid or not last[1]):  # comincia o riprende: forse un avviso agli amici
        rd = st.get("radio") if isinstance(st.get("radio"), dict) else None
        notifiche.ascolta(u, t, str(rd.get("name") or "")[:80] if rd else None)
    if tid and pres_who(u)[0]:
        pres_put({"type": "presence", "entry": pres_entry(u, st, now)})


def pres_gone(u, dev):
    if psent.pop((u, dev), None) and pres_who(u)[0]:
        pres_put({"type": "presence", "gone": {"user": u, "device": dev}})


def act_pub(a):
    return {k: v for k, v in a.items() if k != "merge"}


def attivita(u, kind, text, link=None, merge=None, many=None, inc=1, window=600):
    """Un'attività per tutti. Con merge, quelle dello stesso tipo a breve distanza diventano una sola
    ("ha caricato 12 brani"): stesso id, il client la sostituisce invece di aggiungerne una."""
    if not u:
        return  # l'accesso di emergenza non è un utente
    share, name = pres_who(u)
    if not share:
        return
    now = time.time()
    with alock:
        a = next((x for x in acts if merge and x["user"] == u and x["kind"] == kind and x["merge"] == merge and now - x["at"] < window), None)
        nuova = a is None
        if a:
            acts.remove(a)
            a.update(n=a["n"] + inc, at=now, link=link or a["link"], name=name)
        else:
            a = {"id": uuid.uuid4().hex[:10], "user": u, "name": name, "kind": kind, "link": link, "at": now, "n": inc, "merge": merge}
        a["text"] = many.replace("{n}", str(a["n"])) if many and a["n"] > 1 else text
        acts.appendleft(a)
        out = act_pub(a)
        keep = json.dumps(list(acts))
    # salvate: dopo un riavvio (un aggiornamento) il diario degli amici non riparte vuoto
    db.run("INSERT INTO settings (key, value) VALUES ('attivita', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", keep)
    pres_put({"type": "activity", "item": out})
    if nuova and kind in ("download", "upload", "jam", "radio"):  # ai canali dei bot: solo la prima di un gruppo
        emo = {"download": "⬇️", "upload": "⬆️", "jam": "🎉", "radio": "📻"}[kind]
        bot.feed(u, "download" if kind == "upload" else kind, f"{emo} {name} {out['text']}")
    pid = link.get("playlist") if isinstance(link, dict) else None
    if kind == "playlist" and pid and text.startswith(("ha creato", "ha condiviso")):
        notifiche.agli_amici(u, "pl:" + pid, 86400, "📀 {nome} " + text, "", f"#/playlist/{pid}")


def carica_attivita():
    """Le attività degli ultimi 7 giorni salvate prima del riavvio."""
    r = db.one("SELECT value FROM settings WHERE key = 'attivita'")
    try:
        old = json.loads(r["value"]) if r else []
    except ValueError:
        old = []
    with alock:
        for a in reversed([a for a in old if isinstance(a, dict) and time.time() - a.get("at", 0) < 7 * 86400]):
            acts.appendleft(a)


@app.put("/api/live/privacy")
def live_privacy():
    u, d = user_or_400(), request.get_json(silent=True) or {}
    share = d.get("share") is not False
    if share:
        db.run("DELETE FROM settings WHERE key = ?", "nascondi:" + u)
    else:
        db.run("INSERT OR REPLACE INTO settings VALUES (?, '1')", "nascondi:" + u)
    pcache.pop(u, None)
    if share:
        for e in pres_all():
            if e["user"] == u:
                pres_put({"type": "presence", "entry": e})
    else:
        with llock:
            devs = list(lstates.get(u, {}))
        for dev in devs:
            pres_put({"type": "presence", "gone": {"user": u, "device": dev}})
        with alock:
            for a in [x for x in acts if x["user"] == u]:
                acts.remove(a)
        pres_put({"type": "activity", "hide": u})
    return jsonify(share=share)


def pl_attivita(m, q, body):
    # playlist: solo quelle pubbliche (le private restano private); nome e visibilità li chiede a Navidrome come l'utente
    try:
        r = json.loads(body)["subsonic-response"]
        if r.get("status") != "ok":
            return
        pid = (q.get("playlistId") or [None])[0] or (r.get("playlist") or {}).get("id")
        auth = {k: q[k][0] for k in ("u", "t", "s", "p", "v", "c") if q.get(k)}
        pl = http.get(f"{NAVIDROME_URL}/rest/getPlaylist", params=dict(auth, id=pid, f="json"), timeout=10).json()["subsonic-response"]["playlist"]
    except (requests.RequestException, ValueError, KeyError, TypeError):
        return
    if not pl.get("public"):
        return
    u, name, link = auth.get("u"), pl.get("name") or "Playlist", {"playlist": pl.get("id")}
    added = len(q.get("songIdToAdd") or [])
    if m == "createPlaylist" and not q.get("playlistId"):
        attivita(u, "playlist", f"ha creato la playlist «{name}»", link)
    elif (q.get("public") or [""])[0] == "true":
        attivita(u, "playlist", f"ha condiviso la playlist «{name}»", link, merge="pub:" + pl["id"])
    elif added:
        attivita(u, "playlist", f"ha aggiunto {'un brano' if added == 1 else f'{added} brani'} a «{name}»", link, merge="add:" + pl["id"],
                 many=f"ha aggiunto {{n}} brani a «{name}»", inc=added)


# ------------------------------------------------------------------ download
jobs = {}
jlock = threading.Lock()


class Turni:
    """Coda dei download a turni fra utenti: gli esecutori prendono un lavoro per utente alla volta, a giro.
    Con una sola coda l'importazione da 5000 brani di uno faceva aspettare ore il brano singolo di un altro."""

    def __init__(self):
        self.q, self.giro, self.cv = {}, collections.deque(), threading.Condition()

    def put(self, item):
        u = (jobs.get(item[0]) or {}).get("by") or ""
        with self.cv:
            if u not in self.q:
                self.q[u] = collections.deque()
                self.giro.append(u)
            self.q[u].append(item)
            self.cv.notify()

    def get(self, timeout=None):
        with self.cv:
            if not self.cv.wait_for(lambda: self.giro, timeout):
                raise queue.Empty
            u = self.giro.popleft()
            item = self.q[u].popleft()
            if self.q[u]:
                self.giro.append(u)  # in fondo al giro: prima tocca agli altri
            else:
                del self.q[u]
            return item

    def qsize(self):
        with self.cv:
            return sum(len(d) for d in self.q.values())


# una coda e due esecutori fissi: con un'importazione da migliaia di brani un thread per lavoro non regge
jq = Turni()
COOKIES = os.path.join(os.path.dirname(db.PATH), "youtube-cookies.txt")
# PO Token di YouTube: il plugin bgutil di yt-dlp li chiede al servizio "pot" del compose (armony-pot)
POT_URL = os.environ.get("ARMONY_POT_URL", "http://127.0.0.1:4416").rstrip("/")
YT_BLOCCO = "YouTube ha bloccato il server (chiede di confermare che non è un robot): aggiungi i cookie di un account secondario in Impostazioni → YouTube"
# ─── PERCHÉ una pausa e un ritmo ───
# Senza account YouTube regge circa 300 video l'ora per indirizzo; un'importazione da migliaia di brani li supera,
# e da lì ogni richiesta riceve "not a bot". Insistere allunga il blocco: i brani importati aspettano la fine della
# pausa invece di finire tutti in errore, e fra un video e l'altro passa sempre qualche secondo, fra tutti gli esecutori
yt = {"pausa": 0, "ultimo": 0, "attesa": []}
ytlock = threading.Lock()


def yt_opts(**kw):
    """Opzioni comuni a ogni uso di yt-dlp: cookie dell'account secondario, se ci sono, e PO Token."""
    # noprogress: senza, yt-dlp scrive l'avanzamento nei log del container anche con quiet
    return {"quiet": True, "no_warnings": True, "noprogress": True, "cookiefile": COOKIES if os.path.exists(COOKIES) else None,
            "extractor_args": {"youtubepot-bgutilhttp": {"base_url": [POT_URL]}}, **kw}


def yt_bloccato(err):
    return any(k in str(err) for k in ("not a bot", "rate-limited", "rate limited"))


def yt_turno():
    # un video ogni 12 s, fra tutti gli esecutori: 300 l'ora. Con un account il limite è circa 2000 l'ora
    gap = 4 if os.path.exists(COOKIES) else 12
    with ytlock:
        time.sleep(max(0, yt["ultimo"] + gap - time.time()))
        yt["ultimo"] = time.time()


JOB_KEYS = ("url", "mode", "format", "quality", "playlist", "folder", "sponsorblock", "meta", "track", "fed", "sost")
DONE = ("completato", "completato con errori", "errore", "annullato")
jcancel = set()  # id dei lavori fermati dall'utente (/api/jobs/stop-all)


class DownloadCancelled(Exception):
    pass


_NOISE_TITLE_RE = re.compile(
    r"\s*[\(\[](?:official\s*(?:music\s*)?video|official\s*audio|official\s*lyric\s*video|lyric\s*video|lyrics?|audio|video\s*ufficiale|hd|4k|hq|visualizer|explicit|clean|remastered\s*\d*)[\)\]]",
    re.IGNORECASE,
)
_NOISE_ARTIST_RE = re.compile(r"(?:\s*-\s*topic|\s+vevo|\s+official)$", re.IGNORECASE)
_BAD_ALBUM_RE = re.compile(r"^(?:\[?unknown\s*album\]?|sconosciuto|na|n/a|none|null)$", re.IGNORECASE)


def normalizza_testo(s):
    s = unicodedata.normalize("NFC", str(s or ""))
    s = s.replace("\u2019", "'").replace("\u2018", "'").replace("\u201c", '"').replace("\u201d", '"').replace("\u2013", "-").replace("\u2014", "-")
    return re.sub(r"\s+", " ", s).strip()


def normalizza_artista(a):
    a = normalizza_testo(a)
    a = _NOISE_ARTIST_RE.sub("", a).strip(" -·")
    return a[:200]


def normalizza_titolo(t, artist=""):
    t = normalizza_testo(t)
    t = re.sub(r"_\d{2,3}k$", "", t)
    for _ in range(3):
        nt = _NOISE_TITLE_RE.sub("", t).strip()
        if nt == t:
            break
        t = nt
    lead = (artist or "").split(",")[0].strip()
    if lead and t.lower().startswith(lead.lower() + " - "):
        t = t[len(lead) + 3:].strip()
    return t.strip(" -")[:300]


def normalizza_album(a):
    a = normalizza_testo(a)
    if not a or _BAD_ALBUM_RE.match(a):
        return ""
    a = re.sub(r"\s*-\s*single$", "", a, flags=re.IGNORECASE).strip()
    return a[:240]


def normalizza_meta(meta):
    """Pulisce e normalizza titolo, artista e album prima di mettere in coda il download."""
    if not isinstance(meta, dict):
        return {}
    out = dict(meta)
    art = normalizza_artista(out.get("artist") or out.get("albumartist") or "")
    tit = normalizza_titolo(out.get("title") or "", art)
    # Se l'artista manca ma il titolo ha la forma "Artista - Titolo", separali prima del download
    if not art and " - " in tit:
        p1, p2 = tit.split(" - ", 1)
        if p1.strip() and p2.strip():
            art = normalizza_artista(p1)
            tit = normalizza_titolo(p2, art)
    alb = normalizza_album(out.get("album") or "")
    if art:
        out["artist"] = art
    else:
        out.pop("artist", None)
    if tit:
        out["title"] = tit
    else:
        out.pop("title", None)
    if alb:
        out["album"] = alb
    else:
        out.pop("album", None)
    if out.get("albumartist"):
        aa = normalizza_artista(out["albumartist"])
        if aa:
            out["albumartist"] = aa
        else:
            out.pop("albumartist", None)
    return out


def jsave(jid):
    # su disco solo i cambi di stato, non ogni percentuale di avanzamento
    db.run("INSERT OR REPLACE INTO jobs VALUES (?, ?, ?)", jid, json.dumps(jobs[jid]), jobs[jid]["created"])


def jupdate(jid, **kw):
    with jlock:
        jobs[jid].update(kw, updated=time.time())
        if kw.keys() & {"status", "title", "error"}:
            jsave(jid)
        j = dict(jobs[jid]) if kw.get("status") in DONE else None
        # un gruppo (album, importazione) si annuncia una volta, quando è finito tutto
        last = j and j.get("batch") and not any(x.get("batch") == j["batch"] and x["status"] not in DONE for x in jobs.values())
        grp = [x for x in jobs.values() if x.get("batch") == j["batch"]] if last else []
    if j:
        avvisa_job(j, grp)


def avvisa_job(j, grp):
    """Notifica a chi ha chiesto il download (notifiche.py): un brano singolo, o il riepilogo di un gruppo finito."""
    u = j.get("by")
    if not u or j.get("nonotify"):
        return
    if j.get("batch"):
        if not grp:
            return
        ok = sum(1 for x in grp if x["status"].startswith("completato"))
        dubbi = sum(1 for x in grp if x.get("sospetto"))
        if j["batch"].startswith("sub:"):  # abbonamento: un avviso per ogni giro che porta brani nuovi
            if ok:
                notifiche.notifica(u, "import", f"{'Un brano nuovo' if ok == 1 else f'{ok} brani nuovi'} in «{j.get('label', '').removeprefix('Abbonamento: ')}»",
                                   "dalla playlist a cui sei abbonato", "#/scarica", only_once="batch:" + j["batch"])
            return
        notifiche.notifica(u, "import" if j.get("track") else "download", f"«{j.get('label') or 'Download'}» finito",
                           f"{ok} di {len(grp)} brani in libreria" + (f", {len(grp) - ok} non trovati" if ok < len(grp) else "")
                           + (f"; {dubbi} da controllare" if dubbi else ""),
                           "#/scarica", only_once="batch:" + j["batch"])
    elif j.get("sost"):
        if j["status"] != "errore":
            return  # la sostituzione riuscita la vede già chi l'ha scelta (riga che sparisce, brano che riparte)
        notifiche.notifica(u, "download", "Sostituzione non riuscita", f"{j.get('title') or ''}: {j.get('error') or ''}", "#/scarica", only_once="job:" + j["id"])
    else:
        ok = j["status"].startswith("completato")
        notifiche.notifica(u, "download", "Scaricato" if ok else "Download non riuscito", (j.get("title") or "")[:200] + ("" if ok else f" ({(j.get('error') or '')[:120]})"),
                           "#/scarica", only_once="job:" + j["id"])


def resume_jobs():
    # dopo un riavvio (anche un aggiornamento dal tasto) i download a metà ripartono:
    # yt-dlp riprende i file .part già scritti
    # più quelli che aspettano ancora di entrare in una playlist, anche se più vecchi
    # (prima solo gli ultimi 200: in un'importazione da migliaia di brani il resto della coda si perdeva al riavvio)
    for r in db.all_("SELECT data FROM jobs ORDER BY created DESC LIMIT 200") + db.all_("SELECT data FROM jobs WHERE json_extract(data, '$.plwait') = 1") \
            + db.all_("SELECT data FROM jobs WHERE json_extract(data, '$.sospetto') IS NOT NULL") \
            + db.all_("SELECT data FROM jobs WHERE json_extract(data, '$.status') NOT IN ('completato', 'completato con errori', 'errore') ORDER BY created"):
        j = json.loads(r["data"])
        if j["id"] in jobs:
            continue
        jobs[j["id"]] = j
        if j["status"] not in DONE:
            j.update(status="in coda", progress=0)
            jq.put((j["id"], {k: j.get(k) for k in JOB_KEYS}))


def worker():
    while True:
        with jlock:  # finita la pausa di YouTube (o arrivati i cookie) i brani in attesa tornano in coda
            if yt["attesa"] and time.time() >= yt["pausa"]:
                for x in yt["attesa"]:
                    jq.put(x)
                yt["attesa"].clear()
        try:
            jid, j = jq.get(timeout=30)
        except queue.Empty:
            continue
        with jlock:
            if jid in jcancel or jobs.get(jid, {}).get("status") == "annullato":
                jcancel.discard(jid)
                continue
        try:
            (run_brano if j.get("track") else federazione.run_copy if j.get("fed") else scelta.run_sost if j.get("sost") else run_job)(jid, j)
        except DownloadCancelled:
            with jlock:
                jcancel.discard(jid)
                if jid in jobs:
                    jobs[jid].update(status="annullato", finished=time.time())
        except Exception as e:  # noqa: BLE001 — un lavoro rotto non deve fermare la coda
            jupdate(jid, status="errore", error=str(e)[:400], finished=time.time())
            diagnosi.errore("download", f"lavoro {jid} interrotto: {e}", e, user=jobs.get(jid, {}).get("by"))


def lit(s):
    return str(s).replace("%", "%%")


def run_job(jid, j):
    jupdate(jid, status="in corso")

    def progress(d):
        if jid in jcancel:
            raise DownloadCancelled()
        info = d.get("info_dict") or {}
        title = info.get("title") or jobs[jid].get("title")
        if d["status"] == "downloading":
            tot = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            jupdate(jid, title=title, progress=round(d.get("downloaded_bytes", 0) * 100 / tot, 1) if tot else None,
                    item=info.get("playlist_index"), items=info.get("n_entries"))
        elif d["status"] == "finished":
            jupdate(jid, title=title, progress=100, status="conversione")

    meta = j.get("meta") or {}
    audio = j["mode"] == "audio"
    folder = clean_segment(j.get("folder"), "Scaricati") if audio else ""
    base = os.path.join(MUSIC_DIR, folder) if audio else VIDEO_DIR
    name_tpl = "%(artist)s - %(title)s.%(ext)s" if meta.get("artist") else "%(title)s.%(ext)s"
    dir_tpl = "%(artist)s" if meta.get("artist") else "%(uploader,channel|Sconosciuto)s"

    # FFmpegMetadata, senza un genere vero, scrive come genere le categorie o i tag del video
    # ("People & Blogs", "Gaming"…). meta_genre vince su tutto: genere vero se c'è, altrimenti vuoto.
    # Regex e non modello: un modello vuole almeno un carattere e con genere vuoto non scatterebbe
    pre = [{"key": "MetadataParser", "when": "pre_process",
            "actions": [(MetadataParserPP.Actions.INTERPRET, "%(genre,genres|)l", "(?P<meta_genre>.*)")]}]
    if meta:
        actions = [(MetadataParserPP.Actions.INTERPRET, lit(v), f"%({k})s")
                   for k, v in meta.items() if k in ("artist", "title", "album") and v]
        if actions:
            pre.append({"key": "MetadataParser", "actions": actions, "when": "pre_process"})
    sponsor = []
    if j.get("sponsorblock"):
        sponsor = [{"key": "SponsorBlock", "categories": ["music_offtopic", "intro", "outro", "selfpromo", "sponsor"], "when": "after_filter"},
                   {"key": "ModifyChapters", "remove_sponsor_segments": ["music_offtopic", "intro", "outro", "selfpromo", "sponsor"]}]

    def origine(d):
        # file al suo posto (MoveFiles è l'ultimo passo): origine e conversione scritte dentro (scelta.py)
        if not audio or d.get("status") != "finished" or d.get("postprocessor") != "MoveFiles":
            return
        i = d.get("info_dict") or {}
        path = i.get("filepath")
        if path and os.path.exists(path):
            ek = str(i.get("extractor_key") or "").lower()
            if not j["playlist"]:
                # artista e titolo veri (non il canale) e, se Deezer lo conosce, album, numero e copertina
                try:
                    metadati.riconosci_download(path, i, j.get("meta"))
                except Exception as e:  # noqa: BLE001 — il file resta con i dati di YouTube
                    diagnosi.avviso("download", f"metadati non trovati per {os.path.basename(path)}: {e}")
            scelta.finale(path, {"src": "youtube" if ek.startswith("youtube") else "soundcloud" if ek.startswith("soundcloud") else ek or "link",
                                 "url": i.get("webpage_url") or j["url"], "title": i.get("title") or "", "canale": i.get("channel") or i.get("uploader") or "",
                                 "da": {"codec": (i.get("acodec") or "?").split(".")[0], "kbps": round(i.get("abr") or 0) or None, "hz": i.get("asr")},
                                 "quando": round(time.time())}, [], "link")

    # conversione e copertina nella cartella temporanea: nella cartella della musica il file arriva finito (MoveFiles),
    # altrimenti Navidrome lo legge a metà e gli dà durata 0
    opts = yt_opts(
        paths={"home": base, "temp": os.path.join("/tmp/armony-dl", jid)},
        outtmpl=os.path.join(dir_tpl, name_tpl),
        noplaylist=not j["playlist"], ignoreerrors=j["playlist"],
        windowsfilenames=True, retries=5,
        progress_hooks=[progress], postprocessor_hooks=[origine], writethumbnail=True,
    )
    if j["playlist"]:  # fra un video e l'altro della playlist, come consiglia yt-dlp per non farsi bloccare
        opts.update(sleep_interval=5, max_sleep_interval=10)
    if audio:
        opts["format"] = "bestaudio/best"
        opts["postprocessors"] = pre + sponsor + [
            {"key": "FFmpegExtractAudio", "preferredcodec": j["format"], "preferredquality": AUDIO_QUALITIES[j["quality"]]},
            {"key": "FFmpegThumbnailsConvertor", "format": "jpg", "when": "before_dl"},
            {"key": "FFmpegMetadata", "add_metadata": True},
            {"key": "EmbedThumbnail"}]
    else:
        h = "" if j["quality"] == "best" else f"[height<={j['quality']}]"
        opts["format"] = f"bestvideo{h}+bestaudio/best{h}"
        opts["merge_output_format"] = "mp4"
        opts["postprocessors"] = pre + sponsor + [
            {"key": "FFmpegThumbnailsConvertor", "format": "jpg", "when": "before_dl"},
            {"key": "FFmpegMetadata", "add_metadata": True}, {"key": "EmbedThumbnail"}]
    try:
        # ─── PERCHÉ altri due tentativi ───
        # YouTube a volte rifiuta (403) l'indirizzo di un flusso appena ottenuto, e poco dopo lo stesso video si scarica:
        # yt-dlp non ripete i 403. Si rifà l'estrazione (indirizzi nuovi); al terzo tentativo, per i video, senza i formati
        # "super resolution" (-sr), i più recenti
        for tent in range(3):
            try:
                with yt_dlp.YoutubeDL(opts) as y:
                    code = y.download([j["url"]])
                break
            except yt_dlp.utils.DownloadError as e:
                if "403" not in str(e) or tent == 2 or yt_bloccato(e):
                    raise
                diagnosi.avviso("download", f"YouTube ha rifiutato il flusso (403): riprovo, tentativo {tent + 2}", f"{j['url']}\n{str(e)[:300]}", user=jobs[jid].get("by"))
                jupdate(jid, status="riprovo", progress=0)
                time.sleep(5)
                if tent == 1 and not audio:
                    opts["format"] = f"bestvideo[format_id!*=-sr]{h}+bestaudio/best{h}"
        jupdate(jid, status="completato" if code == 0 else "completato con errori", progress=100, finished=time.time())
        if audio:
            lib_arrivo(None, meta.get("album"), meta.get("artist"), jid)
        t = jobs[jid].get("title") or "un brano"
        attivita(jobs[jid].get("by"), "download", f"ha scaricato «{t}»" if audio else f"ha scaricato il video «{t}»",
                 {"album": meta["album"], "artist": meta.get("artist")} if audio and meta.get("album") else None,
                 merge="dl" if audio else "video", many="ha scaricato {n} brani" if audio else "ha scaricato {n} video")
    except DownloadCancelled:
        raise
    except Exception as e:  # noqa: BLE001
        jupdate(jid, status="errore", error=YT_BLOCCO if yt_bloccato(e) else str(e)[:400], finished=time.time())
    finally:
        shutil.rmtree(os.path.join("/tmp/armony-dl", jid), ignore_errors=True)


# brani importati: da evitare se il titolo originale non li nomina
def run_brano(jid, j):
    """Scarica e verifica un brano importato, provando YouTube Music, YouTube e SoundCloud in quest'ordine."""
    jupdate(jid, status="metadati")
    m = j["track"]
    user = jobs[jid].get("by")
    try:
        m = metadati.arricchisci(m)
    except Exception as e:  # noqa: BLE001 — senza Deezer bastano i dati del CSV
        diagnosi.avviso("import", f"metadati da Deezer non disponibili per «{m.get('title')}»: {e}", user=user)
    artists, title = m.get("artists") or [], m.get("title") or ""
    q, fmt = scelta.query(m), j.get("format") or "m4a"
    attese = jobs[jid].get("attese", 0)

    def progress(d):
        if jid in jcancel:
            raise DownloadCancelled()
        if d["status"] == "downloading":
            tot = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            jupdate(jid, progress=round(d.get("downloaded_bytes", 0) * 100 / tot, 1) if tot else None)
        elif d["status"] == "finished":
            jupdate(jid, progress=100, status="conversione")

    def aspetta():
        # Se nessun fallback riesce, il brano può tornare in coda dopo la pausa (al massimo 8 volte).
        jupdate(jid, status="in attesa di YouTube", attese=attese + 1, progress=0)
        with jlock:
            yt["attesa"].append((jid, j))

    def pausa_youtube():
        yt["pausa"] = max(yt["pausa"], time.time() + 1800)

    # già in libreria (scaricato da un'altra importazione, caricato, copiato): niente doppione "(2)"
    try:
        if importa.lib().match(m):
            return jupdate(jid, status="completato", progress=100, finished=time.time(), note="già in libreria")
    except Exception:  # noqa: BLE001 — DB di Navidrome illeggibile: si scarica come prima
        pass
    vid = m.get("ytm_vid") or ""
    abbinato = (dict(url=f"https://music.youtube.com/watch?v={vid}", title=title, duration=m.get("duration"),
                     source="ytmusic", score=scelta.SICURO, flags=[]) if ytmusic.VID_RE.fullmatch(vid) else None)
    last_err, seen = "", set()
    chosen = None

    def pools():
        nonlocal last_err
        if abbinato and time.time() >= yt["pausa"]:
            yield [abbinato]
        for src in scelta.SRC:
            if jid in jcancel:
                raise DownloadCancelled()
            if src != "soundcloud" and time.time() < yt["pausa"]:
                continue
            if src == "ytmusic":
                try:
                    pool = scelta.cerca_ytmusic(m, user=user)
                except Exception as e:  # il catalogo può rispondere diversamente dall'estrattore di yt-dlp
                    last_err, pool = str(e)[:300], []
                if pool:
                    yield pool
                    continue
            pool, blocked, err = scelta.cerca(m, fonti=(src,), presto=True)
            last_err = err or last_err
            if blocked:
                pausa_youtube()
            yield pool

    os.makedirs("/tmp/armony-dl", exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=f"{jid}-", dir="/tmp/armony-dl") as tmp:
        for pool in pools():
            tentati = 0
            for c in pool:
                if tentati >= 3:
                    break
                if jid in jcancel:
                    raise DownloadCancelled()
                key = scelta.chiave(c["url"])
                if c["score"] < scelta.MIN or key in seen:
                    continue
                seen.add(key)
                source = scelta.SRC[c["source"]]
                jupdate(jid, status="in corso", progress=0, source=source,
                        scelto=f"{c['title']} ({c.get('channel') or source}, {round(c['duration']) if c.get('duration') else '?'} s)")
                with tempfile.TemporaryDirectory(dir=tmp) as attempt:
                    try:
                        f, orig = scelta.scarica(c, fmt, j.get("quality"), attempt, progress, thumb=not m.get("cover"))
                    except DownloadCancelled:
                        raise
                    except Exception as ex:  # noqa: BLE001
                        last_err = str(ex)[:300]
                        if c["source"] != "soundcloud" and yt_bloccato(ex):
                            pausa_youtube()
                            break
                        if "DRM" not in last_err:
                            tentati += 1
                        continue
                    tentati += 1
                    why, _ = scelta.verifica(f, m)
                    if c["flags"]:
                        why.append(f"versione {', '.join(c['flags'])}")
                    if c["score"] < 3:
                        why.append(f"somiglianza bassa ({c['score']})")
                    if chosen is None or len(why) < len(chosen[2]):
                        got = os.path.join(tmp, str(len(seen)) + os.path.splitext(f)[1])
                        shutil.move(f, got)
                        if chosen:
                            os.remove(chosen[0])
                        chosen = got, orig, why
                if chosen and not chosen[2]:
                    break
            if chosen and not chosen[2]:
                break
        if not chosen:
            if time.time() < yt["pausa"]:
                if attese < 8:
                    return aspetta()
                error = YT_BLOCCO
            else:
                error = "Non trovato su YouTube Music, YouTube o SoundCloud" + (f" ({last_err})" if last_err else "")
                diagnosi.log("info", "import", f"non trovato: {q}", last_err, user=user)
            return jupdate(jid, status="errore", finished=time.time(), error=error)
        if jid in jcancel:
            raise DownloadCancelled()
        got, orig, why = chosen
        if why:
            diagnosi.avviso("import", f"da controllare: «{q}»", "; ".join(why) + f" · {orig.get('url')}", user=user)
        metadati.tagga(got, m, pulisci=bool(m.get("cover")))
        scelta.finale(got, orig, why, "importazione")
        base = os.path.join(MUSIC_DIR, clean_segment(j.get("folder"), "Scaricati"))
        dest = metadati.sistema(got, base, m)
        jupdate(jid, status="completato", progress=100, finished=time.time(), path=os.path.relpath(dest, MUSIC_DIR),
                source=scelta.SRC[orig["src"]], scelto=orig.get("title"), album=m.get("album"), track_no=m.get("track"),
                **({"sospetto": why} if why else {}))
        lib_arrivo(jobs[jid]["path"], m.get("album"), m.get("albumartist") or (artists or [None])[0], jid)
        label = jobs[jid].get("label")
        attivita(jobs[jid].get("by"), "download", f"ha scaricato «{title}»" + (f" di {artists[0]}" if artists else ""),
                 {"album": m["album"], "artist": m.get("albumartist") or (artists or [None])[0]} if m.get("album") else None,
                 merge=jobs[jid].get("batch") or "dl", many="ha scaricato {n} brani" + (f" di «{label}»" if label else ""))


@app.get("/api/album/scaletta")
def album_scaletta():
    """Tutte le tracce di un album secondo Deezer: la pagina album mostra quelle che mancano in libreria."""
    artist, album = (request.args.get("artist") or "").strip()[:200], (request.args.get("album") or "").strip()[:300]
    if not album:
        return jsonify(error="Manca il titolo dell'album"), 400
    try:
        s = metadati.scaletta(artist, album, (request.args.get("year") or "")[:4] or None)
    except Exception:  # noqa: BLE001 — Deezer irraggiungibile: per la pagina è come "non trovato"
        s = None
    if not s or not s["tracks"]:
        return jsonify(error="Scaletta dell'album non trovata"), 404
    return jsonify(s)


@app.get("/api/catalogo")
def catalogo():
    """Cerca fuori dalla libreria (capacità "catalogo"): brani e album di Deezer per la pagina Cerca, ciascuno con
    l'id del brano se è già in libreria (inlib). Corregge anche gli errori di battitura che search3 di Navidrome non
    perdona. preview = 30 secondi di anteprima, dai server di Deezer."""
    q = (request.args.get("q") or "").strip()[:120]
    if len(q) < 2:
        return jsonify(tracks=[], albums=[])
    enc = urllib.parse.quote(q)
    tr = (metadati.deezer(f"search/track?q={enc}&limit=15") or {}).get("data") or []
    al = (metadati.deezer(f"search/album?q={enc}&limit=10") or {}).get("data") or []
    L = importa.lib()
    tracks = []
    for t in tr:
        x = {"title": t.get("title") or "", "artists": [(t.get("artist") or {}).get("name") or ""], "album": (t.get("album") or {}).get("title") or "",
             "duration": t.get("duration") or 0}
        tracks.append({**x, "dz": t.get("id"), "cover": (t.get("album") or {}).get("cover_medium") or "", "albumDz": (t.get("album") or {}).get("id"),
                       "preview": t.get("preview") or "", "inlib": L.match(x)})
    albums = [{"dz": a.get("id"), "title": a.get("title") or "", "artist": (a.get("artist") or {}).get("name") or "", "cover": a.get("cover_medium") or "",
               "tracks": a.get("nb_tracks") or 0, "type": a.get("record_type") or ""} for a in al]
    return jsonify(tracks=tracks, albums=albums)


@app.get("/api/novita")
def novita():
    """Uscite degli ultimi 60 giorni degli artisti indicati (?artists=a|b|c, i più ascoltati dal client), da Deezer, che
    non sono già in libreria: lo scaffale «Nuove uscite» della Home (come il Release Radar). Capacità "novita"."""
    names = [n.strip() for n in (request.args.get("artists") or "").split("|") if len(n.strip()) > 1 and n.strip().upper() not in ("NA", "N/A")][:15]
    since = time.strftime("%Y-%m-%d", time.localtime(time.time() - 60 * 86400))
    c = importa.nd()
    try:
        have = {metadati.norm(r[0]) for r in c.execute("SELECT name FROM album")}
    finally:
        c.close()
    out, seen = [], set()
    for nome in names:
        hit = (metadati.deezer(f"search/artist?q={urllib.parse.quote(nome)}&limit=3") or {}).get("data") or []
        art = next((x for x in hit if metadati.norm(x.get("name")) == metadati.norm(nome)), None)
        if not art:
            continue
        for a in (metadati.deezer(f"artist/{art['id']}/albums?limit=100") or {}).get("data") or []:
            rd = a.get("release_date") or ""
            if rd >= since and a.get("id") not in seen and metadati.norm(a.get("title")) not in have:
                seen.add(a["id"])
                out.append({"dz": a["id"], "title": a.get("title") or "", "artist": art.get("name") or nome, "cover": a.get("cover_medium") or "",
                            "date": rd, "type": a.get("record_type") or "album"})
    out.sort(key=lambda x: x["date"], reverse=True)
    return jsonify(items=out[:24])


@app.get("/api/popolari")
def popolari():
    """I brani più ascoltati di un artista secondo Deezer che sono in libreria (id di Navidrome, in ordine): la sezione
    «Popolari» quando Navidrome non ha Last.fm e getTopSongs è vuoto. Capacità "catalogo"."""
    nome = (request.args.get("artist") or "").strip()[:200]
    if not nome:
        return jsonify(ids=[])
    hit = ((metadati.deezer(f"search/artist?q={urllib.parse.quote(nome)}&limit=3") or {}).get("data") or [])
    art = next((x for x in hit if metadati.norm(x.get("name")) == metadati.norm(nome)), None)
    if not art:
        return jsonify(ids=[])
    top = (metadati.deezer(f"artist/{art['id']}/top?limit=25") or {}).get("data") or []
    L, ids = importa.lib(), []
    for t in top:
        sid = L.match({"title": t.get("title"), "artists": [nome], "duration": t.get("duration")})
        if sid and sid not in ids:
            ids.append(sid)
    return jsonify(ids=ids[:10])


@app.get("/api/discografia")
def discografia():
    """Album, EP, singoli e raccolte di un artista secondo Deezer (?artist=nome oppure ?id=id Deezer),
    più gli artisti simili: la pagina artista mostra anche ciò che non è in libreria."""
    nome, dzid = (request.args.get("artist") or "").strip()[:200], request.args.get("id") or ""
    if not nome and not dzid.isdigit():
        return jsonify(error="Manca l'artista"), 400
    try:
        d = metadati.discografia(nome, int(dzid) if dzid.isdigit() else None)
    except Exception:  # noqa: BLE001 — Deezer irraggiungibile: per la pagina è come "non trovato"
        d = None
    if not d:
        return jsonify(error="Artista non trovato su Deezer"), 404
    return jsonify(d)


@app.get("/api/discografia/album/<int:dzid>")
def discografia_album(dzid):
    """Un album di Deezer con la sua scaletta, per la pagina di un album che non è in libreria."""
    try:
        s = metadati.album_deezer(dzid)
    except Exception:  # noqa: BLE001
        s = None
    if not s or not s["tracks"]:
        return jsonify(error="Album non trovato su Deezer"), 404
    return jsonify(s)


@app.get("/api/health")
def health():
    return jsonify(ok=True, name=NAME, ytdlp=yt_dlp.version.__version__, version=VERSION, api=API_LEVEL)


# ------------------------------------------------------------------ spazio su disco
# contare i file di una libreria grande costa: si conta in un thread, al massimo ogni 2 minuti
spazio_cache = {"at": 0, "dati": None, "busy": False}


def cartella(path):
    n = songs = tot = 0
    for root, _dirs, files in os.walk(path):
        for f in files:
            try:
                tot += os.path.getsize(os.path.join(root, f))
                n += 1
                songs += f.rsplit(".", 1)[-1].lower() in UPLOAD_AUDIO  # copertine e testi non sono brani
            except OSError:
                pass
    return {"bytes": tot, "files": n, "songs": songs}


def conta_spazio():
    try:
        spazio_cache["dati"] = {"music": cartella(MUSIC_DIR), "videos": cartella(VIDEO_DIR)}
        spazio_cache["at"] = time.time()
    finally:
        spazio_cache["busy"] = False


@app.get("/api/spazio")
def spazio():
    d = shutil.disk_usage(MUSIC_DIR)
    if time.time() - spazio_cache["at"] > 120 and not spazio_cache["busy"]:
        spazio_cache["busy"] = True
        threading.Thread(target=conta_spazio, daemon=True).start()
    c = spazio_cache["dati"] or {}
    return jsonify(total=d.total, used=d.used, free=d.free, music=c.get("music"), videos=c.get("videos"),
                   at=spazio_cache["at"] or None, counting=spazio_cache["busy"])


# ------------------------------------------------------------------ caricamento dal client
UPLOAD_AUDIO = {"mp3", "flac", "m4a", "aac", "ogg", "oga", "opus", "wav", "aif", "aiff", "wma", "wv", "ape"}
UPLOAD_COVER = {"cover.jpg", "cover.jpeg", "cover.png", "folder.jpg", "folder.jpeg", "folder.png"}


def file_hash(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def completa_caricato(path, name):
    """Un file caricato senza album o senza artista: titolo e artista dai tag o dal nome («Artista - Titolo.mp3»), il
    resto (album, traccia, data, copertina) da Deezer come per i download a mano. I file con tag completi non si toccano."""
    try:
        tg = mutagen.File(path, easy=True) or {}
        title, artist, album = ((tg.get(k) or [None])[0] for k in ("title", "artist", "album"))
        if title and artist and album:
            return
        info = {"title": title or name.rsplit(".", 1)[0], "duration": tg.info.length if getattr(tg, "info", None) else None}
        metadati.riconosci_download(path, info, {"artist": artist, "title": title} if title and artist else None)
    except Exception as e:  # noqa: BLE001 — resta com'è
        diagnosi.avviso("upload", f"dati del caricamento non completati: {e}")


@app.put("/api/upload")
def upload():
    # un file per richiesta, corpo grezzo: niente multipart da tenere in memoria,
    # e il client può mostrare l'avanzamento e riprovare file per file
    parts = [p for p in (request.args.get("path") or "").replace("\\", "/").split("/") if p.strip(" .")]
    if not parts or len(parts) > 8:
        return jsonify(error="Percorso del file non valido"), 400
    name = parts[-1]
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext not in UPLOAD_AUDIO and name.lower() not in UPLOAD_COVER:
        return jsonify(error="Formato non supportato"), 415
    rel = [clean_segment(request.args.get("folder"), "Caricati")] + [clean_segment(p, "_") for p in parts]
    dest = os.path.join(MUSIC_DIR, *rel)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    tmp = dest + ".armony-part"  # estensione che Navidrome non indicizza
    h, size = hashlib.sha256(), 0
    try:
        with open(tmp, "wb") as f:
            for b in iter(lambda: request.stream.read(1 << 20), b""):
                f.write(b); h.update(b); size += len(b)
        if not size:
            raise ValueError("File vuoto")
        if ext in UPLOAD_AUDIO and mutagen.File(tmp) is None:
            raise ValueError("Non è un file audio riconosciuto")
    except Exception as e:  # noqa: BLE001
        if os.path.exists(tmp):
            os.remove(tmp)
        return jsonify(error=str(e)[:200]), 415 if isinstance(e, (ValueError, mutagen.MutagenError)) else 500
    # lo stesso brano già in libreria, con un altro nome o da un'altra cartella: non entra due volte
    if ext in UPLOAD_AUDIO and request.args.get("doppio") != "1":
        try:
            tg = mutagen.File(tmp, easy=True)
            a, ti = metadati.ricava({"title": name.rsplit(".", 1)[0]})  # senza tag: «Artista - Titolo.mp3»
            t = {"title": (tg.get("title") or [ti])[0], "artists": [x for x in tg.get("artist") or [a] if x][:1],
                 "duration": round(tg.info.length) if tg.info else None}
            mid = t["title"] and importa.lib().match(t)
        except Exception:  # noqa: BLE001 — senza tag leggibili si carica e basta
            mid = None
        if mid:
            os.remove(tmp)
            c = importa.nd()
            try:
                r = c.execute("SELECT title, artist, album FROM media_file WHERE id = ?", (mid,)).fetchone()
            finally:
                c.close()
            return jsonify(status="già in libreria", id=mid, existing=" · ".join(x for x in (r or ()) if x))
    digest, stem, n = h.hexdigest(), dest, 2
    while os.path.exists(dest):
        if os.path.getsize(dest) == size and file_hash(dest) == digest:
            os.remove(tmp)
            return jsonify(status="già presente", path=os.path.relpath(dest, MUSIC_DIR))
        base, dot, e = stem.rpartition(".")
        dest, n = f"{base} ({n}).{e}", n + 1
    os.replace(tmp, dest)
    if ext in UPLOAD_AUDIO:
        completa_caricato(dest, name)
        try:
            tg = mutagen.File(dest, easy=True) or {}
            title, album, artist = ((tg.get(k) or [None])[0] for k in ("title", "album", "artist"))
        except Exception:  # noqa: BLE001 — senza tag basta il nome del file
            title = album = artist = None
        lib_arrivo(os.path.relpath(dest, MUSIC_DIR), album, artist)
        attivita(g.who["user"], "upload", f"ha caricato «{title or name.rsplit('.', 1)[0]}»", {"album": album, "artist": artist} if album else None,
                 merge="up", many="ha caricato {n} brani")
    return jsonify(status="caricato", path=os.path.relpath(dest, MUSIC_DIR), size=size), 201


# ------------------------------------------------------------------ eliminazione dalla libreria
# ─── PERCHÉ NON BASTA il percorso di getSong (Subsonic) ───
# Navidrome ai client Subsonic dà un percorso inventato ("Artista/Album/03 - Titolo.mp3"), salvo che il
# singolo client abbia attivato "report real path". Il percorso vero sta solo nel suo DB (media_file.path,
# relativo alla libreria): lo leggiamo in sola lettura. Un percorso mandato dal client non è mai accettato.
NAVIDROME_DB = os.environ.get("NAVIDROME_DB", "/navidrome/navidrome.db")
NAVIDROME_MUSIC = os.environ.get("NAVIDROME_MUSIC", "/music").rstrip("/")  # la libreria come la vede Navidrome


def prune(d, root):
    # risalendo verso la radice: via le cartelle rimaste senza audio (al più con le copertine), mai la radice
    while d != root and d.startswith(root + os.sep):
        try:
            names = os.listdir(d)
        except OSError:
            return
        if any(n.lower() not in UPLOAD_COVER for n in names):
            return
        try:
            for n in names:
                os.remove(os.path.join(d, n))
            os.rmdir(d)
        except OSError:
            return
        d = os.path.dirname(d)


def valid_ids(ids):
    return isinstance(ids, list) and ids and len(ids) <= 500 and all(isinstance(i, str) and ID_RE.match(i) for i in ids)


def track_paths(ids):
    """id Navidrome → percorso del file dentro MUSIC_DIR, letto dal DB di Navidrome in sola lettura.
    Restituisce ({id: percorso}, {id: errore}); solleva sqlite3.Error se il DB non si legge."""
    nd = sqlite3.connect(f"file:{NAVIDROME_DB}?mode=ro", uri=True, timeout=10)
    try:
        rows = nd.execute("SELECT m.id, l.path, m.path FROM media_file m JOIN library l ON l.id = m.library_id "
                          f"WHERE m.id IN ({','.join('?' * len(ids))})", ids).fetchall()
    finally:
        nd.close()
    found = {r[0]: (r[1], r[2]) for r in rows}
    root = os.path.realpath(MUSIC_DIR)
    paths, errors = {}, {}
    for i in ids:
        if i not in found:
            errors[i] = "Brano non trovato"
            continue
        lib, rel = found[i]
        if lib.rstrip("/") != NAVIDROME_MUSIC:
            errors[i] = "Il brano sta in un'altra libreria"
            continue
        f = os.path.realpath(os.path.join(root, rel))  # risolve anche i collegamenti: niente uscite dalla cartella
        if not f.startswith(root + os.sep):
            errors[i] = "Percorso fuori dalla cartella della musica"
            continue
        paths[i] = f
    return paths, errors


ND_DB_ERR = "Non riesco a leggere il database di Navidrome: controlla il montaggio in docker-compose.yml"


@app.post("/api/tracks/delete")
def tracks_delete():
    ids = (request.get_json(silent=True) or {}).get("ids")
    if not valid_ids(ids):
        return jsonify(error="Elenco di brani non valido (al massimo 500)"), 400
    try:
        paths, errors = track_paths(ids)
    except sqlite3.Error:
        return jsonify(error=ND_DB_ERR), 503
    root = os.path.realpath(MUSIC_DIR)
    done, dirs = [], set()
    for i, f in paths.items():
        try:
            os.remove(f)
        except FileNotFoundError:
            pass  # già sparito: Navidrome lo toglie alla prossima scansione
        except OSError as e:
            errors[i] = str(e)[:200]
            continue
        done.append(i)
        dirs.add(os.path.dirname(f))
    for d in sorted(dirs, key=len, reverse=True):
        prune(d, root)
    return jsonify(deleted=len(done), ids=done, errors=errors)


# ------------------------------------------------------------------ dopo un download: libreria e playlist aggiornate da sole
# ─── PERCHÉ sul server e non sul dispositivo che ha importato ───
# Prima i brani da mettere nelle playlist stavano nel localStorage di chi importava e si aggiungevano solo con la
# pagina Scarica aperta: a telefono chiuso la playlist restava com'era. Ora le playlist (pids) stanno nel lavoro e
# questo thread le completa come amministratore di Navidrome. Il brano si riconosce dal percorso del file
# (media_file.path, lo stesso scritto dal lavoro), non da titolo e artista: niente da indovinare, niente doppioni.
# Ogni file nuovo, appena Navidrome lo vede, arriva a tutti sul canale /api/live: {"type": "libreria"}.
SCAN_GAP = 120   # secondi minimi fra due scansioni chieste da qui
LIB_WAIT = 20    # prima di chiedere una scansione: di solito il watcher di Navidrome il file lo vede da sé
PL_GIVEUP = 6 * 3600  # un brano che non compare in Navidrome (cancellato, spostato) non si aspetta più
lnew = []        # file arrivati e non ancora visti da Navidrome
lscan = {"at": 0.0}


def lib_arrivo(path, album=None, artist=None, jid=None):
    """Un file nuovo nella cartella della musica (percorso relativo a MUSIC_DIR, None se non si conosce)."""
    x = {"path": path, "album": album, "artist": artist, "job": jid, "at": time.time(), "scan": nd_last_scan()}
    with jlock:
        lnew.append(x)
    libreria.sveglia.set()  # il giro dei testi guarda anche lui
    libreria.sveglia_c.set()  # e il controllo dei brani nuovi


def nd_last_scan():
    try:
        nd = sqlite3.connect(f"file:{NAVIDROME_DB}?mode=ro", uri=True, timeout=10)
        try:
            return nd.execute("SELECT max(last_scan_at) FROM library").fetchone()[0]
        finally:
            nd.close()
    except sqlite3.Error:
        return None


def nd_files(paths):
    """percorso → brano in Navidrome (libreria della musica e copie dai server collegati, non i mancanti), dal suo DB in sola
    lettura. Le copie servono ai brani aggiunti da un collaboratore di un altro server (federazione.fed_collab_add)."""
    paths, out = list(paths), {}
    nd = sqlite3.connect(f"file:{NAVIDROME_DB}?mode=ro", uri=True, timeout=10)
    try:
        for i in range(0, len(paths), 400):
            part = paths[i:i + 400]
            for r in nd.execute("SELECT m.path, m.id, m.album_id, m.album, m.album_artist FROM media_file m JOIN library l ON l.id = m.library_id "
                                f"WHERE m.missing = 0 AND rtrim(l.path, '/') IN (?, ?) AND m.path IN ({','.join('?' * len(part))})",
                                [NAVIDROME_MUSIC, federazione.FED_ND_PATH.rstrip("/"), *part]):
                out[r[0]] = {"id": r[1], "albumId": r[2], "album": r[3], "artist": r[4]}
    finally:
        nd.close()
    return out


def nd_scan():
    """Scansione di Navidrome come amministratore; torna quando è finita (al più 15 minuti)."""
    lscan["at"] = time.time()
    federazione.nd_get("startScan")
    for _ in range(450):
        time.sleep(2)
        if not federazione.nd_get("getScanStatus").get("scanStatus", {}).get("scanning"):
            break
    lscan["at"] = time.time()


def pl_add(ready, found):
    """Brani arrivati → playlist in cui vanno, nell'ordine dell'importazione e solo se non ci sono già.
    Restituisce {proprietario: [{id, name, added}]} per avvisare chi le possiede."""
    per_pl = {}
    for j in sorted(ready, key=lambda x: x["created"]):
        for pid in j["pids"]:
            if pid not in (j.get("pldone") or []):
                per_pl.setdefault(pid, []).append(j)
    out = {}
    for pid, js in per_pl.items():
        try:
            pl = federazione.nd_get("getPlaylist", id=pid)["playlist"]
        except federazione.FedError as e:
            if "not found" not in str(e).lower():
                continue  # Navidrome non risponde: si riprova al giro dopo
            pl = None  # la playlist non c'è più
        have, add = {x["id"] for x in (pl or {}).get("entry") or []}, []
        for j in js:
            sid = found[j["path"]]["id"]
            # l'amministratore può toccare ogni playlist: si scrive solo in quelle di chi ha chiesto il download
            if pl and (not j.get("by") or pl.get("owner") == j["by"]) and sid not in have and sid not in add:
                add.append(sid)
        try:
            for i in range(0, len(add), 200):
                federazione.nd_get("updatePlaylist", playlistId=pid, songIdToAdd=add[i:i + 200])
        except federazione.FedError:
            continue
        with jlock:
            for j in js:
                j["pldone"] = (j.get("pldone") or []) + [pid]
        if add:
            out.setdefault(pl.get("owner"), []).append({"id": pid, "name": pl.get("name"), "added": len(add)})
    return out


def lib_giro():
    with jlock:
        wait = [j for j in jobs.values() if j.get("plwait") and j["status"] in DONE]
        new = list(lnew)
    if not wait and not new:
        return
    found = nd_files({x["path"] for x in new if x["path"]} | {j["path"] for j in wait if j.get("path")})
    last = nd_last_scan() if any(not x["path"] for x in new) else None
    # un file senza percorso noto (download da link) si dà per visto alla prima scansione finita dopo il suo arrivo
    seen = [x for x in new if (x["path"] in found if x["path"] else last and last != x["scan"])]
    now = time.time()
    ready, done = [], []
    for j in wait:
        if j.get("path") in found:
            ready.append(j)
        elif j["status"] == "errore" or not j.get("path") or j.get("scans", 0) >= 3 or now - (j.get("finished") or now) > PL_GIVEUP:
            done.append(j)
    pls = pl_add(ready, found) if ready and nd_admin() else {}
    with jlock:
        for x in seen:
            lnew.remove(x)
            if x["job"] in jobs:
                jobs[x["job"]]["inlib"] = True
        lnew[:] = [x for x in lnew if now - x["at"] < 3600 and x.get("scans", 0) < 3]
        for j in ready:
            j["inlib"] = True
        for j in ready + done:
            if j in done or set(j["pids"]) <= set(j.get("pldone") or []):
                j["plwait"] = False
                if j["id"] in jobs:
                    jsave(j["id"])
    if seen:
        albums = {}
        for x in seen:
            f = found.get(x["path"]) or {}
            k = f.get("albumId") or f"{x['artist']}|{x['album']}"
            if f or x["album"]:
                albums[k] = {"id": f.get("albumId"), "name": f.get("album") or x["album"], "artist": f.get("artist") or x["artist"]}
        pres_put({"type": "libreria", "n": len(seen), "albums": list(albums.values())[:50]})
    for owner, lst in pls.items():
        live_put(owner, {"type": "libreria", "playlists": lst})
    # chi manca ancora: si chiede una scansione, se c'è l'amministratore e non se n'è chiesta una da poco
    late = [x for x in new if x not in seen and now - x["at"] > LIB_WAIT] + \
        [j for j in wait if j not in ready and j not in done and now - (j.get("finished") or 0) > LIB_WAIT]
    if late and nd_admin() and now - lscan["at"] > SCAN_GAP:
        nd_scan()
        for x in late:  # tre scansioni senza trovarlo: il file non c'è più, non lo si aspetta
            x["scans"] = x.get("scans", 0) + 1


def lib_loop():
    while True:
        time.sleep(5)
        try:
            lib_giro()
            importa.giro()
        except Exception as e:  # noqa: BLE001 — DB di Navidrome illeggibile, rete: si riprova al giro dopo
            diagnosi.errore("libreria", f"giro della libreria non riuscito: {e}", e)


# ------------------------------------------------------------------ modifica dei brani e copertine
# Stesso permesso dell'eliminazione ("delete" = «Modifica ed eliminazione»). I file non si spostano mai:
# per Navidrome l'id di un brano dipende dal percorso, e così playlist, preferiti e ascolti restano.
COVER_HOSTS = ("cdn-images.dzcdn.net", "e-cdns-images.dzcdn.net", "cdns-images.dzcdn.net")
IMG_MAGIC = ((b"\xff\xd8\xff", "jpg"), (b"\x89PNG\r\n\x1a\n", "png"))


@app.get("/api/tracks/<tid>/tags")
def track_tags(tid):
    if not ID_RE.match(tid):
        abort(400)
    try:
        paths, errors = track_paths([tid])
    except sqlite3.Error:
        return jsonify(error=ND_DB_ERR), 503
    if tid not in paths:
        return jsonify(error=errors.get(tid, "Brano non trovato")), 404
    try:
        return jsonify(metadati.leggi_tag(paths[tid]))
    except (ValueError, mutagen.MutagenError, OSError) as e:
        return jsonify(error=str(e)[:200]), 422


@app.put("/api/tracks/tags")
def tracks_tags_put():
    d = request.get_json(silent=True) or {}
    ids, fields = d.get("ids"), d.get("fields")
    if not valid_ids(ids) or not isinstance(fields, dict):
        return jsonify(error="Richiesta non valida"), 400
    fields = {k: v for k, v in fields.items() if k in metadati.CAMPI}
    if not fields:
        return jsonify(error="Nessun campo da modificare"), 400
    if len(ids) > 1 and fields.keys() & {"title", "track"}:
        return jsonify(error="Titolo e numero di traccia si cambiano un brano alla volta"), 400
    for k in ("artists", "genres"):
        if k in fields and not isinstance(fields[k], list):
            return jsonify(error=f"{k}: serve un elenco"), 400
    for k in ("track", "disc"):
        if fields.get(k) not in (None, "") and not str(fields[k]).isdigit():
            return jsonify(error="Numero di traccia o disco non valido"), 400
    if any(len(str(v)) > 500 for v in fields.values()):
        return jsonify(error="Valore troppo lungo"), 400
    try:
        paths, errors = track_paths(ids)
    except sqlite3.Error:
        return jsonify(error=ND_DB_ERR), 503
    done = []
    for i, f in paths.items():
        try:
            metadati.modifica(f, fields)
            done.append(i)
        except (ValueError, mutagen.MutagenError, OSError) as e:
            errors[i] = str(e)[:200]
    return jsonify(saved=len(done), ids=done, errors=errors)


def cover_image():
    """L'immagine della copertina: corpo grezzo (jpeg/png, max 10 MB) oppure {url} di Deezer.
    Mai un indirizzo qualsiasi: il server lo scaricherebbe dalla sua rete (SSRF)."""
    if request.mimetype == "application/json":
        url = str((request.get_json(silent=True) or {}).get("url") or "")
        p = urllib.parse.urlparse(url)
        if p.scheme != "https" or p.hostname not in COVER_HOSTS:
            return None, "Sono ammesse solo copertine di Deezer"
        try:
            r = http.get(url, timeout=15, allow_redirects=False)
            data = r.content if r.ok else b""
        except requests.RequestException:
            return None, "Copertina non raggiungibile"
    else:
        data = request.get_data(cache=False)[: 10 * 1024 * 1024 + 1]
    if len(data) > 10 * 1024 * 1024:
        return None, "Immagine troppo grande (massimo 10 MB)"
    if not any(data.startswith(m) for m, _ in IMG_MAGIC):
        return None, "Non è un'immagine JPEG o PNG"
    return data, None


@app.put("/api/tracks/cover")
def tracks_cover():
    ids = [i for i in (request.args.get("ids") or "").split(",") if i]
    if not valid_ids(ids):
        return jsonify(error="Elenco di brani non valido (al massimo 500)"), 400
    img, err = cover_image()
    if err:
        return jsonify(error=err), 400
    try:
        paths, errors = track_paths(ids)
    except sqlite3.Error:
        return jsonify(error=ND_DB_ERR), 503
    done = []
    if request.args.get("album") == "1":
        # copertina dell'album: cover.jpg nelle cartelle dei brani (Navidrome la preferisce a quella incorporata)
        for folder in {os.path.dirname(f) for f in paths.values()}:
            for n in metadati.COVER_NAMES:
                if n != "cover.jpg" and os.path.exists(os.path.join(folder, n)):
                    os.remove(os.path.join(folder, n))
            ext = "png" if img.startswith(IMG_MAGIC[1][0]) else "jpg"
            with open(os.path.join(folder, "cover." + ext), "wb") as fh:
                fh.write(img)
            if ext == "png" and os.path.exists(os.path.join(folder, "cover.jpg")):
                os.remove(os.path.join(folder, "cover.jpg"))
    for i, f in paths.items():
        try:
            metadati.incorpora(f, img)
            done.append(i)
        except Exception as e:  # noqa: BLE001
            errors[i] = str(e)[:200]
    return jsonify(saved=len(done), ids=done, errors=errors)


@app.get("/api/cover/search")
def cover_search():
    q = (request.args.get("q") or "").strip()[:200]
    if not q:
        return jsonify([])
    res = (metadati.deezer("search/album?limit=24&q=" + urllib.parse.quote(q)) or {}).get("data") or []
    return jsonify([{"title": a.get("title"), "artist": (a.get("artist") or {}).get("name"),
                     "preview": a.get("cover_medium"), "cover": a.get("cover_xl") or a.get("cover_big")}
                    for a in res[:24] if a.get("cover_medium")])


# ------------------------------------------------------------------ aggiornamenti
TAG_RE = re.compile(r"^v(\d+)\.(\d+)\.(\d+)$")
latest = {"tag": None, "checked": 0, "error": None}


def semver(v):
    m = TAG_RE.match("v" + v.lstrip("v"))
    return tuple(map(int, m.groups())) if m else None


def check_latest(force=False):
    # al più una volta l'ora (il giro orario): l'API GitHub senza token concede 60 richieste l'ora per IP. Con 6 ore
    # l'avviso di una versione nuova arrivava anche 7 ore dopo il rilascio
    if not REPO or (not force and time.time() - latest["checked"] < 3300):
        return
    try:
        r = http.get(f"https://api.github.com/repos/{REPO}/tags?per_page=100", timeout=10)
        r.raise_for_status()
        tags = [t["name"] for t in r.json() if TAG_RE.match(t["name"])]
        latest.update(tag=max(tags, key=semver) if tags else None, error=None)
    except Exception as e:  # noqa: BLE001
        latest["error"] = str(e)[:200]
    latest["checked"] = time.time()


def avvisa_versione():
    """Dal giro orario (dispositivi.pulizia): una nuova versione su GitHub si annuncia una volta agli amministratori."""
    check_latest()
    cur, new = semver(VERSION), latest["tag"] and semver(latest["tag"])
    if cur and new and new > cur:
        if latest["tag"] != latest.get("detto") and not db.one("SELECT 1 FROM notifiche WHERE once = ?", "versione:" + latest["tag"]):
            latest["detto"] = latest["tag"]
            diagnosi.fuori(f"versione {latest['tag'].lstrip('v')} disponibile", "Aggiorna da Impostazioni → Aggiornamenti")
        for r in db.all_("SELECT DISTINCT user FROM devices WHERE admin = 1 AND state = 'fidato'"):
            notifiche.notifica(r["user"], "sistema", f"Armony {latest['tag'].lstrip('v')} disponibile", "Aggiorna da Impostazioni → Aggiornamenti",
                               "#/impostazioni/aggiornamenti", only_once="versione:" + latest["tag"])


def avvisa_aggiornamento():
    """All'avvio: com'è finito l'ultimo «Aggiorna» (lo scrive deploy/armony-update.sh in updates/status.json). Il server
    si riavvia con la versione nuova, o con quella di prima se la nuova non partiva: in tutti e due i casi lo dice agli
    amministratori, una volta sola."""
    st = read_json(os.path.join(UPDATE_DIR, "status.json")) or {}
    ts = int(st.get("ts") or 0)
    if time.time() - ts > 86400:
        return  # esito vecchio: già visto, o di prima che esistesse questo avviso
    if st.get("state") == "fatto" and st.get("msg") == "v" + VERSION:
        title, body = f"Armony {VERSION} installata", "L'aggiornamento è andato a buon fine."
    elif st.get("state") == "errore":
        title, body = "Aggiornamento non riuscito", str(st.get("msg") or "")[:300]
    else:
        return
    for r in db.all_("SELECT DISTINCT user FROM devices WHERE admin = 1 AND state = 'fidato'"):
        notifiche.notifica(r["user"], "sistema", title, body, "#/impostazioni/aggiornamenti", only_once=f"aggiornamento:{ts}")


def pota_lavori():
    """Dal giro orario: i download finiti da più di 30 giorni escono dalla memoria e dal database (prima restavano finché
    qualcuno non premeva «Pulisci», e /api/jobs li ripassava tutti a ogni richiesta). Restano quelli da controllare
    e quelli che aspettano una playlist."""
    lim = time.time() - 30 * 86400
    with jlock:
        via = [k for k, x in jobs.items() if x["status"] in DONE and not x.get("plwait") and not x.get("sospetto")
               and (x.get("finished") or x.get("updated") or 0) < lim]
        for k in via:
            del jobs[k]
    for k in via:
        db.run("DELETE FROM jobs WHERE id = ?", k)


def read_json(path):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


@app.get("/api/update")
def update_status():
    check_latest(force=request.args.get("refresh") == "1")
    cur, new = semver(VERSION), latest["tag"] and semver(latest["tag"])
    return jsonify(current=VERSION, latest=latest["tag"], repo=REPO or None,
                   available=bool(cur and new and new > cur), error=latest["error"],
                   requested=os.path.exists(os.path.join(UPDATE_DIR, "request")),
                   updater=read_json(os.path.join(UPDATE_DIR, "status.json")))


@app.post("/api/update")
def update_request():
    if not os.path.exists(os.path.join(UPDATE_DIR, "installed")):
        return jsonify(error="Aggiornamento dal tasto non installato su questo server (vedi LEGGIMI)."), 503
    with open(os.path.join(UPDATE_DIR, "request"), "w") as f:
        json.dump({"ts": time.time(), "from": VERSION}, f)
    # a tutti i collegati: fra poco il server si riavvia (Jam e ascolti si interrompono per qualche secondo)
    pres_put({"type": "riavvio", "fra": 60})
    return jsonify(ok=True)


@app.post("/api/download")
def download():
    d = request.get_json(silent=True) or {}
    url = (d.get("url") or "").strip()
    j = dict(url=url, mode=d.get("mode", "audio"), format=d.get("format", "mp3"), quality=str(d.get("quality", "best")),
             playlist=bool(d.get("playlist")), folder=d.get("folder") or "Scaricati", sponsorblock=bool(d.get("sponsorblock")),
             meta={k: str(v)[:200] for k, v in (d.get("meta") or {}).items() if k in ("artist", "title", "album")})
    if not re.match(r"^(https?://|ytsearch1:|scsearch1:)", url):
        return jsonify(error="Inserisci un link che inizi con http:// o https://"), 400
    if j["mode"] == "audio" and (j["format"] not in AUDIO_FORMATS or j["quality"] not in AUDIO_QUALITIES):
        return jsonify(error="Formato o qualità audio non validi"), 400
    if j["mode"] == "video" and j["quality"] not in VIDEO_QUALITIES:
        return jsonify(error="Qualità video non valida"), 400
    if j["mode"] not in ("audio", "video"):
        return jsonify(error="Modalità non valida"), 400
    return jsonify(nuovo_download(j, g.who["user"])), 201


def nuovo_download(j, by):
    """Un lavoro di download in coda (dalla pagina Scarica o dal bot). Mancando, valgono i predefiniti della pagina."""
    j = dict({"mode": "audio", "format": "mp3", "quality": "best", "playlist": False, "folder": "Scaricati", "sponsorblock": False, "meta": {}}, **j)
    j["meta"] = normalizza_meta(j.get("meta") or {})
    jid = uuid.uuid4().hex[:10]
    with jlock:
        jobs[jid] = dict(j, id=jid, status="in coda", progress=0, title=(f"{j['meta'].get('artist', '')} - {j['meta'].get('title', '')}".strip(" -") if j["meta"] else None),
                         created=time.time(), updated=time.time(), by=by)
        jsave(jid)
    jq.put((jid, j))
    return jobs[jid]


TRACK_STR = ("title", "album", "albumartist", "date", "isrc", "label", "cover", "spotify")


def clean_track(t):
    if not isinstance(t, dict) or not str(t.get("title") or "").strip():
        return None
    out = {k: str(t.get(k) or "").strip()[:300] for k in TRACK_STR}
    out["artists"] = [normalizza_artista(a) for a in (t.get("artists") or [])[:20] if normalizza_artista(a)]
    lead = out["artists"][0] if out["artists"] else normalizza_artista(out.get("albumartist") or "")
    out["title"] = normalizza_titolo(out["title"], lead)
    if not out["title"]:
        return None
    out["album"] = normalizza_album(out.get("album") or "")
    out["albumartist"] = normalizza_artista(out.get("albumartist") or "")
    out["genres"] = [normalizza_testo(x)[:60] for x in (t.get("genres") or [])[:10] if normalizza_testo(x)]
    for k in ("duration", "track", "disc"):
        out[k] = int(t[k]) if isinstance(t.get(k), (int, float)) and 0 < t[k] < 100000 else None
    vid = str(t.get("ytm_vid") or "")
    if ytmusic.VID_RE.fullmatch(vid):
        out["ytm_vid"] = vid
    if out["cover"] and not out["cover"].startswith("https://"):
        out["cover"] = ""  # una copertina la scarica il server: solo https, niente indirizzi interni
    return out


@app.post("/api/import")
def import_tracks():
    """I brani mancanti di un'importazione, tutti insieme (vedi accoda).
    Risponde con l'id del lavoro di ogni brano, nell'ordine ricevuto, per seguirne l'avanzamento."""
    d = request.get_json(silent=True) or {}
    fmt = d.get("format") if d.get("format") in AUDIO_FORMATS else "m4a"
    raw = [r for r in (d.get("tracks") or [])[:5000] if isinstance(r, dict)]
    pl_ok = "plserver" in caps()
    tracks = [(t, [str(p) for p in (r.get("pids") or [])[:50] if ID_RE.match(str(p))] if pl_ok else [])
              for t, r in ((clean_track(r), r) for r in raw) if t]
    r = accoda([t for t, _ in tracks], fmt, d.get("folder") or "Scaricati", str(d.get("label") or "Importazione")[:120], g.who["user"],
               [p for _, p in tracks])
    return jsonify(r), 201


def accoda(tracks, fmt, folder, label, by, pids=None):
    """Brani (già passati da clean_track) in coda per il download. Un brano già in coda o già scaricato (stesso ISRC,
    o stessi titolo e artista) non viene ripreso: prende solo le playlist nuove (pids, client vecchi).
    Più brani insieme sono un gruppo: la coda li mostra come una riga con l'avanzamento complessivo."""
    key = importa.key
    added, ids = [], []
    batch = uuid.uuid4().hex[:10] if len(tracks) > 1 else None
    with jlock:
        seen = {key(x["track"]): x for x in jobs.values() if x.get("track") and x["status"] not in ("errore", "annullato")}
        for n, t in enumerate(tracks):
            k, pl = key(t), (pids[n] if pids else [])
            if k in seen:
                x = seen[k]
                new = [p for p in pl if p not in (x.get("pids") or [])]
                if new:  # già in coda o già scaricato, ma da mettere anche in queste playlist
                    x.update(pids=(x.get("pids") or []) + new, plwait=True)
                    jsave(x["id"])
                ids.append(x["id"])
                continue
            jid = uuid.uuid4().hex[:10]
            j = dict(url="", mode="audio", format=fmt, quality="best", playlist=False, folder=folder,
                     sponsorblock=False, meta={}, track=t, **({"batch": batch, "label": label} if batch else {}))
            jobs[jid] = seen[k] = dict(j, id=jid, status="in coda", progress=0, title=f"{', '.join(t['artists'])} - {t['title']}",
                                       created=time.time(), updated=time.time(), by=by, **({"pids": pl, "plwait": True} if pl else {}))
            jsave(jid)
            jq.put((jid, j))
            added.append(jid)
            ids.append(jid)
    return {"added": len(added), "skipped": len(tracks) - len(added), "jobs": ids}


# ─── PERCHÉ una copia pronta ───
# La pagina Scarica chiede l'elenco ogni 2 s, da ogni dispositivo che la tiene aperta: con un'importazione da migliaia
# di brani ordinarli e raggrupparli ogni volta per ognuno costava. Si rifà solo quando un lavoro cambia (o al più ogni
# 10 s, per i cambi fatti senza jupdate); l'ETag fa rispondere 304 al browser che ha già quella versione.
_jcache = {}


@app.get("/api/jobs")
def list_jobs():
    want = [i for i in (request.args.get("ids") or "").split(",") if i][:300]
    if want:  # solo lo stato, per le barre di avanzamento; inlib = Navidrome ha già il brano
        with jlock:
            return jsonify([{k: jobs[i].get(k) for k in ("id", "status", "progress", "error", "inlib")} for i in want if i in jobs])
    grouped = request.args.get("grouped") == "1"
    with jlock:
        key = (grouped, len(jobs), max((x.get("updated") or 0 for x in jobs.values()), default=0))
    c = _jcache.get(grouped)
    if not c or c[0] != key or time.time() - c[1] > 10:
        c = _jcache[grouped] = (key, time.time(), json.dumps(jobs_elenco(grouped)), hashlib.sha1(repr((key, time.time())).encode()).hexdigest()[:16])
    resp = app.response_class(c[2], mimetype="application/json")
    resp.set_etag(c[3])
    resp.headers["Cache-Control"] = "no-cache"
    resp.headers["Vary"] = "X-Token"
    return resp.make_conditional(request)


def jobs_elenco(grouped):
    with jlock:
        all_ = sorted((dict(x) for x in jobs.values()), key=lambda x: x["created"], reverse=True)
    if not grouped:
        return all_[:200]  # forma di prima, per i client vecchi
    # raggruppata (capacità "jobgroups"): un'importazione di migliaia di brani è una riga sola
    groups, single = {}, []
    for x in all_:
        b = x.get("batch")
        if not b:
            single.append(x)
            continue
        gr = groups.setdefault(b, {"id": b, "label": x.get("label") or "Importazione", "total": 0, "done": 0, "errors": 0,
                                   "running": [], "failed": [], "created": x["created"], "updated": 0, "partial": 0.0})
        gr["total"] += 1
        gr["created"] = min(gr["created"], x["created"])
        gr["updated"] = max(gr["updated"], x.get("updated") or 0)
        if x["status"] == "errore":
            gr["errors"] += 1
            if len(gr["failed"]) < 50:
                gr["failed"].append({"title": x.get("title"), "error": x.get("error")})
        elif x["status"] in DONE:
            gr["done"] += 1
        elif x["status"] != "in coda":
            gr["partial"] += (x.get("progress") or 0) / 100
            if len(gr["running"]) < 3:
                gr["running"].append({"title": x.get("title"), "progress": x.get("progress") or 0, "status": x["status"]})
    out = sorted(groups.values(), key=lambda gr: gr["created"], reverse=True)
    for gr in out:
        gr["progress"] = round((gr["done"] + gr["errors"] + gr.pop("partial")) / gr["total"] * 100, 1)
    return {"groups": out, "jobs": single[:200]}


@app.post("/api/jobs/stop-all")
def stop_all_jobs():
    """Ferma e rimuove tutti i download attivi o in coda (admin: tutti; utente: i propri), pulendo anche SQLite."""
    who, adm = g.who["user"], bool(g.who["admin"])
    stopped = 0
    with jlock:
        targets = [k for k, x in jobs.items() if x.get("status") not in DONE and (adm or x.get("by") == who)]
        for k in targets:
            jcancel.add(k)
            jobs[k].update(status="annullato", finished=time.time())
            db.run("DELETE FROM jobs WHERE id = ?", k)
            stopped += 1
        if yt["attesa"]:
            yt["attesa"][:] = [x for x in yt["attesa"] if x[0] not in jcancel]
    return jsonify(ok=True, stopped=stopped)


@app.delete("/api/jobs")
def clear_jobs():
    with jlock:
        # resta chi aspetta una playlist, e chi è ancora "da controllare" (spariva dalla lista senza essere controllato)
        for k in [k for k, x in jobs.items() if x["status"] in DONE and not x.get("plwait") and not x.get("sospetto")]:
            del jobs[k]
            db.run("DELETE FROM jobs WHERE id = ?", k)
    return jsonify(ok=True)


@app.get("/api/search")
def search():
    q = (request.args.get("q") or "").strip()[:200]
    n = max(1, min(int(request.args.get("n", 10)), 20))
    src = "scsearch" if request.args.get("source") == "sc" else "ytsearch"
    if not q:
        return jsonify([])
    try:
        with yt_dlp.YoutubeDL(yt_opts(extract_flat="in_playlist", skip_download=True)) as y:
            info = y.extract_info(f"{src}{n}:{q}", download=False)
    except Exception as e:  # noqa: BLE001
        return jsonify(error=str(e)[:300]), 502
    out = []
    for e in info.get("entries") or []:
        if not e:
            continue
        url = e.get("url") or e.get("webpage_url") or ""
        if src == "ytsearch" and e.get("id") and not url.startswith("http"):
            url = f"https://www.youtube.com/watch?v={e['id']}"
        thumbs = e.get("thumbnails") or []
        out.append(dict(title=e.get("title"), channel=e.get("channel") or e.get("uploader"), duration=e.get("duration"),
                        url=url, thumb=(thumbs[-1].get("url") if thumbs else None), views=e.get("view_count")))
    return jsonify(out)


# ------------------------------------------------------------------ YouTube: cookie e prova (solo amministratori)
YT_AUTH = ("SID", "__Secure-1PSID", "__Secure-3PSID", "SAPISID", "LOGIN_INFO")
YT_PROVA = "https://www.youtube.com/watch?v=jNQXAC9IVRw"  # "Me at the zoo": 19 secondi, sempre online


def cookie_righe(testo):
    """Le righe di un cookies.txt (formato Netscape) che riguardano YouTube e Google: il resto non serve e non si tiene."""
    out = []
    for r in testo.splitlines():
        c = r.removeprefix("#HttpOnly_").split("\t")
        if len(c) == 7 and not r.startswith("# ") and c[0].lstrip(".").endswith(("youtube.com", "google.com")):
            out.append(r)
    return out


def cookie_stato():
    try:
        righe, quando = cookie_righe(open(COOKIES, encoding="utf-8", errors="replace").read()), os.path.getmtime(COOKIES)
    except OSError:
        return {"present": False}
    # scadenza dei cookie di accesso; 0 = cookie di sessione, che yt-dlp tiene finché il file esiste
    scad = [int(c[4]) for c in (r.removeprefix("#HttpOnly_").split("\t") for r in righe)
            if c[5] in YT_AUTH and c[0].lstrip(".").endswith("youtube.com") and c[4].isdigit()]
    fine = min((x for x in scad if x), default=None)
    return {"present": True, "count": len(righe), "login": bool(scad), "expires": fine,
            "expired": bool(scad) and fine is not None and fine < time.time(), "saved": quando}


def pot_ok():
    try:
        return http.get(POT_URL + "/ping", timeout=3).ok
    except requests.RequestException:
        return False


@app.get("/api/youtube")
def youtube_stato():
    return jsonify(cookies=cookie_stato(), pot=pot_ok(), pausa=max(0, round(yt["pausa"] - time.time())),
                   ytdlp=yt_dlp.version.__version__)


@app.put("/api/youtube/cookies")
def youtube_cookie_salva():
    testo = request.get_data(cache=False, as_text=True)[:2_000_000]
    righe = cookie_righe(testo)
    if not righe:
        return jsonify(error="Non è un file cookies.txt di YouTube (formato Netscape): esportalo da youtube.com con l'estensione «Get cookies.txt LOCALLY»."), 400
    tmp = COOKIES + ".tmp"
    with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        f.write("# Netscape HTTP Cookie File\n" + "\n".join(righe) + "\n")
    os.replace(tmp, COOKIES)
    yt["pausa"] = 0  # con l'account il blocco dell'indirizzo non conta più: i brani in attesa ripartono
    return jsonify(cookies=cookie_stato())


@app.delete("/api/youtube/cookies")
def youtube_cookie_togli():
    try:
        os.remove(COOKIES)
    except FileNotFoundError:
        pass
    return jsonify(cookies=cookie_stato())


@app.post("/api/youtube/prova")
def youtube_prova():
    """Scarica davvero l'audio di un video di 19 secondi: dice se oggi il server riesce a scaricare da YouTube."""
    tmp = os.path.join("/tmp/armony-dl", "prova-" + uuid.uuid4().hex[:6])
    t0 = time.time()
    try:
        with yt_dlp.YoutubeDL(yt_opts(outtmpl=os.path.join(tmp, "%(id)s.%(ext)s"), format="bestaudio/best", retries=1)) as y:
            y.download([YT_PROVA])
        ok, err = any(os.scandir(tmp)), None
    except Exception as e:  # noqa: BLE001
        ok, err = False, (YT_BLOCCO if yt_bloccato(e) else re.sub(r"\x1b\[[0-9;]*m", "", str(e))[:300])
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    if ok:
        yt["pausa"] = 0  # funziona di nuovo: i brani in attesa ripartono
    return jsonify(ok=ok, error=err, secondi=round(time.time() - t0, 1), pot=pot_ok(), ytdlp=yt_dlp.version.__version__)


# ─── sezione Video: durata e anteprima ───
# La durata la misura ffprobe una volta per file (cache in data/armony/video.json, chiave percorso + data di modifica);
# l'anteprima è la copertina incorporata dal download (EmbedThumbnail) o, se manca, un fotogramma a un decimo del video,
# 480 px, fatta alla prima richiesta e tenuta in data/armony/miniature
VCACHE = os.path.join(os.path.dirname(db.PATH), "video.json")
VMINI = os.path.join(os.path.dirname(db.PATH), "miniature")
vlock = threading.Lock()


def video_durata(p, key, cache):
    if key not in cache:
        try:
            r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", p],
                               capture_output=True, text=True, timeout=20)
            cache[key] = round(float(r.stdout.strip() or 0))
        except (OSError, ValueError, subprocess.TimeoutExpired):
            cache[key] = 0
    return cache[key]


@app.get("/api/videos")
def list_videos():
    out = []
    with vlock:
        try:
            with open(VCACHE) as f:
                cache = json.load(f)
        except (OSError, ValueError):
            cache = {}
        n0 = len(cache)
        for root, _, files in os.walk(VIDEO_DIR):
            for f in files:
                if f.lower().endswith(VIDEO_EXT):
                    p = os.path.join(root, f)
                    st = os.stat(p)
                    rel = os.path.relpath(p, VIDEO_DIR)
                    out.append(dict(path=rel, name=os.path.splitext(f)[0], folder=os.path.relpath(root, VIDEO_DIR), size=st.st_size,
                                    mtime=st.st_mtime, duration=video_durata(p, f"{rel}|{int(st.st_mtime)}", cache)))
        if len(cache) != n0:
            keep = {f"{v['path']}|{int(v['mtime'])}" for v in out}  # via le voci dei video eliminati o cambiati
            with open(VCACHE, "w") as f:
                json.dump({k: v for k, v in cache.items() if k in keep}, f)
    return jsonify(sorted(out, key=lambda v: v["mtime"], reverse=True))


@app.get("/api/videos-mini")
def video_mini():
    full = os.path.realpath(os.path.join(VIDEO_DIR, request.args.get("p") or ""))
    if not full.startswith(os.path.realpath(VIDEO_DIR) + os.sep) or not os.path.isfile(full):
        abort(404)
    st = os.stat(full)
    out = os.path.join(VMINI, hashlib.sha1(f"{full}|{int(st.st_mtime)}".encode()).hexdigest() + ".jpg")
    if not os.path.exists(out):
        os.makedirs(VMINI, exist_ok=True)
        tmp = out + ".part.jpg"
        # prima la copertina incorporata, poi un fotogramma a un decimo della durata
        cmds = [["ffmpeg", "-v", "error", "-y", "-i", full, "-map", "0:v:disp:attached_pic", "-frames:v", "1", "-vf", "scale=480:-2", tmp]]
        try:
            d = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", full],
                                     capture_output=True, text=True, timeout=20).stdout.strip() or 0)
        except (OSError, ValueError, subprocess.TimeoutExpired):
            d = 0
        cmds.append(["ffmpeg", "-v", "error", "-y", "-ss", str(round(d / 10, 1)), "-i", full, "-frames:v", "1", "-vf", "scale=480:-2", tmp])
        for c in cmds:
            try:
                subprocess.run(c, capture_output=True, timeout=30)
            except (OSError, subprocess.TimeoutExpired):
                continue
            if os.path.exists(tmp) and os.path.getsize(tmp) > 0:
                os.replace(tmp, out)
                break
        if not os.path.exists(out):
            abort(404)
    r = send_from_directory(VMINI, os.path.basename(out), mimetype="image/jpeg", max_age=86400)
    r.headers["Cache-Control"] = "private, max-age=86400"
    return r


@app.get("/api/videos/<path:p>")
def get_video(p):
    return send_from_directory(VIDEO_DIR, p, conditional=True, as_attachment=request.args.get("dl") == "1")


@app.delete("/api/videos/<path:p>")
def delete_video(p):
    full = os.path.realpath(os.path.join(VIDEO_DIR, p))
    if not full.startswith(os.path.realpath(VIDEO_DIR) + os.sep) or not os.path.isfile(full):
        abort(404)
    os.remove(full)
    return jsonify(ok=True)


# federazione fra server: rotte /fed e /api/fed, /api/rete (usano da qui http, credenziali Navidrome, lavori)
federazione.init(app, sys.modules[__name__])
trasferimento.init(app, sys.modules[__name__])
libreria.init(app, sys.modules[__name__])
dispositivi.init(app, sys.modules[__name__])
radio.init(app, sys.modules[__name__])
diagnosi.init(app, sys.modules[__name__])
importa.init(app, sys.modules[__name__])
scelta.init(app, sys.modules[__name__])
notifiche.init(app, sys.modules[__name__])
bot.init(app, sys.modules[__name__])
casa.init(app, sys.modules[__name__])
sveglia.init(app, sys.modules[__name__])
homeassistant.init(app, sys.modules[__name__])
chiavi.init(app, sys.modules[__name__])
webradio.init(app, sys.modules[__name__])
amici.init(app, sys.modules[__name__])
utenti.init(app, sys.modules[__name__])
ascolti.init(app, sys.modules[__name__])
ytmusic.init(app, sys.modules[__name__])
spotify.init(app, sys.modules[__name__])
filtri.init(app, sys.modules[__name__])
audiopro.init(app, sys.modules[__name__])
gusti.init(app, sys.modules[__name__])


# ------------------------------------------------------------------ client
@app.get("/")
def index():
    return send_from_directory(CLIENT_DIR, "index.html", max_age=0)


@app.get("/<path:p>")
def static_files(p):
    resp = send_from_directory(CLIENT_DIR, p, max_age=0)
    if p == "sw.js":
        resp.headers["Service-Worker-Allowed"] = "/"
    return resp


if __name__ == "__main__":
    os.makedirs(os.path.join(MUSIC_DIR, "Scaricati"), exist_ok=True)
    os.makedirs(VIDEO_DIR, exist_ok=True)
    db.migrate()
    utenti.unisci_nomi()
    utenti.ripara_storico()
    carica_attivita()
    # i plugin di yt-dlp (PO Token) si caricano alla prima istanza: qui, prima che due esecutori li carichino insieme
    yt_dlp.YoutubeDL(yt_opts()).close()
    for _ in range(2):
        threading.Thread(target=worker, daemon=True).start()
    resume_jobs()
    threading.Thread(target=lib_loop, daemon=True).start()
    threading.Thread(target=gc_rooms, daemon=True).start()
    federazione.start()
    libreria.start()  # il giro dei testi in sottofondo
    bot.start()  # Telegram e Discord, se nel .env ci sono i loro token
    casa.start()  # TV e casse di casa (DLNA) come dispositivi di «Dove suona»
    sveglia.start()
    trasferimento.start()  # dopo un trasferimento appena applicato: indirizzi nuovi e annuncio ai collegati
    radio.start()
    diagnosi.start()
    threading.Timer(15, avvisa_aggiornamento).start()
    if MULTICAST:
        threading.Thread(target=mcast_sender, daemon=True).start()
        threading.Thread(target=mcast_listener, daemon=True).start()
    from waitress import serve
    print(f"Armony '{NAME}' sulla porta {PORT}, multicast {'attivo' if MULTICAST else 'spento'}")
    # ogni dispositivo collegato tiene un thread per il canale dal vivo (/api/live), oltre a flussi audio e Jam
    # dal Funnel e da `tailscale serve` le richieste arrivano da tailscaled su 127.0.0.1: l'indirizzo vero è in X-Forwarded-For
    # (dispositivi.client_ip: limiti dei tentativi, registro, Jam vicine). Da altri indirizzi l'intestazione si scarta
    # connection_limit: dal Funnel ogni copertina di una pagina è una connessione a sé (HTTP/2 fuori, HTTP/1.1 dentro):
    # con il limite di 100 una pagina piena di copertine bloccava tutti gli altri. asyncore_use_poll: oltre 1024 descrittori
    serve(app, host="0.0.0.0", port=PORT, threads=THREADS, channel_timeout=600, connection_limit=1000, asyncore_use_poll=True, ident="",
          trusted_proxy="127.0.0.1", trusted_proxy_headers={"x-forwarded-for"}, trusted_proxy_count=1)
