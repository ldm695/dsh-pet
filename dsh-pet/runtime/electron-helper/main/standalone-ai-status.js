'use strict';

const { BrowserWindow } = require('electron');
const { liveSenderWindow } = require('./ipc-sender-window.js');
const { fetchStandaloneAiReady } = require('./standalone-ai-readiness.js');

function registerStandaloneAiStatusIpc({ ipcMain, petWindows, getOpenTarget, getAuthenticatedUrl, openTarget }) {
  const currentOpenTarget = () => (typeof getOpenTarget === 'function' ? getOpenTarget() : openTarget);
  ipcMain.handle('pet:standalone-ai-ready', async (event) => {
    const win = liveSenderWindow(BrowserWindow, event);
    const list =
      typeof petWindows.uniqueWindows === 'function'
        ? petWindows.uniqueWindows()
        : Array.from(petWindows.state.windows.values());
    const isPetWindow = win && list.some((petWindow) => !petWindow.isDestroyed() && petWindow.id === win.id);
    if (currentOpenTarget() !== 'standalone' || !win || !isPetWindow) return false;
    return fetchStandaloneAiReady({ authUrl: getAuthenticatedUrl?.() });
  });
}

module.exports = {
  registerStandaloneAiStatusIpc,
};
