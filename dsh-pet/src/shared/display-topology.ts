/** 显示器拓扑变化后的宠物位置重定位与原屏锚点恢复。 */
import { clampPointToRegion, resolveRect } from './display-region.ts';
import type { Rect } from './types.ts';

const translateCenterBetweenViews = (
  center: { x: number; y: number },
  fromView: { x: number; y: number },
  toView: { x: number; y: number },
): { x: number; y: number } => ({
  x: center.x + fromView.x - toView.x,
  y: center.y + fromView.y - toView.y,
});

/**
 * 显示器拓扑变化后重定位宠物中心：世界坐标守恒，只有点不落在任何屏上才夹到最近屏。
 * 参数与返回值都是新视口的相对坐标；视口原点随拓扑平移，直接拿旧坐标去夹会让宠物每次开合都漂一次。
 */
export const rebaseCenter = (
  center: { x: number; y: number },
  fromView: { x: number; y: number },
  toView: { x: number; y: number },
  areas: Rect[],
): { x: number; y: number } => {
  const translated = translateCenterBetweenViews(center, fromView, toView);
  return clampPointToRegion(areas, translated.x, translated.y);
};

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

  const translated = translateCenterBetweenViews(centerOld, fromView, toView);
  let center = clampPointToRegion(areas, translated.x, translated.y);
  const evicted = Math.hypot(center.x - translated.x, center.y - translated.y) > evictionTolerancePx;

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
