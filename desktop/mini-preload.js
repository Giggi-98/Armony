'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ARMONY_MINI', {
  getState: () => ipcRenderer.invoke('mini:state'),
  command: (cmd, arg) => ipcRenderer.send('mini:command', { cmd: String(cmd || ''), arg }),
  cycleMode: () => ipcRenderer.invoke('mini:mode:next'),
  togglePin: () => ipcRenderer.invoke('mini:pin:toggle'),
  showMain: () => ipcRenderer.send('mini:show-main'),
  close: () => ipcRenderer.send('mini:close'),
  onUpdate: cb => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_ev, data) => cb(data || {});
    ipcRenderer.on('mini:update', handler);
    return () => ipcRenderer.removeListener('mini:update', handler);
  },
});
