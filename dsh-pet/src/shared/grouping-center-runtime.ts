/** 虚拟中心的显示器拓扑签名、运行快照校验与屏幕区域判定。 */
import type { GroupingCenterRuntimeSnapshot, GroupingCenterSurfaceState } from './types.ts';
import { pointInRect } from './display-region.ts';

/** 持久化中心即使仍有剩余时间，墙上时间超过一周也必须重建。 */
export const GROUP_CENTER_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * 桌面显示器拓扑签名：先把每块屏相对外接矩形归一化，再固定精度拼接。
 * 物理像素/页面 zoom 不同的消费端会得到同一签名，但分辨率、相对位置或尺寸变化会失效。
 */
export function groupingTopologySignature(
  bounds: readonly { x: number; y: number; width: number; height: number }[],
): string {
  if (bounds.length === 0) return 'empty';
  const minX = Math.min(...bounds.map((area) => area.x));
  const minY = Math.min(...bounds.map((area) => area.y));
  const maxX = Math.max(...bounds.map((area) => area.x + area.width));
  const maxY = Math.max(...bounds.map((area) => area.y + area.height));
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const round = (value: number): number => Math.round(value * 10_000) / 10_000;
  return bounds
    .map((area) =>
      [
        round((area.x - minX) / width),
        round((area.y - minY) / height),
        round(area.width / width),
        round(area.height / height),
      ].join(','),
    )
    .sort()
    .join(';');
}

const isFiniteNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function validRuntimeSurface(value: unknown): value is GroupingCenterSurfaceState {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  const center = item.center;
  const centerObject = center && typeof center === 'object' ? (center as Record<string, unknown>) : null;
  const centerValid =
    center === null ||
    (centerObject !== null &&
      isFiniteNum(centerObject.x) &&
      centerObject.x >= 0 &&
      centerObject.x <= 1 &&
      isFiniteNum(centerObject.y) &&
      centerObject.y >= 0 &&
      centerObject.y <= 1);
  const anchor = item.anchorCenter;
  const anchorObject = anchor && typeof anchor === 'object' ? (anchor as Record<string, unknown>) : null;
  const anchorValid =
    anchor === undefined ||
    anchor === null ||
    (anchorObject !== null &&
      isFiniteNum(anchorObject.x) &&
      anchorObject.x >= 0 &&
      anchorObject.x <= 1 &&
      isFiniteNum(anchorObject.y) &&
      anchorObject.y >= 0 &&
      anchorObject.y <= 1);
  return (
    centerValid &&
    isFiniteNum(item.centerCreatedAt) &&
    isFiniteNum(item.remainingMs) &&
    isFiniteNum(item.intervalSec) &&
    (item.topology === null || typeof item.topology === 'string') &&
    anchorValid &&
    (item.anchorTopology === undefined || item.anchorTopology === null || typeof item.anchorTopology === 'string') &&
    isFiniteNum(item.generation) &&
    isFiniteNum(item.generationAt) &&
    isFiniteNum(item.updatedAt)
  );
}

/** 校验 GET /grouping-center 或 sections.grouping 的数据形状。 */
export function readGroupingCenterRuntime(value: unknown): GroupingCenterRuntimeSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  return validRuntimeSurface(item.desktop) && validRuntimeSurface(item.web)
    ? { desktop: item.desktop, web: item.web }
    : null;
}

/** 判断中心点是否在允许区域内；没有屏幕限制时视为有效。 */
export function groupCenterWithinArea(
  point: { x: number; y: number },
  area?: { x: number; y: number; width: number; height: number } | null,
): boolean {
  if (!area) return true;
  return pointInRect(area, point.x, point.y);
}
