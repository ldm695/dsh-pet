/** 桌宠越过屏幕边界时的安全归位与回归路线规划。 */
import type { Rect } from './types.ts';
import { rectContainsRect, rectanglesIntersect } from './display-region.ts';

/** True when the rectangle crosses multiple displays or enters a gap between facing display edges. */
export const rectCrossesDisplayConnection = (areas: Rect[], rect: Rect): boolean => {
  const displays = areas.filter((area) => area.width > 0 && area.height > 0);
  if (displays.length < 2 || displays.some((area) => rectContainsRect(area, rect))) return false;

  const overlapping = displays.filter((area) => rectanglesIntersect(area, rect));
  if (overlapping.length > 1) return true;

  const crossesFacingGap = (gapStart: number, gapEnd: number, sharedStart: number, sharedEnd: number) =>
    gapEnd > gapStart &&
    rect.x < gapEnd &&
    rect.x + rect.width > gapStart &&
    rect.y < sharedEnd &&
    rect.y + rect.height > sharedStart;

  for (let i = 0; i < displays.length; i++) {
    for (let j = i + 1; j < displays.length; j++) {
      const a = displays[i];
      const b = displays[j];
      const sharedY0 = Math.max(a.y, b.y);
      const sharedY1 = Math.min(a.y + a.height, b.y + b.height);
      if (sharedY1 > sharedY0) {
        const left = a.x + a.width <= b.x ? a : b;
        const right = left === a ? b : a;
        if (crossesFacingGap(left.x + left.width, right.x, sharedY0, sharedY1)) return true;
      }

      const sharedX0 = Math.max(a.x, b.x);
      const sharedX1 = Math.min(a.x + a.width, b.x + b.width);
      if (sharedX1 > sharedX0) {
        const top = a.y + a.height <= b.y ? a : b;
        const bottom = top === a ? b : a;
        if (
          bottom.y > top.y + top.height &&
          rect.y < bottom.y &&
          rect.y + rect.height > top.y + top.height &&
          rect.x < sharedX1 &&
          rect.x + rect.width > sharedX0
        )
          return true;
      }
    }
  }
  return false;
};

export interface DisplayRelocation {
  rect: Rect;
  /** Which edges of the chosen display the current rectangle crosses. */
  edges: { left: boolean; right: boolean; top: boolean; bottom: boolean };
  /** Signed displacement from the current position to the valid destination. */
  dx: number;
  dy: number;
  /** Dominant correction axis; ties prefer horizontal movement. */
  axis: 'horizontal' | 'vertical';
}

export interface DisplayCorrection extends DisplayRelocation {
  reason: 'display-connection' | 'outer-edge';
}

export type DisplayReturnAxis = 'horizontal' | 'vertical';

/** Detect crossed display edges and return the nearest fully contained position, or null when
 * the rectangle already fits a display or no display can contain it. */
export const relocateRectToDisplay = (areas: Rect[], rect: Rect, fixedY?: number): DisplayRelocation | null => {
  const displays = areas.filter((area) => area.width > 0 && area.height > 0);
  if (displays.some((area) => rectContainsRect(area, rect))) return null;

  let best: DisplayRelocation | null = null;
  let bestDistance = Infinity;
  for (const area of displays) {
    if (area.width < rect.width || area.height < rect.height) continue;
    const y = fixedY ?? Math.max(area.y, Math.min(area.y + area.height - rect.height, rect.y));
    if (y < area.y || y + rect.height > area.y + area.height) continue;
    const x = Math.max(area.x, Math.min(area.x + area.width - rect.width, rect.x));
    const dx = x - rect.x;
    const dy = y - rect.y;
    const distance = dx ** 2 + dy ** 2;
    if (distance < bestDistance) {
      best = {
        rect: { ...rect, x, y },
        edges: {
          left: rect.x < area.x,
          right: rect.x + rect.width > area.x + area.width,
          top: rect.y < area.y,
          bottom: rect.y + rect.height > area.y + area.height,
        },
        dx,
        dy,
        axis: Math.abs(dy) > Math.abs(dx) ? 'vertical' : 'horizontal',
      };
      bestDistance = distance;
    }
  }
  return best;
};

/**
 * Correct positions based on the physical hitbox at both monitor connections and the outer edge.
 * Artwork may cross a connection. hitbox is relative to artwork.
 */
export const planDisplayCorrection = (
  areas: Rect[],
  artwork: Rect,
  hitbox: Rect,
  fixedY?: number,
): DisplayCorrection | null => {
  // Connections and the outside perimeter use the same physical-hitbox containment rule.
  const physical = {
    x: artwork.x + hitbox.x,
    y: artwork.y + hitbox.y,
    width: hitbox.width,
    height: hitbox.height,
  };
  const relocation = relocateRectToDisplay(areas, physical, fixedY === undefined ? undefined : fixedY + hitbox.y);
  if (!relocation) return null;
  return {
    ...relocation,
    rect: { ...artwork, x: artwork.x + relocation.dx, y: artwork.y + relocation.dy },
    reason: rectCrossesDisplayConnection(areas, physical) ? 'display-connection' : 'outer-edge',
  };
};

/** Sample random full-circle routes until one ends at a legal display position. */
export const sampleDisplayReturnRoute = (
  areas: Rect[],
  artwork: Rect,
  hitbox: Rect,
  distanceForAxis: (axis: DisplayReturnAxis) => number | null,
  random: () => number = Math.random,
  maxAttempts = 128,
): DisplayCorrection | null => {
  const current = planDisplayCorrection(areas, artwork, hitbox);
  if (!current) return null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const angle = random() * Math.PI * 2;
    const dxUnit = Math.cos(angle);
    const dyUnit = Math.sin(angle);
    const axis: DisplayReturnAxis = Math.abs(dyUnit) > Math.abs(dxUnit) ? 'vertical' : 'horizontal';
    const distance = distanceForAxis(axis);
    if (distance === null || !Number.isFinite(distance) || distance <= 0) continue;

    const dx = dxUnit * distance;
    const dy = dyUnit * distance;
    if (Math.hypot(dx, dy) < 0.5) continue;
    const target = { ...artwork, x: artwork.x + dx, y: artwork.y + dy };
    if (planDisplayCorrection(areas, target, hitbox)) continue;
    return {
      ...current,
      rect: target,
      dx,
      dy,
      axis,
    };
  }
  return null;
};
