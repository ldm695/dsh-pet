'use strict';
/** 绑定桌宠窗口共用的置顶重钉与可见性监测生命周期。 */

const { TOPMOST_WATCHDOG_ENABLED, TOPMOST_WATCHDOG_TICK_MS } = require('../topmost-watchdog.js');
const { TASKBAR_WATCHDOG_TICK_MS, shouldRunTaskbarWatchdog } = require('../taskbar-watchdog.js');

/** 启动单窗口置顶看门狗；返回对应的停止函数。 */
function startTopmostWatchdog({ win, shouldReassertTopmost, topmostLevel, isPaused, getDisplayPriority }) {
  let lastTopmostAssertMs = Date.now();
  const topmostTimer = setInterval(() => {
    const nowMs = Date.now();
    const due = shouldReassertTopmost(
      {
        nowMs,
        lastAssertMs: lastTopmostAssertMs,
        destroyed: win.isDestroyed(),
        visible: win.isVisible(),
        paused: isPaused(),
      },
      TOPMOST_WATCHDOG_ENABLED,
    );
    if (!due || getDisplayPriority() === 'normal') return;
    lastTopmostAssertMs = nowMs;
    win.setAlwaysOnTop(true, topmostLevel(process.platform));
  }, TOPMOST_WATCHDOG_TICK_MS);
  return () => clearInterval(topmostTimer);
}

/** 监听 BrowserWindow 可见性，并同步 renderer 后台节流；调用者应在窗口关闭时停止轮询。 */
function createWindowVisibilityMonitor(win, sendToWindow) {
  win.webContents.setBackgroundThrottling(false);
  let lastWindowHidden = null;
  const sync = () => {
    if (win.isDestroyed()) return;
    const hidden = !win.isVisible() || win.isMinimized();
    if (hidden === lastWindowHidden) return;
    lastWindowHidden = hidden;
    win.webContents.setBackgroundThrottling(hidden);
    sendToWindow(win, 'pet:window-visibility', { hidden });
  };
  for (const eventName of ['show', 'hide', 'minimize', 'restore']) win.on(eventName, sync);
  const timer = setInterval(sync, 1000);
  timer.unref?.();
  return { sync, stop: () => clearInterval(timer) };
}

/** 创建 Windows 任务栏窗口监控器。 */
function createTaskbarWatchdog({ enabled, getWindows, reassert }) {
  let timer = null;
  return {
    start() {
      if (timer || !shouldRunTaskbarWatchdog(process.platform, enabled)) return;
      timer = setInterval(() => {
        for (const win of getWindows()) reassert(win);
      }, TASKBAR_WATCHDOG_TICK_MS);
      timer.unref?.();
    },
    stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
    },
  };
}

module.exports = { createTaskbarWatchdog, createWindowVisibilityMonitor, startTopmostWatchdog };
