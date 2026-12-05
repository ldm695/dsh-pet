'use strict';

/**
 * 向可能正在销毁的 BrowserWindow 安全发送 IPC。
 *
 * 窗口退出时 webContents 通常先于 BrowserWindow 销毁。只检查 win.isDestroyed() 仍可能
 * 向已销毁的 renderer 调用 send()，因此两个对象都要检查，并吞掉检查与发送之间的竞态异常。
 *
 * @module dsh-pet/runtime/electron-helper/main/window-send
 */

function canSendToWindow(win) {
  if (!win || typeof win.isDestroyed !== 'function' || win.isDestroyed()) return false;
  try {
    const contents = win.webContents;
    return Boolean(
      contents &&
      typeof contents.send === 'function' &&
      (typeof contents.isDestroyed !== 'function' || !contents.isDestroyed()),
    );
  } catch {
    return false;
  }
}

function sendToWindow(win, channel, payload) {
  if (!canSendToWindow(win)) return false;
  try {
    win.webContents.send(channel, payload);
    return true;
  } catch {
    return false;
  }
}

/** 统一取得去重后的宠物窗口数组，兼容测试中未提供 uniqueWindows() 的最小 mock。 */
function uniquePetWindows(petWindows) {
  if (typeof petWindows?.uniqueWindows === 'function') return [...petWindows.uniqueWindows()];
  return [...new Set(petWindows?.state?.windows?.values?.() || [])];
}

/** Electron reloadURL/loadFile 被新导航中断时抛出 ERR_ABORTED (-3)，属于热重载正常竞态。 */
function isAbortedNavigationError(error) {
  return error?.code === 'ERR_ABORTED' || error?.errno === -3;
}

module.exports = { canSendToWindow, isAbortedNavigationError, sendToWindow, uniquePetWindows };
