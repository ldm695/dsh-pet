/**
 * 语音 provider 共用的字段校验。
 * @module dsh-pet/src/host/voice/validation
 */

/** 判断值是否为去除首尾空白后仍有内容的字符串。 */
export function isFilledString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** 判断值是否符合 provider id 的 kebab-case 约束。 */
export function isProviderId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(value);
}
