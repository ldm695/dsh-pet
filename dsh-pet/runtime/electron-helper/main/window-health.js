'use strict';
/**
 * 拓扑稳定后的单窗健康校验与自愈：
 * 1. 纯函数 inspectWindowHealth 检查最小化、渲染崩溃、尺寸/DPI 畸变、缩放漂移与完全离屏；
 * 2. 优先尝试原地软恢复（restore / setZoomFactor / setContentBounds）；
 * 3. 软恢复仍无法纠正时按单窗冷却上限触发单只宠物窗口安全重建，避免影响其他健康宠物或陷入重建死循环。
 * @module dsh-pet/runtime/electron-helper/main/window-health
 */

const { rectIntersectsAnyDisplay } = require('./display-topology-guard.js');

const WINDOW_HEALTH_CHECK_DELAY_MS = 450;
const SIZE_TOLERANCE_PX = 12;
const ZOOM_TOLERANCE = 0.02;
const REBUILD_COOLDOWN_MS = 5000;

/**
 * 纯判定：评估单个宠物窗口当前几何与运行态是否健康。
 */
function inspectWindowHealth({
  bounds,
  expectedBounds = null,
  expectedSize = null,
  displays = [],
  minimized = false,
  crashed = false,
  destroyed = false,
  zoomFactor = null,
  expectedScale = null,
  menuExpanded = false,
}) {
  if (destroyed || crashed) {
    return { ok: false, reason: crashed ? 'renderer-crashed' : 'window-destroyed', canSoftRecover: false };
  }
  if (minimized) {
    return { ok: false, reason: 'minimized', canSoftRecover: true };
  }
  if (
    !bounds ||
    ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
    !(bounds.width > 0 && bounds.height > 0)
  ) {
    return { ok: false, reason: 'degenerate-bounds', canSoftRecover: Boolean(expectedBounds) };
  }
  if (!menuExpanded) {
    const targetW = expectedBounds?.width ?? expectedSize?.width ?? null;
    const targetH = expectedBounds?.height ?? expectedSize?.height ?? null;
    if (
      Number.isFinite(targetW) &&
      Number.isFinite(targetH) &&
      targetW > 0 &&
      targetH > 0 &&
      (Math.abs(bounds.width - targetW) > SIZE_TOLERANCE_PX || Math.abs(bounds.height - targetH) > SIZE_TOLERANCE_PX)
    ) {
      return { ok: false, reason: 'size-mismatch', canSoftRecover: Boolean(expectedBounds) };
    }
  }
  if (
    Number.isFinite(zoomFactor) &&
    Number.isFinite(expectedScale) &&
    expectedScale > 0 &&
    Math.abs(zoomFactor - expectedScale) > ZOOM_TOLERANCE
  ) {
    return { ok: false, reason: 'zoom-drift', canSoftRecover: true };
  }
  if (Array.isArray(displays) && displays.length > 0 && !rectIntersectsAnyDisplay(bounds, displays)) {
    const canSoftRecover = Boolean(expectedBounds && rectIntersectsAnyDisplay(expectedBounds, displays));
    return { ok: false, reason: 'offscreen', canSoftRecover };
  }
  return { ok: true, reason: null, canSoftRecover: false };
}

function readWindowSnapshot({ win, expectedBounds, expectedSize, displays, expectedScale, menuExpanded }) {
  const destroyed = !win || win.isDestroyed() || Boolean(win.webContents?.isDestroyed?.());
  if (destroyed) {
    return inspectWindowHealth({ destroyed: true });
  }
  const crashed = Boolean(win.webContents?.isCrashed?.());
  const minimized = Boolean(win.isMinimized?.());
  const bounds = typeof win.getContentBounds === 'function' ? win.getContentBounds() : null;
  const zoomFactor = typeof win.webContents?.getZoomFactor === 'function' ? win.webContents.getZoomFactor() : null;
  return inspectWindowHealth({
    bounds,
    expectedBounds,
    expectedSize,
    displays,
    minimized,
    crashed,
    destroyed,
    zoomFactor,
    expectedScale,
    menuExpanded,
  });
}

function createWindowHealthChecker({ cooldownMs = REBUILD_COOLDOWN_MS, now = () => Date.now() } = {}) {
  const lastRebuildAt = new Map();

  return {
    checkAndHeal({
      petId,
      win,
      expectedBounds = null,
      expectedSize = null,
      displays = [],
      expectedScale = null,
      menuExpanded = false,
      markProgrammaticBounds = null,
      onRebuild = () => {},
    }) {
      const initial = readWindowSnapshot({ win, expectedBounds, expectedSize, displays, expectedScale, menuExpanded });
      if (initial.ok) return { status: 'ok', reason: null };

      if (initial.canSoftRecover && win && !win.isDestroyed()) {
        try {
          if (win.isMinimized?.()) win.restore?.();
          if (
            Number.isFinite(expectedScale) &&
            expectedScale > 0 &&
            typeof win.webContents?.setZoomFactor === 'function'
          ) {
            win.webContents.setZoomFactor(expectedScale);
          }
          if (
            expectedBounds &&
            !menuExpanded &&
            (displays.length === 0 || rectIntersectsAnyDisplay(expectedBounds, displays))
          ) {
            const rect = {
              x: Math.round(expectedBounds.x),
              y: Math.round(expectedBounds.y),
              width: Math.round(expectedBounds.width),
              height: Math.round(expectedBounds.height),
            };
            markProgrammaticBounds?.(win, rect);
            win.setContentBounds(rect, false);
          }
        } catch {
          /* 软恢复失败时交由下方复检触发单窗重建 */
        }

        const afterSoft = readWindowSnapshot({
          win,
          expectedBounds,
          expectedSize,
          displays,
          expectedScale,
          menuExpanded,
        });
        if (afterSoft.ok) return { status: 'healed', reason: initial.reason };
      }

      const currentMs = now();
      const prevMs = lastRebuildAt.get(petId);
      if (Number.isFinite(prevMs) && currentMs - prevMs < cooldownMs) {
        return { status: 'cooldown-skipped', reason: initial.reason };
      }
      lastRebuildAt.set(petId, currentMs);
      onRebuild(petId, initial.reason);
      return { status: 'rebuilt', reason: initial.reason };
    },
    clearCooldown(petId) {
      if (petId === undefined) lastRebuildAt.clear();
      else lastRebuildAt.delete(petId);
    },
  };
}

module.exports = {
  WINDOW_HEALTH_CHECK_DELAY_MS,
  SIZE_TOLERANCE_PX,
  ZOOM_TOLERANCE,
  REBUILD_COOLDOWN_MS,
  inspectWindowHealth,
  createWindowHealthChecker,
};
