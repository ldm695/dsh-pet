/**
 * 工作状态动画切换策略。
 *
 * 纯函数，不读取宠物状态或运行时钟；调用方传入当前动画、目标槽与时间，由上层负责执行和定时。
 * @module dsh-pet/src/shared/work-status-animation
 */
import { poolIncludes } from './pickers.ts';
import type { EventSlot } from './types.ts';
import { isTerminalWorkStatus, type WorkStatusState } from './work-status-types.ts';

/** 进行中档位最短动画驻留期：非终态间高频切换时避免短于该时长就打断当前动作。 */
export const WORK_ANIM_MIN_DWELL_MS = 1500;

/** 当前正播动画是否已经属于目标档位槽（兼容单串与多候选数组）。 */
export function workStatusSlotIncludes(slot: EventSlot | undefined, anim: string): boolean {
  if (slot === undefined || !anim) return false;
  return Array.isArray(slot) ? slot.includes(anim) : slot === anim;
}

export type WorkStatusAnimDecision = { kind: 'immediate' } | { kind: 'keep' } | { kind: 'defer'; waitMs: number };

export interface WorkStatusAnimDecisionInput {
  nextState: WorkStatusState;
  slot: EventSlot;
  workPool: readonly EventSlot[];
  currentAnim: string;
  lastSwitchAt: number;
  now: number;
  minDwellMs?: number;
}

/**
 * 决定工作状态变更时如何切换动画，缓解高频切档导致的闪切：
 * 1. 非终态且当前正播片段已在目标档位槽内时保持连续播放（由调用方刷新气泡即可）；
 * 2. 非紧急进行中档位（thinking / working / result）间切换若未满最小驻留期，推迟切动画；
 * 3. 终态（success / error）、等待人工确认（waiting）或从非工作动画切入时立即播放。
 */
export function decideWorkStatusAnimationAction({
  nextState,
  slot,
  workPool,
  currentAnim,
  lastSwitchAt,
  now,
  minDwellMs = WORK_ANIM_MIN_DWELL_MS,
}: WorkStatusAnimDecisionInput): WorkStatusAnimDecision {
  const terminal = isTerminalWorkStatus(nextState);
  if (!terminal && workStatusSlotIncludes(slot, currentAnim)) {
    return { kind: 'keep' };
  }
  const urgent = terminal || nextState === 'waiting';
  if (!urgent && poolIncludes(workPool, currentAnim) && lastSwitchAt > 0 && minDwellMs > 0) {
    const elapsed = now - lastSwitchAt;
    if (elapsed >= 0 && elapsed < minDwellMs) {
      return { kind: 'defer', waitMs: minDwellMs - elapsed };
    }
  }
  return { kind: 'immediate' };
}
