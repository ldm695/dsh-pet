/**
 * 严格解码规范 Base64，避免 Buffer 静默忽略非法字符。
 * @module dsh-pet/src/host/canonical-base64
 */

/**
 * 解码后重新编码必须与输入完全相同，调用方负责字段形状、长度上限和错误文案。
 * @param encoded - 未解码的 Base64 字符串。
 * @returns 非空且规范的字节串；非法或空输入返回 undefined。
 */
export function decodeCanonicalBase64(encoded: string): Buffer | undefined {
  const bytes = Buffer.from(encoded, 'base64');
  return bytes.length > 0 && bytes.toString('base64') === encoded ? bytes : undefined;
}
