/**
 * 管理单只 Web 桌宠的显隐生命周期：错峰渐显，隐藏时保留节点直至同步渐隐完成。
 * @module dsh-pet/src/client/pet/visibility-gate
 */
import type { FunctionComponent, ReactNode } from 'react';
import { PET_VISIBILITY_FADE_MS } from '../../shared/pet-visibility.ts';
import type { PetRuntime } from './types.ts';

/** 显隐门控器的父容器输入。 */
interface PetVisibilityGateProps {
  /** 当前配置是否要求显示。 */
  visible: boolean;
  /** 本批渐显的错峰延迟，单位毫秒；渐隐不等待此延迟。 */
  delayMs: number;
  /** 按当前阶段装配桌宠卡；null 阶段代表稳定可见。 */
  render(phase: 'appearing' | 'disappearing' | null, delayMs: number): ReactNode;
}

type VisibilityPhase = 'pending' | 'appearing' | 'shown' | 'disappearing' | 'hidden';

/** 造无额外 DOM 包装的桌宠显隐门控组件。 */
export function createPetVisibilityGate(
  rt: Pick<PetRuntime, 'useEffect' | 'useRef' | 'useState'>,
): FunctionComponent<PetVisibilityGateProps> {
  const { useEffect, useRef, useState } = rt;

  return function PetVisibilityGate(props) {
    const [phase, setPhase] = useState<VisibilityPhase>(props.visible ? 'pending' : 'hidden');
    const phaseRef = useRef(phase);
    const visibleRef = useRef(props.visible);
    const transitionDelayRef = useRef(Math.max(0, props.delayMs));
    const generationRef = useRef(0);
    const timerRef = useRef<number | null>(null);
    phaseRef.current = phase;
    if (visibleRef.current !== props.visible) {
      visibleRef.current = props.visible;
      transitionDelayRef.current = Math.max(0, props.delayMs);
    }

    useEffect(() => {
      const generation = generationRef.current + 1;
      generationRef.current = generation;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = null;

      if (props.visible) {
        setPhase((current) => (current === 'disappearing' ? 'appearing' : 'pending'));
        timerRef.current = window.setTimeout(() => {
          if (generationRef.current !== generation) return;
          setPhase('appearing');
          timerRef.current = window.setTimeout(() => {
            if (generationRef.current === generation) setPhase('shown');
            timerRef.current = null;
          }, PET_VISIBILITY_FADE_MS);
        }, props.delayMs);
        return () => {
          if (timerRef.current !== null) window.clearTimeout(timerRef.current);
          timerRef.current = null;
        };
      }

      if (phaseRef.current === 'pending' || phaseRef.current === 'hidden') {
        setPhase('hidden');
      } else {
        setPhase('disappearing');
        timerRef.current = window.setTimeout(() => {
          if (generationRef.current === generation) setPhase('hidden');
          timerRef.current = null;
        }, transitionDelayRef.current + PET_VISIBILITY_FADE_MS);
      }
      return () => {
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = null;
      };
    }, [props.visible]);

    if (props.visible) {
      if (phase === 'pending' || phase === 'hidden') return null;
      return props.render(phase === 'disappearing' ? 'appearing' : phase === 'appearing' ? 'appearing' : null, 0);
    }
    if (phase === 'pending' || phase === 'hidden') return null;
    return props.render('disappearing', transitionDelayRef.current);
  };
}
