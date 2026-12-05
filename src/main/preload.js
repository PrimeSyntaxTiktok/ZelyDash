'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ets2App', {
  isElectron: true,
  setOverlayEdit: on => ipcRenderer.invoke('overlay:setEdit', !!on),
  setOverlayInteractive: on => ipcRenderer.send('overlay:interactive', !!on),
  displays: () => ipcRenderer.invoke('app:displays'),
  openExternal: url => ipcRenderer.invoke('app:openExternal', url),
  openPath: p => ipcRenderer.invoke('app:openPath', p),
  minimize: () => ipcRenderer.send('win:minimize'),
  onEditMode: cb => ipcRenderer.on('overlay:editMode', (_e, v) => cb(v)),
  onAudio: cb => ipcRenderer.on('audio:play', (_e, job) => cb(job))
});
