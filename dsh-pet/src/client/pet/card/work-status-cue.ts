/** 工作状态动画联动：独立拥有状态档位记忆与延迟切换定时器。 */
import { pickSlot, poolIncludes } from '../../../shared/pickers.ts';
import {
  decideWorkStatusAnimationAction,
  formatWorkStatusText,
  isTerminalWorkStatus,
  WORK_STATUS_INDEX,
} from '../../../shared/work-status.ts';
import type { WorkStatusSnapshot } from '../../../shared/work-status.ts';
import type { CardHub } from './hub.ts';
import type * as ReactNS from 'react';

/** React 能力与共享日志入口。 */
export interface WorkStatusCueRuntime {
  /** 卸载时清除未执行的状态切换。 */
  useEffect: (effect: ReactNS.EffectCallback, deps?: ReactNS.DependencyList) => void;
  /** 保留已消费的 tick、状态与节流时刻。 */
  useRef: <T>(initial: T) => ReactNS.MutableRefObject<T>;
  /** 写入卡片诊断日志。 */
  log: (message: string) => void;
}

/**
 * 创建工作状态消费器。
 * @param rt - React 生命周期能力与卡片日志入口。
 * @returns 接收当帧工作状态的 hook；返回值供指令总派发器按原顺序调用。
 */
export function createWorkStatusCue(rt: WorkStatusCueRuntime) {
  const { log, useEffect, useRef } = rt;

  return function useWorkStatusCue(
    hub: CardHub,
    workStatus: WorkStatusSnapshot | null,
    workStatusTick: number,
  ): () => void {
    const prevWorkRef = useRef(0);
    const prevWorkStateRef = useRef<string | null | undefined>(undefined);
    const lastWorkAnimAtRef = useRef(0);
    const workDeferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const clearWorkDeferTimer = (): void => {
      if (workDeferTimerRef.current !== null) {
        clearTimeout(workDeferTimerRef.current);
        workDeferTimerRef.current = null;
      }
    };

    useEffect(() => clearWorkDeferTimer, []);

    return () => {
      const cfg = hub.cfg();
      const card = hub.card;
      if (workStatusTick === 0 || workStatusTick === prevWorkRef.current) return;
      prevWorkRef.current = workStatusTick;
      // 占用锁期间丢弃自动状态变化；解冻后由后续变化重新对齐。
      if (hub.ownAnim.isFrozen()) {
        clearWorkDeferTimer();
        return;
      }
      // 睡眠期间不响应工作状态，避免打断睡姿。
      if (hub.sleeping()) {
        clearWorkDeferTimer();
        return;
      }
      if (!workStatus || workStatus.state === null) {
        clearWorkDeferTimer();
        log('pet=' + cfg.id + ' ' + (prevWorkStateRef.current ?? 'null') + '->null    播完即停（回待机，收起气泡）');
        prevWorkStateRef.current = null;
        // 回空闲后让当前循环动画结束，动画链才能恢复。
        if (poolIncludes(hub.anims().events?.workStatus ?? [], card.animRef.current)) hub.ownAnim.stopLoopingFront();
        hub.bubbles.resetWork();
        return;
      }

      const pool = hub.anims().events?.workStatus ?? [];
      const idx = WORK_STATUS_INDEX[workStatus.state];
      const slot = pool[idx];
      const stateChanged = prevWorkStateRef.current !== workStatus.state;
      prevWorkStateRef.current = workStatus.state;
      const textGroup = Array.isArray(cfg.workStatusTexts) ? cfg.workStatusTexts[idx] : undefined;
      const configuredText =
        Array.isArray(textGroup) && textGroup.length > 0
          ? textGroup[Math.floor(Math.random() * textGroup.length)]
          : undefined;
      hub.bubbles.updateWorkText(formatWorkStatusText(workStatus.state, configuredText, workStatus));
      const terminal = isTerminalWorkStatus(workStatus.state);
      if (stateChanged) hub.bubbles.lightWork(terminal);
      if (slot === undefined) {
        clearWorkDeferTimer();
        // 缺少新档位素材时让旧工作动画结束后回随机链。
        if (poolIncludes(pool, card.animRef.current)) hub.ownAnim.stopLoopingFront();
        return;
      }

      hub.stopMotion();
      const decision = decideWorkStatusAnimationAction({
        nextState: workStatus.state,
        slot,
        workPool: pool,
        currentAnim: card.animRef.current,
        lastSwitchAt: lastWorkAnimAtRef.current,
        now: Date.now(),
      });
      const rotating = !terminal && Array.isArray(slot) && slot.length > 1;
      if (decision.kind === 'keep') {
        clearWorkDeferTimer();
        card.actions.setOnce(terminal || rotating);
        return;
      }
      if (decision.kind === 'defer') {
        clearWorkDeferTimer();
        workDeferTimerRef.current = setTimeout(() => {
          workDeferTimerRef.current = null;
          if (hub.isDragging() || hub.ownAnim.isFrozen() || hub.sleeping()) return;
          lastWorkAnimAtRef.current = Date.now();
          hub.resumeWorkStatus(true);
        }, decision.waitMs);
        return;
      }

      clearWorkDeferTimer();
      const name = pickSlot(slot, card.animRef.current);
      log('pet=' + cfg.id + ' ' + (prevWorkStateRef.current ?? 'null') + '->' + workStatus.state + '    ' + name);
      lastWorkAnimAtRef.current = Date.now();
      card.actions.setOnce(terminal || rotating);
      card.actions.setAnim(name);
    };
  };
}
