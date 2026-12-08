'use strict';
/**
 * 系统托盘：设置、日志、批量桌宠显示与退出入口。
 *
 * 原生 Tray/Menu 由独立托盘进程创建，不继承 Helper 的 DPI 线性化，因此位置、
 * 系统主题和文字缩放都交回 Windows/macOS 原生实现。
 *
 * @module dsh-pet/runtime/electron-helper/main/tray
 */

const { isDesktopVisible } = require('./desktop-config.js');
const { buildTrayMenuModel } = require('./tray-menu-data.js');

function createTray({
  app,
  hostRequest,
  callbackUrl,
  isBridge,
  appMode,
  petRoute,
  trayHost,
  appDisplayName,
  getAuthority = () => null,
  controlCommand = async () => ({ ok: false }),
  openSettings,
  openLog,
  fadeOutPets = async () => {},
  restorePetOpacity = () => {},
  applyDisplayVisibility = async () => {},
}) {
  const displayName = String(appDisplayName || 'DSH Pet');

  let lastPets = [];
  let menuRevision = 0;

  function ensureDisplayWriteSucceeded(response) {
    if (!response || Number(response.status) >= 400) {
      throw new Error(`display write failed (HTTP ${String(response?.status ?? 'unknown')})`);
    }
    let body = {};
    try {
      body = JSON.parse(response.body || '{}');
    } catch {
      /* 成功响应允许为空或非 JSON。 */
    }
    if (body?.ok === false) throw new Error(`display write failed (${String(body.reason ?? 'rejected')})`);
  }

  async function canQuitSelf() {
    if (getAuthority()?.surface === 'standalone') return true;
    if (appMode || !isBridge) return true;
    try {
      return JSON.parse((await hostRequest('GET', petRoute + '/quit')).body || '{}').canQuit === true;
    } catch (error) {
      console.error('[dsh-pet-desktop-helper] quit capability probe failed:', String(error));
      return false;
    }
  }

  async function updateDisplayVisibility({ ids, shouldFade, path, body, errorLabel }) {
    if (shouldFade) await fadeOutPets(ids);
    let writeSucceeded = false;
    try {
      const response = await hostRequest('POST', petRoute + path, JSON.stringify(body));
      ensureDisplayWriteSucceeded(response);
      writeSucceeded = true;
      await applyDisplayVisibility();
    } catch (error) {
      if (shouldFade && !writeSucceeded) restorePetOpacity(ids);
      console.error(`[dsh-pet-desktop-helper] ${errorLabel}:`, String(error));
    }
  }

  async function setPetsDisplay(pets, visible) {
    const ids = pets.map((pet) => pet.id);
    if (!ids.length) return;
    await updateDisplayVisibility({
      ids,
      shouldFade: !visible,
      path: '/pet-display/bulk?deferRestart=1',
      body: { ids, desktopVisible: visible },
      errorLabel: 'tray bulk display failed',
    });
  }

  async function setPetDisplay(pet, desktopVisible) {
    await updateDisplayVisibility({
      ids: [pet.id],
      shouldFade: isDesktopVisible(pet.display) && !desktopVisible,
      path: '/pet-display?deferRestart=1',
      body: { id: pet.id, desktopVisible },
      errorLabel: 'tray pet-display failed',
    });
  }

  function quitApp() {
    if (getAuthority()?.surface === 'standalone') {
      controlCommand('quit').catch((error) => {
        console.error('[dsh-pet-desktop-helper] standalone quit command failed:', String(error));
      });
      return;
    }
    if (!isBridge || appMode) {
      app.quit();
      return;
    }
    hostRequest('POST', petRoute + '/quit').catch((error) => {
      console.error('[dsh-pet-desktop-helper] tray quit failed:', String(error));
    });
  }

  async function buildMenuData() {
    const response = await hostRequest('GET', petRoute + '/config');
    const merged = JSON.parse(response.body || '{}');
    const canQuit = await canQuitSelf();
    const model = buildTrayMenuModel({ merged, authority: getAuthority(), fallbackDisplayName: displayName, canQuit });
    if (!model) return null;
    lastPets = model.pets;
    return model.menu;
  }

  async function handleAction(action, petId) {
    console.info(`[dsh-pet-desktop-helper] tray action: ${action}${petId ? ` (${petId})` : ''}`);
    if (action === 'settings') {
      openSettings();
      return;
    }
    if (action === 'logs') {
      // 日志由 Helper 打开；托盘宿主只发送动作。
      openLog();
      return;
    }
    if (action === 'quit') {
      quitApp();
      return;
    }
    if (action === 'show-all') {
      await setPetsDisplay(lastPets, true);
      return;
    }
    if (action === 'hide-all') {
      await setPetsDisplay(lastPets, false);
      return;
    }
    if (action === 'toggle-pet' && petId) {
      const pet = lastPets.find((item) => item.id === petId);
      if (pet) await setPetDisplay(pet, !isDesktopVisible(pet.display));
    }
  }

  async function startTray() {
    await refreshTray();
  }

  async function refreshTray() {
    const revision = ++menuRevision;
    try {
      for (let i = 0; isBridge && !callbackUrl() && i < 100; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    } catch (error) {
      console.error('[dsh-pet-desktop-helper] tray init failed:', String(error));
      return;
    }
    const data = await buildMenuData().catch((error) => {
      console.error('[dsh-pet-desktop-helper] tray menu refresh failed:', String(error));
      return null;
    });
    if (revision !== menuRevision) return;
    if (data) trayHost.update(data);
    else trayHost.stop();
  }

  return {
    start: startTray,
    refresh: refreshTray,
    handleAction,
    canQuit: canQuitSelf,
    quit: quitApp,
    exists: () => trayHost.isRunning(),
    destroy() {
      trayHost.stop();
    },
  };
}

module.exports = { createTray };
