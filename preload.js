const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  state: () => ipcRenderer.invoke('state'),
  onState: (cb) => ipcRenderer.on('state', (_e, s) => cb(s)),
  sync: (name) => ipcRenderer.invoke('sync', name),
  open: (url) => ipcRenderer.invoke('open', url),
  saveSettings: (p) => ipcRenderer.invoke('saveSettings', p),
  saveNotes: (week, text) => ipcRenderer.invoke('saveNotes', week, text),
  exportNow: () => ipcRenderer.invoke('exportNow'),
  openInObsidian: (name) => ipcRenderer.invoke('openInObsidian', name),
  pickVault: () => ipcRenderer.invoke('pickVault'),
  gmailConnect: () => ipcRenderer.invoke('gmailConnect'),
  youtubeConnect: () => ipcRenderer.invoke('youtubeConnect'),
  youtubeDisconnect: () => ipcRenderer.invoke('youtubeDisconnect'),
  gmailDisconnect: () => ipcRenderer.invoke('gmailDisconnect'),
  addItem: (i) => ipcRenderer.invoke('addItem', i),
  removeItem: (id) => ipcRenderer.invoke('removeItem', id),
  setDone: (id, d) => ipcRenderer.invoke('setDone', id, d),
  addJob: (j) => ipcRenderer.invoke('addJob', j),
  setJobStatus: (id, s) => ipcRenderer.invoke('setJobStatus', id, s),
  removeJob: (id) => ipcRenderer.invoke('removeJob', id),
});
