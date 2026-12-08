/** 卡片姿态的防抖持久化上报；定时器在本卡卸载或姿态变化时清理。 */
import { ROUTE_PATH } from '../../../shared/constants.ts';
import { postAction } from '../../../shared/state.ts';
import type { PetFacing, PetFacingY } from '../../../shared/state.ts';
import type { Center } from '../motion/geometry.ts';
import type * as ReactNS from 'react';

/** 姿态上报 hook 的输入。 */
export interface PoseReportInput {
  /** 宠物标识。 */
  petId: string;
  /** 当前自定义归一化中心；未拖动时由卡片节点测量。 */
  customPos: Center | null;
  /** 当前水平朝向。 */
  facing: PetFacing;
  /** 当前垂直朝向。 */
  facingY: PetFacingY;
  /** 节点中心的半宽与半高。 */
  halfW: number;
  halfH: number;
  /** 卡片根节点；尚未挂载或已卸载时不发送。 */
  rootRef: ReactNS.MutableRefObject<HTMLDivElement | null>;
}

/** React 能力由卡片组合根注入。 */
export interface PoseReportRuntime {
  /** 副作用。 */
  useEffect: (effect: ReactNS.EffectCallback, deps?: ReactNS.DependencyList) => void;
  /** 生命周期内保留定时器句柄。 */
  useRef: <T>(initial: T) => ReactNS.MutableRefObject<T>;
}

/**
 * 创建姿态持久化 hook。
 * @param rt - 由组合根注入的 React 能力。
 * @returns 订阅姿态变化并防抖上报的 hook。
 */
export function createPoseReporter(rt: PoseReportRuntime) {
  const { useEffect, useRef } = rt;

  return function usePoseReporter(input: PoseReportInput): void {
    const { customPos, facing, facingY, halfH, halfW, petId, rootRef } = input;
    const poseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
      if (poseTimerRef.current !== null) clearTimeout(poseTimerRef.current);
      poseTimerRef.current = setTimeout(() => {
        poseTimerRef.current = null;
        const root = rootRef.current;
        if (!root) return;
        const rect = root.getBoundingClientRect();
        const x = customPos ? customPos.rx : (rect.left + halfW) / Math.max(1, window.innerWidth);
        const y = customPos ? customPos.ry : (rect.top + halfH) / Math.max(1, window.innerHeight);
        void postAction(ROUTE_PATH + '/pose/report?pet=' + encodeURIComponent(petId) + '&surface=web', {
          x,
          y,
          facing,
          facingY,
        });
      }, 250);
      // 保持原来的合并策略，只取消最后一次排队的上报。
      return () => {
        if (poseTimerRef.current !== null) clearTimeout(poseTimerRef.current);
        poseTimerRef.current = null;
      };
    }, [customPos, facing, facingY, halfH, halfW, petId, rootRef]);
  };
}
