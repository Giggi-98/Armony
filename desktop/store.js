'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = {
  serverUrl: '',
  recentServers: [],
  closeToTray: true,
  startMinimized: false,
  autoSyncSpotify: true,
  windowBounds: null,
  windowMaximized: false,
  miniMode: 'strip',
  miniSquareSide: 240,
  miniPlaces: {},
  miniAlwaysOnTop: true,
};

function normalizeServerUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  // Se specifica già uno schema (es. file:, javascript:, ftp:) non prepone https:// (tranne host:porta come localhost:8080)
  const hasExplicitScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d+(\/|$))/.test(s);
  const withProto = hasExplicitScheme ? s : 'https://' + s;
  try {
    const u = new URL(withProto);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    if (!u.hostname) return '';
    return u.origin + u.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

class Store {
  constructor(userDataDir) {
    this.file = path.join(userDataDir, 'armony-desktop.json');
    this.data = { ...DEFAULTS };
    this._load();
  }

  _load() {
    try {
      if (!fs.existsSync(this.file)) return;
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        this.data = { ...DEFAULTS, ...parsed };
      }
    } catch {
      this.data = { ...DEFAULTS };
    }
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch {
      // Ignora errori disco non fatali
    }
  }

  get(key) {
    return this.data[key];
  }

  all() {
    return { ...this.data };
  }

  set(patch) {
    if (!patch || typeof patch !== 'object') return this.all();
    for (const [k, v] of Object.entries(patch)) {
      if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) {
        this.data[k] = v;
      }
    }
    this._save();
    return this.all();
  }

  setServerUrl(rawUrl, name = '') {
    const clean = normalizeServerUrl(rawUrl);
    if (!clean) return '';
    this.data.serverUrl = clean;
    const prev = Array.isArray(this.data.recentServers) ? this.data.recentServers : [];
    const filtered = prev.filter(x => x && x.url !== clean);
    filtered.unshift({ url: clean, name: String(name || '').slice(0, 80), at: Date.now() });
    this.data.recentServers = filtered.slice(0, 8);
    this._save();
    return clean;
  }

  removeRecent(rawUrl) {
    const prev = Array.isArray(this.data.recentServers) ? this.data.recentServers : [];
    this.data.recentServers = prev.filter(x => x && x.url !== rawUrl);
    if (this.data.serverUrl === rawUrl) this.data.serverUrl = '';
    this._save();
  }
}

module.exports = { Store, normalizeServerUrl };
