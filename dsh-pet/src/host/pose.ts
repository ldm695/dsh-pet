/**
 * 桌面端「实况」（位置 + 朝向）的内存快照。
 *
 * 负责收窄渲染端上报，并按宠物存一份最近的位置供旧 GET /pose 端点读取：桌面端一窗一只。
 * 上报是变化时推 + 节流，不是轮询；此兼容快照只存内存，不写 /state。
 * 启动恢复用的持久记录由 runtime-memory.ts 管理，desktop/web 分槽，不在此模块处理。
 * 依赖无（纯内存态，宿主重启即空），字段名与坐标口径与网页端兼容。
 * 始终成立：快照没有 TTL，updatedAt 是调用方判断这份实况有多新的唯一依据。
 * 契约见 API.md 与 openapi.yaml。
 *
 * @module dsh-pet/src/host/pose
 */

import type { PetFacing, PetFacingY } from '../shared/state-types.ts';

/** 朝向（与 POST /anim 的 facing、shared/state.ts 的 PetFacing 同词）。 */
export type PoseFacing = PetFacing;
export type PoseFacingY = PetFacingY;

/** 一份实况快照（GET /pose 的响应体即它的浅拷贝 + ok / petId）。 */
export interface PoseSnapshot {
  /** 宠物中心的归一化横坐标（与 POST /position 同口径，贴边时可能略出界）。 */
  x: number;
  /** 宠物中心的归一化纵坐标，口径同 x。 */
  y: number;
  /** 朝向。 */
  facing: PoseFacing;
  facingY?: PoseFacingY;
  /** 渲染端上报的时刻（epoch 毫秒），调用方据此判断这份实况有多新。 */
  updatedAt: number;
}

/** 可写入快照的三元组（收窄之后）。 */
export type PoseInput = { x: number; y: number; facing: PoseFacing; facingY?: PoseFacingY };

/**
 * 收窄渲染端上报的 { x, y, facing }。
 *
 * 与 /position 的越界夹取不同，这里不做范围夹取：宠物被拖到屏幕边缘时中心点本来就可能略微出界，
 * 夹取会让读回来的值对不上眼睛；但非有限数字（NaN / Infinity）一律拒，那种值喂回去只会把渲染端
 * 的位置算坏。
 */
export function normalizePoseInput(
  raw: unknown,
): { ok: true; pose: PoseInput } | { ok: false; reason: 'bad-request'; message: string } {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  if (!o) return { ok: false, reason: 'bad-request', message: '请求体必须是对象：{ x, y, facing }' };
  if (typeof o.x !== 'number' || !Number.isFinite(o.x)) {
    return { ok: false, reason: 'bad-request', message: 'x 必须是有限数字（归一化横坐标）' };
  }
  if (typeof o.y !== 'number' || !Number.isFinite(o.y)) {
    return { ok: false, reason: 'bad-request', message: 'y 必须是有限数字（归一化纵坐标）' };
  }
  if (o.facing !== 'left' && o.facing !== 'right') {
    return { ok: false, reason: 'bad-request', message: 'facing 必须是 left / right' };
  }
  if (o.facingY !== undefined && o.facingY !== 'up' && o.facingY !== 'down') {
    return { ok: false, reason: 'bad-request', message: 'facingY 必须是 up / down' };
  }
  return {
    ok: true,
    pose: { x: o.x, y: o.y, facing: o.facing, ...(o.facingY === undefined ? {} : { facingY: o.facingY }) },
  };
}

/** 实况快照表（一个插件实例一个；进程内内存态，宿主重启即空）。 */
export class PoseStore {
  // 用 declare + 构造器赋值：类字段初始化器会降级出 @oxc-project/runtime 外部 helper，
  // 而它是未声明的依赖，会被 prepack 门禁拦下（同 ./state、./playback、./lock）。
  /** petId → 最近一次实况。 */
  declare private readonly byPet: Map<string, PoseSnapshot>;
  /** 取当前时刻（可注入：单测不用真等时间）。 */
  declare private readonly now: () => number;

  constructor(opts?: { now?: () => number }) {
    this.byPet = new Map();
    this.now = opts?.now ?? Date.now;
  }

  /** 覆盖一只宠物的实况，返回落定的快照。 */
  set(petId: string, pose: PoseInput): PoseSnapshot {
    const snap: PoseSnapshot = {
      x: pose.x,
      y: pose.y,
      facing: pose.facing,
      ...(pose.facingY === undefined ? {} : { facingY: pose.facingY }),
      updatedAt: this.now(),
    };
    this.byPet.set(petId, snap);
    return snap;
  }

  /** 读最近一次实况；从没上报过返回 undefined（路由回 pose-unavailable）。 */
  get(petId: string): PoseSnapshot | undefined {
    return this.byPet.get(petId);
  }

  /** 当前快照数（测试 / 观测用）。 */
  count(): number {
    return this.byPet.size;
  }
}
