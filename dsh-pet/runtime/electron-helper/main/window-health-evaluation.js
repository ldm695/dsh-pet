'use strict';

const { rectIntersectsAnyDisplay } = require('./display-geometry.js');

const SIZE_TOLERANCE_PX = 12;
const ZOOM_TOLERANCE = 0.02;

/** 根据窗口快照判定异常类型及是否适合原地恢复。 */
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

module.exports = { SIZE_TOLERANCE_PX, ZOOM_TOLERANCE, inspectWindowHealth };
