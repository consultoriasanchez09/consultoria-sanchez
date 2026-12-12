const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('escritorio', {
  codigo: () => ipcRenderer.invoke('licencia:codigo'),
  activar: (clave) => ipcRenderer.invoke('licencia:activar', clave),
  prueba: () => ipcRenderer.invoke('licencia:prueba'),
});
