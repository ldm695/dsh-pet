/**
 * 通用的有限非负数判定；调用方若要接受数字字符串，应先在本地显式转换。
 * @module dsh-pet/src/shared/numeric-validation
 */

/** 判断值是否为有限的非负数字。 */
export function isFiniteNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
