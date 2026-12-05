/**
 * 多宠物预期落点协调。只处理稳定位置与移动终点，不观察逐帧路径。
 * 后到的落点请求取得更高优先级；占着重叠落点的较早宠物在下次自主移动机会让位。
 * 睡眠或工作中（非终态）的宠物作为受保护障碍保持不动，重叠的空闲宠物优先让开。
 */
import { bodyPixelBox, rectsOverlap } from './physics.ts';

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

export interface MoveTargetEntry extends MoveTargetPoint {
  petId: string;
  priority: number;
  yielding: boolean;
  sleeping: boolean;
  working: boolean;
  needsMoveImmediately: boolean;
  moveId: string | null;
  moveKind: 'claim' | 'yield' | 'sleep-escape';
  suspended: boolean;
  needsMove: boolean;
  blockers: string[];
}

type InternalMoveTarget = Omit<MoveTargetEntry, 'needsMove' | 'blockers'>;

function targetBodyBox(point: MoveTargetPoint) {
  return bodyPixelBox({
    x: point.x - point.size / 2,
    y: point.y - (point.size * 9) / 32,
    size: point.size,
    bottomPad: point.bottomPad ?? (point.size * 9 * (360 - 330)) / (16 * 360),
  });
}

function isProtectedObstacle(target: Pick<InternalMoveTarget, 'sleeping' | 'working' | 'suspended'>): boolean {
  return !target.suspended && (target.sleeping || target.working);
}

/** 评估候选落点与其他占位的最小身体间距；重叠为负值，无其他占位返回 Infinity。 */
export function pointBodyClearance(
  point: MoveTargetPoint,
  targets: Iterable<Pick<InternalMoveTarget, 'petId' | 'x' | 'y' | 'size' | 'bottomPad' | 'suspended'>>,
  excludePetId?: string,
): number {
  const own = targetBodyBox(point);
  let nearest = Infinity;
  for (const other of targets) {
    if ((excludePetId && other.petId === excludePetId) || other.suspended) continue;
    const peer = targetBodyBox(other);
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
  targets: readonly Pick<
    InternalMoveTarget,
    'petId' | 'x' | 'y' | 'size' | 'bottomPad' | 'sleeping' | 'working' | 'suspended'
  >[],
  excludePetId?: string,
): boolean {
  if (![point.x, point.y, point.size].every(Number.isFinite) || point.size <= 0) return false;
  const own = targetBodyBox(point);
  for (const other of targets) {
    if ((excludePetId && other.petId === excludePetId) || !isProtectedObstacle(other)) continue;
    if (rectsOverlap(own, targetBodyBox(other))) return true;
  }
  return false;
}

export class MoveTargets {
  declare private readonly targets: Map<string, InternalMoveTarget>;
  declare private sequence: number;

  constructor() {
    this.targets = new Map();
    this.sequence = 0;
  }

  private valid(point: MoveTargetPoint): boolean {
    return [point.x, point.y, point.size].every(Number.isFinite) && point.size > 0;
  }

  private overlaps(a: MoveTargetPoint, b: MoveTargetPoint): boolean {
    return rectsOverlap(targetBodyBox(a), targetBodyBox(b));
  }

  /** 初次登记、手动落位或停止状态的位置更新。 */
  update(petId: string, point: MoveTargetPoint, claim = true): boolean {
    if (!petId || !this.valid(point)) return false;
    const previous = this.targets.get(petId);
    // 睡眠或工作宠物不应拥有活动路线；若手动拖拽结束时仍残留 moveId，允许这次落位接管，
    // 否则新位置会直接丢失，其他宠物也收不到让位广播。
    if (previous?.moveId && !previous.sleeping && !previous.working) return false;
    if (!claim && previous?.suspended) return false;
    const samePosition = Boolean(
      previous && previous.x === point.x && previous.y === point.y && previous.size === point.size,
    );
    if (!claim && samePosition) return false;
    const isNewClaim = !previous || (claim && !samePosition);
    const next: InternalMoveTarget = {
      ...previous,
      ...point,
      petId,
      priority: isNewClaim ? ++this.sequence : previous.priority,
      yielding: isNewClaim ? false : previous.yielding,
      sleeping: previous?.sleeping ?? false,
      working: previous?.working ?? false,
      needsMoveImmediately: isNewClaim ? false : (previous?.needsMoveImmediately ?? false),
      moveId: null,
      moveKind: isNewClaim ? ('claim' as const) : previous.moveKind,
      suspended: false,
      groupEligible: point.groupEligible ?? previous?.groupEligible ?? true,
      fixed: point.fixed ?? previous?.fixed ?? false,
    };
    this.targets.set(petId, next);
    // 睡眠/工作宠不主动让位，每次手动落位都必须重新声明为障碍。
    if (isNewClaim || (claim && (next.sleeping || next.working))) this.applyClaim(next);
    this.refresh();
    return true;
  }

  begin(petId: string, moveId: string, point: MoveTargetPoint, yielding = false, sleepEscape = false): boolean {
    if (!petId || !moveId || !this.valid(point)) return false;
    const previous = this.targets.get(petId);
    const next: InternalMoveTarget = {
      ...previous,
      ...point,
      petId,
      priority: yielding && previous ? previous.priority : ++this.sequence,
      yielding: yielding ? previous?.yielding !== false : false,
      sleeping: previous?.sleeping ?? false,
      working: previous?.working ?? false,
      needsMoveImmediately: sleepEscape || !yielding ? false : (previous?.needsMoveImmediately ?? false),
      moveId,
      moveKind: sleepEscape ? ('sleep-escape' as const) : yielding ? ('yield' as const) : ('claim' as const),
      suspended: false,
      groupEligible: point.groupEligible ?? previous?.groupEligible ?? true,
      fixed: point.fixed ?? previous?.fixed ?? false,
    };
    this.targets.set(petId, next);
    if (!sleepEscape) this.markProtectedClaims(next);
    if (!yielding) this.applyClaim(next);
    this.refresh();
    return true;
  }

  end(petId: string, moveId: string, actual: MoveTargetPoint): boolean {
    const previous = this.targets.get(petId);
    if (!previous || !moveId || previous.moveId !== moveId || !this.valid(actual)) return false;
    const next: InternalMoveTarget = { ...previous, ...actual, moveId: null, suspended: false };
    this.targets.set(petId, next);
    if (next.moveKind === 'yield' || next.moveKind === 'sleep-escape') {
      next.yielding = [...this.targets.values()].some(
        (other) => other.petId !== petId && !other.suspended && this.overlaps(next, other),
      );
      next.needsMoveImmediately = false;
      if (next.moveKind === 'yield') this.markProtectedClaims(next);
      next.moveKind = 'claim';
    } else this.applyClaim(next);
    this.refresh();
    return true;
  }

  /** Settled direct position change (drag release / explicit placement) gets a fresh claim. */
  place(petId: string, point: MoveTargetPoint): boolean {
    return this.update(petId, point, true);
  }

  suspend(petId: string): void {
    const target = this.targets.get(petId);
    if (target) target.suspended = true;
    this.refresh();
  }

  private activateProtectedObstacle(target: InternalMoveTarget): void {
    target.yielding = false;
    target.needsMoveImmediately = false;
    for (const other of this.targets.values()) {
      if (other.petId === target.petId || other.suspended || other.fixed || !this.overlaps(target, other)) continue;
      if (other.sleeping || other.working) continue;
      other.yielding = true;
      other.needsMoveImmediately = true;
    }
  }

  /** Sleepers keep their position but cannot be selected as the pet that yields. */
  setSleeping(petId: string, sleeping: boolean): boolean {
    const target = this.targets.get(petId);
    if (!target || target.sleeping === sleeping) return false;
    target.sleeping = sleeping;
    if (sleeping) this.activateProtectedObstacle(target);
    else this.applyClaim(target);
    this.refresh();
    return true;
  }

  /** Working pets keep their position and busy bubble, pushing overlapping idle peers aside immediately. */
  setWorking(petId: string, working: boolean): boolean {
    const target = this.targets.get(petId);
    if (!target || target.working === working) return false;
    target.working = working;
    if (working) this.activateProtectedObstacle(target);
    else if (!target.sleeping) this.applyClaim(target);
    this.refresh();
    return true;
  }

  remove(petId: string): void {
    this.targets.delete(petId);
    this.refresh();
  }

  snapshot(): MoveTargetEntry[] {
    this.refresh();
    const entries = [...this.targets.values()];
    return entries.map((target) => {
      const overlaps = entries.filter(
        (other) =>
          other.petId !== target.petId && !other.suspended && !target.suspended && this.overlaps(target, other),
      );
      const locked = target.fixed || target.suspended || target.sleeping || target.working;
      return {
        ...target,
        needsMove: !locked && (target.yielding || target.needsMoveImmediately),
        needsMoveImmediately: !locked && target.needsMoveImmediately,
        blockers: overlaps
          .filter((other) => target.yielding || other.priority > target.priority)
          .map((other) => other.petId),
      };
    });
  }

  /** 评估候选落点与其他占位的最小身体间距；重叠为负值。 */
  clearance(point: MoveTargetPoint, excludePetId: string): number {
    return pointBodyClearance(point, this.targets.values(), excludePetId);
  }

  private applyClaim(claimant: InternalMoveTarget): void {
    if (claimant.suspended) return;
    if (claimant.sleeping || claimant.working) {
      // 睡眠或工作宠物自己保持不动；被手动拖放到空闲宠物身上时只置普通让位标记，不抢占动作。
      for (const other of this.targets.values()) {
        if (
          other.petId === claimant.petId ||
          other.suspended ||
          other.sleeping ||
          other.working ||
          other.fixed ||
          !this.overlaps(claimant, other)
        ) {
          continue;
        }
        other.yielding = true;
      }
      return;
    }
    this.markProtectedClaims(claimant);
    for (const other of this.targets.values()) {
      if (other.petId === claimant.petId || other.suspended || !this.overlaps(claimant, other)) continue;
      if (claimant.fixed) {
        if (!other.sleeping && !other.working) other.yielding = true;
        continue;
      }
      if (other.fixed) {
        claimant.yielding = true;
        continue;
      }
      if (other.sleeping || other.working) continue;
      if (other.priority < claimant.priority) other.yielding = true;
      else if (other.priority > claimant.priority) claimant.yielding = true;
    }
  }

  private markProtectedClaims(claimant: InternalMoveTarget): void {
    if (claimant.suspended || claimant.sleeping || claimant.working || claimant.fixed) return;
    for (const other of this.targets.values()) {
      if (other.petId !== claimant.petId && isProtectedObstacle(other) && this.overlaps(claimant, other)) {
        claimant.yielding = true;
        claimant.needsMoveImmediately = true;
      }
    }
  }

  private refresh(): void {
    const entries = [...this.targets.values()];
    for (const target of entries) {
      if (target.fixed || target.sleeping || target.working) {
        target.yielding = false;
        target.needsMoveImmediately = false;
        continue;
      }
      if (target.suspended || !target.yielding) continue;
      const stillOverlaps = entries.some(
        (other) => other.petId !== target.petId && !other.suspended && this.overlaps(target, other),
      );
      if (!stillOverlaps) {
        target.yielding = false;
        target.needsMoveImmediately = false;
        if (!target.moveId && target.moveKind === 'yield') target.moveKind = 'claim';
      }
    }
    for (const target of entries) {
      if (!target.needsMoveImmediately) continue;
      const stillOverlapsProtected = entries.some(
        (other) => other.petId !== target.petId && isProtectedObstacle(other) && this.overlaps(target, other),
      );
      if (!stillOverlapsProtected) target.needsMoveImmediately = false;
    }
  }
}
