'use strict';

/**
 * 主进程 DSH 工作事件通知入口。
 * @module dsh-pet/runtime/electron-helper/main/notifications
 */

const { registerDshNotificationIpc } = require('./dsh-notification-ipc.js');

module.exports = { registerDshNotificationIpc };
