/**
 * 姿态与启动恢复接口：当前实况、两端持久姿态和睡眠状态读取。
 * @module dsh-pet/src/host/routes/pose
 */
import { readAllConfig } from '../config.ts';
import { normalizePoseInput } from '../pose.ts';
import { displayCovers } from '../surface.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';
import type { RouteResult } from '../http.ts';
import { failResult, invalidJson, methodNotAllowed, okResult } from './result.ts';

type PoseRouteDeps = Pick<PetRouteDeps, 'configPaths' | 'pose' | 'runtimeMemory' | 'sleep' | 'requirePet'>;

/** 桌面与网页的姿态读写：持久槽彼此独立，旧 GET /pose 只保留桌面实况语义。 */
export async function handlePoseRoutes(deps: PoseRouteDeps, input: RouteInput): Promise<RouteResult | undefined> {
  const { configPaths, pose, runtimeMemory, sleep, requirePet } = deps;
  const { body, method, rest, url } = input;

  // 启动恢复用的窄接口，不暴露配置与其它用户数据。
  if (rest === 'runtime-memory') {
    if (method !== 'GET') return methodNotAllowed();
    const surface = url.searchParams.get('surface');
    if (surface !== 'desktop' && surface !== 'web') {
      return failResult('bad-request', 'surface 必须是 desktop / web');
    }
    try {
      const who = requirePet(url.searchParams, () => readAllConfig(configPaths));
      if (!who.ok) return who.res;
      if (!displayCovers(surface, String(who.pet.display ?? ''))) {
        return failResult('pet-not-displayed', who.petId + ' 未显示在 ' + surface + ' 端');
      }
      const memory = runtimeMemory.get(who.petId);
      return okResult({
        ok: true,
        petId: who.petId,
        pose: memory?.poses?.[surface] ?? null,
        sleeping: memory?.sleeping === true,
        sleepSet: sleep.setOf(who.petId),
      });
    } catch (error) {
      return failResult('generate-error', error instanceof Error ? error.message : String(error));
    }
  }

  // GET /pose 是桌面实况兼容读端点；POST /pose/report 接收两端变化上报。
  if (rest !== 'pose' && rest !== 'pose/report') return undefined;
  const isReport = rest === 'pose/report';
  if (isReport && method !== 'POST') return methodNotAllowed();
  if (!isReport && method !== 'GET') return methodNotAllowed();

  let parsedPose: unknown;
  if (isReport) {
    try {
      parsedPose = JSON.parse(body ?? 'null');
    } catch {
      return invalidJson();
    }
  }
  try {
    const who = requirePet(url.searchParams, () => readAllConfig(configPaths));
    if (!who.ok) return who.res;
    if (isReport) {
      const parsed = normalizePoseInput(parsedPose);
      if (!parsed.ok) return failResult(parsed.reason, parsed.message);
      const surface = url.searchParams.get('surface') ?? 'desktop';
      if (surface !== 'desktop' && surface !== 'web') {
        return failResult('bad-request', 'surface 必须是 desktop / web');
      }
      if (!displayCovers(surface, String(who.pet.display ?? ''))) {
        return failResult('pet-not-displayed', who.petId + ' 未显示在 ' + surface + ' 端');
      }
      runtimeMemory.setPose(who.petId, surface, { ...parsed.pose, updatedAt: Date.now() });
      if (surface === 'desktop') pose.set(who.petId, parsed.pose);
      return okResult({ ok: true });
    }

    const display = String(who.pet.display ?? '');
    if (!displayCovers('desktop', display)) {
      return failResult(
        'pet-not-displayed',
        who.petId + ' 的显示模式是 ' + display + '；桌面端实况只对 display 含 desktop 的宠物有',
        { display },
      );
    }
    const snapshot = pose.get(who.petId);
    if (snapshot === undefined) {
      return failResult('pose-unavailable', '还没收到过这只宠物的桌面端实况（桌面端没起来，或刚重启还没来得及上报）');
    }
    return okResult({ ok: true, petId: who.petId, ...snapshot });
  } catch (error) {
    return failResult('generate-error', error instanceof Error ? error.message : String(error));
  }
}
