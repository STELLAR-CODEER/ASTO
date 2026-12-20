'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('seLauncher', {
    info: () => ipcRenderer.invoke('se:info'),
    open: (mode) => ipcRenderer.invoke('se:open', mode),
    close: () => ipcRenderer.send('se:close'),
    onState: (callback) => {
        ipcRenderer.on('se:state', (event, payload) => callback(payload));
    }
});
