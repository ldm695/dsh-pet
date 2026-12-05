/**
 * 自主走位：视频就绪后按播放时间把宠物从起点平移到目标比例，途中直接写根节点位置。
 * 不负责选哪段走路动作（planMoveAction 已决定），也不负责位置跟随的弹簧与拖拽——那是另外两条驱动。
 * 依赖注入的取值函数与当帧度量；rAF 句柄与待走动作由本模块持有，stop 之后同一实例可重新规划。
 * 不变量：同一时刻最多一条走位在跑；停走必须取消在跑的帧并作废已排队的动作。
 * @module dsh-pet/src/client/pet/motion/walk
 */
import { planMoveAction, type PendingMove } from './move-action.ts';
import type { BoxPoint } from './geometry.ts';
import type { GroupingCenterSurfaceState, MovesConfig } from '../../../shared/types.ts';
import { pointBodyOverlapsProtected, type MoveTargets } from '../../../shared/move-targets.ts';
import {
  DEFAULT_GROUP_CENTER_INTERVAL_SEC,
  chooseBalancedGroupCandidate,
  groupingHeadings,
  resolveGroupCenter,
  type GroupCandidate,
} from '../../../shared/pet-grouping.ts';

/** 走位需要的当帧几何（px）。 */
export interface WalkMetrics {
  /** 宠物宽度。 */
  size: number;
  /** 盒半宽。 */
  halfW: number;
  /** 盒半高。 */
  halfH: number;
  /** 身体相对视频盒左右各留的透明边。 */
  sideAllow: number;
}

/** 走位驱动的依赖：全部用取值函数，避免捕获渲染期的快照。 */
export interface WalkDeps {
  /** 宠物根节点；`null` 表示还没挂载。 */
  root(): HTMLDivElement | null;
  /** 当前宠物中心的视口坐标。 */
  center(): { x: number; y: number };
  /** 当帧几何。 */
  metrics(): WalkMetrics;
  /** 该宠物的走位池。 */
  moves(): MovesConfig;
  /** 拖拽漂浮素材池；仅自主程序触发时用作垂直移动动画。 */
  dragAnimations?(): readonly string[];
  /** 该宠物是否只允许横向直线移动。 */
  horizontalOnly?(): boolean;
  /** 固定宠物不得进入 Fork 新增的聚集或让位移动。 */
  fixedEnabled?(): boolean;
  /** 是否启用群体聚集偏置。 */
  groupingEnabled?(): boolean;
  /** 虚拟中心更新间隔（秒）。 */
  groupingCenterIntervalSec?(): number | undefined;
  /** 使用持久化固定聚焦点。 */
  groupingFixedCenterEnabled?(): boolean;
  groupingFixedCenter?(): { x: number; y: number } | undefined;
  /** 当前显示端的持久化中心与活动倒计时。 */
  groupingRuntime?(): GroupingCenterSurfaceState | undefined;
  /** 中心为空或拓扑失配时，用 generationAt 选出的自动中心回报宿主。 */
  reportGroupingCenter?(center: { x: number; y: number }, topology: string, generation: number): void;
  /** 当前素材画面矩形在目标中心下的位置。 */
  artworkRect?(center: { x: number; y: number }): { x: number; y: number; width: number; height: number } | undefined;
  /** 当前朝向，决定走位方向。 */
  facing(): 'left' | 'right';
  /** 当前纵轴方向。 */
  facingY?(): 'up' | 'down';
  /** 当前视口尺寸。 */
  viewport(): { width: number; height: number };
  /** 抛掷是否在飞：飞行中不发起新的走位。 */
  isFlying(): boolean;
  /** 换成走路动作并播一次。 */
  play(anim: string, playbackId?: string): void;
  /** 没有转向素材时，以瞬时转身保证移动方向与规划一致。 */
  setFacing?(facing: 'left' | 'right'): void;
  /** 按路线更新纵轴方向，不改变动画朝向。 */
  setFacingY?(facing: 'up' | 'down'): void;
  /** 每帧回写包围盒：抛掷起点与宠物互撞都优先读它。 */
  setBox(box: BoxPoint): void;
  /** 走位结束提交归一化中心，交给 React 重排。 */
  commit(center: { rx: number; ry: number }): void;
  /** 同页协调器；缺省时维持单宠物既有行为。 */
  moveTargets?(): MoveTargets;
  /** 稳定占位使用的宠物 id。 */
  petId?: string;
}

/** 走位驱动：一个宠物一个实例。 */
export interface Walk {
  /** 是否有排队的动作；视频就绪时据此决定要不要开跑。 */
  hasPending(): boolean;
  /** 是否有排队或正在执行的移动。 */
  isMoving(): boolean;
  /** 视频就绪后开跑；没有排队的动作时立即返回。 */
  start(el: HTMLVideoElement, anim?: string): void;
  /** 尝试发起一次走位：占用中返回 `true`，无法移动返回 `false`，成功返回动作名。 */
  tryMove(preferredName?: string, playbackId?: string, verticalOnly?: boolean): boolean | string;
  /** 取消仍在等素材就绪的指定移动动画，并结算目标占位。 */
  cancelPending(anim: string): boolean;
  /** 新动画替换时取消不属于该动画的路线。 */
  cancelUnless(anim: string): void;
  /** 垂直漂浮移动的拖拽动画播完后，恢复程序随机链。 */
  consumeVerticalEnd(anim: string): boolean;
  /** 动画结束早于最后一帧时，将仍在执行的路线结算到目标点。 */
  completeIfEnded(anim: string): void;
  /** 停走：作废已排队的动作并取消在跑的帧。 */
  stop(): void;
}

/** 元数据未就绪时的兜底时长（秒）：取内置走路素材的常见时长，避免除零。 */
const FALLBACK_DURATION_SEC = 10.09;

/**
 * 造走位驱动。
 *
 * @param deps - 取位置、几何与回写位置的回调。
 * @returns 可反复调用的驱动。
 */
export function createWalk(deps: WalkDeps): Walk {
  /** 在跑的 rAF；`null` = 没在走。 */
  let frame: number | null = null;
  /** 世代号：开跑或停走 +1，迟到的帧据此自弃。 */
  let token = 0;
  /** 已规划、等待视频就绪的走位。 */
  let pending: PendingMove | null = null;
  let verticalAnim: string | null = null;
  let activeAnim: string | null = null;
  let completeActive: (() => void) | null = null;
  let activeMoveId: string | null = null;
  let moveSequence = 0;

  const actualPoint = (): {
    x: number;
    y: number;
    size: number;
    artRect?: { x: number; y: number; width: number; height: number };
  } => {
    const root = deps.root();
    const rect = root?.getBoundingClientRect();
    const metrics = deps.metrics();
    const point = rect ? { x: rect.left + metrics.halfW, y: rect.top + metrics.halfH } : deps.center();
    return {
      ...point,
      size: metrics.size,
      artRect: deps.artworkRect?.(point),
    };
  };

  const settleTarget = (point: { x: number; y: number; size: number }): void => {
    if (activeMoveId && deps.petId) deps.moveTargets?.().end(deps.petId, activeMoveId, point);
    activeMoveId = null;
  };

  const hasPending = (): boolean => pending !== null;
  const isMoving = (): boolean => pending !== null || frame !== null;
  const completeIfEnded = (anim: string): void => {
    if (activeAnim === anim) completeActive?.();
  };

  const start = (el: HTMLVideoElement, anim?: string): void => {
    if (pending === null || frame !== null) return;
    if (anim !== undefined && pending.anim !== anim) return;
    const move = pending;
    pending = null;
    const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : FALLBACK_DURATION_SEC;
    const travelWindow = Math.max(0.1, duration - move.leadSec - move.tailSec);
    const own = ++token;
    activeAnim = move.anim;
    const dx = move.targetRatio - move.startRatio;
    // Vertical drift also has a small horizontal component. Keep the visual facing
    // aligned with that actual component; a truly vertical route keeps its old facing.
    if (Math.abs(dx) > Number.EPSILON) {
      const facing = dx > 0 ? 'right' : 'left';
      deps.setFacing?.(facing);
      el.style.transform = facing === 'right' ? 'scaleX(-1)' : '';
    }
    const applyBox = (box: BoxPoint): void => {
      const rootEl = deps.root();
      if (rootEl) {
        rootEl.style.left = box.x + 'px';
        rootEl.style.top = box.y + 'px';
        rootEl.style.right = 'auto';
        rootEl.style.bottom = 'auto';
      }
      // 回写包围盒：走完一段后抛掷起点与互撞矩形都读它，不回写就会用到上一次拖拽/飞行的位置。
      deps.setBox(box);
    };
    const complete = (): void => {
      if (token !== own) return;
      token++;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      const { size, halfW, halfH } = deps.metrics();
      const { width: W, height: H } = deps.viewport();
      applyBox({ x: move.targetRatio * W - halfW, y: move.targetYRatio * H - halfH });
      deps.commit({ rx: move.targetRatio, ry: move.targetYRatio });
      settleTarget({
        x: move.targetRatio * W,
        y: move.targetYRatio * H,
        size,
      });
      activeAnim = null;
      completeActive = null;
    };
    completeActive = complete;
    const step = (): void => {
      if (token !== own) return;
      const t = el.currentTime || 0;
      const { halfW, halfH } = deps.metrics();
      const { width: W, height: H } = deps.viewport();
      const progress = t <= move.leadSec ? 0 : t >= duration - move.tailSec ? 1 : (t - move.leadSec) / travelWindow;
      // 按规划落点插值而不是 dir × 距离：minDist/maxDist 为负时符号必须保留，
      // 否则规划往左、驱动往右，走完再跳回原本的方向。
      const ratioX = move.startRatio + (move.targetRatio - move.startRatio) * progress;
      const ratioY = move.startYRatio + (move.targetYRatio - move.startYRatio) * progress;
      applyBox({ x: ratioX * W - halfW, y: ratioY * H - halfH });
      if (t < duration - move.tailSec) frame = requestAnimationFrame(step);
      else complete();
    };
    frame = requestAnimationFrame(step);
  };

  const tryMove = (preferredName?: string, playbackId?: string, verticalOnly = false): boolean | string => {
    // 占用中返回 true：调用方据此知道宠物没空，不必再挑原地动作。
    if (frame !== null || pending !== null || deps.isFlying()) return true;
    const metrics = deps.metrics();
    const viewport = deps.viewport();
    const manager = deps.moveTargets?.();
    const targetEntries = manager?.snapshot() ?? [];
    const targetState = targetEntries.find((entry) => entry.petId === deps.petId);
    const fixed = deps.fixedEnabled?.() === true;
    const yielding = Boolean(!fixed && targetState?.needsMove && preferredName === undefined && !verticalOnly);
    const sleepEscape = Boolean(
      !fixed && targetState?.needsMoveImmediately && preferredName === undefined && !verticalOnly,
    );
    let action: ReturnType<typeof planMoveAction> = null;
    const groupCandidates: GroupCandidate<NonNullable<ReturnType<typeof planMoveAction>>>[] = [];
    const targetPoint = (move: Pick<PendingMove, 'targetRatio' | 'targetYRatio'>) => {
      const point = { x: move.targetRatio * viewport.width, y: move.targetYRatio * viewport.height };
      return { ...point, size: metrics.size, artRect: deps.artworkRect?.(point) };
    };
    const groupActive =
      deps.groupingEnabled?.() === true &&
      !fixed &&
      deps.horizontalOnly?.() !== true &&
      preferredName === undefined &&
      !verticalOnly &&
      !yielding &&
      manager !== undefined &&
      targetEntries.filter((entry) => entry.groupEligible !== false && !entry.suspended && !entry.sleeping).length > 1;
    let bestClearance = -Infinity;
    let bestHeadingChanges = Infinity;
    const facing = deps.facing();
    const facingY = deps.facingY?.() ?? 'down';
    const oppositeFacing: 'left' | 'right' = facing === 'left' ? 'right' : 'left';
    const oppositeFacingY: 'up' | 'down' = facingY === 'up' ? 'down' : 'up';
    const headings: Array<{ x: 'left' | 'right'; y: 'up' | 'down' }> = yielding
      ? [
          { x: facing, y: facingY },
          { x: oppositeFacing, y: facingY },
          ...(!deps.horizontalOnly?.()
            ? [
                { x: facing, y: oppositeFacingY },
                { x: oppositeFacing, y: oppositeFacingY },
              ]
            : []),
        ]
      : groupActive
        ? groupingHeadings(facing, facingY).map((heading) => ({ x: heading.facing, y: heading.facingY }))
        : [{ x: facing, y: facingY }];
    const attempts = yielding ? 16 : groupActive ? 32 : 1;
    for (const heading of headings)
      for (let attempt = 0; attempt < attempts; attempt++) {
        const candidate = planMoveAction({
          moves: deps.moves(),
          preferredName,
          // 走路方向只看当前 facing；不要用 turn 动画反推方向，facingRef 已在 handleEnded 即时同步。
          facing: heading.x,
          facingY: heading.y,
          size: metrics.size,
          center: deps.center(),
          viewport,
          halfW: metrics.halfW,
          sideAllow: metrics.sideAllow,
          dragAnimations: deps.dragAnimations?.() ?? [],
          allowVertical: preferredName === undefined || verticalOnly,
          forceVertical: verticalOnly,
          horizontalOnly: deps.horizontalOnly?.() ?? false,
          playbackId,
        });
        if (!candidate) continue;
        const candidatePoint = targetPoint(candidate.pending);
        if (groupActive) {
          groupCandidates.push({ value: candidate, point: candidatePoint });
          continue;
        }
        const clearance = yielding ? manager!.clearance(candidatePoint, deps.petId!) : 0;
        const headingChanges =
          Number(candidate.pending.dir !== (facing === 'right' ? 1 : -1)) +
          Number(
            candidate.pending.verticalDir !== null && candidate.pending.verticalDir !== (facingY === 'down' ? 1 : -1),
          );
        const safe = clearance >= 0;
        const bestSafe = bestClearance >= 0;
        const prefer =
          !action ||
          (safe && !bestSafe) ||
          (safe === bestSafe && safe && headingChanges < bestHeadingChanges) ||
          (safe === bestSafe && (!safe || headingChanges === bestHeadingChanges) && clearance > bestClearance);
        if (prefer) {
          action = candidate;
          bestClearance = clearance;
          bestHeadingChanges = headingChanges;
        }
      }
    if (groupCandidates.length > 0 && manager) {
      const allPeers = targetEntries.map((entry) => ({
        x: entry.x,
        y: entry.y,
        size: entry.size,
        eligible: entry.groupEligible,
        suspended: entry.suspended,
        sleeping: entry.sleeping,
        working: entry.working,
        artRect: entry.artRect,
      }));
      const fixedPoint = deps.groupingFixedCenterEnabled?.() === true ? deps.groupingFixedCenter?.() : undefined;
      const fixedCenter =
        fixedPoint &&
        Number.isFinite(fixedPoint.x) &&
        Number.isFinite(fixedPoint.y) &&
        fixedPoint.x >= 0 &&
        fixedPoint.x <= 1 &&
        fixedPoint.y >= 0 &&
        fixedPoint.y <= 1
          ? { x: fixedPoint.x * viewport.width, y: fixedPoint.y * viewport.height, size: metrics.size }
          : null;
      const runtime = deps.groupingRuntime?.();
      const devicePixelRatio = Number((globalThis as { devicePixelRatio?: number }).devicePixelRatio) || 1;
      const topology = `web:${viewport.width}x${viewport.height}@${devicePixelRatio}`;
      const storedCenter =
        runtime?.center && runtime.topology === topology
          ? { x: runtime.center.x * viewport.width, y: runtime.center.y * viewport.height }
          : null;
      const bounds = [{ x: 0, y: 0, width: viewport.width, height: viewport.height }];
      const center = resolveGroupCenter({
        fixedCenter,
        storedCenter,
        peers: allPeers,
        bounds,
        now: runtime && !storedCenter ? runtime.generationAt : Date.now(),
        intervalSec: deps.groupingCenterIntervalSec?.() ?? DEFAULT_GROUP_CENTER_INTERVAL_SEC,
        size: metrics.size,
      });
      if (center && runtime && !storedCenter && !fixedCenter && deps.reportGroupingCenter) {
        deps.reportGroupingCenter(
          { x: center.x / viewport.width, y: center.y / viewport.height },
          topology,
          runtime.generation,
        );
      }
      const peers = allPeers.filter((_entry, index) => targetEntries[index]?.petId !== deps.petId);
      const safeGroupCandidates = groupCandidates.filter(
        ({ point }) => !pointBodyOverlapsProtected(point, targetEntries, deps.petId),
      );
      const candidatesForGroup = safeGroupCandidates.length > 0 ? safeGroupCandidates : groupCandidates;
      action = center ? (chooseBalancedGroupCandidate(candidatesForGroup, peers, center) ?? null) : null;
    }
    if (action === null) return false;
    if (yielding || groupActive) {
      action.pending.turnRequired = action.pending.dir !== (facing === 'right' ? 1 : -1);
      action.pending.verticalTurnRequired =
        action.pending.verticalDir !== null && action.pending.verticalDir !== (facingY === 'down' ? 1 : -1);
    }
    pending = action.pending;
    if (manager && deps.petId) {
      activeMoveId = `${deps.petId}:${++moveSequence}`;
      manager.begin(deps.petId, activeMoveId, targetPoint(action.pending), yielding, sleepEscape);
    }
    verticalAnim = action.pending.vertical ? action.anim : null;
    if (action.pending.turnRequired) deps.setFacing?.(action.pending.dir === 1 ? 'right' : 'left');
    if (action.pending.verticalTurnRequired && action.pending.verticalDir !== null) {
      deps.setFacingY?.(action.pending.verticalDir < 0 ? 'up' : 'down');
    }
    deps.play(action.anim, playbackId);
    return action.anim;
  };

  const consumeVerticalEnd = (anim: string): boolean => {
    if (verticalAnim !== anim) return false;
    verticalAnim = null;
    return true;
  };

  const stop = (): void => {
    if (activeMoveId) settleTarget(actualPoint());
    pending = null;
    verticalAnim = null;
    activeAnim = null;
    completeActive = null;
    token++;
    if (frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
  };

  const cancelPending = (anim: string): boolean => {
    if (!pending || pending.anim !== anim) return false;
    stop();
    return true;
  };

  const cancelUnless = (anim: string): void => {
    if (pending && pending.anim !== anim) stop();
    else if (activeAnim && activeAnim !== anim) stop();
  };

  return {
    hasPending,
    isMoving,
    start,
    stop,
    tryMove,
    consumeVerticalEnd,
    completeIfEnded,
    cancelPending,
    cancelUnless,
  };
}
