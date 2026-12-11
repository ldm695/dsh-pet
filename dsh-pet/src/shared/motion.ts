/**
 * 移动几何、角落定位与窗口落位：纯计算，无 DOM / ref，可独立单测。
 * 移动规划归一化为视口比例，px 换算由调用方完成；角落定位返回宠物根节点左上角的像素坐标。
 * 不负责 rAF 驱动与样式写入，那些在各端的薄壳里。
 * 依赖共享层的选择函数与显示器几何，保证两端算出同一条路线。
 * @module dsh-pet/src/shared/motion
 */
import { randomBetween } from './pickers.ts';
import { rectAtPoint, rectBottom, rectRight } from './display-region.ts';
import type { Corner, Rect } from './types.ts';

/** 一次移动的几何参数（比例坐标）。 */
export interface MovePlan {
  startRatio: number;
  startYRatio: number;
  targetRatio: number;
  targetYRatio: number;
  totalRatio: number;
}

/** 计算一次移动的起点/终点比例坐标；目标越出边界（含边距）时返回 null。
 *  sideAllow = 左右透明边余量：边界按身体贴边而不是按整个视频盒贴边，宠物能走到屏幕边缘、身体不越界。
 *  areas 传入时（桌面多显示器）改判工作区并集：缝隙两侧都有屏即可骑缝走过，外接矩形的空洞走不进去；
 *  不传时按 W/H 单矩形判定，浏览器半侧行为不变。 */
export const planMove = (o: {
  cx: number;
  cy: number;
  W: number;
  H: number;
  dir: 1 | -1;
  minDist: number;
  maxDist: number;
  /** Fixed sampled distance; used to retry the same operation after a boundary turn. */
  distance?: number;
  /** Horizontal angular deviation in degrees; vertical moves use the absolute angle and verticalSign. */
  angleDeg?: number;
  /** Vertical direction for near-vertical movement: -1 = up, 1 = down. */
  verticalSign?: -1 | 1;
  /** Injected random source for deterministic planning. */
  random?: () => number;
  margin: number;
  halfW: number;
  /** 可选：身体相对视频盒左/右各留多少像素（默认 0 = 按视频盒贴边） */
  sideAllow?: number;
  /** 可选：显示器工作区列表（与 cx/cy 同坐标系）。给了就按并集判定落点可达性 */
  areas?: Rect[];
}): MovePlan | null => {
  const side = o.sideAllow ?? 0;
  const distance = o.distance ?? randomBetween(o.minDist, o.maxDist, o.random);
  const angle = ((o.angleDeg ?? 0) * Math.PI) / 180;
  const dx = o.dir * distance * Math.cos(angle);
  const dy =
    o.verticalSign === undefined
      ? -distance * Math.sin(angle)
      : Math.sign(distance || 1) * o.verticalSign * Math.abs(distance * Math.sin(angle));
  const target = o.cx + dx;
  const targetY = o.cy + dy;
  const bodyHalf = o.halfW - side;
  const bodyHalfH = o.halfW * (9 / 16);
  // 外边界只用于没有屏列表的退化路径（单矩形视口假定从 (0,0) 起）。
  // 给了 areas 时以外接矩形判边界会误伤原点为负的多屏布局（副屏可能伸到主屏上方），
  // 由下面的四角落点判定负责可达性。
  const leftBound = o.margin + o.halfW - side;
  const rightBound = o.W - o.margin - o.halfW + side;
  const topBound = bodyHalfH;
  const bottomBound = o.H - bodyHalfH;
  if (!o.areas || o.areas.length === 0) {
    if (target < leftBound || target > rightBound || targetY < topBound || targetY > bottomBound) return null;
  }
  if (o.areas && o.areas.length > 0) {
    // 落点身体四角各自必须落在工作区并集内；骑缝时四角可以分属不同屏。
    for (const x of [target - bodyHalf - o.margin, target + bodyHalf + o.margin]) {
      for (const y of [targetY - bodyHalfH, targetY + bodyHalfH]) {
        if (!rectAtPoint(o.areas, x, y)) return null;
      }
    }
  }
  return {
    startRatio: o.cx / o.W,
    startYRatio: o.cy / o.H,
    targetRatio: target / o.W,
    targetYRatio: targetY / o.H,
    totalRatio: Math.hypot(dx, dy) / o.W,
  };
};

/** 朝向跟随实际水平位移；目标越界时尝试反向，窄屏仍放不下时缩短行程。 */
export const planMoveWithTurn = (o: {
  cx: number;
  cy: number;
  W: number;
  H: number;
  dir: 1 | -1;
  distance: number;
  angleDeg: number;
  verticalSign?: -1 | 1;
  margin: number;
  halfW: number;
  sideAllow?: number;
  areas?: Rect[];
}): {
  plan: MovePlan;
  dir: 1 | -1;
  turnRequired: boolean;
  verticalDir: -1 | 1 | null;
  verticalTurnRequired: boolean;
} | null => {
  const result = (
    plan: MovePlan,
  ): {
    plan: MovePlan;
    dir: 1 | -1;
    turnRequired: boolean;
    verticalDir: -1 | 1 | null;
    verticalTurnRequired: boolean;
  } => {
    // Facing must follow the actual horizontal displacement, including vertical angles
    // over 90 degrees and negative configured distances.
    const dx = (plan.targetRatio - plan.startRatio) * o.W;
    const dir: 1 | -1 = Math.abs(dx) < 1e-6 ? o.dir : dx > 0 ? 1 : -1;
    const dy = (plan.targetYRatio - plan.startYRatio) * o.H;
    const verticalDir: -1 | 1 | null = Math.abs(dy) < 1e-6 ? null : dy < 0 ? -1 : 1;
    return {
      plan,
      dir,
      turnRequired: dir !== o.dir,
      verticalDir,
      verticalTurnRequired: verticalDir !== null && o.verticalSign !== undefined && verticalDir !== o.verticalSign,
    };
  };
  const attempt = (dir: 1 | -1, verticalSign: -1 | 1 | undefined, distance: number): MovePlan | null =>
    planMove({
      ...o,
      dir,
      verticalSign,
      distance,
      minDist: distance,
      maxDist: distance,
    });
  const direct = attempt(o.dir, o.verticalSign, o.distance);
  if (direct) return result(direct);

  const side = o.sideAllow ?? 0;
  const bodyHalfH = o.halfW * (9 / 16);
  const rawAngle = (o.angleDeg * Math.PI) / 180;
  const rawDx = o.dir * o.distance * Math.cos(rawAngle);
  const rawDy =
    o.verticalSign === undefined
      ? -o.distance * Math.sin(rawAngle)
      : Math.sign(o.distance || 1) * o.verticalSign * Math.abs(o.distance * Math.sin(rawAngle));
  const leftBound = o.margin + o.halfW - side;
  const rightBound = o.W - o.margin - o.halfW + side;
  const topBound = bodyHalfH;
  const bottomBound = o.H - bodyHalfH;
  const crossesX = o.cx + rawDx < leftBound || o.cx + rawDx > rightBound;
  const crossesY = o.cy + rawDy < topBound || o.cy + rawDy > bottomBound;
  const sign = Math.sign(o.distance) || 1;
  const shorten = (dir: 1 | -1, verticalSign: -1 | 1 | undefined) => {
    for (let step = 31; step >= 1; step--) {
      const distance = (Math.abs(o.distance) * step * sign) / 32;
      const plan = attempt(dir, verticalSign, distance);
      if (plan) return result(plan);
    }
    const plan = attempt(dir, verticalSign, sign);
    return plan ? result(plan) : null;
  };
  // A screen-local fit constraint is not an edge turn: shorten along the selected route
  // or skip it, preserving facing. Only the overall virtual desktop edge turns direction.
  if (!crossesX && !crossesY) return shorten(o.dir, o.verticalSign);
  const reverseDir = (o.dir * -1) as 1 | -1;
  const reverseVertical = (o.verticalSign === 1 ? -1 : 1) as -1 | 1;

  // 只反转真正越过整体显示边界的轴；屏幕并集里的连接处/空洞不在这里重定向。
  const adjustedDir = crossesX ? reverseDir : o.dir;
  const adjustedVertical = crossesY && o.verticalSign !== undefined ? reverseVertical : o.verticalSign;
  if (crossesX || crossesY) {
    const adjusted = attempt(adjustedDir, adjustedVertical, o.distance);
    if (adjusted) return result(adjusted);
    if (crossesX && crossesY) {
      const horizontalOnly = attempt(reverseDir, o.verticalSign, o.distance);
      if (horizontalOnly) return result(horizontalOnly);
      const verticalOnly = attempt(o.dir, reverseVertical, o.distance);
      if (verticalOnly) return result(verticalOnly);
    }
  }

  const fallbackDir = adjustedDir;
  const fallbackVertical = adjustedVertical;
  const reversed = attempt(fallbackDir, fallbackVertical, o.distance);
  if (reversed) return result(reversed);
  return shorten(fallbackDir, fallbackVertical);
};

/**
 * 角落 + 边距 → 宠物根节点左上角像素坐标，与浏览器半侧 overlay 的 CSS 角落语义一致。
 * area 传入时角落取那块屏而不是视口外接矩形：不规则布局下外接矩形的角落可能不属于任何屏，
 * 配了该角落的宠物会开机即隐身，所以桌面端必须传主屏工作区。不传时按 W/H，overlay 行为不变。
 */
export const anchorPixel = (o: {
  corner: Corner;
  marginX: number;
  marginY: number;
  size: number;
  W: number;
  H: number;
  /** 可选：角落所属的工作区矩形（与调用方同坐标系）；缺省用 {0,0,W,H} */
  area?: Rect;
}): { x: number; y: number } => {
  const height = (o.size * 9) / 16;
  const a = o.area ?? { x: 0, y: 0, width: o.W, height: o.H };
  const left = a.x + o.marginX;
  const top = a.y + o.marginY;
  const right = a.x + a.width - o.size - o.marginX;
  const bottom = a.y + a.height - height - o.marginY;
  switch (o.corner) {
    case 'top-left':
      return { x: left, y: top };
    case 'top-right':
      return { x: right, y: top };
    case 'bottom-left':
      return { x: left, y: bottom };
    case 'bottom-right':
      return { x: right, y: bottom };
  }
};

/** 窗口落位结果：窗口左上角 + 本体相对窗口原点的偏移。 */
export interface WindowFit {
  /** 窗口左上角：期望值被钳进工作区后的位置（与 area 同坐标系）。 */
  x: number;
  y: number;
  /** 本体原点相对窗口原点的偏移：没被钳制时等于余量，被钳制时变化，越界时为负。 */
  offsetX: number;
  offsetY: number;
}

/** 越界允许量：本体盒可以超出工作区的像素数，由命中区与可见下限算出。 */
export interface ReachInset {
  /** 向左越界的允许量（px）。 */
  left: number;
  /** 向右越界的允许量（px）。 */
  right: number;
  /** 向上越界的允许量（px）。 */
  top: number;
  /** 向下越界的允许量（px）。 */
  bottom: number;
}

/** 单轴钳制：窗口比工作区还大（max < min）时贴住起点，与窗口管理器的行为一致。 */
const clampAxis = (want: number, min: number, max: number): number => Math.min(Math.max(want, min), Math.max(min, max));

/**
 * 本体位置 → 窗口落位：窗口尺寸固定，本体在窗口内的偏移随之变化。
 *
 * @remarks
 * 钳窗口的平台允许的窗口位置不含工作区外，探不出去的那一截转成本体在窗口内的偏移，本体落脚点因此
 * 不受钳制影响；`area` 缺省表示该平台不钳窗口，此时偏移恒等于余量。越界那截由窗口裁掉，与网页端
 * 的可见下限同一条规则：宠物能挂出去，但命中区永远留一角可点。
 * @param o - 几何输入：本体位置、窗口与本体尺寸、期望余量、越界允许量、所在屏工作区。
 * @returns 窗口落位与本体偏移；调用方按 { x, y, width, height } 摆窗口，按偏移摆本体。
 */
export const fitWindowInArea = (o: {
  /** 本体左上角的期望位置（与 area 同坐标系）。 */
  bodyX: number;
  bodyY: number;
  /** 窗口尺寸（含余量；钳制不改尺寸）。 */
  width: number;
  height: number;
  /** 本体盒宽，决定本体能摆到哪。 */
  bodyWidth: number;
  /** 本体盒高（含脚底透明垫，与窗口高度同基准）。 */
  bodyHeight: number;
  /** 期望余量 = 窗口原点到本体原点。 */
  insetX: number;
  insetY: number;
  /** 越界允许量；缺省 0，本体完全留在工作区内。 */
  reach?: ReachInset;
  /** 窗口所在屏的工作区；缺省表示该平台不钳窗口，窗口原样探出屏幕。 */
  area?: Rect;
}): WindowFit => {
  const wantX = o.bodyX - o.insetX;
  const wantY = o.bodyY - o.insetY;
  if (!o.area) return { x: wantX, y: wantY, offsetX: o.insetX, offsetY: o.insetY };
  const area = o.area;
  const reach = o.reach ?? { left: 0, right: 0, top: 0, bottom: 0 };
  // 本体能摆到哪：工作区再外扩 reach。越界那截由窗口裁掉，命中区仍留一角可点
  const bodyX = clampAxis(o.bodyX, area.x - reach.left, rectRight(area) - o.bodyWidth + reach.right);
  const bodyY = clampAxis(o.bodyY, area.y - reach.top, rectBottom(area) - o.bodyHeight + reach.bottom);
  // 窗口只跟着本体走，但被系统钳在工作区内；差出来的那截就是本体在窗口内的偏移
  const x = clampAxis(bodyX - o.insetX, area.x, rectRight(area) - o.width);
  const y = clampAxis(bodyY - o.insetY, area.y, rectBottom(area) - o.height);
  return { x, y, offsetX: bodyX - x, offsetY: bodyY - y };
};
