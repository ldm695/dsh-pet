'use strict';
/**
 * 将 IPC 发送方解析为仍存活的 BrowserWindow；具体通道授权由调用方负责。
 * @module dsh-pet/runtime/electron-helper/main/ipc-sender-window
 */

/** 返回 IPC sender 所属的存活窗口；未知或已销毁的窗口返回 null。 */
function liveSenderWindow(BrowserWindow, event) {
  const win = BrowserWindow.fromWebContents(event.sender);
  return win && !win.isDestroyed() ? win : null;
}

module.exports = { liveSenderWindow };
