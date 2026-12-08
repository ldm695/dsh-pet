/** 多宠移动目标使用的碰撞盒与间距查询。 */
import { bodyPixelBox, rectsOverlap } from './physics.ts';

/** 一个稳定落点及其碰撞盒尺寸。 */
export interface MoveTargetPoint {
  x: number;
  y: number;
  size: number;
  bottomPad?: number;
  /** 是否参与聚集模式（横向限制宠物为 false）。 */
  groupEligible?: boolean;
  /** 固定宠物只作为不可推动的障碍，不参与让位或自主移动协调。 */
  fixed?: boolean;
  artRect?: { x: number; y: number; width: number; height: number };
}

type MoveTargetOccupant = MoveTargetPoint & { petId: string; suspended: boolean };
type ProtectedMoveTargetOccupant = MoveTargetOccupant & { sleeping: boolean; working: boolean };

/** 按桌宠站立碰撞区计算物理盒，不包含透明画布余量。 */
export function moveTargetBodyBox(point: MoveTargetPoint) {
  return bodyPixelBox({
    x: point.x - point.size / 2,
    y: point.y - (point.size * 9) / 32,
    size: point.size,
    bottomPad: point.bottomPad ?? (point.size * 9 * (360 - 330)) / (16 * 360),
  });
}

/** 评估候选落点与其他占位的最小身体间距；重叠为负值，无其他占位返回 Infinity。 */
export function pointBodyClearance(
  point: MoveTargetPoint,
  targets: Iterable<MoveTargetOccupant>,
  excludePetId?: string,
): number {
  const own = moveTargetBodyBox(point);
  let nearest = Infinity;
  for (const other of targets) {
    if ((excludePetId && other.petId === excludePetId) || other.suspended) continue;
    const peer = moveTargetBodyBox(other);
    const gapX = Math.max(peer.left - own.right, own.left - peer.right, 0);
    const gapY = Math.max(peer.top - own.bottom, own.top - peer.bottom, 0);
    const distance =
      gapX > 0 || gapY > 0
        ? Math.hypot(gapX, gapY)
        : -Math.min(own.right - peer.left, peer.right - own.left, own.bottom - peer.top, peer.bottom - own.top);
    nearest = Math.min(nearest, distance);
  }
  return nearest;
}

/** 判断某落点身体碰撞盒是否与任意受保护障碍（睡眠或工作中宠物）重叠。 */
export function pointBodyOverlapsProtected(
  point: MoveTargetPoint,
  targets: readonly ProtectedMoveTargetOccupant[],
  excludePetId?: string,
): boolean {
  if (![point.x, point.y, point.size].every(Number.isFinite) || point.size <= 0) return false;
  const own = moveTargetBodyBox(point);
  for (const other of targets) {
    if ((excludePetId && other.petId === excludePetId) || !(other.sleeping || other.working) || other.suspended)
      continue;
    if (rectsOverlap(own, moveTargetBodyBox(other))) return true;
  }
  return false;
}
