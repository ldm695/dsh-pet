/**
 * 固定聚焦点的单字段即时持久化路由。
 * @module dsh-pet/src/host/routes/config/grouping-center-save
 */
import { persistGroupingFixedCenter, readAllConfig } from '../../config.ts';
import type { RouteResult } from '../../http.ts';
import type { PetRouteDeps, RouteInput } from '../types.ts';
import { failResult, invalidJson, okResult } from '../result.ts';

type GroupingCenterSaveDeps = Pick<PetRouteDeps, 'configPaths' | 'ctx' | 'state' | 'requestRestart'>;

/** 保存手动选取的固定中心，不触碰设置页其余未保存草稿。 */
export async function saveGroupingFixedCenter(deps: GroupingCenterSaveDeps, input: RouteInput): Promise<RouteResult> {
  const { configPaths, ctx } = deps;
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.body ?? '');
  } catch {
    return invalidJson();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return invalidJson();
  try {
    const result = persistGroupingFixedCenter(configPaths, (parsed as Record<string, unknown>).groupingFixedCenter);
    if (result === 'invalid') return failResult('bad-request', 'groupingFixedCenter 必须是 0–1 的归一化坐标');
    if (result === 'unparsable') {
      return failResult('user-config-unparsable', '用户配置无法解析，未写入固定聚焦点');
    }
    deps.state.writeSection('config', {});
    if (input.url.searchParams.get('deferRestart') !== '1') void deps.requestRestart();
    return okResult(readAllConfig(configPaths));
  } catch (e) {
    ctx.logger?.warn?.(`[dsh-pet] fixed grouping center save failed: ${e instanceof Error ? e.message : String(e)}`);
    return failResult('generate-error', 'failed to save fixed grouping center');
  }
}
