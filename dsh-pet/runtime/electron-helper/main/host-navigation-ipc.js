'use strict';
/** 根据当前宿主控制权路由桌宠菜单和托盘的工作台导航。 */

const { isDesktopRunning } = require('./desktop-app-target.js');
const { openDesktopApp } = require('./desktop-app-launcher.js');
const { resolveDshWebUrl } = require('./dsh-web-target.js');
const { createDshWebLauncher } = require('./dsh-web-launcher.js');
const { DEFAULT_CONFIG_URL } = require('./desktop-config.js');

/** 注册宿主导航 IPC，并返回供托盘使用的设置入口。 */
function registerHostNavigationIpc({ app, ipcMain, shell, settingsWindow, isPetSender, getOpenTarget, getAuthority }) {
  const dshWebLauncher = createDshWebLauncher({ shell });
  const settingsOrigin = new URL(process.env.DSH_PET_CONFIG_URL || DEFAULT_CONFIG_URL).origin;
  app?.on?.('before-quit', () => dshWebLauncher.stop());

  const openSite = (url) => {
    let target = url;
    const authed = process.env.DSH_PET_SITE_URL || '';
    if (/^https?:[/][/]/.test(authed)) {
      try {
        if (new URL(authed).origin === new URL(url).origin) target = authed;
      } catch {
        /* 形状不对：保持裸地址（原行为） */
      }
    }
    shell.openExternal(target).catch((error) => {
      console.error('[dsh-pet-desktop-helper] openExternal failed:', error);
    });
  };

  const focusDesktopApp = () => openDesktopApp({ shell, platform: process.platform });

  ipcMain.on('pet:open-site', (event, payload) => {
    const authority = getAuthority();
    const activeOpenTarget = getOpenTarget();
    const authorityClientId = authority?.clientId;
    const authorityEpoch = authority?.epoch;
    const authoritySettingsUrl = authority?.settingsUrl;
    const stillCurrent = () => {
      const current = getAuthority();
      return (
        current?.clientId === authorityClientId &&
        current?.epoch === authorityEpoch &&
        current?.settingsUrl === authoritySettingsUrl &&
        getOpenTarget() === activeOpenTarget
      );
    };
    const suppliedUrl = payload && typeof payload === 'object' ? String(payload.url || '') : '';
    const activeUrl = typeof authority?.settingsUrl === 'string' ? authority.settingsUrl : '';
    const url = activeUrl || suppliedUrl;
    if (!/^https?:[/][/]/.test(url)) return;
    if (activeOpenTarget === 'standalone') {
      const context = payload?.petContext;
      const intent = { tab: 'config' };
      if (
        isPetSender(event) &&
        typeof context?.entry === 'string' &&
        typeof context?.petId === 'string' &&
        context.entry !== '' &&
        context.petId !== ''
      ) {
        intent.tab = 'chat';
        intent.entry = context.entry;
        intent.petId = context.petId;
      }
      settingsWindow.open(url, intent, activeUrl || process.env.DSH_PET_SITE_URL);
      return;
    }
    if (activeOpenTarget === 'web') {
      void isDesktopRunning().then((desktopRunning) => {
        if (!stillCurrent()) return;
        if (!desktopRunning) {
          openSite(url);
          return;
        }
        shell.openExternal('dsh://open').catch((error) => {
          console.warn(
            '[dsh-pet-desktop-helper] focus DSH Desktop failed, falling back to Web:',
            error && error.message,
          );
          openSite(url);
        });
      });
      return;
    }
    if (activeOpenTarget === 'desktop') {
      focusDesktopApp().catch((error) => {
        console.error('[dsh-pet-desktop-helper] open dsh:// failed, falling back to site:', error);
        openSite(url);
      });
      return;
    }
    openSite(url);
  });

  ipcMain.on('pet:focus-host', () => {
    if (getOpenTarget() !== 'desktop') return;
    focusDesktopApp().catch((error) => {
      console.warn('[dsh-pet-desktop-helper] focus host failed:', error && error.message);
    });
  });

  ipcMain.on('pet:open-dsh-desktop', (event) => {
    if (!isPetSender(event)) return;
    focusDesktopApp().catch((error) => {
      console.warn('[dsh-pet-desktop-helper] open DSH Desktop failed:', error && error.message);
    });
  });

  ipcMain.on('pet:open-dsh-web', (event) => {
    if (!isPetSender(event)) return;
    const target = resolveDshWebUrl({ openTarget: getOpenTarget(), env: process.env });
    dshWebLauncher.open(target).catch((error) => {
      console.warn('[dsh-pet-desktop-helper] open DSH Web failed:', error && error.message);
    });
  });

  return {
    openSettings() {
      const authority = getAuthority();
      const activeUrl = authority?.settingsUrl || process.env.DSH_PET_SITE_URL || settingsOrigin;
      if (getOpenTarget() === 'standalone') {
        settingsWindow.open(activeUrl, { tab: 'config' }, activeUrl);
      } else if (getOpenTarget() === 'desktop') {
        focusDesktopApp().catch((error) => console.error('[dsh-pet-desktop-helper] focus host failed:', error));
      } else {
        openSite(activeUrl);
      }
    },
  };
}

module.exports = { registerHostNavigationIpc };
