'use strict';

const { appendFileSync } = require('node:fs');
const { app, Menu, Tray, nativeImage, screen } = require('electron');
const { resolveTrayImageInput } = require('./tray-icon.js');
const { createTrayIconState } = require('./tray-icon-state.js');
const { buildTrayMenuTemplate } = require('./tray-menu-model.js');

const appName = process.env.DSH_PET_DISPLAY_NAME || 'DSH Pet';
const userData = process.env.DSH_PET_TRAY_USER_DATA;
if (userData) app.setPath('userData', userData);
app.setName('dsh-pet-tray-host');

let tray = null;
let menuData = null;
let currentMenu = null;
const trayIconState = createTrayIconState(process.env.DSH_PET_TRAY_ICON);

function log(message) {
  const file = process.env.DSH_PET_TRAY_LOG;
  if (!file) return;
  try {
    appendFileSync(file, `${new Date().toISOString()} ${message}\n`, 'utf8');
  } catch {
    /* 托盘日志失败不影响菜单。 */
  }
}

function sendAction(action, petId) {
  if (!process.connected) return;
  log(`action-sent action=${action}${petId ? ` petId=${petId}` : ''}`);
  process.send?.({ type: 'action', action, petId });
}

function currentScale() {
  try {
    return screen.getPrimaryDisplay?.()?.scaleFactor || 1;
  } catch {
    return 1;
  }
}

function createIcon(scaleFactor = currentScale(), file = trayIconState.getPath()) {
  return resolveTrayImageInput({ filePath: file, nativeImage, platform: process.platform, scaleFactor });
}

function applyIcon(file) {
  if (!trayIconState.setPath(file) || !tray) return;
  tray.setImage(createIcon(currentScale()));
  log('icon-applied');
}

function applyMenu(data) {
  menuData = data;
  if (!tray || !menuData) return;
  tray.setToolTip(String(menuData.appName || appName));
  currentMenu = Menu.buildFromTemplate(buildTrayMenuTemplate(menuData, sendAction));
  tray.setContextMenu(currentMenu);
  log(`menu-applied items=${menuData.items.length} submenu=${menuData.submenu.length}`);
}

function quitHost(reason = 'unknown') {
  log(`quit reason=${reason}`);
  if (tray) tray.destroy();
  tray = null;
  app.quit();
}

process.on('uncaughtException', (error) => {
  log(`uncaughtException ${error instanceof Error ? error.stack || error.message : String(error)}`);
});
process.on('unhandledRejection', (reason) => {
  log(`unhandledRejection ${reason instanceof Error ? reason.stack || reason.message : String(reason)}`);
});
process.on('message', (message) => {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'menu') {
    applyMenu(message.data);
    applyIcon(message.iconPath);
  } else if (message.type === 'quit') quitHost('ipc-quit');
});
process.on('disconnect', () => quitHost('ipc-disconnect'));

const locked = app.requestSingleInstanceLock();
if (!locked) {
  app.exit(0);
} else {
  app.whenReady().then(() => {
    let lastScale = currentScale();
    tray = new Tray(createIcon(lastScale));
    tray.setToolTip(appName);
    tray.on('click', () => sendAction('settings'));
    screen.on?.('display-metrics-changed', () => {
      const nextScale = currentScale();
      if (!tray || Math.abs(nextScale - lastScale) <= 1e-6) return;
      lastScale = nextScale;
      tray.setImage(createIcon(nextScale));
    });
    if (menuData) applyMenu(menuData);
    log(`ready connected=${process.connected} send=${typeof process.send} scale=${lastScale}`);
  });
}
