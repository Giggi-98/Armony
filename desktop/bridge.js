'use strict';

// Ponte di accesso integrato Armony Desktop (zero Client ID):
// - YouTube Music: WebView persistente verso accounts.google.com -> music.youtube.com,
//   legge i cookie SAPISID/SID e li invia cifrati via HTTPS al server Armony (/api/ytm/account).
// - Spotify: WebView persistente verso open.spotify.com, cattura in memoria il Bearer token
//   del Web Player dopo il login, scarica profilo, "Brani che ti piacciono" e tutte le playlist
//   (anche private) e le invia al server Armony (/api/spotify/bridge/sync).
//   Ogni utente Armony mantiene 1 solo account Spotify sincronizzato verso tutti i suoi dispositivi.

const { BrowserWindow, session } = require('electron');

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

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function spFetchJson(url, bearer, clientToken, retry = 0) {
  const headers = {
    Authorization: 'Bearer ' + bearer,
    Accept: 'application/json',
  };
  if (clientToken) headers['client-token'] = clientToken;
  const res = await fetch(url, { headers });
  if (res.status === 429 && retry < 3) {
    const waitSec = Math.min(10, Math.max(1, Number(res.headers.get('retry-after')) || 2));
    await sleep(waitSec * 1000);
    return spFetchJson(url, bearer, clientToken, retry + 1);
  }
  if (!res.ok) {
    const err = new Error(`Spotify API HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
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

async function fetchAllSpotifyLibrary(bearer, clientToken, onProgress) {
  onProgress('Verifico il profilo Spotify…');
  const me = await spFetchJson('https://api.spotify.com/v1/me', bearer, clientToken);
  const accountName = String(me.display_name || me.id || 'Account Spotify').trim();

  const playlists = [];

  // 1. Brani che ti piacciono (Liked Songs, fino a 2000 brani)
  onProgress(`Connesso come ${accountName} · leggo «Brani che ti piacciono»…`);
  const likedTracks = [];
  let nextUrl = 'https://api.spotify.com/v1/me/tracks?limit=50';
  while (nextUrl && likedTracks.length < 2000) {
    try {
      const page = await spFetchJson(nextUrl, bearer, clientToken);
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
    const page = await spFetchJson(plUrl, bearer, clientToken);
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
        const page = await spFetchJson(tUrl, bearer, clientToken);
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
  let capturedClientToken = '';
  let verifiedBearer = false;

  const filter = {
    urls: [
      'https://api.spotify.com/*',
      'https://api-partner.spotify.com/*',
      'https://spclient.wg.spotify.com/*',
    ],
  };
  const onBeforeSend = (details, callback) => {
    const hdrs = details.requestHeaders || {};
    for (const [k, v] of Object.entries(hdrs)) {
      const lk = k.toLowerCase();
      if (lk === 'authorization' && typeof v === 'string' && v.startsWith('Bearer ')) {
        capturedBearer = v.slice(7).trim();
      } else if (lk === 'client-token' && typeof v === 'string') {
        capturedClientToken = v.trim();
      }
    }
    callback({ requestHeaders: details.requestHeaders });
  };

  ses.webRequest.onBeforeSendHeaders(filter, onBeforeSend);

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    let syncing = false;
    let landedAt = 0;
    let triedTokenEndpoint = false;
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

    const cleanup = () => {
      if (timer) { clearInterval(timer); timer = null; }
      try { ses.webRequest.onBeforeSendHeaders(filter, null); } catch {}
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
      if (settled || syncing || win.isDestroyed()) return;
      try {
        const curUrl = win.webContents.getURL() || '';
        const spCookies = await ses.cookies.get({ url: 'https://open.spotify.com', name: 'sp_dc' });
        const hasSession = Array.isArray(spCookies) && spCookies.length > 0 && Boolean(spCookies[0].value);

        // In modalità silenziosa, se Spotify reindirizza al login o manca sp_dc dopo 12s, segnala scadenza
        if (silent && ((!hasSession && Date.now() - startedAt > 12000) || curUrl.startsWith('https://accounts.spotify.com'))) {
          done(new Error('Sessione Spotify scaduta: accedi di nuovo da Impostazioni → Connessioni.'));
          return;
        }
        // Aspetta che l'utente completi il login e atterri su open.spotify.com
        if (!hasSession || !curUrl.startsWith('https://open.spotify.com')) return;

        if (!landedAt) landedAt = Date.now();

        // Fallback stesso-dominio dentro la tab autenticata se il Web Player tarda a chiamare api.spotify.com
        if (!capturedBearer && !triedTokenEndpoint && Date.now() - landedAt > 2500) {
          triedTokenEndpoint = true;
          try {
            const tok = await win.webContents.executeJavaScript(
              `fetch('/get_access_token?reason=transport&productType=web_player', { credentials: 'include' })
                .then(r => r.ok ? r.json() : null)
                .then(j => (j && !j.isAnonymous && j.accessToken) ? j.accessToken : '')
                .catch(() => '')`
            );
            if (typeof tok === 'string' && tok.length > 20) capturedBearer = tok;
          } catch {}
        }

        if (!capturedBearer) return;

        syncing = true;
        // Verifica che il Bearer catturato sia dell'utente autenticato (non anonimo)
        try {
          await spFetchJson('https://api.spotify.com/v1/me', capturedBearer, capturedClientToken);
          verifiedBearer = true;
        } catch {
          capturedBearer = '';
          syncing = false;
          return;
        }

        if (!verifiedBearer) {
          syncing = false;
          return;
        }

        // Nascondi la finestra di login mentre sincronizziamo le playlist in background
        if (!win.isDestroyed() && win.isVisible()) win.hide();

        const { accountName, playlists } = await fetchAllSpotifyLibrary(capturedBearer, capturedClientToken, onProgress);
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
      }
    };

    win.webContents.on('did-navigate', trySync);
    win.webContents.on('did-finish-load', trySync);
    win.on('closed', () => done(new Error('Accesso Spotify annullato.')));
    timer = setInterval(trySync, 1500);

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
};
