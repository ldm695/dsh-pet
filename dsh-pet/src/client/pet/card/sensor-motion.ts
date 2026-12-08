/** 将设备倾斜与摇动输入绑定到单张卡的运动驱动，并拥有监听器清理。 */
import { canReadMotionSensors, shakeImpulse, subscribeShake, subscribeTilt, tiltGravity } from '../device-tilt.ts';
import type { Flight } from '../motion/flight.ts';
import type { TiltSample } from '../device-tilt.ts';
import type { PhysicsParams } from '../../../shared/types.ts';
import type * as ReactNS from 'react';

/** 设备传感器对卡片运动的绑定输入。 */
export interface CardSensorMotionInput {
  /** 当前物理设置。 */
  physics: () => PhysicsParams | undefined;
  /** 当前是否由指针拖动。 */
  isDragging: () => boolean;
  /** 卡片持有的飞行驱动。 */
  flight: Flight;
  /** 当前逻辑包围盒。 */
  box: () => { x: number; y: number } | null;
  /** 飞行结束后的落点登记。 */
  placeTarget: (box: { x: number; y: number }) => void;
  /** 停止走位和位置跟随。 */
  stopMove: () => void;
  /** 暂时释放稳定落点。 */
  suspendTarget: () => void;
  /** 最新速度写入器；传感器回调不捕获旧渲染。 */
  applyVelocityRef: ReactNS.MutableRefObject<(vx: number, vy: number, mode: 'set' | 'add') => void>;
  /** 倾斜样本与基线，由飞行重力回调读取。 */
  tiltSampleRef: ReactNS.MutableRefObject<TiltSample | null>;
  /** 首次有效倾斜样本作为中性姿态。 */
  tiltBaselineRef: ReactNS.MutableRefObject<TiltSample | null>;
}

/**
 * 注册并清理此卡的传感器监听。
 * @param input - 卡片运动驱动与当前配置读取器。
 * @returns 监听器清理函数；浏览器不支持传感器时为 `undefined`。
 */
export function bindCardSensorMotion(input: CardSensorMotionInput): (() => void) | undefined {
  const {
    applyVelocityRef,
    box,
    flight,
    isDragging,
    physics,
    placeTarget,
    stopMove,
    suspendTarget,
    tiltBaselineRef,
    tiltSampleRef,
  } = input;
  if (!canReadMotionSensors()) return undefined;

  const offTilt = subscribeTilt((sample) => {
    const currentPhysics = physics();
    if (currentPhysics?.tiltGravity !== true) {
      tiltSampleRef.current = null;
      tiltBaselineRef.current = null;
      // 只停常驻，避免持续采样把正在飞的抛掷按掉。
      if (flight.isHeld()) {
        flight.stop();
        const currentBox = box();
        if (currentBox) placeTarget(currentBox);
      }
      return;
    }
    if (tiltBaselineRef.current === null) tiltBaselineRef.current = sample;
    tiltSampleRef.current = sample;
    if (isDragging() || flight.isFlying()) return;
    const vector = tiltGravity(sample, tiltBaselineRef.current, currentPhysics?.gravity ?? 0);
    // 平放或处于死区时不启动常驻循环，免得它无法自然停下。
    if (vector.gx === 0 && vector.gy === 0) return;
    // 先停走位和跟随，避免两套驱动同时写位置或碰撞快照。
    stopMove();
    suspendTarget();
    flight.startHeld();
  });
  const offShake = subscribeShake((ax, ay, az) => {
    const currentPhysics = physics();
    if (currentPhysics?.shakeThrow !== true || isDragging()) return;
    const impulse = shakeImpulse(ax, ay, az, currentPhysics.throwPower ?? 1);
    if (impulse !== null) applyVelocityRef.current(impulse.vx, impulse.vy, 'add');
  });
  return () => {
    offTilt();
    offShake();
    flight.stop();
  };
}
