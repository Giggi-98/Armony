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
        credentials: 'omit', signal: AbortSignal.timeout(15000)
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
    const r = await fetch(url, { method: init.method || 'GET', headers: nodeHeaders, body: init.body, signal: AbortSignal.timeout(15000) });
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

function spotifyStreams(track) {
  const raw = track.playcount ?? track.playCount;
  const count = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
  return Number.isSafeInteger(count) && count >= 0 ? { spotifyStreams: count } : {};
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
    ...spotifyStreams(tr),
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
    ...spotifyStreams(tr),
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

function parsePathfinderReq(rawUrl, method = 'POST', postData = '') {
  try {
    const u = new URL(String(rawUrl || ''));
    const baseUrl = `${u.origin}${u.pathname}`;
    const m = String(method || 'POST').toUpperCase();
    if (m === 'GET' || u.searchParams.has('operationName')) {
      const opName = u.searchParams.get('operationName') || '';
      const ext = JSON.parse(u.searchParams.get('extensions') || '{}');
      const variables = JSON.parse(u.searchParams.get('variables') || '{}');
      const sha256Hash = ext?.persistedQuery?.sha256Hash || '';
      if (opName && sha256Hash) return { opName, sha256Hash, method: 'GET', baseUrl, variables };
    }
    if (postData) {
      const j = JSON.parse(String(postData));
      const opName = j?.operationName || '';
      const sha256Hash = j?.extensions?.persistedQuery?.sha256Hash || '';
      const variables = j?.variables && typeof j.variables === 'object' ? j.variables : {};
      if (opName && sha256Hash) return { opName, sha256Hash, method: 'POST', baseUrl, variables };
    }
  } catch {}
  return null;
}

function createPfStore() {
  return {
    accountName: '',
    ops: { profile: null, liked: null, library: null, playlist: null },
    likedMap: new Map(),
    likedTotal: 0,
    playlistMetas: new Map(), // uri -> { id, uri, name, desc, cover }
    playlistTracks: new Map(), // uri -> { map: Map, total: number }
  };
}

function extractPathfinderPayload(json, meta, store) {
  if (!json || typeof json !== 'object' || !store) return;
  const d = json.data;
  if (!d || typeof d !== 'object') return;

  const prof = d.me?.profile;
  if (prof && (prof.name || prof.username)) {
    store.accountName = String(prof.name || prof.username).trim();
    if (meta) store.ops.profile = meta;
  }

  const libTracks = d.me?.library?.tracks;
  if (libTracks && Array.isArray(libTracks.items)) {
    if (meta) store.ops.liked = meta;
    if (typeof libTracks.totalCount === 'number') store.likedTotal = libTracks.totalCount;
    for (const it of libTracks.items) {
      const t = normPathfinderTrack(it?.track || it);
      if (t) {
        const k = t.uri || `${t.artist}|${t.title}`;
        if (!store.likedMap.has(k)) store.likedMap.set(k, t);
      }
    }
  }

  const libItems = d.me?.libraryV3?.items;
  if (Array.isArray(libItems)) {
    if (meta) store.ops.library = meta;
    for (const row of libItems) {
      const wrap = row?.item;
      const pd = wrap?.data || (wrap?.uri ? wrap : null);
      const uri = pd?.uri || '';
      if (!uri.startsWith('spotify:playlist:')) continue;
      const id = uri.split(':').pop();
      const imgs = pd?.images?.items?.[0]?.sources || pd?.images?.sources || [];
      store.playlistMetas.set(uri, {
        id,
        uri,
        name: String(pd?.name || 'Playlist'),
        desc: String(pd?.description || ''),
        cover: imgs.length ? String(imgs[0].url || '') : '',
      });
    }
  }

  const plContent = d.playlistV2?.content;
  if (plContent && Array.isArray(plContent.items)) {
    if (meta) store.ops.playlist = meta;
    const uri = String(d.playlistV2?.uri || meta?.variables?.uri || '');
    if (uri) {
      let bucket = store.playlistTracks.get(uri);
      if (!bucket) {
        bucket = { map: new Map(), total: 0 };
        store.playlistTracks.set(uri, bucket);
      }
      if (typeof plContent.totalCount === 'number') bucket.total = plContent.totalCount;
      for (const it of plContent.items) {
        const t = normPathfinderTrack(it);
        if (t) {
          const k = t.uri || `${t.artist}|${t.title}|${bucket.map.size}`;
          if (!bucket.map.has(k)) bucket.map.set(k, t);
        }
      }
    }
  }
}

async function callPathfinderOp(opMeta, variables, bearer, extraHeaders, win) {
  if (!opMeta || !opMeta.opName || !opMeta.sha256Hash) {
    throw new Error('Operazione Pathfinder non disponibile');
  }
  const ext = { persistedQuery: { version: 1, sha256Hash: opMeta.sha256Hash } };
  if (opMeta.method === 'GET') {
    const qs = new URLSearchParams({
      operationName: opMeta.opName,
      variables: JSON.stringify(variables || {}),
      extensions: JSON.stringify(ext),
    });
    return spFetchJson(`${opMeta.baseUrl}?${qs.toString()}`, bearer, extraHeaders, win, { method: 'GET' });
  }
  return spFetchJson(opMeta.baseUrl, bearer, extraHeaders, win, {
    method: 'POST',
    body: JSON.stringify({
      operationName: opMeta.opName,
      variables: variables || {},
      extensions: ext,
    }),
  });
}

const MAX_PLAYLIST_TRACKS = 2500;
const playlistOps = ['fetchPlaylist', 'fetchPlaylistContents', 'fetchPlaylistWithGatedEntityRelations'];

function selectedOperation(id, store, ops) {
  return id === 'liked' ? store.ops.liked || ops.get('fetchLibraryTracks')
    : store.ops.playlist || playlistOps.map(name => ops.get(name)).find(Boolean);
}

async function fetchSelectedPlaylist(id, op, bearer, extraHeaders, win) {
  const liked = id === 'liked', uri = `spotify:playlist:${id}`;
  if (op && new URL(op.baseUrl).origin === 'https://api-partner.spotify.com') {
    try {
      const tracks = [];
      let offset = 0, total = 0, info = {}, revision = '';
      do {
        const vars = { ...op.variables, ...(!liked ? { uri } : {}), offset, limit: liked ? 50 : 100 };
        const r = await callPathfinderOp(op, vars, bearer, extraHeaders, win);
        const playlist = r?.data?.playlistV2;
        const page = liked ? r?.data?.me?.library?.tracks : playlist?.content;
        if (!Array.isArray(page?.items) || (!liked && playlist?.uri && playlist.uri !== uri)) throw new Error('Risposta relativa a una playlist diversa o incompleta.');
        const size = page.totalCount;
        if (!Number.isInteger(size) || size < offset + page.items.length || size > MAX_PLAYLIST_TRACKS ||
            (offset && (size !== total || (revision && playlist?.revisionId && playlist.revisionId !== revision)))) {
          throw new Error('Spotify ha restituito un elenco incompleto o modificato durante la lettura.');
        }
        total = size;
        revision ||= playlist?.revisionId || '';
        if (!page.items.length && offset < total) throw new Error('Manca una pagina della playlist Spotify.');
        for (const raw of page.items) {
          const track = normPathfinderTrack(liked ? raw?.track || raw : raw);
          if (track) tracks.push(track);
        }
        offset += page.items.length;
        if (!liked && !info.name && playlist.name) {
          const images = playlist.images?.items?.[0]?.sources || playlist.images?.sources || [];
          info = { name: playlist.name, desc: playlist.description || '', cover: images[0]?.url || '' };
        }
      } while (offset < total);
      return { id, ...info, tracks };
    } catch (err) {
      if (win?.isDestroyed()) throw err;
      // I due canali leggono la stessa playlist. Una pagina parziale non viene inviata al server.
    }
  }

  const apiBase = 'https://api.spotify.com/v1';
  const playlistUrl = `${apiBase}/playlists/${encodeURIComponent(id)}`;
  const meta = liked ? {} : await spFetchJson(playlistUrl, bearer, extraHeaders, win);
  if (meta.id && meta.id !== id) throw new Error('Spotify ha restituito una playlist diversa da quella richiesta.');
  const tracks = [];
  const pages = new Set();
  // Le installazioni Spotify più vecchie usano ancora /tracks. Entrambe le rotte sono per lo stesso ID.
  const endpoint = liked ? `${apiBase}/me/tracks` : `${playlistUrl}/items`;
  let url = `${endpoint}?limit=50`;
  let pagesEndpoint = endpoint;
  let offset = 0, total = null;
  while (url) {
    const parsed = new URL(url);
    if (`${parsed.origin}${parsed.pathname}` !== pagesEndpoint || pages.has(url)) throw new Error('Paginazione Spotify non valida.');
    pages.add(url);
    let page;
    try {
      page = await spFetchJson(url, bearer, extraHeaders, win);
    } catch (err) {
      if (liked || offset || pagesEndpoint !== endpoint || ![403, 404].includes(err.status)) throw err;
      pagesEndpoint = `${playlistUrl}/tracks`;
      url = `${pagesEndpoint}?limit=50`;
      continue;
    }
    if (!Array.isArray(page.items) || !Number.isInteger(page.total) || page.total < 0 || page.total > MAX_PLAYLIST_TRACKS || (total !== null && total !== page.total)) throw new Error('Spotify ha restituito un elenco incompleto o modificato durante la lettura.');
    total = page.total;
    for (const row of page.items) {
      const track = normSpotifyTrack(row?.item || row?.track);
      if (track) tracks.push(track);
    }
    offset += page.items.length;
    url = page.next || '';
    if (offset > total || Boolean(url) !== (offset < total) || (url && !page.items.length)) throw new Error('Manca una pagina della playlist Spotify.');
  }
  return { id, ...(meta.name ? { name: meta.name, desc: meta.description || '', cover: meta.images?.[0]?.url || '' } : {}), tracks };
}

async function scanDomPlaylists(win) {
  if (!win || win.isDestroyed()) return [];
  try {
    const list = await win.webContents.executeJavaScript(`
      (() => {
        const seen = new Map();
        for (const a of document.querySelectorAll('a[href*="/playlist/"]')) {
          const m = String(a.getAttribute('href') || '').match(/\\/playlist\\/([A-Za-z0-9]{10,40})/);
          if (!m) continue;
          const id = m[1];
          const name = (a.textContent || a.getAttribute('aria-label') || '').trim().split('\\n')[0].trim();
          if (!seen.has(id)) seen.set(id, { id, uri: 'spotify:playlist:' + id, name: name || 'Playlist', desc: '', cover: '' });
        }
        return [...seen.values()];
      })()
    `);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function fetchViaPathfinder(bearer, extraHeaders, pfStore, pfOpsByName, win, ua, onProgress) {
  onProgress('Leggo la libreria Spotify tramite sessione Web Player…');

  const getOp = (slot, fallbackNames) => {
    if (pfStore.ops[slot]) return pfStore.ops[slot];
    for (const n of fallbackNames) {
      if (pfOpsByName.has(n)) return pfOpsByName.get(n);
    }
    return null;
  };

  if (!pfStore.accountName) {
    const profOp = getOp('profile', ['profileAttributes']);
    if (profOp) {
      try {
        const prof = await callPathfinderOp(profOp, {}, bearer, extraHeaders, win);
        extractPathfinderPayload(prof, profOp, pfStore);
      } catch {}
    }
  }
  const accountName = pfStore.accountName || 'Account Spotify';

  // 1. Completa «Brani che ti piacciono» (partendo da ciò che CDP ha già catturato)
  const likedOp = getOp('liked', ['fetchLibraryTracks']);
  if (likedOp) {
    let offset = pfStore.likedMap.size;
    let total = pfStore.likedTotal || (offset > 0 ? offset : 50);
    if (offset === 0 || offset < total) {
      onProgress(`Connesso come ${accountName} · leggo «Brani che ti piacciono»…`);
      while (pfStore.likedMap.size < 2000 && (offset === 0 || offset < total)) {
        try {
          const r = await callPathfinderOp(likedOp, { offset, limit: 50 }, bearer, extraHeaders, win);
          const items = r?.data?.me?.library?.tracks?.items || [];
          extractPathfinderPayload(r, likedOp, pfStore);
          total = Number(r?.data?.me?.library?.tracks?.totalCount || pfStore.likedTotal || 0);
          offset += items.length;
          if (!items.length || offset >= total) break;
          await sleep(180);
        } catch {
          break;
        }
      }
    }
  }

  // 2. Se la lista playlist non è ancora arrivata da libraryV3, interrogala o leggila dal DOM
  if (pfStore.playlistMetas.size === 0) {
    const libOp = getOp('library', ['libraryV3']);
    if (libOp) {
      try {
        const r = await callPathfinderOp(libOp, {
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
        }, bearer, extraHeaders, win);
        extractPathfinderPayload(r, libOp, pfStore);
      } catch {}
    }
  }
  if (pfStore.playlistMetas.size === 0) {
    const domPls = await scanDomPlaylists(win);
    for (const p of domPls) pfStore.playlistMetas.set(p.uri, p);
  }

  const metas = [...pfStore.playlistMetas.values()].slice(0, 150);

  // 3. Se manca l'operazione fetchPlaylist, apriamo in background la prima playlist per catturarne l'hash vivo
  let plOp = getOp('playlist', ['fetchPlaylist', 'fetchPlaylistContents', 'fetchPlaylistWithGatedEntityRelations']);
  if (!plOp && metas.length > 0 && win && !win.isDestroyed()) {
    onProgress(`Preparo lettura di ${metas.length} playlist…`);
    win.loadURL(`https://open.spotify.com/playlist/${encodeURIComponent(metas[0].id)}`, { userAgent: ua }).catch(() => {});
    const waitUntil = Date.now() + 5500;
    while (Date.now() < waitUntil && !win.isDestroyed()) {
      plOp = getOp('playlist', ['fetchPlaylist', 'fetchPlaylistContents', 'fetchPlaylistWithGatedEntityRelations']);
      if (plOp) break;
      await sleep(250);
    }
  }

  const playlists = [];
  if (pfStore.likedMap.size > 0) {
    playlists.push({
      id: 'liked',
      name: 'Brani che ti piacciono (Spotify)',
      desc: `Sincronizzati da ${accountName} tramite Armony Desktop`,
      cover: '',
      tracks: [...pfStore.likedMap.values()],
    });
  }

  if (plOp && metas.length > 0) {
    for (let i = 0; i < metas.length; i++) {
      const pd = metas[i];
      onProgress(`Sincronizzo playlist ${i + 1}/${metas.length}: ${pd.name}`);
      const bucket = pfStore.playlistTracks.get(pd.uri) || { map: new Map(), total: 0 };
      pfStore.playlistTracks.set(pd.uri, bucket);
      let offset = bucket.map.size;
      let total = bucket.total || 0;
      const baseVars = plOp.variables && typeof plOp.variables === 'object' ? { ...plOp.variables } : {};
      while (bucket.map.size < 2000 && (offset === 0 || offset < total)) {
        try {
          const vars = { ...baseVars, uri: pd.uri, offset, limit: 100 };
          const r = await callPathfinderOp(plOp, vars, bearer, extraHeaders, win);
          const content = r?.data?.playlistV2?.content;
          const items = content?.items || [];
          extractPathfinderPayload(r, { ...plOp, variables: vars }, pfStore);
          total = Number(content?.totalCount || bucket.total || 0);
          offset += items.length;
          if (!items.length || offset >= total) break;
          await sleep(180);
        } catch {
          break;
        }
      }
      if (bucket.map.size > 0) {
        playlists.push({
          id: pd.id,
          name: pd.name,
          desc: pd.desc,
          cover: pd.cover,
          tracks: [...bucket.map.values()],
        });
      }
    }
  }

  if (!playlists.length) {
    const opsList = [...pfOpsByName.keys()].slice(0, 6).join(',') || 'nessuna';
    throw new Error(`Pathfinder vuoto (ops=${opsList}, metas=${pfStore.playlistMetas.size}, liked=${pfStore.likedMap.size}, ct=${extraHeaders['client-token'] ? 'si' : 'no'})`);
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

let spotifyTask = null;

function loginOrSyncSpotify(parentWin, options, onProgress) {
  if (spotifyTask) return Promise.reject(new Error('È già in corso una sincronizzazione Spotify.'));
  spotifyTask = runSpotifySync(parentWin, options, onProgress).finally(() => { spotifyTask = null; });
  return spotifyTask;
}

async function runSpotifySync(parentWin, { serverUrl, token, allowedOrigin, silent = false, preferCollection = false, selected }, onProgress = () => {}) {
  const base = validateServerUrl(serverUrl, allowedOrigin);
  if (!token) throw new Error('Accedi prima al tuo server Armony.');
  if (selected && (!/^spotify_[a-f0-9]{12}$/.test(selected.eid) || !/^(?:liked|[A-Za-z0-9]{10,40})$/.test(selected.id))) {
    throw new Error('Playlist Spotify non valida.');
  }
  const collectionUrl = selected && selected.id !== 'liked' ? `https://open.spotify.com/playlist/${selected.id}` : SPOTIFY_COLLECTION_URL;

  const ses = session.fromPartition(SPOTIFY_PARTITION);
  const ua = chromeUserAgent(ses.getUserAgent());
  ses.setUserAgent(ua);

  // Su nuovo accesso interattivo pulisci sempre cookie, cache e token vecchi di tentativi precedenti
  if (!silent && !preferCollection) {
    try {
      await ses.clearStorageData();
    } catch {}
  }

  let capturedBearer = '';
  const capturedHeaders = { 'user-agent': ua };
  const pfStore = createPfStore();
  const pfOpsByName = new Map();
  let hadSession = false;

  const absorbHeaders = (hdrs = {}) => {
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
  };

  const headerFilter = { urls: ['https://*.spotify.com/*'] };
  const onBeforeSend = (details, callback) => {
    absorbHeaders(details.requestHeaders);
    callback({ requestHeaders: details.requestHeaders });
  };

  const pfFilter = { urls: ['https://*.spotify.com/pathfinder/*'] };
  const onBeforeReq = (details, callback) => {
    try {
      let postText = '';
      for (const row of details.uploadData || []) {
        if (row.bytes) { postText = row.bytes.toString('utf8'); break; }
      }
      const meta = parsePathfinderReq(details.url, details.method, postText);
      if (meta) pfOpsByName.set(meta.opName, meta);
    } catch {}
    callback({});
  };

  ses.webRequest.onBeforeSendHeaders(headerFilter, onBeforeSend);
  ses.webRequest.onBeforeRequest(pfFilter, onBeforeReq);

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null, deadline = null;
    let syncing = false;
    let checking = false;
    let landedAt = 0;
    let lastError = '';
    let triedDomSession = false;
    let triedCollectionRefresh = false;
    let redirectedToCollection = false;
    let cdpAttached = false;
    const pendingPf = new Map();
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
        backgroundThrottling: false,
      },
    });

    // Cattura passiva via CDP delle risposte Pathfinder del Web Player (evita rate-limit 429 su api.spotify.com)
    try {
      win.webContents.debugger.attach('1.3');
      cdpAttached = true;
      win.webContents.debugger.sendCommand('Network.enable').catch(() => {});
      win.webContents.debugger.on('message', (_evt, method, params) => {
        if (method === 'Network.requestWillBeSent') {
          const req = params?.request;
          if (!req?.url) return;
          if (req.url.includes('.spotify.com/')) absorbHeaders(req.headers);
          if (req.url.includes('/pathfinder/')) {
            const meta = parsePathfinderReq(req.url, req.method, req.postData || '');
            if (meta) {
              pfOpsByName.set(meta.opName, meta);
              pendingPf.set(params.requestId, meta);
            }
          }
        } else if (method === 'Network.loadingFinished') {
          const meta = pendingPf.get(params?.requestId);
          if (!meta) return;
          pendingPf.delete(params.requestId);
          if (win.isDestroyed() || !cdpAttached) return;
          win.webContents.debugger.sendCommand('Network.getResponseBody', { requestId: params.requestId })
            .then(res => {
              if (!res?.body) return;
              const txt = res.base64Encoded ? Buffer.from(res.body, 'base64').toString('utf8') : res.body;
              extractPathfinderPayload(JSON.parse(txt), meta, pfStore);
            })
            .catch(() => {});
        } else if (method === 'Network.loadingFailed') {
          pendingPf.delete(params?.requestId);
        }
      });
    } catch {
      cdpAttached = false;
    }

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
      clearTimeout(deadline);
      if (cdpAttached && !win.isDestroyed()) {
        try { win.webContents.debugger.detach(); } catch {}
      }
      cdpAttached = false;
      pendingPf.clear();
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
          win.loadURL(collectionUrl, { userAgent: ua }).catch(() => {});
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
          win.loadURL(collectionUrl, { userAgent: ua }).catch(() => {});
          return;
        }

        if (!capturedBearer) return;

        if (selected) {
          const op = selectedOperation(selected.id, pfStore, pfOpsByName);
          if (!op && elapsed < 5000) return;
          syncing = true;
          onProgress('Leggo la playlist Spotify selezionata…');
          const playlist = await fetchSelectedPlaylist(selected.id, op, capturedBearer, capturedHeaders, win);
          if (settled) return;
          const res = await fetch(`${base}/api/ext/playlists/${encodeURIComponent(selected.eid)}/sync-desktop`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': token },
            body: JSON.stringify(playlist), signal: AbortSignal.timeout(15000),
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok || body.id !== selected.eid) throw new Error(body.error || 'Il server Armony non ha confermato la sincronizzazione della playlist.');
          onProgress('Playlist Spotify sincronizzata.');
          done(null, body);
          return;
        }

        // Se Spotify dopo il login ha aperto la home (open.spotify.com/) invece di /collection/tracks, spostati lì una volta
        if (!curUrl.includes('/collection/tracks') && !triedCollectionRefresh && elapsed > 1200) {
          triedCollectionRefresh = true;
          win.loadURL(SPOTIFY_COLLECTION_URL, { userAgent: ua }).catch(() => {});
          return;
        }

        // Aspetta davvero i dati della libreria (libraryV3 / fetchLibraryTracks), MAI partire su profileAttributes/accountAttributes!
        const hasLibData = pfStore.playlistMetas.size > 0 || pfStore.likedMap.size > 0;
        const hasLibOps = pfOpsByName.has('libraryV3') || pfOpsByName.has('fetchLibraryTracks');
        if (!hasLibData && !hasLibOps && elapsed < 14000) return;
        // Se è appena arrivata la prima risposta libreria, dai 1.5s extra così arrivano sia playlist che Brani che ti piacciono
        if (hasLibData && !(pfStore.playlistMetas.size > 0 && pfStore.likedMap.size > 0) && elapsed < 5000) return;

        syncing = true;
        let libData = null;
        let pfErrMsg = '';
        // 1. Prima Pathfinder (sessione Web Player: zero 429 su api.spotify.com)
        try {
          libData = await fetchViaPathfinder(capturedBearer, capturedHeaders, pfStore, pfOpsByName, win, ua, onProgress);
        } catch (pfErr) {
          pfErrMsg = pfErr.message || 'errore Pathfinder';
          // 2. Fallback Web API v1 con client-token
          try {
            libData = await fetchAllSpotifyLibrary(capturedBearer, capturedHeaders, win, onProgress);
          } catch (apiErr) {
            lastError = `${apiErr.message}; Pathfinder: ${pfErrMsg}`;
            if (apiErr.status === 401 && elapsed < 12000) {
              capturedBearer = '';
              syncing = false;
              return;
            }
            throw new Error(`Accesso Spotify completato, ma Spotify ha rifiutato la lettura della libreria (${lastError}). Riprova o usa my_spotify_data.zip.`);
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
    if (selected) deadline = setTimeout(() => done(new Error('Spotify ha impiegato troppo tempo a leggere la playlist. Riprova.')), 120000);

    const startUrl = (silent || preferCollection) ? collectionUrl : SPOTIFY_LOGIN_URL;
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
  fetchSelectedPlaylist,
  parsePathfinderReq,
  createPfStore,
  extractPathfinderPayload,
};
