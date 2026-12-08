/** 桌宠占用租约的 HTTP 路由。
 * @module dsh-pet/src/host/routes/lock
 */
import { readAllConfig } from '../config.ts';
import type { RouteResult } from '../http.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';
import { failResult, invalidJson, methodNotAllowed, okResult } from './result.ts';

type LockRouteDeps = Pick<PetRouteDeps, 'configPaths' | 'lock' | 'requirePet' | 'sleep'>;

/** 处理取锁、续期与释放。 */
export async function handleLockRoutes(deps: LockRouteDeps, input: RouteInput): Promise<RouteResult | undefined> {
  const { configPaths, lock, requirePet, sleep } = deps;
  const { body, method, rest, url } = input;
  if (rest !== 'lock' && rest !== 'lock/release') return undefined;

  // 取锁 / 续期二合一，POST /lock/release?pet= 释放。一把锁、全有全无。
  // 与 /playback 的分工：那个是点播回执，这个是控制租约。
  if (method !== 'POST') return methodNotAllowed();
  let parsed: unknown;
  try {
    parsed = JSON.parse(body ?? 'null');
  } catch {
    return invalidJson();
  }
  const o = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  try {
    // 释放不校验显示端，避免宠物中途隐藏后撤不掉租约。
    const isRelease = rest === 'lock/release';
    const who = requirePet(url.searchParams, () => readAllConfig(configPaths), { surface: !isRelease });
    if (!who.ok) return who.res;
    const petId = who.petId;
    if (isRelease) {
      const d = lock.release({ petId, lockId: o.lockId, force: o.force });
      if (!d.ok) {
        return failResult(d.reason, d.message, d.reason === 'lock-lost' ? { cause: d.cause } : undefined);
      }
      // 当前没有锁同样成功，释放意图已经满足。
      return okResult({ ok: true });
    }
    const targetSurface = url.searchParams.get('activity') === 'baifan' ? 'web' : undefined;
    const d = lock.acquire({ petId, lockId: o.lockId, ttl: o.ttl, targetSurface });
    if (!d.ok) {
      const extra: Record<string, unknown> = {};
      if (d.reason === 'locked') extra.expiresAt = d.expiresAt;
      if (d.reason === 'lock-lost') extra.cause = d.cause;
      return failResult(d.reason, d.message, extra);
    }
    // 取锁会唤醒睡眠宠物，避免它保留睡姿响应外部指令。
    sleep.wake(petId, targetSurface);
    return okResult({ ok: true, lockId: d.lockId, petId: d.petId, expiresAt: d.expiresAt });
  } catch (e) {
    return failResult('generate-error', e instanceof Error ? e.message : String(e));
  }
}
