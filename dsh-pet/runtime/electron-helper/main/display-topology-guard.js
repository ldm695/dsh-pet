'use strict';
/**
 * 屏幕拓扑变化防抖与过渡期状态守卫。
 * @module dsh-pet/runtime/electron-helper/main/display-topology-guard
 */

const DISPLAY_SYNC_DEBOUNCE_MS = 1000;
/** 拓扑结算后抑制外部移窗同步的冷却时长（ms）：覆盖 relayout、贴边微调、健康检查及 Windows 尾随 WM_MOVE。 */
const TOPOLOGY_SETTLE_SUPPRESS_MS = 500;
const { geometrySignature, rectIntersectsAnyDisplay } = require('./display-geometry.js');

function createTopologyGuard({
  initialGeo = null,
  settleSuppressMs = TOPOLOGY_SETTLE_SUPPRESS_MS,
  now = () => Date.now(),
} = {}) {
  let pending = false;
  let lastSignature = initialGeo ? geometrySignature(initialGeo) : null;
  let suppressExternalMoveUntil = 0;
  const deferredBounds = new Map();

  return {
    beginTransition() {
      const wasPending = pending;
      pending = true;
      suppressExternalMoveUntil = 0;
      return !wasPending;
    },
    isPending() {
      return pending;
    },
    isExternalMoveSuppressed() {
      return pending || now() < suppressExternalMoveUntil;
    },
    deferBounds(winId, rect) {
      if (rect) deferredBounds.set(winId, { ...rect });
    },
    takeDeferredBounds() {
      const entries = [...deferredBounds.entries()];
      deferredBounds.clear();
      return entries;
    },
    settle(nextGeo) {
      pending = false;
      suppressExternalMoveUntil = settleSuppressMs > 0 ? now() + settleSuppressMs : 0;
      const nextSig = geometrySignature(nextGeo);
      const changed = lastSignature === null || nextSig !== lastSignature;
      if (changed) {
        lastSignature = nextSig;
        deferredBounds.clear();
      }
      return changed;
    },
    canApplyBounds(rect, displays) {
      if (pending) return false;
      return rectIntersectsAnyDisplay(rect, displays);
    },
    getLastSignature() {
      return lastSignature;
    },
  };
}

module.exports = {
  DISPLAY_SYNC_DEBOUNCE_MS,
  TOPOLOGY_SETTLE_SUPPRESS_MS,
  createTopologyGuard,
};
