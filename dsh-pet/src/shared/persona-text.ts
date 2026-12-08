/**
 * 实例人设回落到所属条目人设的共享规则。
 * @module dsh-pet/src/shared/persona-text
 */

/** 实例级非空白字符串覆盖条目级值，其余情况回落；实例原文不 trim。 */
export function resolvePersonaText(own: unknown, entry: unknown): string {
  if (typeof own === 'string' && own.trim() !== '') return own;
  return typeof entry === 'string' ? entry : '';
}
