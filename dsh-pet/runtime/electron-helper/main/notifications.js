/**
 * DSH 独立模式桥接通知：校验渲染端上报，并按共享状态 revision 在 Helper 主进程内去重。
 *
 * 多只宠物窗口都会消费同一条 sections.notify 叶子；通知必须在主进程收敛为单次系统通知。
 * @module dsh-pet/runtime/electron-helper/main/notifications
 */
'use strict';

const path = require('node:path');
const { createNotificationRevisionGate } = require('../notification-revisions.js');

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
    const win = BrowserWindow.fromWebContents(event.sender);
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
