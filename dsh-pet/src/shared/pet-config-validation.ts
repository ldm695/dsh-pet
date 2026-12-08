/**
 * 宠物配置中的尺寸与位置数值约束；Host 和设置表单共用校验，输入归一化仍由各自负责。
 * @module dsh-pet/src/shared/pet-config-validation
 */

/** 桌宠画框宽度必须是正的有限数字。 */
export function isPetSizeValid(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** 横纵偏移都必须是有限数字；负数合法，可让桌宠部分位于屏幕外。 */
export function arePetPositionOffsetsValid(marginX: unknown, marginY: unknown): boolean {
  return (
    typeof marginX === 'number' && Number.isFinite(marginX) && typeof marginY === 'number' && Number.isFinite(marginY)
  );
}
