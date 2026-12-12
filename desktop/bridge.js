'use strict';

// Ponte di accesso integrato Armony Desktop (zero Client ID):
// - YouTube Music: WebView persistente verso accounts.google.com -> music.youtube.com,
//   legge i cookie SAPISID/SID e li invia via HTTPS al server Armony (/api/ytm/account).
// - Spotify: WebView persistente verso accounts.spotify.com -> open.spotify.com,
//   nasconde la finestra appena l'accesso è completato, cattura in memoria Bearer + header
//   del Web Player, scarica profilo, «Brani che ti piacciono» e playlist (con fallback
//   in-page e Pathfinder) e sincronizza tutto su Armony (/api/spotify/bridge/sync).

let BrowserWindow = null;
let session = null;
try {
  ({ BrowserWindow, session } = require('electron'));
} catch {
  // Consente di importare gli helper puri nei test Node fuori da Electron.
}

const YTM_PARTITION = 'persist:armony-ytm';
const SPOTIFY_PARTITION = 'persist:armony-spotify';

// Stesso URL di login calibrato di ShadeTube (src/app/YtmHistory.cpp)
const YTM_LOGIN_URL =
  'https://accounts.google.com/ServiceLogin?service=youtube&passive=true&continue=' +
  encodeURIComponent('https://www.youtube.com/signin?action_handle_signin=true&app=desktop&next=' +
    encodeURIComponent('https://music.youtube.com/'));

const SPOTIFY_COLLECTION_URL = 'https://open.spotify.com/collection/tracks';
const SPOTIFY_LOGIN_URL =
  'https://accounts.spotify.com/login?continue=' + encodeURIComponent(SPOTIFY_COLLECTION_URL);

const SPOTIFY_OAUTH_HOSTS = new Set([
  'accounts.spotify.com',
  'accounts.google.com',
  'appleid.apple.com',
  'www.facebook.com',
  'm.facebook.com',
  'login.microsoftonline.com',
]);

function chromeUserAgent(baseUa) {
  return String(baseUa || '')
    .replace(/\sElectron\/[^\s]+/g, '')
    .replace(/\sarmony-desktop\/[^\s]+/gi, '')
    .trim();
}

function validateServerUrl(rawUrl, allowedOrigin) {
  let u;
  try {
    u = new URL(String(rawUrl || ''));
  } catch {
    throw new Error('Indirizzo server Armony non valido.');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Protocollo server Armony non consentito.');
  }
  if (allowedOrigin && u.origin !== allowedOrigin) {
    throw new Error('Origine server Armony non corrispondente alla sessione attiva.');
  }
  return u.origin + u.pathname.replace(/\/+$/, '');
}

function isPostLoginSpotifyUrl(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl || ''));
  } catch {
    return false;
  }
  if (u.hostname !== 'accounts.spotify.com') return false;
  const p = u.pathname.toLowerCase();
  if (/\/status\/?$/.test(p)) return true;
  return !(/\/(login|challenge|authorize|logout|signup|password)/.test(p));
}

function hasValidSpDc(cookies) {
  return Array.isArray(cookies) && cookies.some(
    c => c && c.name === 'sp_dc' && String(c.domain || '').includes('spotify.com') && Boolean(c.value)
  );
}

function isAllowedSpotifyPopup(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    return u.protocol === 'https:' && (u.hostname.endsWith('.spotify.com') || SPOTIFY_OAUTH_HOSTS.has(u.hostname));
  } catch {
    return false;
  }
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function buildSpHeaders(bearer, extra = {}) {
  const headers = {
    Authorization: 'Bearer ' + bearer,
    Accept: 'application/json',
    'app-platform': extra['app-platform'] || 'WebPlayer',
  };
  if (extra['client-token']) headers['client-token'] = extra['client-token'];
  if (extra['spotify-app-version']) headers['spotify-app-version'] = extra['spotify-app-version'];
  if (extra['accept-language']) headers['accept-language'] = extra['accept-language'];
  if (extra['user-agent']) headers['User-Agent'] = extra['user-agent'];
  return headers;
}

async function spFetchInPage(win, url, headers, init = {}) {
  if (!win || win.isDestroyed()) throw new Error('Finestra Spotify chiusa.');
  const method = String(init.method || 'GET').toUpperCase();
  const body = init.body ? String(init.body) : null;
  const reqHeaders = { ...headers };
  // In fetch() del browser gli header proibiti (User-Agent, Origin, Referer) li gestisce Chromium.
  delete reqHeaders['User-Agent'];
  delete reqHeaders['user-agent'];
  if (body && !reqHeaders['Content-Type']) reqHeaders['Content-Type'] = 'application/json';

  const res = await win.webContents.executeJavaScript(`
    (async () => {
      const r = await fetch(${JSON.stringify(url)}, {
        method: ${JSON.stringify(method)},
        headers: ${JSON.stringify(reqHeaders)},
        ${body ? `body: ${JSON.stringify(body)},` : ''}
        credentials: 'omit'
      });
      const text = await r.text();
      return { ok: r.ok, status: r.status, retryAfter: r.headers.get('retry-after') || '', text };
    })()
  `);
  return res;
}

async function spFetchJson(url, bearer, extraHeaders = {}, win = null, init = {}, retry = 0) {
  const headers = buildSpHeaders(bearer, extraHeaders);
  let res;
  if (win && !win.isDestroyed()) {
    try {
      res = await spFetchInPage(win, url, headers, init);
    } catch {
      res = null;
    }
  }
  if (!res) {
    const nodeHeaders = {
      ...headers,
      Origin: 'https://open.spotify.com',
      Referer: 'https://open.spotify.com/',
    };
    if (init.body && !nodeHeaders['Content-Type']) nodeHeaders['Content-Type'] = 'application/json';
    const r = await fetch(url, { method: init.method || 'GET', headers: nodeHeaders, body: init.body });
    res = {
      ok: r.ok,
      status: r.status,
      retryAfter: r.headers.get('retry-after') || '',
      text: await r.text(),
    };
  }

  if (res.status === 429 && retry < 3) {
    const waitSec = Math.min(10, Math.max(1, Number(res.retryAfter) || 2));
    await sleep(waitSec * 1000);
    return spFetchJson(url, bearer, extraHeaders, win, init, retry + 1);
  }
  if (!res.ok) {
    const err = new Error(`Spotify API HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return JSON.parse(res.text || '{}');
}

function normSpotifyTrack(tr) {
  if (!tr || !tr.name || tr.is_local) return null;
  const artists = Array.isArray(tr.artists)
    ? tr.artists.map(a => a && a.name).filter(Boolean).join(', ')
    : '';
  const album = tr.album && tr.album.name ? tr.album.name : '';
  const images = tr.album && Array.isArray(tr.album.images) ? tr.album.images : [];
  const cover = images.length ? (images[0].url || '') : '';
  return {
    title: String(tr.name),
    artist: String(artists),
    album: String(album),
    duration: Math.round((Number(tr.duration_ms) || 0) / 1000),
    uri: String(tr.uri || ''),
    cover: String(cover),
  };
}

function normPathfinderTrack(item) {
  const tr = item?.itemV2?.data || item?.track?.data || item?.data || item;
  if (!tr || !tr.name || tr.__typename === 'LocalTrack') return null;
  const artists = (tr.artists?.items || [])
    .map(a => a?.profile?.name || a?.name)
    .filter(Boolean)
    .join(', ');
  const album = tr.albumOfTrack?.name || '';
  const sources = tr.albumOfTrack?.coverArt?.sources || [];
  const cover = sources.length ? (sources[0].url || '') : '';
  const durMs = Number(tr.duration?.totalMilliseconds || tr.trackDuration?.totalMilliseconds || 0);
  return {
    title: String(tr.name),
    artist: String(artists),
    album: String(album),
    duration: Math.round(durMs / 1000),
    uri: String(tr.uri || ''),
    cover: String(cover),
  };
}

async function fetchAllSpotifyLibrary(bearer, extraHeaders, win, onProgress) {
  onProgress('Verifico il profilo Spotify…');
  const me = await spFetchJson('https://api.spotify.com/v1/me', bearer, extraHeaders, win);
  const accountName = String(me.display_name || me.id || 'Account Spotify').trim();

  const playlists = [];

  // 1. Brani che ti piacciono (Liked Songs, fino a 2000 brani)
  onProgress(`Connesso come ${accountName} · leggo «Brani che ti piacciono»…`);
  const likedTracks = [];
  let nextUrl = 'https://api.spotify.com/v1/me/tracks?limit=50';
  while (nextUrl && likedTracks.length < 2000) {
    try {
      const page = await spFetchJson(nextUrl, bearer, extraHeaders, win);
      for (const row of page.items || []) {
        const t = normSpotifyTrack(row && row.track);
        if (t) likedTracks.push(t);
      }
      nextUrl = page.next || '';
    } catch {
      break;
    }
  }
  if (likedTracks.length) {
    playlists.push({
      id: 'liked',
      name: 'Brani che ti piacciono (Spotify)',
      desc: `Sincronizzati da ${accountName} tramite Armony Desktop`,
      cover: '',
      tracks: likedTracks,
    });
  }

  // 2. Tutte le playlist dell'utente (pubbliche e private, fino a 150)
  onProgress(`Connesso come ${accountName} · leggo le tue playlist…`);
  const plMetas = [];
  let plUrl = 'https://api.spotify.com/v1/me/playlists?limit=50';
  while (plUrl && plMetas.length < 150) {
    const page = await spFetchJson(plUrl, bearer, extraHeaders, win);
    for (const p of page.items || []) {
      if (p && p.id && p.name) plMetas.push(p);
    }
    plUrl = page.next || '';
  }

  for (let i = 0; i < plMetas.length; i++) {
    const p = plMetas[i];
    onProgress(`Sincronizzo playlist ${i + 1}/${plMetas.length}: ${p.name}`);
    const tracks = [];
    let tUrl = `https://api.spotify.com/v1/playlists/${encodeURIComponent(p.id)}/tracks?limit=100`;
    while (tUrl && tracks.length < 2000) {
      try {
        const page = await spFetchJson(tUrl, bearer, extraHeaders, win);
        for (const row of page.items || []) {
          const t = normSpotifyTrack(row && (row.track || row.item));
          if (t) tracks.push(t);
        }
        tUrl = page.next || '';
      } catch (err) {
        if (err.status === 403 || err.status === 404) break;
        throw err;
      }
    }
    if (tracks.length) {
      const imgs = Array.isArray(p.images) ? p.images : [];
      playlists.push({
        id: String(p.id),
        name: String(p.name),
        desc: String(p.description || ''),
        cover: imgs.length ? String(imgs[0].url || '') : '',
        tracks,
      });
    }
  }

  return { accountName, playlists };
}

async function fetchViaPathfinder(bearer, extraHeaders, hashes, win, onProgress, pathfinderUrl = 'https://api-partner.spotify.com/pathfinder/v1/query') {
  const query = async (opName, variables, fallbackHash) => {
    const sha256Hash = hashes.get(opName) || fallbackHash;
    if (!sha256Hash) throw new Error(`Hash Pathfinder mancante per ${opName}`);
    return spFetchJson(
      pathfinderUrl,
      bearer,
      extraHeaders,
      win,
      {
        method: 'POST',
        body: JSON.stringify({
          operationName: opName,
          variables,
          extensions: { persistedQuery: { version: 1, sha256Hash } },
        }),
      }
    );
  };

  onProgress('Spotify Web API limitata · leggo la libreria tramite Web Player…');
  let accountName = 'Account Spotify';
  try {
    const prof = await query('profileAttributes', {}, hashes.get('profileAttributes'));
    accountName = String(prof?.data?.me?.profile?.name || prof?.data?.me?.profile?.username || accountName).trim();
  } catch {}

  const playlists = [];
  if (hashes.has('fetchLibraryTracks')) {
    const likedTracks = [];
    let offset = 0;
    while (likedTracks.length < 2000) {
      const r = await query('fetchLibraryTracks', { offset, limit: 50 });
      const items = r?.data?.me?.library?.tracks?.items || [];
      for (const it of items) {
        const t = normPathfinderTrack(it?.track || it);
        if (t) likedTracks.push(t);
      }
      const tot = Number(r?.data?.me?.library?.tracks?.totalCount || 0);
      offset += items.length;
      if (!items.length || offset >= tot) break;
    }
    if (likedTracks.length) {
      playlists.push({
        id: 'liked',
        name: 'Brani che ti piacciono (Spotify)',
        desc: `Sincronizzati da ${accountName} tramite Armony Desktop`,
        cover: '',
        tracks: likedTracks,
      });
    }
  }

  if (hashes.has('libraryV3')) {
    const lib = await query('libraryV3', {
      filters: ['Playlists'],
      order: null,
      textFilter: '',
      features: ['LIKED_SONGS', 'YOUR_EPISODES_V2'],
      limit: 100,
      offset: 0,
      flatten: false,
      expandedFolders: [],
      folderUri: null,
      includeFoldersWhenFlattening: true,
    });
    const plEntries = (lib?.data?.me?.libraryV3?.items || []).filter(x => x?.item?.__typename === 'PlaylistResponseWrapper');
    if (hashes.has('fetchPlaylist')) {
      for (let i = 0; i < plEntries.length; i++) {
        const pd = plEntries[i]?.item?.data;
        if (!pd?.uri) continue;
        const pid = String(pd.uri).split(':').pop();
        const pname = String(pd.name || 'Playlist');
        onProgress(`Sincronizzo playlist ${i + 1}/${plEntries.length}: ${pname}`);
        const tracks = [];
        let offset = 0;
        while (tracks.length < 2000) {
          const r = await query('fetchPlaylist', { uri: pd.uri, offset, limit: 100 });
          const content = r?.data?.playlistV2?.content;
          const items = content?.items || [];
          for (const it of items) {
            const t = normPathfinderTrack(it);
            if (t) tracks.push(t);
          }
          offset += items.length;
          if (!items.length || offset >= Number(content?.totalCount || 0)) break;
        }
        if (tracks.length) {
          const imgs = pd.images?.items?.[0]?.sources || [];
          playlists.push({
            id: pid,
            name: pname,
            desc: String(pd.description || ''),
            cover: imgs.length ? String(imgs[0].url || '') : '',
            tracks,
          });
        }
      }
    }
  }

  if (!playlists.length) {
    throw new Error('Impossibile leggere la libreria via Pathfinder');
  }
  return { accountName, playlists };
}

async function loginYtm(parentWin, { serverUrl, token, allowedOrigin }, onProgress = () => {}) {
  const base = validateServerUrl(serverUrl, allowedOrigin);
  if (!token) throw new Error('Accedi prima al tuo server Armony.');

  const ses = session.fromPartition(YTM_PARTITION);
  const ua = chromeUserAgent(ses.getUserAgent());
  ses.setUserAgent(ua);

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    let checking = false;

    const win = new BrowserWindow({
      parent: parentWin || undefined,
      width: 520,
      height: 700,
      title: 'Armony — Accedi a YouTube Music',
      backgroundColor: '#0b0e16',
      autoHideMenuBar: true,
      webPreferences: {
        partition: YTM_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    const cleanup = () => {
      if (timer) { clearInterval(timer); timer = null; }
    };

    const done = (err, val) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!win.isDestroyed()) win.close();
      if (err) reject(err);
      else resolve(val);
    };

    const checkCookies = async () => {
      if (settled || checking || win.isDestroyed()) return;
      checking = true;
      try {
        const curUrl = win.webContents.getURL() || '';
        if (!curUrl.startsWith('https://music.youtube.com/')) return;

        const [cMusic, cYt] = await Promise.all([
          ses.cookies.get({ url: 'https://music.youtube.com' }),
          ses.cookies.get({ url: 'https://www.youtube.com' }),
        ]);
        const map = new Map();
        for (const c of [...cYt, ...cMusic]) {
          if (c && c.name && c.value) map.set(c.name, c.value);
        }
        const hasSapisid = map.has('SAPISID') || map.has('__Secure-3PAPISID');
        const hasSid = map.has('SID') || map.has('__Secure-3PSID');
        if (!hasSapisid || !hasSid) return;

        if (!win.isDestroyed() && win.isVisible()) win.hide();
        onProgress('Verifica sessione YouTube Music sul server Armony…');
        const cookieHeader = Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
        const res = await fetch(`${base}/api/ytm/account`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Token': token,
          },
          body: JSON.stringify({ cookies: cookieHeader }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(body.error || `Errore server Armony (${res.status})`);
        }
        done(null, { ok: true, name: body.name || 'YouTube Music' });
      } catch (err) {
        done(err);
      } finally {
        checking = false;
      }
    };

    win.webContents.on('did-navigate', checkCookies);
    win.webContents.on('did-finish-load', checkCookies);
    win.on('closed', () => done(new Error('Accesso YouTube Music annullato.')));
    timer = setInterval(checkCookies, 1500);

    onProgress('Apro la finestra di accesso Google / YouTube Music…');
    win.loadURL(YTM_LOGIN_URL, { userAgent: ua }).catch(err => done(err));
  });
}

async function loginOrSyncSpotify(parentWin, { serverUrl, token, allowedOrigin, silent = false, preferCollection = false }, onProgress = () => {}) {
  const base = validateServerUrl(serverUrl, allowedOrigin);
  if (!token) throw new Error('Accedi prima al tuo server Armony.');

  const ses = session.fromPartition(SPOTIFY_PARTITION);
  const ua = chromeUserAgent(ses.getUserAgent());
  ses.setUserAgent(ua);

  let capturedBearer = '';
  const capturedHeaders = { 'user-agent': ua };
  const pathfinderHashes = new Map();
  let pathfinderUrl = 'https://api-partner.spotify.com/pathfinder/v1/query';
  let hadSession = false;

  const headerFilter = { urls: ['https://*.spotify.com/*'] };
  const onBeforeSend = (details, callback) => {
    const hdrs = details.requestHeaders || {};
    for (const [k, v] of Object.entries(hdrs)) {
      const lk = k.toLowerCase();
      if (lk === 'authorization' && typeof v === 'string' && v.startsWith('Bearer ')) {
        capturedBearer = v.slice(7).trim();
      } else if (
        (lk === 'client-token' || lk === 'spotify-app-version' || lk === 'app-platform' || lk === 'accept-language') &&
        typeof v === 'string' &&
        v.trim()
      ) {
        capturedHeaders[lk] = v.trim();
      }
    }
    callback({ requestHeaders: details.requestHeaders });
  };

  const pfFilter = { urls: ['https://api-partner.spotify.com/pathfinder/*'] };
  const onBeforeReq = (details, callback) => {
    try {
      if (details.url) pathfinderUrl = details.url.split('?')[0];
      for (const row of details.uploadData || []) {
        if (!row.bytes) continue;
        const j = JSON.parse(row.bytes.toString('utf8'));
        const op = j?.operationName;
        const sha = j?.extensions?.persistedQuery?.sha256Hash;
        if (op && sha) pathfinderHashes.set(op, sha);
      }
    } catch {}
    callback({});
  };

  ses.webRequest.onBeforeSendHeaders(headerFilter, onBeforeSend);
  ses.webRequest.onBeforeRequest(pfFilter, onBeforeReq);

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    let syncing = false;
    let checking = false;
    let landedAt = 0;
    let lastError = '';
    let triedDomSession = false;
    let triedCollectionRefresh = false;
    let redirectedToCollection = false;
    const startedAt = Date.now();

    const win = new BrowserWindow({
      parent: silent ? undefined : (parentWin || undefined),
      show: !silent,
      width: 520,
      height: 740,
      title: 'Armony — Accedi a Spotify',
      backgroundColor: '#0b0e16',
      autoHideMenuBar: true,
      webPreferences: {
        partition: SPOTIFY_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    win.webContents.setWindowOpenHandler(({ url }) => {
      if (isAllowedSpotifyPopup(url)) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: win,
            width: 500,
            height: 680,
            autoHideMenuBar: true,
            webPreferences: {
              partition: SPOTIFY_PARTITION,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
            },
          },
        };
      }
      return { action: 'deny' };
    });

    const cleanup = () => {
      if (timer) { clearInterval(timer); timer = null; }
      try { ses.webRequest.onBeforeSendHeaders(headerFilter, null); } catch {}
      try { ses.webRequest.onBeforeRequest(pfFilter, null); } catch {}
    };

    const done = (err, val) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!win.isDestroyed()) win.close();
      if (err) reject(err);
      else resolve(val);
    };

    const trySync = async () => {
      if (settled || syncing || checking || win.isDestroyed()) return;
      checking = true;
      try {
        const curUrl = win.webContents.getURL() || '';
        const spCookies = await ses.cookies.get({ name: 'sp_dc' });
        const hasSession = hasValidSpDc(spCookies);

        // Scarta eventuali token anonimi catturati prima che sp_dc fosse presente
        if (hasSession && !hadSession) {
          hadSession = true;
          capturedBearer = '';
        } else if (!hasSession) {
          hadSession = false;
        }

        // In modalità silenziosa, se manca sp_dc o Spotify rimanda al login, termina subito
        if (silent && ((!hasSession && Date.now() - startedAt > 12000) || curUrl.startsWith('https://accounts.spotify.com'))) {
          done(new Error('Sessione Spotify scaduta: accedi di nuovo da Impostazioni → Connessioni.'));
          return;
        }

        // Dopo codice email/SSO Spotify può restare su accounts.spotify.com/*/status: sposta su open.spotify.com
        if (hasSession && isPostLoginSpotifyUrl(curUrl) && !redirectedToCollection) {
          redirectedToCollection = true;
          if (!win.isDestroyed() && win.isVisible()) win.hide();
          onProgress('Accesso Spotify riuscito · apro la libreria in background…');
          win.loadURL(SPOTIFY_COLLECTION_URL, { userAgent: ua }).catch(() => {});
          return;
        }

        // Se open.spotify.com rimanda al login con sessione non valida, riapri la finestra
        if (curUrl.startsWith('https://accounts.spotify.com') && !isPostLoginSpotifyUrl(curUrl)) {
          landedAt = 0;
          redirectedToCollection = false;
          if (!silent && !win.isDestroyed() && !win.isVisible()) win.show();
          return;
        }

        if (!hasSession || !curUrl.startsWith('https://open.spotify.com')) return;

        if (!landedAt) landedAt = Date.now();
        const elapsed = Date.now() - landedAt;

        // Appena atterrati su open.spotify.com con sp_dc valido (dopo ~500 ms senza redirect), nascondi subito la finestra
        if (elapsed >= 500 && !win.isDestroyed() && win.isVisible()) {
          win.hide();
          onProgress('Accesso Spotify riuscito · recupero profilo e playlist…');
        }

        // Hard timeout 25s dopo l'arrivo su open.spotify.com: mai lasciare la finestra/sync appesi
        if (elapsed > 25000) {
          done(new Error(`Accesso Spotify completato, ma Spotify ha rifiutato la lettura della libreria (${lastError || 'token non ricevuto'}). Riprova o usa my_spotify_data.zip.`));
          return;
        }

        // Fallback leggero: legge <script id="session"> dal DOM autenticato se non anonimo
        if (!capturedBearer && !triedDomSession && elapsed > 1200) {
          triedDomSession = true;
          try {
            const tok = await win.webContents.executeJavaScript(`
              (() => {
                try {
                  const el = document.getElementById('session');
                  if (!el) return '';
                  const j = JSON.parse(el.textContent || '{}');
                  return (j && !j.isAnonymous && j.accessToken) ? j.accessToken : '';
                } catch { return ''; }
              })()
            `);
            if (typeof tok === 'string' && tok.length > 20) capturedBearer = tok;
          } catch {}
        }

        // Se dopo 6s su open.spotify.com non c'è ancora Bearer, forza un reload sulla collezione
        if (!capturedBearer && !triedCollectionRefresh && elapsed > 6000) {
          triedCollectionRefresh = true;
          win.loadURL(SPOTIFY_COLLECTION_URL, { userAgent: ua }).catch(() => {});
          return;
        }

        if (!capturedBearer) return;

        syncing = true;
        let libData = null;
        try {
          libData = await fetchAllSpotifyLibrary(capturedBearer, capturedHeaders, win, onProgress);
        } catch (err) {
          lastError = err.message || 'errore API';
          // Nei primi 12s un 401 può essere un token ancora anonimo pre-idratazione: riprova al tick dopo
          if (err.status === 401 && elapsed < 12000) {
            capturedBearer = '';
            syncing = false;
            return;
          }
          // Se v1 è bloccato (401/403), prova Pathfinder nel contesto autenticato
          if (err.status === 401 || err.status === 403 || pathfinderHashes.size > 0) {
            try {
              libData = await fetchViaPathfinder(capturedBearer, capturedHeaders, pathfinderHashes, win, onProgress, pathfinderUrl);
            } catch (pfErr) {
              lastError = `${err.message}; Pathfinder: ${pfErr.message}`;
              throw new Error(`Accesso Spotify completato, ma Spotify ha rifiutato la lettura della libreria (${lastError}). Riprova o usa my_spotify_data.zip.`);
            }
          } else {
            throw err;
          }
        }

        const { accountName, playlists } = libData;
        onProgress(`Invio ${playlists.length} playlist al tuo server Armony…`);

        const res = await fetch(`${base}/api/spotify/bridge/sync`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Token': token,
          },
          body: JSON.stringify({
            account_name: accountName,
            mode: 'stream',
            playlists,
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(body.error || `Errore sync Armony (${res.status})`);
        }
        onProgress(`Sincronizzate ${body.synced || playlists.length} playlist di ${accountName}!`);
        done(null, {
          ok: true,
          account: body.account || accountName,
          synced: body.synced || playlists.length,
        });
      } catch (err) {
        done(err);
      } finally {
        checking = false;
      }
    };

    win.webContents.on('did-navigate', trySync);
    win.webContents.on('did-redirect-navigation', trySync);
    win.webContents.on('did-navigate-in-page', trySync);
    win.webContents.on('did-finish-load', trySync);
    win.on('closed', () => done(new Error('Accesso Spotify annullato.')));
    timer = setInterval(trySync, 1000);

    const startUrl = (silent || preferCollection) ? SPOTIFY_COLLECTION_URL : SPOTIFY_LOGIN_URL;
    onProgress(silent ? 'Sincronizzo Spotify in background…' : (preferCollection ? 'Sincronizzo la tua libreria Spotify…' : 'Apro la finestra di accesso Spotify…'));
    win.loadURL(startUrl, { userAgent: ua }).catch(err => done(err));
  });
}

async function logoutService(svc) {
  const part = svc === 'spotify' ? SPOTIFY_PARTITION : svc === 'ytm' ? YTM_PARTITION : '';
  if (!part) return { ok: false };
  const ses = session.fromPartition(part);
  await ses.clearStorageData();
  return { ok: true };
}

module.exports = {
  loginYtm,
  loginOrSyncSpotify,
  logoutService,
  validateServerUrl,
  isPostLoginSpotifyUrl,
  hasValidSpDc,
  isAllowedSpotifyPopup,
  normSpotifyTrack,
  normPathfinderTrack,
};
