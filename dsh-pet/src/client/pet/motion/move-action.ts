/**
 * 一次自主走位的规划：选动作、抽角度与距离、交给共享层判落点是否可达。
 * 随机程序移动可以抽到垂直漂浮（拖拽动画）；菜单点播只会使用用户指定的横向移动动画。
 * @module dsh-pet/src/client/pet/motion/move-action
 */
import { planMoveWithTurn, type MovePlan } from '../../../shared/motion.ts';
import { PET_REF_WIDTH } from '../../../shared/constants.ts';
import { randomBetween } from '../../../shared/pickers.ts';
import type { MovesConfig } from '../../../shared/types.ts';

/** 一次待执行的走位：几何比例 + 动画播放窗口。 */
export interface PendingMove extends MovePlan {
  dir: 1 | -1;
  leadSec: number;
  tailSec: number;
  /** 本次实际移动动画（垂直移动时来自 drag 池）。 */
  anim: string;
  /** 实际水平位移方向是否与当前朝向不同，需要立即更新朝向。 */
  turnRequired: boolean;
  /** 实际纵向位移方向（纯水平时为 null）。 */
  verticalDir: -1 | 1 | null;
  /** 纵向位移是否需要改变持久方向。 */
  verticalTurnRequired: boolean;
  /** 该段是否使用 drag 动画，播完后应恢复随机链。 */
  vertical: boolean;
  playbackId?: string;
}

export interface MoveActionInput {
  moves: MovesConfig;
  preferredName?: string;
  facing: 'left' | 'right';
  facingY?: 'up' | 'down';
  size: number;
  center: { x: number; y: number };
  viewport: { width: number; height: number };
  halfW: number;
  sideAllow: number;
  dragAnimations?: readonly string[];
  /** Vertical drift is only enabled for autonomous program-triggered movement. */
  allowVertical?: boolean;
  /** Force a vertical drift from a manual menu action instead of choosing randomly. */
  forceVertical?: boolean;
  horizontalOnly?: boolean;
  playbackId?: string;
  random?: () => number;
}

export interface MoveAction {
  anim: string;
  pending: PendingMove;
}

/** Plan one move. If the initial endpoint is outside the screen, retry the same vector reversed. */
export function planMoveAction(input: MoveActionInput): MoveAction | null {
  const random = input.random ?? Math.random;
  const horizontal = input.moves.actions;
  const vertical =
    input.allowVertical && (input.forceVertical || !input.preferredName) && !input.horizontalOnly
      ? (input.dragAnimations ?? []).filter(Boolean)
      : [];
  if (input.forceVertical && vertical.length === 0) return null;
  if (horizontal.length === 0 && vertical.length === 0) return null;

  const isVertical =
    input.forceVertical === true || (vertical.length > 0 && (horizontal.length === 0 || random() < 0.5));
  const action = isVertical
    ? null
    : input.preferredName
      ? (horizontal.find((item) => item.name === input.preferredName) ?? null)
      : horizontal[Math.floor(random() * horizontal.length)];
  if (!isVertical && !action) return null;
  const anim = isVertical ? vertical[Math.floor(random() * vertical.length)] : action!.name;
  const params = Object.assign({}, input.moves.default, action?.params ?? {});
  const facingDir: 1 | -1 = input.facing === 'right' ? 1 : -1;
  const distScale = input.size / PET_REF_WIDTH;
  const distance = randomBetween(params.minDist * distScale, params.maxDist * distScale, random);
  const angleDeg = input.horizontalOnly ? 0 : isVertical ? 75 + random() * 15 : -45 + random() * 90;
  const verticalSign: -1 | 1 = (input.facingY ?? 'down') === 'down' ? 1 : -1;
  const routed = planMoveWithTurn({
    cx: input.center.x,
    cy: input.center.y,
    W: input.viewport.width,
    H: input.viewport.height,
    dir: facingDir,
    distance,
    angleDeg,
    verticalSign,
    margin: params.margin,
    halfW: input.halfW,
    sideAllow: input.sideAllow,
  });
  if (routed === null) return null;
  const { plan, dir, turnRequired, verticalDir, verticalTurnRequired } = routed;

  const move: PendingMove = {
    ...plan,
    dir,
    leadSec: params.leadSec,
    tailSec: params.tailSec,
    anim,
    turnRequired,
    verticalDir,
    verticalTurnRequired,
    vertical: isVertical,
    ...(input.playbackId === undefined ? {} : { playbackId: input.playbackId }),
  };
  return { anim, pending: move };
}
