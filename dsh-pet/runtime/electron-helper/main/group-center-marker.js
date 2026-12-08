/** 虚拟中心短时遮罩与标记窗口的生命周期控制器。 */
'use strict';

const path = require('node:path');
const { findContainingRect } = require('./display-geometry.js');
const { groupingTopologySignature } = require('../shared-core.js');

function createGroupCenterMarker({ BrowserWindow, screen, petWindows }) {
  let markerWindow = null;
  let markerTimer = null;
  const fadeDurationMs = 240;

  const close = () => {
    if (markerTimer) clearTimeout(markerTimer);
    markerTimer = null;
    const win = markerWindow;
    markerWindow = null;
    if (win && !win.isDestroyed()) win.destroy();
  };

  const show = (center, topology) => {
    const geometry = petWindows.geometry();
    const { areas, hull } = geometry;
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
    const targetArea = findContainingRect(point.x, point.y, areas);
    if (!targetArea) return { ok: false, reason: 'center-unavailable' };

    close();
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
        markerTimer = setTimeout(close, fadeDurationMs);
        markerTimer.unref?.();
      }, 5_000 - fadeDurationMs);
      markerTimer.unref?.();
    });
    win.on('closed', () => {
      if (markerWindow === win) close();
    });
    win
      .loadFile(path.join(__dirname, '..', 'group-center-marker.html'), {
        query: {
          x: String(point.x - displayBounds.x),
          y: String(point.y - displayBounds.y),
        },
      })
      .catch(() => {
        if (markerWindow === win) close();
      });
    return { ok: true };
  };

  return { close, show };
}

module.exports = { createGroupCenterMarker };
