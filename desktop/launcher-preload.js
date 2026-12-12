'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ARMONY_LAUNCHER', {
  getState: () => ipcRenderer.invoke('launcher:state'),
  probeServer: url => ipcRenderer.invoke('launcher:probe', String(url || '')),
  connectServer: (url, name) => ipcRenderer.invoke('launcher:connect', { url: String(url || ''), name: String(name || '') }),
  removeRecent: url => ipcRenderer.invoke('launcher:remove', String(url || '')),
  setPrefs: patch => ipcRenderer.invoke('desktop:prefs:set', patch),
});
