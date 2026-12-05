/**
 * 多显示器几何：把「桌面」建模为工作区矩形的并集，而不是它们的外接矩形。
 * 摆放不规则时会留下大片不属于任何屏的空洞（实测右倒 T 型双屏近四分之一面积），
 * 以外接矩形为边界会把宠物放进用户看不见的地方。
 * 坐标系由调用方决定，本文件不假定原点在 0；浏览器半侧 overlay 只有一块屏，退化为单矩形。
 * @module dsh-pet/src/shared/displays
 */
import type { Rect } from './types.ts';

/** 矩形右缘（不含）。 */
export const rectRight = (r: Rect): number => r.x + r.width;
/** 矩形下缘（不含）。 */
export const rectBottom = (r: Rect): number => r.y + r.height;

/** 外接矩形：视口原点与比例换算仍取它，但边界判定一律走并集；空列表返回 0×0。 */
export const boundingRect = (rects: Rect[]): Rect => {
  if (rects.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, rectRight(r));
    y1 = Math.max(y1, rectBottom(r));
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
};

/** 点是否落在矩形内（右/下缘不含）：相邻两屏缝隙为 0 时，点归左/上那块。 */
export const pointInRect = (r: Rect, x: number, y: number): boolean =>
  x >= r.x && x < rectRight(r) && y >= r.y && y < rectBottom(r);

/** 点被哪块屏覆盖；无则 null。重叠时取列表中第一块（与 Chromium「先发现者优先」一致）。 */
export const rectAtPoint = (rects: Rect[], x: number, y: number): Rect | null => {
  for (const r of rects) if (pointInRect(r, x, y)) return r;
  return null;
};

/** 同 rectAtPoint，返回下标（−1 = 无覆盖）；抛掷要用下标记住当前所在屏。 */
export const indexAtPoint = (rects: Rect[], x: number, y: number): number => {
  for (let i = 0; i < rects.length; i++) if (pointInRect(rects[i], x, y)) return i;
  return -1;
};

/** 点到矩形的最短距离平方（点在矩形内为 0）。 */
export const distToRectSq = (r: Rect, x: number, y: number): number => {
  const dx = Math.max(r.x - x, 0, x - rectRight(r));
  const dy = Math.max(r.y - y, 0, y - rectBottom(r));
  return dx * dx + dy * dy;
};

/** 离点最近的屏下标；空列表返回 −1。用于宠物落在空洞或屏幕被拔掉后归位。 */
export const nearestIndex = (rects: Rect[], x: number, y: number): number => {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < rects.length; i++) {
    const d = distToRectSq(rects[i], x, y);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
};

/** 点所在屏；不在任何屏上时取最近的那块（列表为空才返回 null）。 */
export const resolveRect = (rects: Rect[], x: number, y: number): Rect | null => {
  const hit = rectAtPoint(rects, x, y);
  if (hit) return hit;
  const i = nearestIndex(rects, x, y);
  return i < 0 ? null : rects[i];
};

/** 把点夹进指定矩形（右/下缘留 1px，保证结果仍满足 pointInRect）。 */
export const clampPointInRect = (r: Rect, x: number, y: number): { x: number; y: number } => ({
  x: Math.min(Math.max(x, r.x), rectRight(r) - 1),
  y: Math.min(Math.max(y, r.y), rectBottom(r) - 1),
});

/** 把点夹进并集：已在并集内原样返回，否则夹进最近的那块屏。用于显示器拔插后把落在空洞里的宠物拉回可见区。 */
export const clampPointToRegion = (rects: Rect[], x: number, y: number): { x: number; y: number } => {
  if (rectAtPoint(rects, x, y)) return { x, y };
  const i = nearestIndex(rects, x, y);
  return i < 0 ? { x, y } : clampPointInRect(rects[i], x, y);
};

/** True when the rectangle crosses multiple displays or enters a gap between facing display edges. */
export const rectCrossesDisplayConnection = (areas: Rect[], rect: Rect): boolean => {
  const displays = areas.filter((area) => area.width > 0 && area.height > 0);
  if (
    displays.length < 2 ||
    displays.some(
      (area) =>
        rect.x >= area.x &&
        rect.y >= area.y &&
        rect.x + rect.width <= area.x + area.width &&
        rect.y + rect.height <= area.y + area.height,
    )
  )
    return false;

  const overlaps = (a: Rect, b: Rect) =>
    a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
  const overlapping = displays.filter((area) => overlaps(area, rect));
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
  if (
    displays.some(
      (area) =>
        rect.x >= area.x &&
        rect.y >= area.y &&
        rect.x + rect.width <= area.x + area.width &&
        rect.y + rect.height <= area.y + area.height,
    )
  )
    return null;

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

/**
 * 显示器拓扑变化后重定位宠物中心：世界坐标守恒，只有点不落在任何屏上才夹到最近屏。
 * 参数与返回值都是新视口的相对坐标；视口原点随拓扑平移，直接拿旧坐标去夹会让宠物每次开合都漂一次。
 */
export const rebaseCenter = (
  center: { x: number; y: number },
  fromView: { x: number; y: number },
  toView: { x: number; y: number },
  areas: Rect[],
): { x: number; y: number } =>
  clampPointToRegion(areas, center.x + fromView.x - toView.x, center.y + fromView.y - toView.y);

export interface TopologyAnchor {
  topology: string;
  worldCenter: { x: number; y: number };
}

export interface TopologyRelayoutInput {
  centerOld: { x: number; y: number };
  fromView: { x: number; y: number };
  toView: { x: number; y: number };
  areas: Rect[];
  prevTopology: string | null;
  nextTopology: string | null;
  anchor: TopologyAnchor | null;
  /** 固定宠物被迫迁入剩余屏时，按半身尺寸内缩以免半截挂在屏幕外沿。 */
  insetHalfW?: number;
  insetHalfH?: number;
  evictionTolerancePx?: number;
}

export interface TopologyRelayoutResult {
  center: { x: number; y: number };
  evicted: boolean;
  restored: boolean;
  nextAnchor: TopologyAnchor | null;
}

/**
 * 拓扑变化时的中心重定位与原屏记忆：
 * - 恢复到此前被迁出前的拓扑签名时，优先还原到原世界坐标；
 * - 否则按世界坐标守恒计算新位置，仅当原屏消失被迫夹回剩余屏时记下原屏锚点；
 * - 若传入 insetHalfW/insetHalfH（固定宠物），被迫迁出后向目标屏内缩半身尺寸。
 */
export const resolveTopologyRelayout = ({
  centerOld,
  fromView,
  toView,
  areas,
  prevTopology,
  nextTopology,
  anchor,
  insetHalfW = 0,
  insetHalfH = 0,
  evictionTolerancePx = 2,
}: TopologyRelayoutInput): TopologyRelayoutResult => {
  if (anchor && nextTopology && anchor.topology === nextTopology) {
    const restored = clampPointToRegion(areas, anchor.worldCenter.x - toView.x, anchor.worldCenter.y - toView.y);
    return { center: restored, evicted: false, restored: true, nextAnchor: null };
  }

  const unclampedX = centerOld.x + fromView.x - toView.x;
  const unclampedY = centerOld.y + fromView.y - toView.y;
  let center = clampPointToRegion(areas, unclampedX, unclampedY);
  const evicted = Math.hypot(center.x - unclampedX, center.y - unclampedY) > evictionTolerancePx;

  if (evicted && (insetHalfW > 0 || insetHalfH > 0)) {
    const target = resolveRect(areas, center.x, center.y);
    if (target) {
      const padX = Math.min(Math.max(0, insetHalfW), target.width / 2);
      const padY = Math.min(Math.max(0, insetHalfH), target.height / 2);
      center = {
        x: Math.min(target.x + target.width - padX, Math.max(target.x + padX, center.x)),
        y: Math.min(target.y + target.height - padY, Math.max(target.y + padY, center.y)),
      };
    }
  }

  const nextAnchor = anchor
    ? anchor
    : evicted && prevTopology
      ? { topology: prevTopology, worldCenter: { x: centerOld.x + fromView.x, y: centerOld.y + fromView.y } }
      : null;

  return { center, evicted, restored: false, nextAnchor };
};

/** 并集面积（各屏不重叠时等于面积和；重叠会重复计，仅作诊断）。 */
export const regionArea = (rects: Rect[]): number => rects.reduce((s, r) => s + r.width * r.height, 0);

/** 外接矩形中不属于任何屏的面积占比 0~1（诊断用；矩形不重叠时精确）。 */
export const regionHoleRatio = (rects: Rect[]): number => {
  const hull = boundingRect(rects);
  const hullArea = hull.width * hull.height;
  if (hullArea <= 0) return 0;
  return Math.max(0, 1 - regionArea(rects) / hullArea);
};

/** 整体平移一组矩形（屏幕坐标 → 视口相对坐标：减去视口原点）。 */
export const translateRects = (rects: Rect[], dx: number, dy: number): Rect[] =>
  rects.map((r) => ({ x: r.x + dx, y: r.y + dy, width: r.width, height: r.height }));
