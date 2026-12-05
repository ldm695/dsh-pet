/**
 * 托盘的平台差异（纯判定，不 require electron）。
 *
 * 规则住在这里、main.js 只接线，是为了能被 node:test 直接加载：macOS 菜单栏有深浅色，图标须按
 * 模板图处理；Windows 的托盘图标会被收进溢出面板；
 * Linux 的 click 事件不可靠，原生 GNOME 默认不显示托盘图标。这些差异代码管不了，只能按平台分流。
 * @module dsh-pet/runtime/electron-helper/tray-platform
 */
'use strict';

/**
 * 托盘的平台开关。
 *
 * @param platform - process.platform 的值。
 * @returns templateImage 图标是否按模板图处理；hideDock 是否隐藏 Dock 图标（macOS 专有）。
 */
function trayPlatform(platform) {
  const mac = platform === 'darwin';
  return {
    templateImage: mac,
    hideDock: mac,
  };
}

module.exports = { trayPlatform };
