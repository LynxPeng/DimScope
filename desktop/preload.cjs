const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dimScope', {
  chooseRepository: () => ipcRenderer.invoke('choose-repository'),
  openDiagram: () => ipcRenderer.invoke('diagram-open'),
  saveDiagram: (title, data, format) => ipcRenderer.invoke('diagram-save', title, data, format),
});
