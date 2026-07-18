// Narrow bridge between the sandboxed dashboard renderer and the main
// process's autoUpdater — contextIsolation is on and nodeIntegration is off,
// so this is the only path the page has to update state/actions.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('clkedgeUpdater', {
  check: () => ipcRenderer.invoke('update-check'),
  install: () => ipcRenderer.send('update-install'),
  onStatus: (callback) => {
    ipcRenderer.on('update-status', (event, status) => callback(status));
  },
});
