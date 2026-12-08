/**
 * 外部 JSON 响应字段的基础类型收窄。
 * @module dsh-pet/src/host/response-fields
 */

/** 取普通对象；数组、null 与其它类型返回 `undefined`。 */
export function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** 取原样保留的非空字符串；其它类型或空白串返回 `undefined`。 */
export function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}
