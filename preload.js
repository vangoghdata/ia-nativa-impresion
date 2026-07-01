const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  login: () => ipcRenderer.invoke('login'),
  logout: () => ipcRenderer.invoke('logout'),
  getRestaurantes: () => ipcRenderer.invoke('getRestaurantes'),
  getPrinters: () => ipcRenderer.invoke('getPrinters'),
  selectRestaurante: (r) => ipcRenderer.invoke('selectRestaurante', r),
  selectPrinter: (name) => ipcRenderer.invoke('selectPrinter', name),
  activar: () => ipcRenderer.invoke('activar'),
  desactivar: () => ipcRenderer.invoke('desactivar'),
  testPrint: () => ipcRenderer.invoke('testPrint'),
  getRecientes: () => ipcRenderer.invoke('getRecientes'),
  reimprimir: (id) => ipcRenderer.invoke('reimprimir', id),
  getStatus: () => ipcRenderer.invoke('getStatus'),
  checkUpdate: () => ipcRenderer.invoke('checkUpdate'),
  installUpdate: () => ipcRenderer.invoke('installUpdate'),
  onStatus: (cb) => ipcRenderer.on('status', (_e, s) => cb(s)),
  onUpdate: (cb) => ipcRenderer.on('update', (_e, u) => cb(u)),
  onRecientes: (cb) => ipcRenderer.on('recientes', (_e, r) => cb(r)),
});
