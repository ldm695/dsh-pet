/**
 * 睡觉状态（host 半侧内存态）：睡下的宠物从自动来源里摘出去，并拒绝手动触发。
 *
 * 与占用锁（./lock）同一层：都是「这只宠物此刻不归日常流程管」的会话状态，重启即空、不进配置。
 * 区别：锁是第三方租约、有 TTL；睡觉是用户意图、没有期限，只有唤醒才结束。
 * 不负责渲染：叶子里的三段动画名是渲染端唯一真相，播放与时机由前端执行。
 * 必须始终成立：进睡时三段名字一起写定；醒来只清状态，不留半套。
 * @module dsh-pet/src/host/sleep
 */
import type { StateSurface } from '../shared/state-types.ts';
import type { SleepSetNames } from './sleep-selection.ts';

export { pickSleepNames, pickSleepText, sleepTextsOf } from './sleep-selection.ts';
export type { SleepSetNames, SleepTexts } from './sleep-selection.ts';

/** 写进 `pets.<id>.sleep` 的载荷；`sleeping: false` 也要写，渲染端靠它收尾。 */
export type SleepLeafData =
  ({ sleeping: true } & SleepSetNames & { restored?: true }) | { sleeping: false; targetSurface?: StateSurface };

/** 睡觉状态表（一个插件实例一个；进程内内存态，宿主重启即醒）。 */
export class SleepStore {
  // 用 declare + 构造器赋值：类字段初始化器会降级出 @oxc-project/runtime 外部 helper，
  // 而它是未声明的依赖，会被 prepack 门禁拦下（同 ./state、./lock 的约定）。
  /** petId → 本次睡觉挑中的那套名字。 */
  declare private readonly sets: Map<string, SleepSetNames>;
  /** 状态变化时同步叶子（进睡 / 醒来 / 批量唤醒都走它）。 */
  declare private readonly onChange: (petId: string, data: SleepLeafData) => void;

  constructor(opts?: { onChange?: (petId: string, data: SleepLeafData) => void }) {
    this.sets = new Map();
    this.onChange = opts?.onChange ?? ((): void => {});
  }

  /** 这只宠物此刻是否在睡。 */
  sleeping(petId: string): boolean {
    return this.sets.has(petId);
  }

  /** 本次睡觉挑中的那套名字；没睡时 null。 */
  setOf(petId: string): SleepSetNames | null {
    return this.sets.get(petId) ?? null;
  }

  /**
   * 进睡。已经在睡时保持原套、不重写叶子——重复调用（接口被连点、命令与菜单同时触发）
   * 不该把动画从头放一遍。
   * @returns 这次是否真的进入了睡觉状态。
   */
  enter(petId: string, set: SleepSetNames): boolean {
    if (this.sets.has(petId)) return false;
    this.sets.set(petId, set);
    this.onChange(petId, { sleeping: true, ...set });
    return true;
  }

  /** 恢复稳定睡眠态：直接同步为循环段，不触发入睡过渡。 */
  restore(petId: string, set: SleepSetNames): boolean {
    if (this.sets.has(petId)) return false;
    this.sets.set(petId, set);
    this.onChange(petId, { sleeping: true, ...set, restored: true });
    return true;
  }

  /**
   * 醒来。
   * @returns 这次是否真的从睡眠状态退出（没在睡 = 幂等空操作）。
   */
  wake(petId: string, targetSurface?: StateSurface): boolean {
    if (!this.sets.delete(petId)) return false;
    this.onChange(petId, { sleeping: false, ...(targetSurface ? { targetSurface } : {}) });
    return true;
  }

  /** 全部唤醒（插件卸载 / 桌面 Helper 重启路径）：否则渲染端要一直停在睡姿。 */
  wakeAll(): void {
    for (const petId of [...this.sets.keys()]) this.wake(petId);
  }

  /** 当前是否有任意宠物在睡（余额全局拉取据此决定要不要整拍跳过）。 */
  anySleeping(): boolean {
    return this.sets.size > 0;
  }

  /** 在睡的宠物 id（测试与日志用；顺序不保证）。 */
  ids(): string[] {
    return [...this.sets.keys()];
  }
}
