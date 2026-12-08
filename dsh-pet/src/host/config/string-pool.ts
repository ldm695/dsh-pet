/** 将不可信配置值收窄为可用的非空字符串池。 */
export function stringPool(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : [];
}
