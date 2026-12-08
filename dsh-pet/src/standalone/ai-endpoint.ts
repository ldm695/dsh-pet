/** Standalone AI 地址的唯一安全校验，供 HTTP 补丁与持久化配置共用。 */

/** 只接受空值或干净的 HTTP(S) 地址，不允许凭据、查询参数、片段或空白。 */
export function isSafeAiEndpoint(value: string): boolean {
  if (!value) return true;
  if (value !== value.trim() || /[\s\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}
