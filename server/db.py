"""
Armony - stato persistente: SQLite con il modulo standard, niente ORM.

Le migrazioni sono un elenco numerato: ognuna gira una volta sola, in ordine,
e il numero raggiunto sta in PRAGMA user_version. Non modificare una migrazione
già rilasciata: aggiungine una nuova in fondo.
"""
import hashlib
import os
import sqlite3
import threading

PATH = os.environ.get("DB_PATH", "/data/armony.db")

MIGRATIONS = [
    # 1: accesso per utente e coda dei download che sopravvive ai riavvii
    """
    CREATE TABLE sessions (token TEXT PRIMARY KEY, user TEXT NOT NULL, admin INTEGER NOT NULL,
                           device TEXT, created REAL NOT NULL, seen REAL NOT NULL);
    CREATE INDEX sessions_user ON sessions(user);
    CREATE TABLE perms (user TEXT PRIMARY KEY, upload INTEGER NOT NULL DEFAULT 1,
                        download INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE jobs (id TEXT PRIMARY KEY, data TEXT NOT NULL, created REAL NOT NULL);
    """,
    # 2: storico d'ascolto e preferenze per utente, uguali su tutti i dispositivi
    """
    CREATE TABLE history (seq INTEGER PRIMARY KEY AUTOINCREMENT, user TEXT NOT NULL, hid TEXT NOT NULL,
                          ts REAL NOT NULL, data TEXT NOT NULL, UNIQUE (user, hid));
    CREATE TABLE prefs (user TEXT PRIMARY KEY, data TEXT NOT NULL, updated REAL NOT NULL);
    """,
    # 3: permesso di eliminare brani dal server, spento per gli utenti (gli amministratori possono sempre)
    """
    ALTER TABLE perms ADD COLUMN del INTEGER NOT NULL DEFAULT 0;
    """,
    # 4: registrazione degli amici (modalità) e codici d'invito monouso
    """
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE invites (code TEXT PRIMARY KEY, created REAL NOT NULL, expires REAL NOT NULL, by TEXT,
                          used_by TEXT, used_at REAL, revoked INTEGER NOT NULL DEFAULT 0);
    """,
    # 5: federazione. Nodi collegati (chiave fissata, stato), inviti fra server (solo l'hash del segreto),
    # il mio catalogo con le versioni per riga (i vicini chiedono le differenze), la cache dei cataloghi
    # dei vicini per la ricerca, le impronte sha256 dei miei file
    """
    CREATE TABLE fed_nodes (id TEXT PRIMARY KEY, pub TEXT NOT NULL, name TEXT NOT NULL, owner TEXT, url TEXT NOT NULL,
                            state TEXT NOT NULL, created REAL NOT NULL, seen REAL, app TEXT, proto INTEGER,
                            ver INTEGER NOT NULL DEFAULT 0, songs INTEGER NOT NULL DEFAULT 0, albums INTEGER NOT NULL DEFAULT 0,
                            transitive INTEGER NOT NULL DEFAULT 0, error TEXT, synced REAL);
    CREATE TABLE fed_invites (hash TEXT PRIMARY KEY, created REAL NOT NULL, expires REAL NOT NULL, used_by TEXT);
    CREATE TABLE fed_mine (id TEXT PRIMARY KEY, ver INTEGER NOT NULL, gone INTEGER NOT NULL DEFAULT 0, cover TEXT, data TEXT NOT NULL);
    CREATE INDEX fed_mine_ver ON fed_mine(ver);
    CREATE TABLE fed_catalog (node TEXT NOT NULL, id TEXT NOT NULL, q TEXT NOT NULL, qa TEXT NOT NULL, alb TEXT NOT NULL,
                              data TEXT NOT NULL, PRIMARY KEY (node, id));
    CREATE INDEX fed_catalog_alb ON fed_catalog(node, alb);
    CREATE TABLE fed_hash (path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime REAL NOT NULL, sha TEXT NOT NULL);
    """,
    # 6: Jam Radio. La stazione vive sul server: elenco dei brani con le durate e l'istante d'inizio, da cui
    # chiunque calcola cosa è in onda; paused = secondi trascorsi quando è stata fermata (NULL = in onda)
    """
    CREATE TABLE radio (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL, source TEXT NOT NULL,
                        created REAL NOT NULL, start REAL NOT NULL, seed INTEGER NOT NULL, paused REAL, tracks TEXT NOT NULL);
    """,
    # 7: dispositivi (dispositivi.py). Ogni dispositivo ha la sua chiave pubblica ECDSA P-256 (pub; NULL = client
    # senza chiave) e uno stato: attesa, fidato, revocato. cid = l'identificativo che il client si dà da solo
    # (S.device), salt = il sale Subsonic che usa: serve a rifiutare le credenziali di un dispositivo revocato.
    # Le sessioni si legano al dispositivo (dev) e quelle con chiave scadono (exp). Abbinamenti monouso (solo
    # l'hash del codice) e registro degli eventi. Le sessioni già aperte diventano dispositivi fidati senza chiave,
    # e si concede un periodo di transizione di 14 giorni ai client vecchi, solo se c'era già qualcuno
    """
    CREATE TABLE devices (id TEXT PRIMARY KEY, user TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '',
                          pub TEXT, cid TEXT NOT NULL DEFAULT '', salt TEXT, admin INTEGER NOT NULL DEFAULT 0,
                          state TEXT NOT NULL, created REAL NOT NULL, approved REAL, by TEXT, seen REAL, ip TEXT,
                          net TEXT, gen INTEGER NOT NULL DEFAULT 0, rekey INTEGER NOT NULL DEFAULT 0, revoked REAL);
    CREATE INDEX devices_user ON devices(user);
    CREATE UNIQUE INDEX devices_pub ON devices(pub) WHERE pub IS NOT NULL;
    ALTER TABLE sessions ADD COLUMN dev TEXT;
    ALTER TABLE sessions ADD COLUMN exp REAL;
    CREATE INDEX sessions_dev ON sessions(dev);
    CREATE TABLE pairings (hash TEXT PRIMARY KEY, user TEXT NOT NULL, by_dev TEXT NOT NULL, t TEXT NOT NULL, s TEXT NOT NULL,
                           created REAL NOT NULL, expires REAL NOT NULL, used_by TEXT);
    CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, kind TEXT NOT NULL, user TEXT, dev TEXT,
                         ip TEXT, net TEXT, detail TEXT);
    CREATE INDEX events_ts ON events(ts);
    INSERT INTO devices (id, user, name, kind, cid, admin, state, created, approved, by, seen)
      SELECT lower(hex(randomblob(12))), user, 'Dispositivo già collegato', '', coalesce(device, ''), max(admin), 'fidato',
             min(created), min(created), 'prima dei dispositivi', max(seen)
      FROM sessions GROUP BY user, coalesce(device, '');
    UPDATE sessions SET dev = (SELECT d.id FROM devices d WHERE d.user = sessions.user AND d.cid = coalesce(sessions.device, ''));
    INSERT INTO settings (key, value) SELECT 'legacy_grace', CAST(strftime('%s', 'now') + 14 * 86400 AS TEXT)
      WHERE EXISTS (SELECT 1 FROM sessions);
    """,
    # 8: registro degli eventi (diagnosi.py): errori e ambiguità di server e client, i ripetuti sommati in una riga
    # (n, last). Importazioni ricordate dal server (pid = playlist di Navidrome): l'elenco del CSV nell'ordine
    # originale, per completare e riordinare la playlist ogni volta che un brano entra in libreria. Verso di ogni
    # collegamento fra server (federazione.py): entrambi, offro (solo do), ricevo (solo prendo)
    """
    CREATE TABLE log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, last REAL NOT NULL, n INTEGER NOT NULL,
                      level TEXT NOT NULL, area TEXT NOT NULL, msg TEXT NOT NULL, detail TEXT, user TEXT, dev TEXT,
                      src TEXT NOT NULL, sig TEXT NOT NULL);
    CREATE INDEX log_last ON log(last);
    CREATE TABLE imports (pid TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, items TEXT NOT NULL,
                          created REAL NOT NULL, updated REAL NOT NULL, state TEXT);
    ALTER TABLE fed_nodes ADD COLUMN dir TEXT NOT NULL DEFAULT 'entrambi';
    """,
    # 9: abbonamenti a playlist pubbliche dei server collegati (federazione.py). pid = la playlist locale dell'utente,
    # che la riconciliazione delle importazioni (imports) tiene uguale a quella remota man mano che i brani si copiano
    """
    CREATE TABLE fed_subs (pid TEXT PRIMARY KEY, node TEXT NOT NULL, rid TEXT NOT NULL, owner TEXT NOT NULL, name TEXT NOT NULL,
                           created REAL NOT NULL, last REAL, error TEXT);
    """,
    # 10: permessi in più per utente (utenti.py): JSON con playlist, vedipl, condividi, radio, rete, stats. Le colonne
    # upload, download e del restano dove sono. welcome = codice di benvenuto creato dall'amministratore per un account
    # nuovo: chi lo usa sceglie la sua password (niente credenziali nel codice)
    """
    ALTER TABLE perms ADD COLUMN more TEXT;
    ALTER TABLE pairings ADD COLUMN welcome INTEGER NOT NULL DEFAULT 0;
    """,
    # 11: i token di sessione si salvano come SHA-256 (dispositivi.th): chi legge il DB o una sua copia non ha sessioni
    # valide. Le sessioni esistenti restano buone, cambia solo come sono scritte
    """
    UPDATE sessions SET token = sha256(token) WHERE length(token) != 64;
    """,
    # 12: notifiche per utente (notifiche.py): campanella e avvisi di sistema; once = chiave per non ripeterne una
    """
    CREATE TABLE notifiche (id INTEGER PRIMARY KEY AUTOINCREMENT, user TEXT NOT NULL, ts REAL NOT NULL, kind TEXT NOT NULL,
                            title TEXT NOT NULL, body TEXT, link TEXT, letta INTEGER NOT NULL DEFAULT 0, once TEXT);
    CREATE INDEX notifiche_user ON notifiche(user, id);
    """,
    # 13: fra amici (amici.py): collaboratori delle playlist e cose mandate a un amico
    """
    CREATE TABLE collab (pid TEXT NOT NULL, user TEXT NOT NULL, added REAL, PRIMARY KEY (pid, user));
    CREATE INDEX collab_user ON collab(user);
    CREATE TABLE mandati (id INTEGER PRIMARY KEY AUTOINCREMENT, da TEXT NOT NULL, a TEXT NOT NULL, ts REAL NOT NULL, kind TEXT NOT NULL,
                          ref TEXT NOT NULL, title TEXT, sub TEXT, msg TEXT);
    CREATE INDEX mandati_a ON mandati(a, id);
    """,
    # 14: gettoni per le notifiche dell'app Android ad app chiusa (notifiche.py): leggono solo le notifiche nuove
    """
    CREATE TABLE notif_gettoni (token TEXT PRIMARY KEY, dev TEXT NOT NULL, user TEXT NOT NULL, created REAL NOT NULL);
    CREATE INDEX notif_gettoni_dev ON notif_gettoni(dev);
    """,
    # 15: radio da internet salvate sul server (webradio.py)
    """
    CREATE TABLE webradio (id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL UNIQUE, favicon TEXT, homepage TEXT, tags TEXT,
                           country TEXT, codec TEXT, bitrate INTEGER, added_by TEXT, created REAL NOT NULL);
    """,
    # 16: collaboratori da altri server (federazione.py): utenti di un server collegato che aggiungono brani a una playlist
    """
    CREATE TABLE fed_collab (pid TEXT NOT NULL, node TEXT NOT NULL, user TEXT NOT NULL, added REAL, PRIMARY KEY (pid, node, user));
    CREATE INDEX fed_collab_nu ON fed_collab(node, user);
    """,
    # 17: chat di Telegram e Discord collegate a un utente (bot.py): agiscono come lui, e ci arrivano le sue notifiche
    """
    CREATE TABLE bot_chat (rete TEXT NOT NULL, chat TEXT NOT NULL, user TEXT NOT NULL, nome TEXT, notifiche INTEGER NOT NULL DEFAULT 1,
                           created REAL NOT NULL, PRIMARY KEY (rete, chat));
    CREATE INDEX bot_chat_user ON bot_chat(user);
    """,
    # 18: canali dei bot (bot.py): un gruppo o canale Telegram, o un canale Discord, dove il bot racconta cosa fanno gli
    # utenti scelti (tipi: ascolto, linea, playlist, download, jam, radio). chat vuota finché non si aggancia con /canale
    """
    CREATE TABLE bot_canali (id TEXT PRIMARY KEY, nome TEXT NOT NULL, rete TEXT NOT NULL, chat TEXT, chat_nome TEXT,
                             utenti TEXT NOT NULL DEFAULT '[]', tipi TEXT NOT NULL DEFAULT '[]', created REAL NOT NULL);
    """,
    # 19: YouTube Music e sincronizzazione Spotify per utente (ytmusic.py, spotify.py):
    # credenziali esterne cifrate (Fernet), playlist esterne seguite/sincronizzate, abbinamenti video scelti
    # dall'utente ("Versione sbagliata?") e registro additivo YtmSync per non toccare mai elementi manuali su YTM
    """
    CREATE TABLE conn_auth (user TEXT NOT NULL, svc TEXT NOT NULL, data TEXT NOT NULL, updated REAL NOT NULL,
                            PRIMARY KEY (user, svc));
    CREATE TABLE ext_playlists (id TEXT PRIMARY KEY, user TEXT NOT NULL, svc TEXT NOT NULL, ext_id TEXT NOT NULL,
                                name TEXT NOT NULL, desc TEXT, cover TEXT, mode TEXT NOT NULL DEFAULT 'stream',
                                pid TEXT, auto_sync INTEGER NOT NULL DEFAULT 1, items TEXT NOT NULL DEFAULT '[]',
                                last_sync REAL, error TEXT, created REAL NOT NULL);
    CREATE INDEX ext_playlists_user ON ext_playlists(user);
    CREATE TABLE ytm_matches (k TEXT PRIMARY KEY, vid TEXT NOT NULL, title TEXT, artist TEXT, album TEXT,
                              duration INTEGER, updated REAL NOT NULL);
    CREATE TABLE ytm_ledger (user TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, ytm_id TEXT NOT NULL,
                             created REAL NOT NULL, PRIMARY KEY (user, kind, ref));
    """,
    # 20: testi personalizzati e sincronia per utente (libreria.py, capacità "testi"): offset sincronizzato fra
    # dispositivi, testo .lrc scelto/creato con Tap-to-Sync e opzione per nascondere il testo di un brano
    """
    CREATE TABLE testi_extra (user TEXT NOT NULL, k TEXT NOT NULL, offset REAL NOT NULL DEFAULT 0,
                              lrc TEXT, disabled INTEGER NOT NULL DEFAULT 0, updated REAL NOT NULL,
                              PRIMARY KEY (user, k));
    """,
    # 21: filtri contenuti per utente (Snooze 30gg, Blocklist brani/artisti, Explicit, filtro musica AI) e cache
    # server delle liste community di artisti AI (filtri.py, capacità "filtri")
    """
    CREATE TABLE user_filters (user TEXT PRIMARY KEY, data TEXT NOT NULL DEFAULT '{}', updated REAL NOT NULL);
    CREATE TABLE ai_cache (src TEXT PRIMARY KEY, names TEXT NOT NULL DEFAULT '[]', count INTEGER NOT NULL DEFAULT 0,
                           updated REAL NOT NULL);
    """,
    # 22: motore audio Pro (audiopro.py, capacità "audiopro"): analisi BPM/Camelot/energia, cache SponsorBlock
    # (k-anonymity SHA-256 4 hex) e cache indice/profili AutoEq cuffie
    """
    CREATE TABLE track_audio (k TEXT PRIMARY KEY, bpm REAL, camelot TEXT, energy REAL, updated REAL NOT NULL);
    CREATE TABLE sponsor_cache (vid TEXT PRIMARY KEY, segments TEXT NOT NULL DEFAULT '[]', updated REAL NOT NULL);
    CREATE TABLE autoeq_cache (k TEXT PRIMARY KEY, data TEXT NOT NULL DEFAULT '', updated REAL NOT NULL);
    """,
    # 23: scoperta intelligente e video sync (gusti.py, capacità "gusti"): posizioni video sincronizzate per utente,
    # stazioni radio personalizzate, layout Home + fissati e pesi TasteModel locale
    """
    CREATE TABLE video_pos (user TEXT NOT NULL, path TEXT NOT NULL, pos REAL NOT NULL, dur REAL NOT NULL,
                            updated REAL NOT NULL, PRIMARY KEY (user, path));
    CREATE TABLE custom_stations (id TEXT PRIMARY KEY, user TEXT NOT NULL, name TEXT NOT NULL,
                                  data TEXT NOT NULL DEFAULT '{}', updated REAL NOT NULL);
    CREATE INDEX custom_stations_user ON custom_stations(user);
    CREATE TABLE home_layout (user TEXT PRIMARY KEY, data TEXT NOT NULL DEFAULT '{}', updated REAL NOT NULL);
    CREATE TABLE taste_weights (user TEXT PRIMARY KEY, data TEXT NOT NULL DEFAULT '{}', updated REAL NOT NULL);
    """,
    # 24: cache paesi d'origine degli artisti per la Mappa del Mondo (gusti.py, MusicBrainz ISO-3166 alpha-2)
    """
    CREATE TABLE artist_countries (artist TEXT PRIMARY KEY, code TEXT NOT NULL DEFAULT '', updated REAL NOT NULL);
    """,
]

_local = threading.local()


def conn():
    # una connessione per thread: waitress serve le richieste su più thread
    c = getattr(_local, "c", None)
    if c is None:
        c = _local.c = sqlite3.connect(PATH, timeout=10, isolation_level=None)
        c.row_factory = sqlite3.Row
        c.create_function("sha256", 1, lambda v: hashlib.sha256(v.encode()).hexdigest() if v is not None else None, deterministic=True)
        c.execute("PRAGMA journal_mode=WAL")
    return c


def migrate():
    os.makedirs(os.path.dirname(PATH) or ".", exist_ok=True)
    c = conn()
    # dentro ci sono sessioni, chiavi dei gettoni e credenziali degli abbinamenti: leggibile solo da chi gira il server
    for f in (PATH, PATH + "-wal", PATH + "-shm"):
        try:
            os.chmod(f, 0o600)
        except OSError:
            pass
    v = c.execute("PRAGMA user_version").fetchone()[0]
    for n, sql in enumerate(MIGRATIONS[v:], start=v + 1):
        c.executescript(f"BEGIN; {sql}; PRAGMA user_version = {n}; COMMIT;")


def one(sql, *args):
    return conn().execute(sql, args).fetchone()


def all_(sql, *args):
    return conn().execute(sql, args).fetchall()


def run(sql, *args):
    conn().execute(sql, args)
