const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dimScope', {
  chooseRepository: () => ipcRenderer.invoke('choose-repository'),
});
