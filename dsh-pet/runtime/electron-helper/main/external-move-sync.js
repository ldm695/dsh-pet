'use strict';
/**
 * 外部/系统窗口移动同步：区分程序自身 setContentBounds 与外部脚本/OS 搬窗触发的 move 事件。
 *
 * Windows 上外部 SetWindowPos/MoveWindow 触发的是 Electron 的 move 事件（而非仅在原生标题栏
 * 拖拽结束时触发的 moved）。经短去抖读取最终 getContentBounds，并与最近一次程序写入的矩形做
 * 容差比对（覆盖跨缩放屏 DIP↔物理像素舍入），确认为外部位移后通知渲染端同步坐标。
 * @module dsh-pet/runtime/electron-helper/main/external-move-sync
 */

const DEFAULT_TOLERANCE_PX = 4;
const DEFAULT_DEBOUNCE_MS = 60;

function formatBoundsKey(rect) {
  return `${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.width)},${Math.round(rect.height)}`;
}

function createExternalMoveTracker({ tolerancePx = DEFAULT_TOLERANCE_PX } = {}) {
  const programmatic = new Map();

  return {
    markProgrammatic(winId, rect) {
      if (!rect) return;
      programmatic.set(winId, {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      });
    },
    isProgrammatic(winId, actualBounds) {
      const record = programmatic.get(winId);
      if (!record || !actualBounds) return false;
      return (
        Math.abs(Math.round(actualBounds.x) - record.x) <= tolerancePx &&
        Math.abs(Math.round(actualBounds.y) - record.y) <= tolerancePx
      );
    },
    clear(winId) {
      programmatic.delete(winId);
    },
  };
}

/**
 * 为单个宠物窗口挂载 move 监听（经短去抖），返回清理函数。
 */
function attachExternalMoveWatcher({
  win,
  tracker,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  isReady = () => true,
  isSuppressed = () => false,
  onExternalMove = () => {},
}) {
  let timer = null;
  const onMove = () => {
    if (win.isDestroyed() || win.isMinimized?.() || !isReady() || isSuppressed()) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (win.isDestroyed() || win.isMinimized?.() || !isReady() || isSuppressed()) return;
      const bounds = win.getContentBounds();
      if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return;
      if (tracker.isProgrammatic(win.id, bounds)) return;
      tracker.markProgrammatic(win.id, bounds);
      onExternalMove({
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
      });
    }, debounceMs);
    timer.unref?.();
  };

  win.on('move', onMove);
  return () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!win.isDestroyed() && typeof win.removeListener === 'function') {
      win.removeListener('move', onMove);
    }
    tracker.clear(win.id);
  };
}

module.exports = {
  DEFAULT_TOLERANCE_PX,
  DEFAULT_DEBOUNCE_MS,
  formatBoundsKey,
  createExternalMoveTracker,
  attachExternalMoveWatcher,
};
