'use strict';
/**
 * 桌宠 renderer 的输入租约 IPC；所有整窗穿透变更仍通过注入的窗口管理器单一出口完成。
 * @module dsh-pet/runtime/electron-helper/main/pet-input-ipc
 */
const { decideWindowIgnore } = require('../pointer-target.js');
const { liveSenderWindow } = require('./ipc-sender-window.js');

/** 注册穿透、拖动租约、控件命中区域与键盘焦点通道。 */
function registerPetInputIpc({ ipcMain, BrowserWindow, screen, petWindows }) {
  // 点击穿透翻转与兜底轮询共用同一份镜像状态和唯一出口。
  ipcMain.on('pet:set-interactive', (event, interactive) => {
    const win = liveSenderWindow(BrowserWindow, event);
    if (!win) return;
    const input = petWindows.state.inputRegions.get(win.id);
    const ignoring =
      interactive && input && petWindows.state.inputBusy.get(win.id)
        ? decideWindowIgnore(
            win.getContentBounds(),
            screen.getCursorScreenPoint(),
            false,
            true,
            0,
            input,
            petWindows.state.winMargins.get(win.id),
          )
        : !interactive;
    petWindows.setWindowIgnore(win, ignoring);
  });

  // 拖拽持有完整输入租约；菜单/对话由 inputRegions 把交互限制在实际控件矩形内。
  ipcMain.on('pet:input-busy', (event, busy) => {
    const win = liveSenderWindow(BrowserWindow, event);
    if (!win) return;
    petWindows.state.inputBusy.set(win.id, !!busy);
  });

  ipcMain.on('pet:input-regions', (event, input) => {
    const win = liveSenderWindow(BrowserWindow, event);
    if (!win || !input || !Array.isArray(input.rects)) return;
    const rects = input.rects.filter(
      (r) => r && [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0,
    );
    petWindows.state.inputRegions.set(win.id, { dragging: input.dragging === true, rects });
  });

  // showInactive 不保证键盘焦点；仅当窗口尚未聚焦时请求，避免从别的应用抢焦点。
  ipcMain.on('pet:request-keyboard-focus', (event) => {
    const win = liveSenderWindow(BrowserWindow, event);
    if (!win || win.isFocused()) return;
    win.focus();
    win.webContents.focus();
  });
}

module.exports = { registerPetInputIpc };
