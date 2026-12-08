'use strict';

/**
 * 主进程通知功能入口：分别提供控制权切换通知与 DSH 工作事件通知。
 * @module dsh-pet/runtime/electron-helper/main/notifications
 */

const { createControlHandoffNotifier } = require('./control-handoff-notification.js');
const { registerDshNotificationIpc } = require('./dsh-notification-ipc.js');

module.exports = { createControlHandoffNotifier, registerDshNotificationIpc };
