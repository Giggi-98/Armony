'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function safeSvc(svc) {
  return svc === 'spotify' || svc === 'ytm' ? svc : '';
}

contextBridge.exposeInMainWorld('ARMONY_DESKTOP', {
  isDesktop: true,
  platform: process.platform,

  info: () => ipcRenderer.invoke('desktop:info'),
  getPrefs: () => ipcRenderer.invoke('desktop:prefs:get'),
  setPrefs: patch => ipcRenderer.invoke('desktop:prefs:set', patch),
  openServerPicker: () => ipcRenderer.invoke('desktop:server:picker'),
  toggleMini: () => ipcRenderer.invoke('desktop:mini:toggle'),
  setTheme: isLight => ipcRenderer.send('desktop:theme', Boolean(isLight)),
  checkUpdate: () => ipcRenderer.invoke('desktop:update:check'),
  downloadUpdate: () => ipcRenderer.invoke('desktop:update:download'),
  installUpdate: () => ipcRenderer.invoke('desktop:update:install'),
  openExternal: url => ipcRenderer.invoke('desktop:openExternal', url),
  onUpdate: cb => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_ev, info) => cb(info);
    ipcRenderer.on('desktop:update', handler);
    return () => ipcRenderer.removeListener('desktop:update', handler);
  },
  onUpdateProgress: cb => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_ev, prog) => cb(prog);
    ipcRenderer.on('desktop:update:progress', handler);
    return () => ipcRenderer.removeListener('desktop:update:progress', handler);
  },

  login: (svc, ctx = {}) => {
    const s = safeSvc(svc);
    if (!s) return Promise.reject(new Error('Servizio non supportato.'));
    return ipcRenderer.invoke('bridge:login', {
      svc: s,
      serverUrl: ctx.serverUrl || location.origin,
      token: ctx.token || '',
    });
  },

  sync: (svc, ctx = {}) => {
    const s = safeSvc(svc);
    if (!s) return Promise.reject(new Error('Servizio non supportato.'));
    return ipcRenderer.invoke('bridge:sync', {
      svc: s,
      serverUrl: ctx.serverUrl || location.origin,
      token: ctx.token || '',
      silent: Boolean(ctx.silent),
    });
  },

  syncPlaylist: (eid, id, ctx = {}) => ipcRenderer.invoke('bridge:sync-playlist', {
    eid, id, serverUrl: ctx.serverUrl || location.origin, token: ctx.token || '',
  }),

  logout: svc => {
    const s = safeSvc(svc);
    if (!s) return Promise.resolve({ ok: false });
    return ipcRenderer.invoke('bridge:logout', { svc: s });
  },

  onProgress: cb => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_ev, msg) => cb(String(msg || ''));
    ipcRenderer.on('bridge:progress', handler);
    return () => ipcRenderer.removeListener('bridge:progress', handler);
  },

  reportState: state => {
    if (!state || typeof state !== 'object') return;
    ipcRenderer.send('player:state', {
      title: String(state.title || ''),
      artist: String(state.artist || ''),
      album: String(state.album || ''),
      cover: String(state.cover || ''),
      playing: Boolean(state.playing),
      pos: Number(state.pos) || 0,
      dur: Number(state.dur) || 0,
      lyricCur: String(state.lyricCur || ''),
      lyricNext: String(state.lyricNext || ''),
      serverUrl: String(state.serverUrl || ''),
      hasToken: Boolean(state.hasToken),
    });
  },

  onCommand: cb => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_ev, payload) => cb(payload || {});
    ipcRenderer.on('player:command', handler);
    return () => ipcRenderer.removeListener('player:command', handler);
  },
});

window.addEventListener('DOMContentLoaded', () => {
  try {
    document.documentElement.dataset.desktop = process.platform;
  } catch {}
});
