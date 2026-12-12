'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
  shell,
} = require('electron');

const { Store, normalizeServerUrl } = require('./store');
const MiniLayout = require('./mini-layout');
const Bridge = require('./bridge');
const pkg = require('./package.json');

let store = null;
let mainWin = null;
let miniWin = null;
let tray = null;
let isQuitting = false;
let autoSyncTimer = null;

let playerState = {
  title: '',
  artist: '',
  album: '',
  cover: '',
  playing: false,
  pos: 0,
  dur: 0,
  lyricCur: '',
  lyricNext: '',
  serverUrl: '',
  hasToken: false,
};

function iconPath(name) {
  return path.join(__dirname, 'assets', name);
}

function activeOrigin() {
  const u = store ? store.get('serverUrl') : '';
  try {
    return u ? new URL(u).origin : '';
  } catch {
    return '';
  }
}

function sendCommand(cmd, arg) {
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.webContents.send('player:command', { cmd, arg });
  }
}

function pushMiniUpdate() {
  if (miniWin && !miniWin.isDestroyed()) {
    miniWin.webContents.send('mini:update', {
      mode: store.get('miniMode') || 'strip',
      alwaysOnTop: Boolean(store.get('miniAlwaysOnTop')),
      player: playerState,
    });
  }
}

function rebuildTrayMenu() {
  if (!tray) return;
  const nowLabel = playerState.title
    ? `${playerState.artist ? playerState.artist + ' — ' : ''}${playerState.title}`.slice(0, 60)
    : 'Armony · nessuna riproduzione';
  const menu = Menu.buildFromTemplate([
    { label: nowLabel, enabled: false },
    { type: 'separator' },
    { label: playerState.playing ? 'Pausa' : 'Riproduci', click: () => sendCommand('toggle') },
    { label: 'Brano precedente', click: () => sendCommand('prev') },
    { label: 'Brano successivo', click: () => sendCommand('next') },
    { type: 'separator' },
    { label: miniWin && !miniWin.isDestroyed() ? 'Chiudi Mini-Player' : 'Apri Mini-Player', click: () => toggleMini() },
    { label: 'Sincronizza Spotify ora', click: () => sendCommand('sync-spotify') },
    { type: 'separator' },
    { label: 'Mostra Armony', click: () => showMain() },
    { label: 'Cambia server Armony…', click: () => openServerPicker() },
    {
      label: 'Chiudi nel vassoio di sistema',
      type: 'checkbox',
      checked: Boolean(store.get('closeToTray')),
      click: item => {
        store.set({ closeToTray: item.checked });
      },
    },
    { type: 'separator' },
    {
      label: 'Esci da Armony',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(playerState.title ? `Armony — ${nowLabel}` : 'Armony Desktop');
}

function createTray() {
  if (tray) return;
  const img = nativeImage.createFromPath(iconPath('tray.png'));
  tray = new Tray(img);
  tray.on('click', () => {
    if (!mainWin || mainWin.isDestroyed()) return createMainWindow();
    if (mainWin.isVisible() && mainWin.isFocused()) {
      mainWin.hide();
    } else {
      showMain();
    }
  });
  rebuildTrayMenu();
}

function showMain() {
  if (!mainWin || mainWin.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
}

function openServerPicker() {
  openLauncherModal();
}

function loadActiveServer() {
  const url = store.get('serverUrl');
  if (!url) {
    openLauncherModal();
    return;
  }
  mainWin.loadURL(url).catch(() => {
    openLauncherModal();
  });
}

function createMainWindow() {
  const saved = store.get('windowBounds');
  const opts = {
    width: (saved && saved.width) || 1280,
    height: (saved && saved.height) || 820,
    minWidth: 820,
    minHeight: 560,
    title: 'Armony',
    backgroundColor: '#0b0e16',
    icon: iconPath('icon.png'),
    autoHideMenuBar: true,
    show: !store.get('startMinimized'),
    ...(process.platform === 'win32'
      ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#e6e8f0', height: 44 } }
      : process.platform === 'darwin'
        ? { titleBarStyle: 'hiddenInset' }
        : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };
  if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y) && Number.isFinite(saved.width) && Number.isFinite(saved.height)) {
    const displays = screen.getAllDisplays();
    const visible = displays.some(d => {
      const b = d.workArea;
      return saved.x + saved.width > b.x + 80 && saved.x < b.x + b.width - 80 && saved.y + saved.height > b.y + 80 && saved.y < b.y + b.height - 80;
    });
    if (visible) {
      opts.x = Math.round(saved.x);
      opts.y = Math.round(saved.y);
    }
    opts.width = Math.max(820, Math.round(saved.width));
    opts.height = Math.max(560, Math.round(saved.height));
  }

  mainWin = new BrowserWindow(opts);
  if (store.get('windowMaximized') && !store.get('startMinimized')) {
    mainWin.maximize();
  }

  mainWin.webContents.on('dom-ready', () => {
    if (!mainWin || mainWin.isDestroyed()) return;
    mainWin.webContents.executeJavaScript(`document.documentElement.dataset.desktop=${JSON.stringify(process.platform)};`).catch(() => {});
  });

  // Sicurezza navigazione: i link esterni si aprono nel browser di sistema, mai nella finestra con preload
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  mainWin.webContents.on('will-navigate', (ev, targetUrl) => {
    if (targetUrl.startsWith('file://')) return;
    const allowed = activeOrigin();
    try {
      const targetOrigin = new URL(targetUrl).origin;
      if (allowed && targetOrigin === allowed) return;
    } catch {}
    ev.preventDefault();
    if (/^https?:\/\//i.test(targetUrl)) {
      shell.openExternal(targetUrl).catch(() => {});
    }
  });

  // Se siamo sul launcher, monta il preload del launcher solo su file://launcher.html
  // (con un unico BrowserWindow usiamo launcherWindow dedicato oppure preload differenziato)
  let saveTimer = null;
  const saveBoundsNow = () => {
    if (!mainWin || mainWin.isDestroyed()) return;
    const isMax = mainWin.isMaximized();
    const normal = typeof mainWin.getNormalBounds === 'function' ? mainWin.getNormalBounds() : mainWin.getBounds();
    store.set({
      windowMaximized: isMax,
      windowBounds: { x: normal.x, y: normal.y, width: normal.width, height: normal.height },
    });
  };
  const saveBounds = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveBoundsNow, 250);
  };
  mainWin.on('resize', saveBounds);
  mainWin.on('move', saveBounds);
  mainWin.on('maximize', saveBoundsNow);
  mainWin.on('unmaximize', saveBoundsNow);

  mainWin.on('close', ev => {
    saveBoundsNow();
    if (!isQuitting && store.get('closeToTray')) {
      ev.preventDefault();
      mainWin.hide();
      return;
    }
  });

  mainWin.on('closed', () => {
    mainWin = null;
  });

  if (store.get('serverUrl')) {
    loadActiveServer();
  } else {
    openLauncherModal();
  }
}

let launcherWin = null;
function openLauncherModal() {
  if (launcherWin && !launcherWin.isDestroyed()) {
    launcherWin.show();
    launcherWin.focus();
    return;
  }
  launcherWin = new BrowserWindow({
    parent: mainWin && !mainWin.isDestroyed() && mainWin.isVisible() ? mainWin : undefined,
    width: 600,
    height: 540,
    resizable: false,
    title: 'Armony Desktop — Connetti server',
    backgroundColor: '#0b0e16',
    icon: iconPath('icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'launcher-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  launcherWin.loadFile(path.join(__dirname, 'launcher.html'));
  launcherWin.on('closed', () => {
    launcherWin = null;
    if ((!mainWin || mainWin.isDestroyed() || !store.get('serverUrl')) && !isQuitting) {
      if (!store.get('serverUrl')) {
        isQuitting = true;
        app.quit();
      }
    }
  });
}

// Sovrascrivi openServerPicker per usare la finestra launcher dedicata con preload isolato
function openServerPickerSafe() {
  openLauncherModal();
}

function workAreaFor(rect) {
  const disp = rect
    ? screen.getDisplayMatching(rect)
    : screen.getPrimaryDisplay();
  return disp.workArea;
}

function toggleMini() {
  if (miniWin && !miniWin.isDestroyed()) {
    miniWin.close();
    return { open: false };
  }
  const mode = store.get('miniMode') || 'strip';
  const sqSide = store.get('miniSquareSide') || 240;
  const size = MiniLayout.sizeFor(mode, sqSide);
  const places = store.get('miniPlaces') || {};
  const saved = places[mode];
  const work = workAreaFor(saved);
  const rect = saved
    ? MiniLayout.fitInto({ x: saved.x, y: saved.y, width: size.width, height: size.height }, work)
    : MiniLayout.defaultPlace(work, size.width, size.height);

  miniWin = new BrowserWindow({
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    frame: false,
    resizable: mode === 'square',
    alwaysOnTop: Boolean(store.get('miniAlwaysOnTop')),
    skipTaskbar: true,
    backgroundColor: '#0c101a',
    icon: iconPath('icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'mini-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  miniWin.setMinimumSize(MiniLayout.SQUARE_MIN, 56);
  miniWin.setMaximumSize(560, MiniLayout.SQUARE_MAX);

  let snapLock = false;
  miniWin.on('moved', () => {
    if (!miniWin || miniWin.isDestroyed() || snapLock) return;
    const b = miniWin.getBounds();
    const w = workAreaFor(b);
    const snapped = MiniLayout.snapToWork(b, w);
    if (snapped.x !== b.x || snapped.y !== b.y) {
      snapLock = true;
      miniWin.setBounds(snapped);
      snapLock = false;
    }
    const curMode = store.get('miniMode') || 'strip';
    const nextPlaces = { ...(store.get('miniPlaces') || {}), [curMode]: snapped };
    store.set({ miniPlaces: nextPlaces });
  });

  miniWin.on('resized', () => {
    if (!miniWin || miniWin.isDestroyed()) return;
    const curMode = store.get('miniMode') || 'strip';
    if (curMode !== 'square') return;
    const b = miniWin.getBounds();
    const side = MiniLayout.clampSquare(Math.max(b.width, b.height));
    if (b.width !== side || b.height !== side) {
      miniWin.setBounds({ x: b.x, y: b.y, width: side, height: side });
    }
    const nextPlaces = { ...(store.get('miniPlaces') || {}), square: { x: b.x, y: b.y, width: side, height: side } };
    store.set({ miniSquareSide: side, miniPlaces: nextPlaces });
  });

  miniWin.on('closed', () => {
    miniWin = null;
    rebuildTrayMenu();
  });

  miniWin.loadFile(path.join(__dirname, 'mini.html'));
  miniWin.webContents.once('did-finish-load', () => pushMiniUpdate());
  rebuildTrayMenu();
  return { open: true };
}

function registerShortcuts() {
  const bind = (acc, fn) => {
    try { globalShortcut.register(acc, fn); } catch {}
  };
  bind('MediaPlayPause', () => sendCommand('toggle'));
  bind('MediaNextTrack', () => sendCommand('next'));
  bind('MediaPreviousTrack', () => sendCommand('prev'));
  bind('MediaStop', () => sendCommand('pause'));
  bind('CommandOrControl+Alt+M', () => toggleMini());
  bind('CommandOrControl+Alt+A', () => {
    if (mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && mainWin.isFocused()) {
      mainWin.hide();
    } else {
      showMain();
    }
  });
}

function setupAutoSync() {
  if (autoSyncTimer) clearInterval(autoSyncTimer);
  const trigger = () => {
    if (!store || !store.get('autoSyncSpotify')) return;
    if (!playerState.hasToken) return;
    sendCommand('auto-sync-spotify');
  };
  // Sync silenzioso poco dopo l'avvio dell'App Desktop e poi ogni 2 ore senza chiedere di nuovo il login
  setTimeout(trigger, 25 * 1000);
  autoSyncTimer = setInterval(trigger, 2 * 3600 * 1000);
}

function registerIpc() {
  ipcMain.handle('desktop:info', () => ({
    version: pkg.version,
    platform: process.platform,
    serverUrl: store.get('serverUrl') || '',
    closeToTray: Boolean(store.get('closeToTray')),
    autoSyncSpotify: Boolean(store.get('autoSyncSpotify')),
    miniOpen: Boolean(miniWin && !miniWin.isDestroyed()),
  }));

  ipcMain.handle('desktop:prefs:get', () => store.all());
  ipcMain.handle('desktop:prefs:set', (_ev, patch) => {
    const allowed = {};
    if (patch && typeof patch === 'object') {
      if (typeof patch.closeToTray === 'boolean') allowed.closeToTray = patch.closeToTray;
      if (typeof patch.startMinimized === 'boolean') allowed.startMinimized = patch.startMinimized;
      if (typeof patch.autoSyncSpotify === 'boolean') allowed.autoSyncSpotify = patch.autoSyncSpotify;
    }
    const next = store.set(allowed);
    rebuildTrayMenu();
    return next;
  });

  ipcMain.handle('desktop:server:picker', () => {
    openServerPickerSafe();
    return { ok: true };
  });

  ipcMain.handle('desktop:mini:toggle', () => toggleMini());
  ipcMain.on('desktop:theme', (_ev, isLight) => {
    if (process.platform === 'win32' && mainWin && !mainWin.isDestroyed() && typeof mainWin.setTitleBarOverlay === 'function') {
      try {
        mainWin.setTitleBarOverlay({ color: '#00000000', symbolColor: isLight ? '#18181b' : '#e6e8f0', height: 44 });
      } catch {}
    }
  });

  // Launcher IPC
  ipcMain.handle('launcher:state', () => ({
    version: pkg.version,
    serverUrl: store.get('serverUrl') || '',
    recentServers: store.get('recentServers') || [],
    closeToTray: Boolean(store.get('closeToTray')),
    autoSyncSpotify: Boolean(store.get('autoSyncSpotify')),
  }));

  ipcMain.handle('launcher:probe', async (_ev, rawUrl) => {
    const clean = normalizeServerUrl(rawUrl);
    if (!clean) return { ok: false, invalidUrl: true, error: 'Indirizzo non valido. Usa un indirizzo HTTP o HTTPS.' };
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(`${clean}/api/info`, { signal: ctrl.signal });
      if (!res.ok) return { ok: false, error: `Il server ha risposto HTTP ${res.status}.` };
      const j = await res.json().catch(() => ({}));
      if (ctrl.signal.aborted) return { ok: false, error: 'Il server ha impiegato troppo tempo a rispondere.' };
      if (!j || typeof j !== 'object' || !('version' in j || 'name' in j || 'caps' in j)) {
        return { ok: false, error: 'Questo indirizzo non sembra un server Armony.' };
      }
      return { ok: true, url: clean, version: String(j.version || ''), name: String(j.name || '') };
    } catch {
      return { ok: false, error: ctrl.signal.aborted ? 'Il server ha impiegato troppo tempo a rispondere.' : 'Impossibile raggiungere il server Armony.' };
    } finally { clearTimeout(t); }
  });

  ipcMain.handle('launcher:connect', (_ev, { url, name }) => {
    const clean = store.setServerUrl(url, name);
    if (!clean) return { ok: false };
    if (launcherWin && !launcherWin.isDestroyed()) launcherWin.close();
    if (!mainWin || mainWin.isDestroyed()) createMainWindow();
    else {
      showMain();
      loadActiveServer();
    }
    return { ok: true, url: clean };
  });

  ipcMain.handle('launcher:remove', (_ev, url) => {
    store.removeRecent(url);
    return { recentServers: store.get('recentServers') || [] };
  });

  // Mini-Player IPC
  ipcMain.handle('mini:state', () => ({
    mode: store.get('miniMode') || 'strip',
    alwaysOnTop: Boolean(store.get('miniAlwaysOnTop')),
    player: playerState,
  }));

  ipcMain.on('mini:command', (_ev, { cmd, arg }) => {
    if (['toggle', 'prev', 'next', 'seek', 'like'].includes(cmd)) {
      sendCommand(cmd, arg);
    }
  });

  ipcMain.handle('mini:mode:next', () => {
    const curMode = store.get('miniMode') || 'strip';
    const next = MiniLayout.nextMode(curMode);
    store.set({ miniMode: next });
    if (miniWin && !miniWin.isDestroyed()) {
      const curBounds = miniWin.getBounds();
      const work = workAreaFor(curBounds);
      const anchor = MiniLayout.anchorFor(curBounds, work);
      const sz = MiniLayout.sizeFor(next, store.get('miniSquareSide') || 240);
      const resized = MiniLayout.fitInto(MiniLayout.resizeAround(curBounds, sz.width, sz.height, anchor), work);
      miniWin.setResizable(next === 'square');
      miniWin.setBounds(resized, true);
      const nextPlaces = { ...(store.get('miniPlaces') || {}), [next]: resized };
      store.set({ miniPlaces: nextPlaces });
    }
    const payload = { mode: next, alwaysOnTop: Boolean(store.get('miniAlwaysOnTop')), player: playerState };
    pushMiniUpdate();
    return payload;
  });

  ipcMain.handle('mini:pin:toggle', () => {
    const next = !store.get('miniAlwaysOnTop');
    store.set({ miniAlwaysOnTop: next });
    if (miniWin && !miniWin.isDestroyed()) miniWin.setAlwaysOnTop(next);
    return { mode: store.get('miniMode') || 'strip', alwaysOnTop: next, player: playerState };
  });

  ipcMain.on('mini:show-main', () => showMain());
  ipcMain.on('mini:close', () => {
    if (miniWin && !miniWin.isDestroyed()) miniWin.close();
  });

  // Stato player dal renderer Armony
  ipcMain.on('player:state', (_ev, st) => {
    const prevKey = `${playerState.title}|${playerState.artist}|${playerState.playing}`;
    playerState = { ...playerState, ...st };
    const nextKey = `${playerState.title}|${playerState.artist}|${playerState.playing}`;
    if (prevKey !== nextKey) rebuildTrayMenu();
    pushMiniUpdate();
  });

  // Ponte di login & sync (Spotify + YouTube Music, zero Client ID)
  const emitProgress = msg => {
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('bridge:progress', String(msg || ''));
    }
  };

  ipcMain.handle('bridge:login', async (_ev, { svc, serverUrl, token }) => {
    const allowedOrigin = activeOrigin();
    if (svc === 'ytm') {
      return Bridge.loginYtm(mainWin, { serverUrl, token, allowedOrigin }, emitProgress);
    }
    if (svc === 'spotify') {
      return Bridge.loginOrSyncSpotify(mainWin, { serverUrl, token, allowedOrigin, silent: false }, emitProgress);
    }
    throw new Error('Servizio non supportato.');
  });

  ipcMain.handle('bridge:sync', async (_ev, { svc, serverUrl, token, silent }) => {
    const allowedOrigin = activeOrigin();
    if (svc === 'spotify') {
      return Bridge.loginOrSyncSpotify(mainWin, { serverUrl, token, allowedOrigin, silent: Boolean(silent), preferCollection: true }, emitProgress);
    }
    throw new Error('Sync non supportata per questo servizio.');
  });

  ipcMain.handle('bridge:sync-playlist', async (_ev, { eid, id, serverUrl, token }) =>
    Bridge.loginOrSyncSpotify(mainWin, { serverUrl, token, allowedOrigin: activeOrigin(), silent: true, selected: { eid, id } }, emitProgress));

  ipcMain.handle('bridge:logout', async (_ev, { svc }) => Bridge.logoutService(svc));

  ipcMain.handle('desktop:update:check', async () => checkDesktopUpdate(true));
  ipcMain.handle('desktop:update:download', async () => downloadDesktopUpdate());
  ipcMain.handle('desktop:update:install', async () => installDesktopUpdate());
  ipcMain.handle('desktop:openExternal', async (_ev, rawUrl) => {
    const u = String(rawUrl || '');
    if (!/^https:\/\/github\.com\/Giggi-98\/Armony\//i.test(u)) return { ok: false };
    await shell.openExternal(u);
    return { ok: true };
  });
}

let updateTimer = null;
let latestUpdate = null;
let downloadedUpdatePath = '';
let downloadingUpdate = false;

function emitUpdateProgress(payload) {
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.webContents.send('desktop:update:progress', payload);
  }
}

function compareSemver(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

async function checkDesktopUpdate(force = false) {
  const cur = app.getVersion() || pkg.version || '0.0.0';
  if (!force && latestUpdate && Date.now() - latestUpdate.checkedAt < 15 * 60 * 1000) return latestUpdate;
  try {
    const r = await fetch('https://api.github.com/repos/Giggi-98/Armony/releases/latest', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': `Armony-Desktop/${cur}` },
    });
    if (!r.ok) return { current: cur, available: false };
    const rel = await r.json();
    const tag = String(rel.tag_name || '').trim();
    const latest = tag.replace(/^v/i, '');
    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    const pickAsset = re => assets.find(a => re.test(String(a.name || ''))) || null;
    const asset = process.platform === 'win32'
      ? (pickAsset(/armony-desktop-v.*-setup\.exe$/i) || pickAsset(/armony-desktop\.exe$/i))
      : (pickAsset(/armony-desktop-v.*\.AppImage$/i) || pickAsset(/armony-desktop\.AppImage$/i));
    const dlUrl = (asset && asset.browser_download_url) || rel.html_url || '';
    const fileName = (asset && asset.name) || (process.platform === 'win32' ? `armony-desktop-v${latest}-setup.exe` : `armony-desktop-v${latest}.AppImage`);
    const available = Boolean(latest && compareSemver(latest, cur) > 0 && dlUrl);
    latestUpdate = {
      current: cur,
      latest,
      tag,
      available,
      downloadUrl: dlUrl,
      fileName,
      notes: String(rel.body || '').trim().slice(0, 800),
      releaseUrl: rel.html_url || 'https://github.com/Giggi-98/Armony/releases/latest',
      ready: Boolean(downloadedUpdatePath && fs.existsSync(downloadedUpdatePath) && latestUpdate?.latest === latest),
      checkedAt: Date.now(),
    };
    if (available && mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('desktop:update', latestUpdate);
    }
    return latestUpdate;
  } catch {
    return { current: cur, available: false };
  }
}

async function downloadDesktopUpdate() {
  if (downloadingUpdate) return { ok: false, error: 'Download già in corso.' };
  const info = (latestUpdate && latestUpdate.available) ? latestUpdate : await checkDesktopUpdate(true);
  if (!info || !info.available || !info.downloadUrl) {
    throw new Error('Nessun aggiornamento disponibile da scaricare.');
  }
  if (!/^https:\/\/(github\.com\/Giggi-98\/Armony\/|objects\.githubusercontent\.com\/|release-assets\.githubusercontent\.com\/)/i.test(info.downloadUrl)) {
    throw new Error('URL di aggiornamento non valido.');
  }
  downloadingUpdate = true;
  const safeName = String(info.fileName || 'armony-desktop-update.exe').replace(/[^a-zA-Z0-9._-]/g, '_');
  const target = path.join(app.getPath('temp'), safeName);
  const tmp = target + '.part';
  try {
    emitUpdateProgress({ state: 'downloading', pct: 0, downloaded: 0, total: 0 });
    const res = await fetch(info.downloadUrl, {
      redirect: 'follow',
      headers: { 'User-Agent': `Armony-Desktop/${info.current}` },
    });
    if (!res.ok || !res.body) throw new Error(`Download fallito (HTTP ${res.status})`);
    const total = Number(res.headers.get('content-length') || 0);
    const ws = fs.createWriteStream(tmp);
    const reader = res.body.getReader();
    let downloaded = 0;
    let lastEmit = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        ws.write(Buffer.from(value));
        downloaded += value.byteLength;
        const now = Date.now();
        if (now - lastEmit > 120) {
          lastEmit = now;
          const pct = total > 0 ? Math.min(99, Math.round((downloaded / total) * 100)) : 0;
          emitUpdateProgress({ state: 'downloading', pct, downloaded, total });
        }
      }
    }
    await new Promise((resolve, reject) => {
      ws.on('finish', resolve);
      ws.on('error', reject);
      ws.end();
    });
    fs.renameSync(tmp, target);
    if (process.platform !== 'win32') {
      try { fs.chmodSync(target, 0o755); } catch {}
    }
    downloadedUpdatePath = target;
    if (latestUpdate) latestUpdate.ready = true;
    emitUpdateProgress({ state: 'ready', pct: 100, downloaded, total: total || downloaded, filePath: target });
    return { ok: true, filePath: target, size: downloaded };
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch {}
    emitUpdateProgress({ state: 'error', error: err.message || 'Errore download' });
    throw err;
  } finally {
    downloadingUpdate = false;
  }
}

async function installDesktopUpdate() {
  if (!downloadedUpdatePath || !fs.existsSync(downloadedUpdatePath)) {
    throw new Error('File di aggiornamento non trovato: riscarica prima l\'aggiornamento.');
  }
  const fp = downloadedUpdatePath;
  isQuitting = true;
  if (process.platform === 'win32') {
    try {
      const child = spawn(fp, [], { detached: true, stdio: 'ignore' });
      child.unref();
    } catch {
      await shell.openPath(fp);
    }
  } else {
    try {
      const child = spawn(fp, [], { detached: true, stdio: 'ignore' });
      child.unref();
    } catch {
      await shell.openPath(fp);
    }
  }
  setTimeout(() => app.quit(), 350);
  return { ok: true };
}

function setupUpdateChecker() {
  setTimeout(() => checkDesktopUpdate(false).catch(() => {}), 6000);
  if (updateTimer) clearInterval(updateTimer);
  updateTimer = setInterval(() => checkDesktopUpdate(true).catch(() => {}), 4 * 60 * 60 * 1000);
}

// Single-instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showMain());

  app.whenReady().then(() => {
    store = new Store(app.getPath('userData'));
    registerIpc();
    createTray();
    createMainWindow();
    registerShortcuts();
    setupAutoSync();
    setupUpdateChecker();

    app.on('activate', () => showMain());
  });

  app.on('before-quit', () => {
    isQuitting = true;
    if (mainWin && !mainWin.isDestroyed()) {
      try {
        const isMax = mainWin.isMaximized();
        const normal = typeof mainWin.getNormalBounds === 'function' ? mainWin.getNormalBounds() : mainWin.getBounds();
        store.set({ windowMaximized: isMax, windowBounds: { x: normal.x, y: normal.y, width: normal.width, height: normal.height } });
      } catch {}
    }
    if (autoSyncTimer) clearInterval(autoSyncTimer);
    if (updateTimer) clearInterval(updateTimer);
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });

  app.on('window-all-closed', () => {
    if (!store || !store.get('closeToTray')) {
      app.quit();
    }
  });
}
