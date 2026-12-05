'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('groupPicker', {
  hovered() {
    ipcRenderer.send('pet:group-picker-hovered');
  },
  choose(clientX, clientY) {
    ipcRenderer.send('pet:group-picker-point', { clientX, clientY });
  },
  cancel() {
    ipcRenderer.send('pet:group-picker-cancel');
  },
  onHideCursor(cb) {
    const listener = () => cb();
    ipcRenderer.on('pet:group-picker-hide-cursor', listener);
    return () => ipcRenderer.removeListener('pet:group-picker-hide-cursor', listener);
  },
});
