'use strict';

const { BrowserWindow } = require('electron');

function registerMenuWindowIpc({ ipcMain, screen, petWindows }) {
  const expandedBounds = new Map();

  ipcMain.handle('pet:menu-window-expand', (event) => {
    if (petWindows.isStageMode) return false;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed() || !screen || typeof screen.getDisplayMatching !== 'function') return false;
    if (expandedBounds.has(win.id)) return true;
    const bounds = win.getContentBounds();
    const area = screen.getDisplayMatching(bounds)?.workArea;
    if (!area) return false;
    const visibleLeft = Math.max(bounds.x, area.x);
    const visibleRight = Math.min(bounds.x + bounds.width, area.x + area.width);
    if (visibleRight <= visibleLeft || bounds.y >= area.y + area.height || bounds.y + bounds.height <= area.y)
      return false;
    const width = Math.floor(area.x + area.width - bounds.x);
    if (width <= bounds.width + 1) return false;
    expandedBounds.set(win.id, bounds);
    win.once('closed', () => expandedBounds.delete(win.id));
    const expanded = { ...bounds, width };
    petWindows.markProgrammaticBounds?.(win, expanded);
    win.setContentBounds(expanded, false);
    return true;
  });

  ipcMain.handle('pet:menu-window-restore', (event) => {
    if (petWindows.isStageMode) return false;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return false;
    const bounds = expandedBounds.get(win.id);
    if (!bounds) return false;
    expandedBounds.delete(win.id);
    petWindows.markProgrammaticBounds?.(win, bounds);
    win.setContentBounds(bounds, false);
    const key = [bounds.x, bounds.y, bounds.width, bounds.height].map(Math.round).join(',');
    petWindows.state.lastRequestedBounds.set(win.id, key);
    return true;
  });

  return {
    isExpanded: (win) => expandedBounds.has(win.id),
    resetAllExpanded: () => {
      expandedBounds.clear();
    },
  };
}

module.exports = { registerMenuWindowIpc };
