'use strict';
/**
 * 宠物窗口位置上报 IPC；拓扑准入、窗口 bounds 与碰撞站场状态按原顺序同步。
 * @module dsh-pet/runtime/electron-helper/main/pet-window-sync-ipc
 */
const { clampWindowDimensions } = require('./desktop-config.js');
const { liveSenderWindow } = require('./ipc-sender-window.js');

/** 注册 renderer 窗口矩形与宠物站场状态同步通道。 */
function registerPetWindowSyncIpc({ ipcMain, BrowserWindow, screen, topologyGuard, petWindows, isMenuExpanded }) {
  let cachedDisplays = null;
  const invalidateDisplaysCache = () => {
    cachedDisplays = null;
  };
  if (screen && typeof screen.on === 'function') {
    screen.on('display-added', invalidateDisplaysCache);
    screen.on('display-removed', invalidateDisplaysCache);
    screen.on('display-metrics-changed', invalidateDisplaysCache);
  }
  const getCachedDisplays = () => {
    if (cachedDisplays === null) {
      cachedDisplays = typeof screen?.getAllDisplays === 'function' ? screen.getAllDisplays() : [];
    }
    return cachedDisplays;
  };
  const findPetId = (win) =>
    petWindows.state.windowToPetId?.get(win.id) ??
    [...petWindows.state.windows.keys()].find((id) => petWindows.state.windows.get(id) === win);

  ipcMain.on('pet:set-bounds', (event, bounds) => {
    const win = liveSenderWindow(BrowserWindow, event);
    if (!win) return;
    if (isMenuExpanded(win)) return;
    const x = Number(bounds?.x);
    const y = Number(bounds?.y);
    const width = Number(bounds?.width);
    const height = Number(bounds?.height);
    if (![x, y, width, height].every(Number.isFinite)) return;
    // DIP↔物理回读会舍入；去重必须比较上一次请求值，而非读取窗口 bounds。
    const clampedSize = clampWindowDimensions(width, height);
    const rect = { x: Math.round(x), y: Math.round(y), width: clampedSize.width, height: clampedSize.height };
    const key = rect.x + ',' + rect.y + ',' + rect.width + ',' + rect.height;
    if (topologyGuard?.isPending()) {
      topologyGuard.deferBounds(win.id, rect);
      return;
    }
    const canMoveWindow = !topologyGuard || topologyGuard.canApplyBounds(rect, getCachedDisplays());
    if (canMoveWindow && petWindows.state.lastRequestedBounds.get(win.id) !== key) {
      petWindows.state.lastRequestedBounds.set(win.id, key);
      petWindows.markProgrammaticBounds?.(win, rect);
      win.setContentBounds(rect, false);
    }
    petWindows.updateWindowDisplayShape(win, rect);

    const ml = Number(bounds?.marginL);
    const mt = Number(bounds?.marginT);
    const bodyWidth = Number(bounds?.size);
    if (Number.isFinite(ml) && Number.isFinite(mt) && Number.isFinite(bodyWidth)) {
      petWindows.state.winMargins.set(win.id, { l: ml, t: mt, r: rect.width - ml - bodyWidth });
    }

    const petId = findPetId(win);
    if (petId) {
      const bx = Number(bounds?.boxX);
      const by = Number(bounds?.boxY);
      const size = Number(bounds?.size);
      const bottomPad = Number(bounds?.bottomPad);
      const vx = Number(bounds?.vx);
      const vy = Number(bounds?.vy);
      const current = petWindows.state.petStates.get(petId);
      petWindows.updatePetState(petId, {
        x: Number.isFinite(bx) ? bx : x,
        y: Number.isFinite(by) ? by : y,
        size: Number.isFinite(size) && size > 0 ? size : current?.size || 0,
        bottomPad: Number.isFinite(bottomPad) && bottomPad > 0 ? bottomPad : current?.bottomPad || 0,
        vx: Number.isFinite(vx) ? vx : 0,
        vy: Number.isFinite(vy) ? vy : 0,
      });
    }
  });
}

module.exports = { registerPetWindowSyncIpc };
