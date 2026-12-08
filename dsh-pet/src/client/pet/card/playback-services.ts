/**
 * 宠物卡挂载期的视口、姿态和播放进度观察。
 * @module dsh-pet/src/client/pet/card/playback-services
 */
import { registerPose } from '../../pose.ts';
import { registerProgress } from '../../progress.ts';
import { boxToRatio, centerToBox, clampReachableBox, derivePetMetrics } from '../motion/geometry.ts';
import type { OwnAnimation } from '../animation/animation.ts';
import type { CardLive } from './live.ts';
import type { CardStateApi } from './state.ts';
import type { RuntimePet } from '../types.ts';
import type * as ReactNS from 'react';

/** 卡片只读服务与视口观察的注册输入。 */
export interface PlaybackServicesInput {
  /** 卡片朝向与位置状态。 */
  card: CardStateApi;
  /** 当前尺寸配置。 */
  cfgRef: ReactNS.MutableRefObject<RuntimePet>;
  /** 运行期实时姿态入口。 */
  live: ReactNS.MutableRefObject<CardLive>;
  /** 进度查询读取的动画链。 */
  ownAnim: OwnAnimation;
  /** 宿主服务注册使用的宠物标识。 */
  petId: string;
}

/**
 * 注册窗口 resize、姿态与播放进度观察。
 * @param input - 卡片状态与播放链引用。
 * @returns 摘除监听并注销两项只读服务的函数。
 */
export function registerPlaybackServices(input: PlaybackServicesInput): () => void {
  const { card, cfgRef, live, ownAnim, petId } = input;
  // 缩放视口后重算归一化位置，并重新约束可达区域。
  const onResize = (): void =>
    card.actions.setCustomPos((prev) => {
      if (!prev) return prev;
      const { size } = cfgRef.current;
      const { halfW, halfH, bottomPad } = derivePetMetrics(size);
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const half = { w: halfW, h: halfH };
      const box = centerToBox(prev, viewport, half);
      return { ...boxToRatio(clampReachableBox(box, viewport, { size, bottomPad }), viewport, half) };
    });
  window.addEventListener('resize', onResize);

  const unregisterPose = registerPose(petId, () => {
    const center = live.current.center();
    return {
      x: center.x / window.innerWidth,
      y: center.y / window.innerHeight,
      facing: card.facingRef.current,
    };
  });
  const unregisterProgress = registerProgress(petId, () => {
    // 双缓冲切换期间只读前台 video，避免进度跳到尚未显示的后台元素。
    const el = ownAnim.frontVideo();
    const playbackId = ownAnim.playingPlayback();
    const anim = card.animRef.current;
    if (el === null) return { playbackId, anim, currentTime: 0, duration: 0, paused: true, buffering: false };
    // 元数据就绪前 duration 为 NaN；统一给调用方可计算的零值。
    const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    return {
      playbackId,
      anim,
      currentTime: el.currentTime,
      duration,
      paused: el.paused,
      buffering: el.readyState < 3 || el.seeking,
    };
  });

  return () => {
    window.removeEventListener('resize', onResize);
    unregisterPose();
    unregisterProgress();
  };
}
