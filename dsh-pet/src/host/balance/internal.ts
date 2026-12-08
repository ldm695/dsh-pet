/**
 * 余额服务商共享的网络策略与基础字段校验。
 *
 * 只给 ./providers/* 使用，不含服务商知识，也不负责注册与路由。
 * 统一 20s 超时加 3 次重试：目标端点多为境外，实测会间歇性超时。
 * 依赖全局 fetch；始终成立：必填字段缺失或非法一律抛错，绝不静默当 0。
 *
 * @module dsh-pet/src/host/balance/internal
 */
/** 单次抓取超时（ms）。 */
const FETCH_TIMEOUT_MS = 20_000;
/** 单次抓取失败后的重试次数（间隔 0.8s）。 */
const RETRIES = 3;

/** 发起一次带超时的 fetch；失败抛错，是否重试由调用方决定。 */
async function fetchOnce(url: string, key: string): Promise<Response> {
  return fetch(url, {
    headers: { Authorization: 'Bearer ' + key, 'User-Agent': 'dsh-pet-balance' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
}

/** 带重试地抓取；全部失败时抛出最后一次错误。 */
export async function fetchWithRetry(url: string, key: string): Promise<Response> {
  let last: unknown;
  for (let i = 0; i <= RETRIES; i++) {
    try {
      return await fetchOnce(url, key);
    } catch (e) {
      last = e;
      if (i < RETRIES) await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/** 必填数值：无法数值化或非有限数时抛错，不静默当 0。 */
export function num(value: unknown, what: string): number {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error('dsh-pet: 余额数据非法字段 ' + what);
  return n;
}

/** 必填字符串：非空才通过，否则抛错。 */
export function str(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new Error('dsh-pet: 余额数据非法字段 ' + what);
  return value;
}

/** 可选数值：缺失、空或非法时返回 undefined（必填字段用 num）。 */
export function looseNum(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}
