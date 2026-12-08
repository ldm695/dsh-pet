'use strict';

/**
 * 桌宠工作事件的系统通知 IPC：校验宠物来源、前台状态与 revision 去重。
 * @module dsh-pet/runtime/electron-helper/main/dsh-notification-ipc
 */

const path = require('node:path');
const { createNotificationRevisionGate } = require('../notification-revisions.js');
const { liveSenderWindow } = require('./ipc-sender-window.js');

const ALLOWED_ICONS = new Set([
  'notify-done',
  'notify-error',
  'notify-truncated',
  'notify-approval',
  'notify-question',
  'notify-test',
]);

function registerDshNotificationIpc({ ipcMain, BrowserWindow, Notification, petWindows, helperDir }) {
  const revisionGate = createNotificationRevisionGate();

  const onDshNotification = (event, payload) => {
    const win = liveSenderWindow(BrowserWindow, event);
    const list =
      typeof petWindows.uniqueWindows === 'function'
        ? petWindows.uniqueWindows()
        : [...petWindows.state.windows.values()];
    const isPetWindow = Boolean(win && list.includes(win));
    const data = payload?.data;
    const notifyWhenFocused = payload?.notifyWhenFocused === true;
    if (
      !isPetWindow ||
      !data ||
      data.type !== 'standalone' ||
      data.source !== 'dsh' ||
      (!notifyWhenFocused && data.sourceForeground === true) ||
      (!notifyWhenFocused && win.isFocused() && win.isVisible()) ||
      !Notification?.isSupported?.() ||
      typeof data.title !== 'string' ||
      typeof data.body !== 'string' ||
      !revisionGate.claim(payload?.revision)
    ) {
      return;
    }

    const iconName = ALLOWED_ICONS.has(data.icon) ? data.icon : 'notify-done';
    const icon = path.resolve(helperDir, '..', '..', 'assets', 'pic', iconName + '.png');
    try {
      new Notification({
        title: data.title,
        body: data.body.length > 80 ? data.body.slice(0, 80) + '…' : data.body,
        icon,
      }).show();
    } catch (error) {
      console.warn('[dsh-pet-desktop-helper] DSH notification failed:', String(error?.message || error));
    }
  };

  ipcMain.on('pet:dsh-notification', onDshNotification);
  return {
    dispose() {
      ipcMain.removeListener('pet:dsh-notification', onDshNotification);
    },
  };
}

module.exports = { registerDshNotificationIpc };
