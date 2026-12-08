'use strict';

const path = require('node:path');
const { BrowserWindow } = require('electron');
const { sendToWindow } = require('./window-send.js');
const { FONT_PRESETS } = require('../shared-core.js');
const { createGroupCenterMarker } = require('./group-center-marker.js');
const { createGroupingGatherer } = require('./grouping-gather.js');
const { createGroupingCenterController } = require('./grouping-center-controller.js');
const { liveSenderWindow } = require('./ipc-sender-window.js');

function registerGroupPickerIpc({
  app,
  ipcMain,
  screen,
  settingsDpiScale,
  petWindows,
  settingsWindow,
  getGroupingCenter = async () => null,
  getDesktopPets = () => ({}),
  getMoveTargets = () => [],
  persistGroupingCenter = async () => {},
}) {
  let pickerWindows = [];
  let resolvePicker = null;
  let pickerScale = 1;
  const marker = createGroupCenterMarker({
    BrowserWindow,
    screen,
    petWindows,
  });
  const themeOf = (value) => (value === 'light' || value === 'dark' || value === 'system' ? value : 'system');
  const gatherPets = createGroupingGatherer({ petWindows, getGroupingCenter, getDesktopPets, getMoveTargets });
  const centerController = createGroupingCenterController({
    petWindows,
    screen,
    settingsWindow,
    getGroupingCenter,
    getDesktopPets,
    persistGroupingCenter,
    gatherPets,
    marker,
  });
  const { close: closeMarker, showCenter, resolveTargetAreas, refreshCenter, ensureCenter } = centerController;

  const closePicker = (point = null) => {
    const windows = pickerWindows;
    pickerWindows = [];
    for (const win of windows) {
      if (!win.isDestroyed()) win.destroy();
    }
    const resolve = resolvePicker;
    resolvePicker = null;
    resolve?.(point);
  };

  const openPicker = (theme, areas = petWindows.geometry().areas, fontStack = null) =>
    new Promise((resolve) => {
      closePicker(null);
      resolvePicker = resolve;
      pickerScale = Math.max(1, Number(settingsDpiScale) || Number(screen.getPrimaryDisplay().scaleFactor) || 1);
      pickerWindows = areas.map((bounds) => {
        const win = new BrowserWindow({
          ...bounds,
          show: false,
          transparent: true,
          frame: false,
          focusable: true,
          skipTaskbar: true,
          resizable: false,
          hasShadow: false,
          alwaysOnTop: true,
          enableLargerThanScreen: true,
          webPreferences: {
            preload: path.join(__dirname, '..', 'group-picker-preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            zoomFactor: pickerScale,
          },
        });
        win.setAlwaysOnTop(true, 'screen-saver');
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        win.webContents.once('did-finish-load', () => {
          if (win.isDestroyed()) return;
          win.webContents.setZoomFactor(pickerScale);
          win.show();
          win.focus();
        });
        win.on('closed', () => {
          if (pickerWindows.length > 0) closePicker(null);
        });
        win
          .loadFile(path.join(__dirname, '..', 'group-picker.html'), {
            query: { theme: themeOf(theme), ...(fontStack ? { fontStack } : {}) },
          })
          .catch(() => {});
        return win;
      });
      if (pickerWindows.length === 0) closePicker(null);
    });

  ipcMain.handle('pet:grouping-center-show', async (event, payload) => {
    if (!settingsWindow.isSender(event)) return { ok: false, reason: 'forbidden' };
    return showCenter(payload);
  });

  ipcMain.handle('pet:grouping-gather', async (event, options) => {
    if (!settingsWindow.isSender(event)) return { ok: false, reason: 'forbidden' };
    return gatherPets(options?.oneShot === true ? { oneShot: true } : {});
  });

  ipcMain.handle('pet:grouping-center-refresh', async (event, payload) => {
    if (!settingsWindow.isSender(event)) return { ok: false, reason: 'forbidden' };
    return refreshCenter(payload);
  });

  ipcMain.handle('pet:grouping-center-pick', async (event, payload) => {
    if (!settingsWindow.isSender(event)) return { ok: false, reason: 'forbidden' };
    const theme = themeOf(payload?.theme);
    const fontStack =
      payload?.applyToSettingsPage === true
        ? FONT_PRESETS.find((preset) => preset.id === payload.fontFamily)?.stack || null
        : null;
    const settingsWin = settingsWindow.getWindow();
    const areas = await resolveTargetAreas(payload, settingsWin, true);
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.hide();
    const point = await openPicker(theme, areas, fontStack);
    settingsWindow.present();
    if (!point) return { ok: false, reason: 'cancelled' };
    return centerController.commitPickedCenter(point, payload?.intervalSec);
  });

  ipcMain.on('pet:group-picker-point', (event, payload) => {
    const win = liveSenderWindow(BrowserWindow, event);
    if (!win || !pickerWindows.includes(win)) return;
    const bounds = win.getContentBounds();
    const clientX = Number(payload?.clientX);
    const clientY = Number(payload?.clientY);
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
    closePicker({ x: bounds.x + clientX * pickerScale, y: bounds.y + clientY * pickerScale });
  });

  ipcMain.on('pet:group-picker-hovered', (event) => {
    const win = liveSenderWindow(BrowserWindow, event);
    if (!win || !pickerWindows.includes(win)) return;
    for (const other of pickerWindows) {
      if (other === win || other.isDestroyed()) continue;
      sendToWindow(other, 'pet:group-picker-hide-cursor');
    }
  });

  ipcMain.on('pet:group-picker-cancel', (event) => {
    const win = liveSenderWindow(BrowserWindow, event);
    if (win && pickerWindows.includes(win)) closePicker(null);
  });

  if (app && typeof app.on === 'function') {
    app.on('before-quit', () => {
      if (pickerWindows.length > 0) closePicker(null);
      closeMarker();
    });
  }

  return { close: closePicker, showCenter, refreshCenter, ensureCenter, gatherPets, closeMarker };
}

module.exports = { registerGroupPickerIpc };
