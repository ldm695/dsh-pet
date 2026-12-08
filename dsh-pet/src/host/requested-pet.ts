/**
 * HTTP/IPC 决策层共同使用的指定宠物解析契约。
 * @module dsh-pet/src/host/requested-pet
 */
import { findPetInstance } from './config.ts';

export type RequestedPetFailure = 'pet-required' | 'unknown-pet';

export type RequestedPetIdResult = { ok: true; petId: string } | { ok: false; reason: 'pet-required'; message: string };

export type RequestedPetResolution =
  | {
      ok: true;
      petId: string;
      entry: string;
      conf: Record<string, unknown>;
      pet: Record<string, unknown>;
    }
  | { ok: false; reason: RequestedPetFailure; message: string };

/** 只解析调用方指定的 ID，不触发配置读取。 */
export function parseRequestedPetId(requested: unknown): RequestedPetIdResult {
  const petId = String(requested ?? '').trim();
  if (!petId) return { ok: false, reason: 'pet-required', message: 'pet 必填：要指定操作哪只桌宠' };
  return { ok: true, petId };
}

/** 在已解析的配置快照里查找指定实例，并返回所属条目。 */
export function lookupRequestedPet(
  cfg: Record<string, Record<string, unknown>>,
  petId: string,
): RequestedPetResolution {
  const found = findPetInstance(cfg, petId);
  if (!found) return { ok: false, reason: 'unknown-pet', message: '没有这只桌宠：' + petId };
  return { ok: true, petId, ...found };
}

/** 空值和未知 id 使用三个桌宠指令端点一致的失败分类与文案。 */
export function resolveRequestedPet(
  cfg: Record<string, Record<string, unknown>>,
  requested: unknown,
): RequestedPetResolution {
  const parsed = parseRequestedPetId(requested);
  return parsed.ok ? lookupRequestedPet(cfg, parsed.petId) : parsed;
}
