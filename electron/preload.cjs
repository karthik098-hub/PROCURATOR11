'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('procuratorDesktop', {
  isDesktop: true,
  getInfo: () => ipcRenderer.invoke('procurator:get-info'),
  openDataFolder: () => ipcRenderer.invoke('procurator:open-data-folder'),
  launchInstallerAndQuit: (installerPath) => ipcRenderer.invoke('procurator:launch-installer', installerPath),
  restartApp: () => ipcRenderer.invoke('procurator:restart'),
  closeApp: () => ipcRenderer.invoke('procurator:close-app'),
  quitApp: () => ipcRenderer.invoke('procurator:quit-app'),
  hideToTray: () => ipcRenderer.invoke('procurator:hide-to-tray'),
  getBackgroundSettings: () => ipcRenderer.invoke('procurator:get-background-settings'),
  updateBackgroundSettings: (patch) => ipcRenderer.invoke('procurator:update-background-settings', patch || {}),
  onBackgroundSettingsChanged: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('procurator:background-settings-changed', listener);
    return () => ipcRenderer.removeListener('procurator:background-settings-changed', listener);
  },
  signalReady: (options) => ipcRenderer.invoke('procurator:app-ready', options || {}),
  reportStartupProgress: (stage, message, meta) =>
    ipcRenderer.invoke('procurator:startup-progress', { stage, message, ...(meta || {}) }),
  reportStartupFailed: (failure) => ipcRenderer.invoke('procurator:startup-failed', failure || {}),
  logModuleEvent: (event) => ipcRenderer.invoke('procurator:log-module-event', event || {}),
  getStartupState: () => ipcRenderer.invoke('procurator:get-startup-state'),
  getDiagnostics: () => ipcRenderer.invoke('procurator:get-diagnostics'),
  retryStartup: () => ipcRenderer.invoke('procurator:retry-startup'),
  startNativeFileDrag: (stagedFilePath) => ipcRenderer.invoke('procurator:start-native-drag', stagedFilePath),
  setFullscreen: (enabled) => ipcRenderer.invoke('procurator:set-fullscreen', enabled),
  getFullscreen: () => ipcRenderer.invoke('procurator:get-fullscreen'),
  setZoomFactor: (factor) => ipcRenderer.invoke('procurator:set-zoom-factor', factor),
  getZoomFactor: () => ipcRenderer.invoke('procurator:get-zoom-factor'),
  onFullscreenChange: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('procurator:fullscreen-change', listener);
    return () => ipcRenderer.removeListener('procurator:fullscreen-change', listener);
  },
  exportPdf: (options) => ipcRenderer.invoke('procurator:export-pdf', options),
  openExternalFile: (fileId, appToken) => ipcRenderer.invoke('procurator:open-external-file', { fileId, appToken }),
  openExternalUrl: (url) => ipcRenderer.invoke('procurator:open-external-url', url),
  saveFileAs: (fileId, suggestedName, appToken) =>
    ipcRenderer.invoke('procurator:save-file-as', { fileId, suggestedName, appToken }),
  writeClipboardImage: (payload) => ipcRenderer.invoke('procurator:write-clipboard-image', payload),
  cleanupExternalFiles: () => ipcRenderer.invoke('procurator:cleanup-external-files'),
  notificationsSyncWindows: () => ipcRenderer.invoke('procurator:notifications-sync-windows'),
  notificationsGetWindowsStatus: () => ipcRenderer.invoke('procurator:notifications-windows-status'),
  notificationsShowTestToast: (options) => ipcRenderer.invoke('procurator:notifications-test-toast', options || {}),
  notificationsConsumePendingActivation: () => ipcRenderer.invoke('procurator:notifications-consume-activation'),
  onNotificationActivated: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('procurator:notification-activated', listener);
    return () => ipcRenderer.removeListener('procurator:notification-activated', listener);
  },
});
