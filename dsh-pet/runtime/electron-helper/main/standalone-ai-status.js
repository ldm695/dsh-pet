'use strict';

const { BrowserWindow } = require('electron');

function authenticatedStandaloneUrl(authUrl = process.env.DSH_PET_SITE_URL || '') {
  const authenticated = new URL(authUrl);
  if (authenticated.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(authenticated.hostname)) return null;
  const token = new URLSearchParams(authenticated.hash.slice(1)).get('token') || '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return { authenticated, token };
}

async function fetchStandaloneAiReady({ fallbackToModels = true, authUrl } = {}) {
  try {
    const auth = authenticatedStandaloneUrl(authUrl);
    if (!auth) return false;
    const headers = { 'X-DSH-Pet-Token': auth.token };
    const response = await fetch(new URL('/standalone-ai/status', auth.authenticated.origin), {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) return false;
    const status = await response.json();
    if (status?.ready === true || !fallbackToModels) return status?.ready === true;

    const models = await fetch(new URL('/standalone-ai/models', auth.authenticated.origin), {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: '{}',
      cache: 'no-store',
      signal: AbortSignal.timeout(1500),
    });
    if (!models.ok) return false;
    const result = await models.json();
    return result?.ready === true;
  } catch {
    return false;
  }
}

function registerStandaloneAiStatusIpc({ ipcMain, petWindows, getOpenTarget, getAuthenticatedUrl, openTarget }) {
  const currentOpenTarget = () => (typeof getOpenTarget === 'function' ? getOpenTarget() : openTarget);
  ipcMain.handle('pet:standalone-ai-ready', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const list =
      typeof petWindows.uniqueWindows === 'function'
        ? petWindows.uniqueWindows()
        : Array.from(petWindows.state.windows.values());
    const isPetWindow = win && list.some((petWindow) => !petWindow.isDestroyed() && petWindow.id === win.id);
    if (currentOpenTarget() !== 'standalone' || !win || win.isDestroyed() || !isPetWindow) return false;
    return fetchStandaloneAiReady({ authUrl: getAuthenticatedUrl?.() });
  });
}

module.exports = {
  fetchStandaloneAiReady,
  registerStandaloneAiStatusIpc,
};
