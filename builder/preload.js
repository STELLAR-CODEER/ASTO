'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('builder', {
  info: () => ipcRenderer.invoke('app:info'),
  chooseDir: () => ipcRenderer.invoke('dialog:chooseDir'),
  openPath: (target) => ipcRenderer.invoke('shell:openPath', target),
  start: (options) => ipcRenderer.invoke('builder:start', options),
  cancel: () => ipcRenderer.invoke('builder:cancel'),
  onLog: (cb) => ipcRenderer.on('builder:log', (_e, line) => cb(line)),
  onStatus: (cb) => ipcRenderer.on('builder:status', (_e, text) => cb(text)),
  onProgress: (cb) => ipcRenderer.on('builder:progress', (_e, pct) => cb(pct)),
  onDone: (cb) => ipcRenderer.on('builder:done', (_e, results) => cb(results))
});
