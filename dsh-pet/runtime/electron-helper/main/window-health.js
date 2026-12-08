'use strict';
/**
 * 拓扑稳定后的单窗健康采集、恢复和重建冷却控制。
 * @module dsh-pet/runtime/electron-helper/main/window-health
 */

const { rectIntersectsAnyDisplay } = require('./display-geometry.js');
const { inspectWindowHealth } = require('./window-health-evaluation.js');

const WINDOW_HEALTH_CHECK_DELAY_MS = 450;
const REBUILD_COOLDOWN_MS = 5000;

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
  REBUILD_COOLDOWN_MS,
  createWindowHealthChecker,
};
