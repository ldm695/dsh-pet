'use strict';

const DEFAULT_VISUAL_KIND_HOLD_MS = 64;

function normalizedRect(value) {
  const x = Number(value?.x);
  const y = Number(value?.y);
  const width = Number(value?.width);
  const height = Number(value?.height);
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

function normalizeAreas(areas) {
  if (!Array.isArray(areas)) return [];
  return areas.map(normalizedRect).filter(Boolean);
}

function clipRectsToBounds(bounds, areas) {
  const { x, y, width, height } = bounds;
  const local = [];
  for (const area of areas) {
    const left = Math.max(x, area.x);
    const top = Math.max(y, area.y);
    const right = Math.min(x + width, area.x + area.width);
    const bottom = Math.min(y + height, area.y + area.height);
    if (right <= left || bottom <= top) continue;
    const rx = Math.max(0, Math.floor(left - x));
    const ry = Math.max(0, Math.floor(top - y));
    const rRight = Math.min(width, Math.ceil(right - x));
    const rBottom = Math.min(height, Math.ceil(bottom - y));
    if (rRight > rx && rBottom > ry) {
      local.push({ x: rx, y: ry, width: rRight - rx, height: rBottom - ry });
    }
  }
  return local;
}

function computeDisplayCoverage(bounds, occludedAreas, displayAreas = null) {
  const rect = normalizedRect(bounds);
  if (!rect) return null;
  const x = rect.x;
  const y = rect.y;
  const width = Math.max(0, Math.round(rect.width));
  const height = Math.max(0, Math.round(rect.height));
  if (width <= 0 || height <= 0) return null;

  const fullWindow = [{ x: 0, y: 0, width, height }];
  // 独立窗口四周带 50% 透明留白，靠近屏幕边缘时会探出物理显示器外。
  // 传入活动显示器列表时，先与屏幕并集求交，避免屏外透明死区把完全遮挡误判成 partial。
  const normalizedDisplays = normalizeAreas(displayAreas);
  const onScreen = normalizedDisplays.length > 0 ? clipRectsToBounds({ x, y, width, height }, normalizedDisplays) : [];
  let visible = onScreen.length > 0 ? onScreen : fullWindow;
  const blockedRegions = [];
  for (const area of normalizeAreas(occludedAreas)) {
    const left = Math.max(x, area.x);
    const top = Math.max(y, area.y);
    const right = Math.min(x + width, area.x + area.width);
    const bottom = Math.min(y + height, area.y + area.height);
    if (right <= left || bottom <= top) continue;
    // Round outward so antialiased edges cannot leak onto an occupied display.
    const cut = {
      x: Math.max(0, Math.floor(left - x)),
      y: Math.max(0, Math.floor(top - y)),
      right: Math.min(width, Math.ceil(right - x)),
      bottom: Math.min(height, Math.ceil(bottom - y)),
    };
    blockedRegions.push({ x: cut.x, y: cut.y, width: cut.right - cut.x, height: cut.bottom - cut.y });
    const next = [];
    for (const region of visible) {
      const overlap = {
        x: Math.max(region.x, cut.x),
        y: Math.max(region.y, cut.y),
        right: Math.min(region.x + region.width, cut.right),
        bottom: Math.min(region.y + region.height, cut.bottom),
      };
      if (overlap.right <= overlap.x || overlap.bottom <= overlap.y) {
        next.push(region);
        continue;
      }
      if (overlap.y > region.y) {
        next.push({ x: region.x, y: region.y, width: region.width, height: overlap.y - region.y });
      }
      if (overlap.bottom < region.y + region.height) {
        next.push({
          x: region.x,
          y: overlap.bottom,
          width: region.width,
          height: region.y + region.height - overlap.bottom,
        });
      }
      if (overlap.x > region.x) {
        next.push({ x: region.x, y: overlap.y, width: overlap.x - region.x, height: overlap.bottom - overlap.y });
      }
      if (overlap.right < region.x + region.width) {
        next.push({
          x: overlap.right,
          y: overlap.y,
          width: region.x + region.width - overlap.right,
          height: overlap.bottom - overlap.y,
        });
      }
    }
    visible = next;
    if (visible.length === 0) break;
  }

  const kind = visible.length === 0 ? 'covered' : blockedRegions.length > 0 ? 'partial' : 'clear';
  return {
    bounds: { x, y, width, height },
    kind,
    visibleShape: kind === 'clear' ? fullWindow : visible,
    blockedRegions,
  };
}

/** Require a new coverage kind to remain stable briefly so seam-crossing motion cannot retarget fades every frame. */
class DisplayCoverageTracker {
  constructor(holdMs = DEFAULT_VISUAL_KIND_HOLD_MS) {
    if (!Number.isFinite(holdMs) || holdMs < 0) throw new TypeError('holdMs must be a non-negative number');
    this.holdMs = holdMs;
    this.reset();
  }

  reset() {
    this.committed = null;
    this.pending = null;
    this.pendingSince = 0;
  }

  update(kind, now = Date.now()) {
    if (!['clear', 'partial', 'covered'].includes(kind)) throw new TypeError('invalid display coverage kind');
    if (this.committed === null) {
      this.committed = kind;
      return kind;
    }
    if (kind === this.committed) {
      this.pending = null;
      this.pendingSince = 0;
      return this.committed;
    }
    if (kind !== this.pending) {
      this.pending = kind;
      this.pendingSince = now;
      return this.committed;
    }
    if (now - this.pendingSince >= this.holdMs) {
      this.committed = kind;
      this.pending = null;
      this.pendingSince = 0;
    }
    return this.committed;
  }
}

module.exports = {
  DEFAULT_VISUAL_KIND_HOLD_MS,
  DisplayCoverageTracker,
  computeDisplayCoverage,
  normalizeAreas,
};
