/**
 * 设置页模型目录：从宿主 LLM 服务读取可配置服务商与模型。
 * @module dsh-pet/src/host/routes/models
 */
import type { RouteResult } from '../http.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';
import { failResult, methodNotAllowed, okResult } from './result.ts';

type ModelRouteDeps = Pick<PetRouteDeps, 'ctx'>;

/** 可选模型清单：与 DSH 模型选择器同源；单个服务商失败只留空，不拖垮整张清单。 */
export async function handleModelRoutes(deps: ModelRouteDeps, input: RouteInput): Promise<RouteResult | undefined> {
  const { rest, method } = input;
  if (rest !== 'models') return undefined;
  if (method !== 'GET') return methodNotAllowed();

  try {
    const llm = deps.ctx.llm as
      | {
          listProviders?: () => Array<{ id?: unknown; name?: unknown }>;
          listConfigurableProviders?: () => Array<{ provider?: unknown; displayName?: unknown }>;
          listModels?: (provider: string) => Promise<Array<{ id?: unknown; name?: unknown }>>;
        }
      | undefined;
    const named = (id: unknown, name: unknown): { id: string; name: string } => {
      const providerId = String(id ?? '');
      return { id: providerId, name: String(name ?? '') || providerId };
    };
    let providers = (typeof llm?.listProviders === 'function' ? llm.listProviders() : []).map((provider) =>
      named(provider?.id, provider?.name),
    );
    if (providers.length === 0 && typeof llm?.listConfigurableProviders === 'function') {
      providers = llm.listConfigurableProviders().map((provider) => named(provider?.provider, provider?.displayName));
    }
    providers = providers.filter((provider) => provider.id);
    const catalog = await Promise.all(
      providers.map(async (provider) => {
        let models: Array<{ id: string; name: string }> = [];
        try {
          const list = await llm?.listModels?.(provider.id);
          models = (Array.isArray(list) ? list : [])
            .map((model) => named(model?.id, model?.name))
            .filter((model) => model.id);
        } catch {
          /* 单个服务商列不出模型：留空即可（下拉框里该服务商只有「跟随当前对话」可选） */
        }
        return { ...provider, models };
      }),
    );
    return okResult({ providers: catalog });
  } catch (error) {
    // 模型目录取不到是依赖不可用（宿主没提供 llm 适配器 / 全部列模型失败），不是传输层故障。
    return failResult('generate-error', error instanceof Error ? error.message : String(error));
  }
}
