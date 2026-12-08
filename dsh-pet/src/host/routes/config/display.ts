/**
 * 单只/批量宠物的显示状态（POST /pet-display、POST /pet-display/bulk）。
 *
 * 桌面与网页分别由 `desktopVisible`、`webVisible` 两个布尔位控制；旧 `display` 仍可作为
 * 原子四态补丁使用，并在读取/写回时派生成兼容值。层归属由宿主按全局唯一 id 反查。
 * @module dsh-pet/src/host/routes/config/display
 */
import { findPetInstance, readAllConfig, saveUserConfig } from '../../config.ts';
import { mkdir, writeFile } from 'node:fs/promises';
import { type RouteResult } from '../../http.ts';
import type { PetRouteDeps, RouteInput } from '../types.ts';
import { resolveConfigLayer } from './layer.ts';
import {
  applyPetVisibilityPatch,
  readPetVisibility,
  visibilityFromDisplay,
  type PetVisibility,
} from '../../../shared/pet-display.ts';
import { failResult, invalidJson, methodNotAllowed, okResult } from '../result.ts';

type DisplayPayload = {
  display?: unknown;
  desktopVisible?: unknown;
  webVisible?: unknown;
};

type DisplayRouteDeps = Pick<
  PetRouteDeps,
  'configPaths' | 'lock' | 'petConfigDir' | 'requestRestart' | 'state' | 'userConfigPath' | 'userRoot'
>;

function hasDisplayPatch(payload: DisplayPayload): boolean {
  return payload.display !== undefined || payload.desktopVisible !== undefined || payload.webVisible !== undefined;
}

function displayPatchShapeValid(payload: DisplayPayload): boolean {
  const hasDesktop = payload.desktopVisible !== undefined;
  const hasWeb = payload.webVisible !== undefined;
  if (payload.display !== undefined) {
    if (hasDesktop || hasWeb || !visibilityFromDisplay(payload.display)) return false;
  }
  if (hasDesktop && typeof payload.desktopVisible !== 'boolean') return false;
  if (hasWeb && typeof payload.webVisible !== 'boolean') return false;
  return hasDisplayPatch(payload);
}

/** 写完显示补丁后统一发布配置变化、撤锁与重启副作用。 */
async function commitDisplayWrites(
  deps: DisplayRouteDeps,
  input: RouteInput,
  writes: readonly { path: string; dir: string; body: string }[],
  desktopChanged: boolean,
  hideLockedIds: Iterable<string>,
): Promise<RouteResult> {
  try {
    for (const write of writes) {
      await mkdir(write.dir, { recursive: true });
      await writeFile(write.path, write.body, 'utf8');
    }
  } catch (e) {
    return failResult('generate-error', e instanceof Error ? e.message : String(e));
  }

  deps.state.writeSection('config', {});
  for (const id of hideLockedIds) deps.lock.release({ petId: id, force: true });
  if (desktopChanged && input.url.searchParams.get('deferRestart') !== '1') void deps.requestRestart();
  return okResult(readAllConfig(deps.configPaths));
}

/**
 * 批量修改多只宠物；支持只切桌面或网页的一端布尔位，同一配置层只写一次。
 * 只有桌面可见性实际变化时才需要重启桌面 Helper；网页端只通过配置版本信号重拉。
 */
export async function setPetsDisplay(deps: DisplayRouteDeps, input: RouteInput): Promise<RouteResult> {
  if (input.method !== 'POST') return methodNotAllowed();
  let payload: DisplayPayload & { ids?: unknown };
  try {
    payload = JSON.parse(input.body ?? '') as typeof payload;
  } catch {
    return invalidJson();
  }
  const ids = Array.isArray(payload.ids)
    ? [
        ...new Set(
          payload.ids
            .filter((id): id is string => typeof id === 'string')
            .map((id) => id.trim())
            .filter(Boolean),
        ),
      ]
    : [];
  if (!ids.length) return failResult('pet-required', 'ids 至少要包含一只宠物');
  if (!hasDisplayPatch(payload)) {
    return failResult('bad-request', '必须提供 display，或只提供 desktopVisible / webVisible 中的一项');
  }
  if (!displayPatchShapeValid(payload)) {
    return failResult('bad-request', 'display 必须单独使用且为 web/desktop/both/none；布尔位必须是布尔值');
  }

  let merged: Record<string, Record<string, unknown>>;
  try {
    merged = readAllConfig(deps.configPaths);
  } catch (e) {
    return failResult('generate-error', e instanceof Error ? e.message : String(e));
  }

  const groups = new Map<string, Map<string, PetVisibility>>();
  const hideLockedIds = new Set<string>();
  let desktopChanged = false;
  for (const id of ids) {
    const hit = findPetInstance(merged, id);
    if (!hit) return failResult('unknown-pet', `没有这只桌宠：${id}`);
    const before = readPetVisibility(hit.pet);
    if (!before) return failResult('generate-error', `宠物「${id}」的当前显示状态非法`);
    const next = applyPetVisibilityPatch(hit.pet, payload);
    if (!next) return failResult('bad-request', `宠物「${id}」的显示状态补丁非法`);
    desktopChanged ||= before.desktopVisible !== next.desktopVisible;
    if (!next.desktopVisible && !next.webVisible) hideLockedIds.add(id);
    if (!groups.has(hit.entry)) groups.set(hit.entry, new Map());
    groups.get(hit.entry)?.set(id, next);
  }

  const writes: Array<{ path: string; dir: string; body: string }> = [];
  for (const [entry, visibilityById] of groups) {
    const resolved = resolveConfigLayer(deps, entry);
    if (!resolved.ok) return failResult('generate-error', `宠物条目配置文件找不到：${entry}`);
    const conf = merged[entry];
    const pets = Array.isArray(conf?.pets) ? (conf.pets as Record<string, unknown>[]) : [];
    const clean = saveUserConfig(
      {
        pets: pets.map((pet) => {
          const visibility = visibilityById.get(String(pet.id));
          return visibility ? { ...pet, ...visibility } : pet;
        }),
      },
      resolved.layer.existing,
    );
    if (!clean) return failResult('bad-request', `宠物配置非法：${entry}`);
    writes.push({ path: resolved.layer.path, dir: resolved.layer.dir, body: JSON.stringify(clean, null, 2) });
  }

  return commitDisplayWrites(deps, input, writes, desktopChanged, hideLockedIds);
}

/**
 * 改一只宠物的完整显示状态或单独一端；返回改动后的成品聚合。
 */
export async function setPetDisplay(deps: DisplayRouteDeps, input: RouteInput): Promise<RouteResult> {
  if (input.method !== 'POST') return methodNotAllowed();
  let payload: DisplayPayload & { id?: unknown };
  try {
    payload = JSON.parse(input.body ?? '') as typeof payload;
  } catch {
    return invalidJson();
  }
  const petId = typeof payload.id === 'string' ? payload.id.trim() : '';
  if (!petId) return failResult('pet-required', 'pet 必填：要指定操作哪只桌宠');
  if (!hasDisplayPatch(payload)) {
    return failResult('bad-request', '必须提供 display，或只提供 desktopVisible / webVisible 中的一项');
  }
  if (!displayPatchShapeValid(payload)) {
    return failResult('bad-request', 'display 必须单独使用且为 web/desktop/both/none；布尔位必须是布尔值');
  }

  let merged: Record<string, Record<string, unknown>>;
  try {
    merged = readAllConfig(deps.configPaths);
  } catch (e) {
    return failResult('generate-error', e instanceof Error ? e.message : String(e));
  }
  const hit = findPetInstance(merged, petId);
  if (!hit) return failResult('unknown-pet', `没有这只桌宠：${petId}`);
  const before = readPetVisibility(hit.pet);
  if (!before) return failResult('generate-error', `宠物「${petId}」的当前显示状态非法`);
  const nextVisibility = applyPetVisibilityPatch(hit.pet, payload);
  if (!nextVisibility) return failResult('bad-request', '显示状态补丁非法');
  const desktopChanged = before.desktopVisible !== nextVisibility.desktopVisible;

  const resolved = resolveConfigLayer(deps, hit.entry);
  if (!resolved.ok) return failResult('generate-error', `宠物条目配置文件找不到：${hit.entry}`);
  const layer = resolved.layer;
  const layerPets = Array.isArray(hit.conf.pets) ? (hit.conf.pets as Record<string, unknown>[]) : [];
  const pets = layerPets.map((p) => (String(p.id) === petId ? { ...p, ...nextVisibility } : p));
  const clean = saveUserConfig({ pets }, layer.existing);
  if (!clean) return failResult('bad-request', '宠物配置非法');
  const write = { path: layer.path, dir: layer.dir, body: JSON.stringify(clean, null, 2) };
  const hideLockedIds = !nextVisibility.desktopVisible && !nextVisibility.webVisible ? [petId] : [];
  return commitDisplayWrites(deps, input, [write], desktopChanged, hideLockedIds);
}
