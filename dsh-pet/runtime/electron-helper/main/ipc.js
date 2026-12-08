'use strict';
const { BrowserWindow, desktopCapturer } = require('electron');
const { registerGroupPickerIpc } = require('./group-picker.js');
const { registerMenuWindowIpc } = require('./menu-window.js');
const { createStandaloneSettingsWindowController } = require('./settings-window.js');
const { registerStandaloneAiStatusIpc } = require('./standalone-ai-status.js');
const { registerScreenCaptureIpc } = require('./screen-capture.js');
const { registerSettingsIpc } = require('./settings-ipc.js');
const { registerHostNavigationIpc } = require('./host-navigation-ipc.js');
const { uniquePetWindows } = require('./window-send.js');
const { liveSenderWindow } = require('./ipc-sender-window.js');
const { registerPetPackImportIpc } = require('./pet-pack-import.js');
const { registerPetPackRemovalIpc } = require('./pet-pack-removal.js');
const { registerStageIpc } = require('./stage-ipc.js');
const { registerPetInputIpc } = require('./pet-input-ipc.js');
const { registerPetCollisionIpc } = require('./pet-collision-ipc.js');
const { registerPetWindowSyncIpc } = require('./pet-window-sync-ipc.js');
/**
 * 桌宠窗口的主进程 IPC 装配器：把位置、碰撞、舞台、设置与导航通道接到对应能力模块。
 *
 * 唯一的窗口状态入口是 windows 模块导出的方法与 state；本模块不自己存任何状态。
 * @module dsh-pet/runtime/electron-helper/main/ipc
 */

/**
 * 注册全部 ipc 处理器。
 *
 * @param deps.ipcMain - Electron ipcMain。
 * @param deps.petWindows - 窗口能力（state 与方法）。
 * @param deps.shell - Electron shell（打开站点）。
 * @param deps.openTarget - 菜单首项的去向：desktop 唤起桌面应用，standalone 在 Helper 窗口打开设置，其余交给默认浏览器。
 */
function registerIpc({
  app,
  ipcMain,
  dialog,
  petDir,
  petWindows,
  shell,
  screen,
  topologyGuard = null,
  settingsDpiScale,
  openTarget,
  getAuthority = () => null,
  workStatusAssignments = null,
  getGroupingCenter = async () => null,
  getDesktopPets = () => ({}),
  getMoveTargets = () => [],
  reloadHost = async () => {},
  persistGroupingCenter = async () => {},
  applySavedConfig = async () => ({ ok: false, message: '当前环境不支持即时应用配置' }),
  restartApp = async () => ({ ok: false, message: '当前环境不支持自动重启应用' }),
  autoStart = {
    getStatus: async () => ({ supported: false, available: false, enabled: false }),
    setEnabled: async () => ({ ok: false, enabled: false, message: '当前环境不支持开机自启动' }),
  },
  canQuit = async () => false,
  quitApp = () => {},
}) {
  const settingsWindow = createStandaloneSettingsWindowController({
    app,
    screen,
    settingsDpiScale,
    getAuthenticatedUrl: () => getAuthority()?.settingsUrl || process.env.DSH_PET_SITE_URL || '',
    onConfigSavedAndClosed: reloadHost,
  });
  registerPetPackImportIpc({ ipcMain, dialog, settingsWindow, petDir });
  registerPetPackRemovalIpc({ ipcMain, shell, settingsWindow, petDir, reloadHost });
  const groupPicker = registerGroupPickerIpc({
    app,
    ipcMain,
    screen,
    settingsDpiScale,
    petWindows,
    settingsWindow,
    getGroupingCenter,
    getDesktopPets,
    getMoveTargets,
    persistGroupingCenter,
  });
  const getOpenTarget = () => getAuthority()?.openTarget || openTarget;
  registerStandaloneAiStatusIpc({
    ipcMain,
    petWindows,
    getOpenTarget,
    getAuthenticatedUrl: () => getAuthority()?.settingsUrl || process.env.DSH_PET_SITE_URL || '',
    openTarget,
  });
  const menuWindow = registerMenuWindowIpc({ ipcMain, BrowserWindow, screen, petWindows });
  petWindows.setExternalMoveSuppressor?.((win) =>
    Boolean(topologyGuard?.isExternalMoveSuppressed() || menuWindow.isExpanded(win)),
  );
  petWindows.setMenuExpandedChecker?.((win) => menuWindow.isExpanded(win));
  registerSettingsIpc({ ipcMain, settingsWindow, applySavedConfig, restartApp, autoStart });
  registerPetWindowSyncIpc({
    ipcMain,
    BrowserWindow,
    screen,
    topologyGuard,
    petWindows,
    isMenuExpanded: menuWindow.isExpanded,
  });

  registerPetCollisionIpc({ ipcMain, petWindows, isPetSender });

  registerStageIpc({ ipcMain, BrowserWindow, petWindows, workStatusAssignments });
  registerPetInputIpc({ ipcMain, BrowserWindow, screen, petWindows });

  function isPetSender(event) {
    const win = liveSenderWindow(BrowserWindow, event);
    return Boolean(win && uniquePetWindows(petWindows).some((petWindow) => petWindow.id === win.id));
  }
  const hostNavigation = registerHostNavigationIpc({
    app,
    ipcMain,
    shell,
    settingsWindow,
    isPetSender,
    getOpenTarget,
    getAuthority,
  });

  ipcMain.handle('pet:can-quit', async (event) => {
    if (!isPetSender(event)) return false;
    try {
      return (await canQuit()) === true;
    } catch {
      return false;
    }
  });

  ipcMain.on('pet:quit-app', (event) => {
    if (!isPetSender(event)) return;
    void Promise.resolve(quitApp()).catch((error) => {
      console.warn('[dsh-pet-desktop-helper] pet menu quit failed:', error && error.message);
    });
  });

  registerScreenCaptureIpc({ ipcMain, BrowserWindow, desktopCapturer, screen, isPetSender });

  return {
    openSettings: hostNavigation.openSettings,
    setAuthority: (authority) => {
      if (authority?.openTarget !== 'standalone') settingsWindow.hide();
    },
    notifyConfineAutoDisabled: () => settingsWindow.notifyConfineAutoDisabled(),
    handleTopologyChanged: () => {
      groupPicker.close(null);
      groupPicker.closeMarker();
      menuWindow.resetAllExpanded();
      settingsWindow.ensureOnScreen();
    },
    showGroupingCenter: (payload) => groupPicker.showCenter(payload),
    refreshGroupingCenter: (payload) => groupPicker.refreshCenter(payload),
    ensureGroupingCenter: (payload) => groupPicker.ensureCenter(payload),
    gatherGroupingPets: (options) => groupPicker.gatherPets(options),
    migrateSleepingPets: () => groupPicker.gatherPets({ sleepingOnly: true }),
  };
}

module.exports = { registerIpc };
