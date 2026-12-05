/**
 * “锁定在当前屏幕”与“聚集模式”的设置交互互斥规则。
 *
 * 两个开关都只读取当前表单状态；确认后的实际写入仍由设置页外壳负责。
 */

export type ModeConflictDialog = 'confineDisablesGrouping' | 'groupingDisablesConfine';

export interface ModeSwitchState {
  confineToScreen: boolean;
  groupingEnabled: boolean;
}

/**
 * 返回开启操作需要触发的确认场景；不需要确认时返回 `null`。
 *
 * @param key - 正在切换的字段。
 * @param value - 切换后的值。
 * @param state - 当前两个开关的状态。
 * @returns 需要弹出的互斥确认场景，或 `null`。
 */
export function getModeConflictDialog(key: string, value: boolean, state: ModeSwitchState): ModeConflictDialog | null {
  if (!value) return null;
  if (key === 'confineToScreen' && state.groupingEnabled) return 'confineDisablesGrouping';
  if (key === 'groupingEnabled' && state.confineToScreen) return 'groupingDisablesConfine';
  return null;
}
