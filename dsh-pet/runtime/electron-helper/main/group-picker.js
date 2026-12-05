'use strict';

const path = require('node:path');
const { BrowserWindow } = require('electron');
const { sendToWindow, uniquePetWindows } = require('./window-send.js');
const { FONT_PRESETS, groupingTopologySignature } = require('../shared-core.js');

function registerGroupPickerIpc({
  app,
  ipcMain,
  screen,
  settingsDpiScale,
  petWindows,
  settingsWindow,
  getGroupingCenter = async () => null,
  persistGroupingCenter = async () => {},
}) {
  let pickerWindows = [];
  let resolvePicker = null;
  let pickerScale = 1;
  let markerWindow = null;
  let markerTimer = null;
  const markerFadeDurationMs = 240;

  /** 关闭短时虚拟中心遮罩与标记，并清除计时器。 */
  const closeMarker = () => {
    if (markerTimer) clearTimeout(markerTimer);
    markerTimer = null;
    const win = markerWindow;
    markerWindow = null;
    if (win && !win.isDestroyed()) win.destroy();
  };

  const intervalSecOf = (value) => Math.max(1_800, Math.min(2_147_483, Math.round(Number(value) || 3600)));
  const themeOf = (value) => (value === 'light' || value === 'dark' || value === 'system' ? value : 'system');

  const randomCenter = (areas = petWindows.geometry().areas) => {
    if (!Array.isArray(areas) || areas.length === 0) return null;
    const area = areas[Math.floor(Math.random() * areas.length)];
    return { x: area.x + Math.random() * area.width, y: area.y + Math.random() * area.height };
  };

  const normalizeCenter = (point) => {
    const hull = petWindows.geometry().hull;
    if (!point || hull.width <= 0 || hull.height <= 0) return undefined;
    return {
      x: Math.min(1, Math.max(0, (point.x - hull.x) / hull.width)),
      y: Math.min(1, Math.max(0, (point.y - hull.y) / hull.height)),
    };
  };

  const broadcastCenter = (point, intervalSec) => {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    const payload = {
      point: { x: Number(point.x), y: Number(point.y) },
      expiresAt: Date.now() + intervalSecOf(intervalSec) * 1000,
    };
    for (const win of uniquePetWindows(petWindows)) {
      sendToWindow(win, 'pet:group-center-override', payload);
    }
  };

  const persistCenter = async (point, areas) => {
    const center = normalizeCenter(point);
    if (!center) return;
    await persistGroupingCenter({
      surface: 'desktop',
      center,
      topology: groupingTopologySignature(areas),
    });
  };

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

  /** 按当前桌面拓扑定位虚拟中心，并短暂显示点击穿透的深色遮罩与标记。 */
  const showMarker = (center, topology) => {
    const geometry = petWindows.geometry();
    const areas = geometry.areas;
    const hull = geometry.hull;
    if (
      !center ||
      !Number.isFinite(center.x) ||
      center.x < 0 ||
      center.x > 1 ||
      !Number.isFinite(center.y) ||
      center.y < 0 ||
      center.y > 1 ||
      !hull ||
      hull.width <= 0 ||
      hull.height <= 0 ||
      (topology && topology !== groupingTopologySignature(areas))
    ) {
      return { ok: false, reason: 'center-unavailable' };
    }
    const point = {
      x: Math.min(hull.x + hull.width - 0.5, hull.x + center.x * hull.width),
      y: Math.min(hull.y + hull.height - 0.5, hull.y + center.y * hull.height),
    };
    if (
      !areas.some(
        (area) =>
          point.x >= area.x && point.x < area.x + area.width && point.y >= area.y && point.y < area.y + area.height,
      )
    ) {
      return { ok: false, reason: 'center-unavailable' };
    }

    closeMarker();
    const targetArea = areas.find(
      (area) =>
        point.x >= area.x && point.x < area.x + area.width && point.y >= area.y && point.y < area.y + area.height,
    );
    if (!targetArea) return { ok: false, reason: 'center-unavailable' };
    const displayBounds =
      screen.getDisplayMatching({ x: point.x, y: point.y, width: 1, height: 1 })?.bounds || targetArea;
    const win = new BrowserWindow({
      ...displayBounds,
      show: false,
      transparent: true,
      backgroundColor: '#00000000',
      frame: false,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      hasShadow: false,
      alwaysOnTop: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    markerWindow = win;
    win.setIgnoreMouseEvents(true, { forward: true });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.webContents.once('did-finish-load', () => {
      if (markerWindow !== win || win.isDestroyed()) return;
      win.webContents.executeJavaScript("document.body.classList.add('visible')").catch(() => {});
      win.showInactive();
      markerTimer = setTimeout(() => {
        if (markerWindow !== win || win.isDestroyed()) return;
        win.webContents.executeJavaScript("document.body.classList.add('hiding')").catch(() => {});
        markerTimer = setTimeout(closeMarker, markerFadeDurationMs);
        markerTimer.unref?.();
      }, 5_000 - markerFadeDurationMs);
      markerTimer.unref?.();
    });
    win.on('closed', () => {
      if (markerWindow === win) closeMarker();
    });
    win
      .loadFile(path.join(__dirname, '..', 'group-center-marker.html'), {
        query: {
          x: String(point.x - displayBounds.x),
          y: String(point.y - displayBounds.y),
        },
      })
      .catch(() => {
        if (markerWindow === win) closeMarker();
      });
    return { ok: true };
  };

  /** 复用已报告中心或固定中心；普通 Standalone 设置页从当前宿主读取动态中心。 */
  const showCenter = async (payload = {}) => {
    let center = payload.center;
    let topology = typeof payload.topology === 'string' ? payload.topology : null;
    if (payload.fixedCenterEnabled === true) {
      center = payload.fixedCenter;
      topology = null;
    } else if (!center) {
      try {
        const response = await getGroupingCenter();
        const snapshot = response?.status === 200 ? JSON.parse(response.body || '{}') : null;
        center = snapshot?.desktop?.center;
        topology = typeof snapshot?.desktop?.topology === 'string' ? snapshot.desktop.topology : null;
        if (!topology) return { ok: false, reason: 'center-unavailable' };
      } catch {
        return { ok: false, reason: 'center-unavailable' };
      }
    }
    return showMarker(center, topology);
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

  const resolveTargetAreas = (payload, settingsWin) =>
    payload?.confineToScreen === true && settingsWin && !settingsWin.isDestroyed()
      ? [screen.getDisplayMatching(settingsWin.getBounds()).workArea]
      : petWindows.geometry().areas;

  const commitCenter = async (point, areas, intervalSec) => {
    try {
      await persistCenter(point, areas);
    } catch (error) {
      console.error('[dsh-pet-desktop-helper] grouping center persist failed:', String(error));
    }
    broadcastCenter(point, intervalSec);
    return { ok: true, point, normalized: normalizeCenter(point) };
  };

  const refreshCenter = async (payload = {}) => {
    const intervalSec = intervalSecOf(payload?.intervalSec);
    const areas = resolveTargetAreas(payload, settingsWindow.getWindow());
    const point = randomCenter(areas);
    if (!point) return { ok: false, reason: 'no-display' };
    return commitCenter(point, areas, intervalSec);
  };

  ipcMain.handle('pet:grouping-center-refresh', async (event, payload) => {
    if (!settingsWindow.isSender(event)) return { ok: false, reason: 'forbidden' };
    return refreshCenter(payload);
  });

  ipcMain.handle('pet:grouping-center-pick', async (event, payload) => {
    if (!settingsWindow.isSender(event)) return { ok: false, reason: 'forbidden' };
    const intervalSec = intervalSecOf(payload?.intervalSec);
    const theme = themeOf(payload?.theme);
    const fontStack =
      payload?.applyToSettingsPage === true
        ? FONT_PRESETS.find((preset) => preset.id === payload.fontFamily)?.stack || null
        : null;
    const settingsWin = settingsWindow.getWindow();
    const areas = resolveTargetAreas(payload, settingsWin);
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.hide();
    const point = await openPicker(theme, areas, fontStack);
    settingsWindow.present();
    if (!point) return { ok: false, reason: 'cancelled' };
    return commitCenter(point, areas, intervalSec);
  });

  ipcMain.on('pet:group-picker-point', (event, payload) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || !pickerWindows.includes(win)) return;
    const bounds = win.getContentBounds();
    const clientX = Number(payload?.clientX);
    const clientY = Number(payload?.clientY);
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
    closePicker({ x: bounds.x + clientX * pickerScale, y: bounds.y + clientY * pickerScale });
  });

  ipcMain.on('pet:group-picker-hovered', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || !pickerWindows.includes(win)) return;
    for (const other of pickerWindows) {
      if (other === win || other.isDestroyed()) continue;
      sendToWindow(other, 'pet:group-picker-hide-cursor');
    }
  });

  ipcMain.on('pet:group-picker-cancel', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && pickerWindows.includes(win)) closePicker(null);
  });

  if (app && typeof app.on === 'function') {
    app.on('before-quit', () => {
      if (pickerWindows.length > 0) closePicker(null);
      closeMarker();
    });
  }

  return { close: closePicker, showCenter, refreshCenter, closeMarker };
}

module.exports = { registerGroupPickerIpc };
