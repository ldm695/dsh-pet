/**
 * 聚集中心状态读写与桌面短时标记请求。
 * @module dsh-pet/src/host/routes/grouping
 */
import type { RouteResult } from '../http.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';
import type { GroupingSurface } from '../grouping-center.ts';
import { topFieldValid } from '../config/validate.ts';
import { failResult, invalidJson, methodNotAllowed, okResult } from './result.ts';

type GroupingRouteDeps = Pick<
  PetRouteDeps,
  'groupingCenter' | 'requestGroupingCenterMarker' | 'requestGroupingCenterRefresh' | 'requestGroupingGather'
>;

function isSurface(value: unknown): value is GroupingSurface {
  return value === 'desktop' || value === 'web';
}

function parseCenter(value: unknown): { x: number; y: number } | null {
  if (!topFieldValid('groupingFixedCenter', value)) return null;
  const point = value as Record<string, unknown>;
  return { x: Number(point.x), y: Number(point.y) };
}

export async function handleGroupingRoutes(
  deps: GroupingRouteDeps,
  input: RouteInput,
): Promise<RouteResult | undefined> {
  if (input.rest === 'grouping-center/gather') {
    if (input.method !== 'POST') return methodNotAllowed();
    if (!deps.requestGroupingGather) return failResult('desktop-runtime-unavailable', '桌面 Helper 当前不可用');
    let oneShot = false;
    if (input.body) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(input.body);
      } catch {
        return invalidJson();
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return invalidJson();
      oneShot = (parsed as Record<string, unknown>).oneShot === true;
    }
    try {
      const result = await deps.requestGroupingGather({ oneShot });
      if (result.ok) return okResult({ ok: true });
      if (result.reason === 'center-unavailable') {
        return failResult('grouping-center-unavailable', '当前没有有效的虚拟中心点，或屏幕布局已变化');
      }
      return failResult('desktop-runtime-unavailable', '未能立即聚集桌宠，请确认桌面 Helper 正在运行');
    } catch {
      return failResult('desktop-runtime-unavailable', '未能立即聚集桌宠，请确认桌面 Helper 正在运行');
    }
  }
  if (input.rest === 'grouping-center/refresh') {
    if (input.method !== 'POST') return methodNotAllowed();
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.body ?? '');
    } catch {
      return invalidJson();
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return invalidJson();
    const payload = parsed as Record<string, unknown>;
    const intervalSec = Number(payload.intervalSec);
    if (!Number.isFinite(intervalSec) || intervalSec <= 0) {
      return failResult('bad-request', 'intervalSec 必须是正数');
    }
    if (!deps.requestGroupingCenterRefresh) {
      return failResult('desktop-runtime-unavailable', '桌面 Helper 当前不可用');
    }
    try {
      const result = await deps.requestGroupingCenterRefresh({
        intervalSec,
        confineToScreen: payload.confineToScreen === true,
        groupingEnabled: payload.groupingEnabled === true,
      });
      if (!result.ok) {
        return failResult(
          result.reason === 'no-display' ? 'grouping-center-unavailable' : 'desktop-runtime-unavailable',
          result.reason === 'no-display' ? '没有可用于刷新虚拟中心的屏幕' : '桌面 Helper 当前不可用',
        );
      }
      return okResult(result);
    } catch {
      return failResult('desktop-runtime-unavailable', '桌面 Helper 当前不可用');
    }
  }
  if (input.rest === 'grouping-center/show') {
    if (input.method !== 'POST') return methodNotAllowed();
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.body ?? '');
    } catch {
      return invalidJson();
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return invalidJson();
    const payload = parsed as Record<string, unknown>;
    deps.groupingCenter.tick();
    const state = deps.groupingCenter.snapshot().desktop;
    const fixedCenterEnabled = payload.fixedCenterEnabled === true;
    const center = parseCenter(fixedCenterEnabled ? payload.fixedCenter : state.center);
    if (!center || (!fixedCenterEnabled && !state.topology)) {
      return failResult('grouping-center-unavailable', '当前没有可显示的虚拟中心点');
    }
    if (!deps.requestGroupingCenterMarker) {
      return failResult('desktop-runtime-unavailable', '桌面 Helper 当前不可用');
    }
    try {
      const result = await deps.requestGroupingCenterMarker({
        center,
        topology: fixedCenterEnabled ? null : state.topology,
      });
      if (!result.ok) {
        return failResult(
          result.reason === 'center-unavailable' ? 'grouping-center-unavailable' : 'desktop-runtime-unavailable',
          result.reason === 'center-unavailable' ? '当前虚拟中心点已失效，请等待中心更新' : '桌面 Helper 当前不可用',
        );
      }
      return okResult({ ok: true });
    } catch {
      return failResult('desktop-runtime-unavailable', '桌面 Helper 当前不可用');
    }
  }
  if (input.rest !== 'grouping-center' && input.rest !== 'grouping-center/report') return undefined;
  if (input.method === 'GET' && input.rest === 'grouping-center') {
    deps.groupingCenter.tick();
    return okResult(deps.groupingCenter.snapshot(), { 'cache-control': 'no-cache, no-store' });
  }
  if (input.method !== 'POST') return methodNotAllowed();
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.body ?? '');
  } catch {
    return invalidJson();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return invalidJson();
  const payload = parsed as Record<string, unknown>;
  const surface = payload.surface;
  const center = parseCenter(payload.center);
  if (!isSurface(surface)) return failResult('bad-request', 'surface 必须是 desktop / web');
  if (!center) return failResult('bad-request', 'center 必须是 0–1 的归一化坐标');
  const topology = typeof payload.topology === 'string' && payload.topology ? payload.topology : null;
  try {
    if (input.rest === 'grouping-center/report') {
      deps.groupingCenter.reportCenter(surface, center, topology ?? '', Number(payload.generation));
    } else {
      deps.groupingCenter.setCenter(surface, center, topology);
    }
    return okResult(deps.groupingCenter.snapshot());
  } catch (error) {
    return failResult('bad-request', error instanceof Error ? error.message : String(error));
  }
}
