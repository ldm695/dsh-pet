'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow } = require('electron');
const { fetchStandaloneAiReady } = require('./standalone-ai-readiness.js');
const { clampWindowToActiveDisplays } = require('./display-geometry.js');
const { liveSenderWindow } = require('./ipc-sender-window.js');

function appIconPath() {
  const iconPath =
    process.env.DSH_PET_APP_ICON || path.join(__dirname, '..', '..', 'build', 'editions', 'public', 'icon.png');
  if (process.platform !== 'win32') return iconPath;

  // 插件包传入 assets/logo.png，但 Windows 标题栏应使用包内专用 tray.ico；无效路径会回退为 Electron 原子图标。
  const trayIconPath = path.join(path.dirname(iconPath), 'tray.ico');
  if (fs.existsSync(trayIconPath)) return trayIconPath;

  const icoPath = iconPath.replace(/\.png$/i, '.ico');
  return fs.existsSync(icoPath) ? icoPath : iconPath;
}

function createStandaloneSettingsWindowController({
  app,
  screen,
  settingsDpiScale,
  getAuthenticatedUrl = () => process.env.DSH_PET_SITE_URL || '',
  onConfigSavedAndClosed = () => {},
}) {
  let settingsWindow = null;
  let appQuitting = false;
  let configSaved = false;
  let pendingConfineAutoDisabledNotice = false;
  let pendingOpenIntent = null;
  let presentationRevision = 0;
  let presentationRequested = false;
  let waitForSettingsReady = null;
  if (app && typeof app.on === 'function') app.on('before-quit', () => (appQuitting = true));

  function ensureOnScreen() {
    const win = settingsWindow;
    if (!win || win.isDestroyed() || !screen) return false;
    const next = clampWindowToActiveDisplays(
      win.getBounds(),
      screen.getAllDisplays(),
      screen.getPrimaryDisplay()?.workArea ?? null,
    );
    if (!next) return false;
    win.setBounds(next, false);
    return true;
  }

  function present(revision = presentationRevision) {
    if (revision !== presentationRevision || !presentationRequested) return;
    const win = settingsWindow;
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    ensureOnScreen();
    if (process.platform === 'win32') win.setAlwaysOnTop(true, 'screen-saver');
    win.show();
    win.moveTop();
    win.focus();
  }

  function dpiZoomFactor() {
    const displayScale = Number(screen.getPrimaryDisplay().scaleFactor) || 1;
    const targetScale = Number(settingsDpiScale) || displayScale;
    return targetScale / displayScale;
  }

  function isSender(event) {
    return settingsWindow === liveSenderWindow(BrowserWindow, event);
  }

  function resolveAuthenticatedTarget(url, intent, authenticatedUrl = getAuthenticatedUrl()) {
    const requested = new URL(url);
    const authenticated = new URL(authenticatedUrl || url);
    if (
      requested.origin !== authenticated.origin ||
      !['127.0.0.1', 'localhost'].includes(requested.hostname) ||
      !authenticated.pathname.startsWith('/standalone-ai/')
    ) {
      return null;
    }
    if (intent?.tab === 'chat' || intent?.tab === 'config') {
      authenticated.searchParams.set('dshPetTab', intent.tab);
    }
    if (typeof intent?.entry === 'string' && typeof intent?.petId === 'string') {
      authenticated.searchParams.set('dshPetEntry', intent.entry);
      authenticated.searchParams.set('dshPetId', intent.petId);
    }
    return authenticated.href;
  }

  function applyOpenIntent(win, intent) {
    if (!intent) return;
    if (win.webContents.isLoading()) {
      pendingOpenIntent = intent;
      return;
    }
    win.webContents.executeJavaScript(`window.__dshPetApplyOpenIntent?.(${JSON.stringify(intent)})`).catch((error) => {
      console.error('[dsh-pet-desktop-helper] apply settings open intent failed:', error);
    });
  }

  async function refreshReusedWindowReadiness(win, authUrl, revision) {
    if (revision !== presentationRevision || win.isDestroyed() || settingsWindow !== win || win.webContents.isLoading())
      return;
    const ready = await fetchStandaloneAiReady({ fallbackToModels: false, authUrl });
    if (revision === presentationRevision && !win.isDestroyed() && settingsWindow === win) {
      await win.webContents
        .executeJavaScript(
          `(() => {
          const ready = ${ready === true};
          window.__dshPetAiReady = ready;
          const banner = document.getElementById('chat-ai-unavailable');
          if (banner) banner.hidden = ready;
          document.querySelectorAll('.pet-chat-input, .pet-chat-file').forEach((el) => { el.disabled = !ready; });
          document.querySelectorAll('.pet-chat-send').forEach((el) => { el.disabled = !ready || el.classList.contains('is-busy'); });
          window.dispatchEvent(new CustomEvent('dsh-pet-ai-readiness', { detail: { ready } }));
        })()`,
        )
        .catch(() => {});
    }
    if (revision === presentationRevision && settingsWindow === win) waitForSettingsReady?.(revision);
  }

  function open(url, intent = null, authenticatedUrl = getAuthenticatedUrl()) {
    let target;
    try {
      target = resolveAuthenticatedTarget(url, intent, authenticatedUrl);
    } catch {
      target = null;
    }
    if (!target) {
      console.error('[dsh-pet-desktop-helper] standalone settings rejected an untrusted URL');
      return;
    }
    const revision = ++presentationRevision;
    presentationRequested = true;

    if (settingsWindow && !settingsWindow.isDestroyed()) {
      const win = settingsWindow;
      const currentUrl = typeof win.webContents.getURL === 'function' ? win.webContents.getURL() : '';
      const current = currentUrl ? new URL(currentUrl) : null;
      const requested = new URL(target);
      if (current && (current.origin !== requested.origin || current.hash !== requested.hash)) {
        win
          .loadURL(target)
          .then(() => {
            if (win.isDestroyed() || settingsWindow !== win) return;
            win.webContents.setZoomFactor(dpiZoomFactor());
            const nextIntent = pendingOpenIntent || intent;
            pendingOpenIntent = null;
            applyOpenIntent(win, nextIntent);
            void refreshReusedWindowReadiness(win, authenticatedUrl, revision);
          })
          .catch(() => {
            if (!win.isDestroyed()) win.close();
          });
        return;
      }
      applyOpenIntent(win, intent);
      if (win.webContents.isLoading()) waitForSettingsReady?.(revision);
      void refreshReusedWindowReadiness(win, authenticatedUrl, revision);
      if (!win.webContents.isLoading()) {
        void win.webContents
          .executeJavaScript("document.getElementById('save-status')?.textContent?.includes('打开凭据已失效') === true")
          .then((credentialExpired) => {
            if (credentialExpired && !win.isDestroyed() && settingsWindow === win) return win.loadURL(target);
            return undefined;
          })
          .catch((error) => {
            console.error('[dsh-pet-desktop-helper] inspect standalone settings failed:', error);
          });
      }
      return;
    }

    // Electron may already apply the monitor scale; compensate only for the difference to avoid scaling twice.
    const dpiScale = dpiZoomFactor();
    const win = new BrowserWindow({
      width: Math.round(1040 * dpiScale),
      height: Math.round(900 * dpiScale),
      minWidth: Math.round(760 * dpiScale),
      minHeight: Math.round(600 * dpiScale),
      icon: appIconPath(),
      show: false,
      autoHideMenuBar: false,
      webPreferences: {
        preload: path.join(__dirname, '..', 'settings-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    if (process.platform !== 'darwin') {
      win.setMenuBarVisibility(false);
      win.removeMenu();
    }
    settingsWindow = win;
    let pageReady = false;
    let nativeReady = false;
    let themeReady = false;
    let aiReadinessChecked = false;
    let pageReadyTimer = null;
    let allowSettingsClose = false;
    let closeRequestActive = false;

    const presentWhenReady = (openRevision) => {
      if (
        openRevision !== presentationRevision ||
        !presentationRequested ||
        !nativeReady ||
        !themeReady ||
        !aiReadinessChecked ||
        win.isDestroyed()
      )
        return;
      present(openRevision);
    };
    const waitForPageReady = async (openRevision) => {
      if (openRevision !== presentationRevision || !presentationRequested || win.isDestroyed()) return;
      try {
        const pageState = await win.webContents.executeJavaScript(`({
          themeReady: document.documentElement.dataset.dshThemeReady === 'true',
          aiReadinessChecked: document.documentElement.dataset.dshAiReadyChecked === 'true'
        })`);
        themeReady = pageState?.themeReady === true;
        aiReadinessChecked = pageState?.aiReadinessChecked === true;
      } catch {
        if (win.isDestroyed()) return;
      }
      presentWhenReady(openRevision);
      if ((!themeReady || !aiReadinessChecked) && openRevision === presentationRevision) {
        if (pageReadyTimer) clearTimeout(pageReadyTimer);
        pageReadyTimer = setTimeout(() => waitForPageReady(openRevision), 25);
      }
    };
    waitForSettingsReady = (openRevision) => void waitForPageReady(openRevision);

    win.webContents.on('did-start-navigation', (_event, _url, _isInPlace, isMainFrame) => {
      if (!isMainFrame) return;
      themeReady = false;
      aiReadinessChecked = false;
    });

    win.webContents.once('did-finish-load', () => {
      pageReady = true;
      if (!win.isDestroyed()) win.webContents.setZoomFactor(dpiScale);
      if (pendingOpenIntent && settingsWindow === win) {
        const intent = pendingOpenIntent;
        pendingOpenIntent = null;
        applyOpenIntent(win, intent);
      }
      if (presentationRequested) void waitForPageReady(presentationRevision);
    });
    win.on('close', (event) => {
      if (allowSettingsClose || appQuitting || !pageReady) return;
      event.preventDefault();
      if (closeRequestActive) return;
      closeRequestActive = true;
      win.webContents
        .executeJavaScript(
          "typeof window.__dshPetHandleCloseRequest === 'function' ? window.__dshPetHandleCloseRequest() : 'clean'",
        )
        .then((choice) => {
          if (!['clean', 'saved', 'discard'].includes(choice)) return;
          allowSettingsClose = true;
          if (!win.isDestroyed()) win.close();
        })
        .catch((error) => {
          console.error('[dsh-pet-desktop-helper] settings close prompt failed:', error);
        })
        .finally(() => {
          closeRequestActive = false;
        });
    });
    win.once('ready-to-show', () => {
      nativeReady = true;
      presentWhenReady(presentationRevision);
    });
    win.on('blur', () => {
      if (!win.isDestroyed() && process.platform === 'win32') win.setAlwaysOnTop(false);
    });
    win.on('closed', () => {
      if (pageReadyTimer) clearTimeout(pageReadyTimer);
      if (settingsWindow === win) {
        settingsWindow = null;
        pendingOpenIntent = null;
      }
      const reloadAfterClose = configSaved && !appQuitting;
      configSaved = false;
      if (reloadAfterClose) {
        Promise.resolve()
          .then(() => onConfigSavedAndClosed())
          .catch((error) => {
            console.error('[dsh-pet-desktop-helper] apply saved settings failed:', error);
          });
      }
    });
    win.webContents.on('did-fail-load', (_event, errorCode, _errorDescription, _validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return;
      if (!win.isDestroyed()) win.close();
    });
    win.loadURL(target).catch(() => {
      if (!win.isDestroyed()) win.close();
    });
  }

  function notifyConfineAutoDisabled() {
    const win = settingsWindow;
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed() && !win.webContents.isLoading()) {
      win.webContents.send('pet:settings-confine-auto-disabled');
      return;
    }
    pendingConfineAutoDisabledNotice = true;
  }

  function consumeConfineAutoDisabledNotice() {
    const had = pendingConfineAutoDisabledNotice;
    pendingConfineAutoDisabledNotice = false;
    return had;
  }

  return {
    open,
    hide: () => {
      presentationRevision += 1;
      presentationRequested = false;
      pendingOpenIntent = null;
      if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.hide();
    },
    present: () => {
      presentationRequested = true;
      present(presentationRevision);
    },
    ensureOnScreen,
    isSender,
    getWindow: () => settingsWindow,
    notifyConfineAutoDisabled,
    consumeConfineAutoDisabledNotice,
    markConfigSaved: () => {
      configSaved = true;
    },
    markConfigApplied: () => {
      configSaved = false;
    },
  };
}

module.exports = { createStandaloneSettingsWindowController };
