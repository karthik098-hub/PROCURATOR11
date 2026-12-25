'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('procuratorSplash', {
  getBootstrap: () => ipcRenderer.invoke('procuratorSplash:get-bootstrap'),
  retryStartup: () => ipcRenderer.invoke('procuratorSplash:retry'),
  getDiagnostics: () => ipcRenderer.invoke('procuratorSplash:get-diagnostics'),
  openDataFolder: () => ipcRenderer.invoke('procuratorSplash:open-data-folder'),
  closeApp: () => ipcRenderer.invoke('procuratorSplash:close-app'),
  onStateUpdate: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, snapshot) => {
      try {
        callback(snapshot);
      } catch {
        // ignore listener error
      }
    };
    ipcRenderer.on('procuratorSplash:state', listener);
    return () => {
      ipcRenderer.removeListener('procuratorSplash:state', listener);
    };
  },
});
