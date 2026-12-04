const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('airplay', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  start: (settings) => ipcRenderer.invoke('receiver:start', settings),
  stop: () => ipcRenderer.invoke('receiver:stop'),
  restart: (settings) => ipcRenderer.invoke('receiver:restart', settings),
  setVolume: (percent) => ipcRenderer.invoke('volume:set', percent),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  locate: () => ipcRenderer.invoke('uxplay:locate'),
  onLog: (fn) => ipcRenderer.on('log', (_e, text) => fn(text)),
  onStatus: (fn) => ipcRenderer.on('status', (_e, running) => fn(running)),
});
