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

/** 托盘界面使用的控制端名称。 */
const CONTROL_SURFACE_LABELS = Object.freeze({
  web: 'Web',
  desktop: 'Desktop',
  standalone: 'Standalone',
});

/** 返回托盘中显示的控制端名称。 */
function controlSurfaceLabel(surface) {
  return CONTROL_SURFACE_LABELS[surface] || '';
}

/** 为托盘悬停名称追加当前控制端标识。 */
function trayAppName(authority, fallback) {
  const name = String(authority?.displayName || fallback);
  const surfaceLabel = controlSurfaceLabel(authority?.surface);
  if (!surfaceLabel) return name;
  const baseName = name.replace(new RegExp(`\\s+${surfaceLabel}$`, 'i'), '').trim();
  return `${baseName || name} · ${surfaceLabel}`;
}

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
    if (merged?.main?.trayEnabled === false || merged?.ok === false) return null;
    const pets = Object.values(merged)
      .flatMap((conf) => (conf && Array.isArray(conf.pets) ? conf.pets : []))
      .map((pet) => ({
        id: String(pet?.id || ''),
        name: String(pet?.name || '').trim(),
        display: String(pet?.display || ''),
      }))
      .filter((pet) => pet.id);
    if (!pets.length) return null;
    lastPets = pets;
    const canQuit = await canQuitSelf();
    const allVisible = pets.every((pet) => isDesktopVisible(pet.display));
    const allHidden = pets.every((pet) => !isDesktopVisible(pet.display));
    const authority = getAuthority();
    const activeName = String(authority?.displayName || displayName);
    return {
      appName: trayAppName(authority, displayName),
      iconPath: authority?.trayIconPath || '',
      items: [
        { label: authority?.openTarget === 'standalone' ? '打开设置' : '打开工作台', action: 'settings' },
        { label: '查看日志', action: 'logs' },
        { type: 'separator' },
        { label: '桌宠显示', action: 'display', submenu: true },
        { type: 'separator' },
        ...(canQuit ? [{ label: `退出 ${activeName}`, action: 'quit' }] : []),
      ],
      submenu: [
        { label: '全部显示', action: 'show-all', checked: allVisible },
        { label: '全部隐藏', action: 'hide-all', checked: allHidden },
        { type: 'separator' },
        ...pets.map((pet) => ({
          label: pet.name || pet.id,
          action: 'toggle-pet',
          petId: pet.id,
          checked: isDesktopVisible(pet.display),
        })),
      ],
    };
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
