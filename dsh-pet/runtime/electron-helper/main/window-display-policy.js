'use strict';

/** 将显示层级偏好应用到一组活动桌宠窗口。 */
function applyDisplayPriorityToWindows(windowsIterable, priority, topmostLevel) {
  const alwaysOnTop = priority !== 'normal';
  // Windows 通过原生 Region/整窗隐显处理全屏遮挡；macOS 交由全屏空间开关控制。
  const visibleOnFullScreen =
    process.platform === 'win32' ||
    (priority !== 'hide-on-fullscreen' && priority !== 'hide-on-fullscreen-or-maximized');
  for (const win of windowsIterable) {
    if (!win || win.isDestroyed()) continue;
    win.setAlwaysOnTop(alwaysOnTop, topmostLevel(process.platform));
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen });
  }
}

module.exports = { applyDisplayPriorityToWindows };
