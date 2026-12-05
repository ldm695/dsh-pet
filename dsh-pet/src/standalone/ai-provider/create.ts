/**
 * 独立 AI 服务的装配根：初始化设置存储、维护就绪与暂停状态，把生成通道与连接测试接到门面上。
 *
 * 不解析请求（归 ./request）、不定义限额（归 ./limits）、不写通道细节（归 ./stream 与 ./test-connection）。
 * 必须始终成立：设置读不安全时整体失败，不顺势启用环境里的旧凭据。
 * @module dsh-pet/src/standalone/ai-provider/create
 */
import { type StandaloneLogger } from '../context.ts';
import { createAiConfig, type StandaloneAiPublicSettings, type StandaloneAiSettings } from '../ai-config.ts';
import type {
  AiRuntime,
  AiStore,
  StandaloneAiDependencies,
  StandaloneAiService,
  TestConnectionInput,
} from './types.ts';
import { PROVIDER } from './limits.ts';
import { discoverModels } from './list-models.ts';
import { queryStandaloneBalance } from './balance.ts';
import { createTextStream } from './stream.ts';
import { testAiConnection } from './test-connection.ts';

/**
 * 保存设置：单飞、先中止在途请求，失败即暂停，等下一次保存成功才恢复。
 * @throws 服务已释放、另一次保存正在进行，或存储层校验/落盘失败时。
 */
async function saveSettings(runtime: AiRuntime, store: AiStore, input: unknown): Promise<StandaloneAiPublicSettings> {
  if (runtime.disposed) throw new Error('Standalone AI is disposed.');
  if (runtime.saving) throw new Error('Standalone AI settings are being saved.');
  runtime.saving = true;
  // 保存期间先中止在途请求，避免旧设置继续产生输出。
  runtime.active?.abort();
  try {
    const result = await store.save(input);
    if (!runtime.disposed) runtime.paused = false;
    return result;
  } catch (error) {
    runtime.paused = true;
    throw error;
  } finally {
    runtime.saving = false;
  }
}

/**
 * 创建独立模式 AI 服务。
 * @param home - DSH_HOME。
 * @param logger - 日志出口。
 * @param dependencies - 测试注入的传输与时钟。
 * @returns AI 服务。
 * @throws 设置无法安全读取时抛出。
 */
export function createStandaloneAi(
  home: string,
  logger: StandaloneLogger,
  dependencies: StandaloneAiDependencies = {},
): StandaloneAiService {
  let store: AiStore;
  try {
    store = createAiConfig(home, { codec: dependencies.keyCodec });
  } catch {
    logger.error('Cannot securely load standalone AI settings.');
    // 持久化损坏或权限不安全时不能顺势启用环境里的旧凭据，宁可整体失败。
    throw new Error('Cannot securely load standalone AI settings.');
  }
  const runtime: AiRuntime = {
    store,
    logger,
    fetcher: dependencies.fetch ?? globalThis.fetch.bind(globalThis),
    disposed: false,
    paused: false,
    saving: false,
    active: undefined,
    ready(): boolean {
      if (!store.initialized()) return false;
      const current = store.current();
      return (
        !runtime.disposed &&
        !runtime.paused &&
        !runtime.saving &&
        !!current.model &&
        !!current.baseUrl &&
        !!current.apiKey &&
        matchesVerifiedSettings(current)
      );
    },
  };
  const notInitialized = (): { ok: false; message: string } => ({
    ok: false,
    message: '系统安全存储尚未初始化',
  });
  let verifiedSettings: Pick<StandaloneAiSettings, 'protocol' | 'baseUrl' | 'model' | 'apiKey'> | undefined;
  let discoveredModelProof:
    { protocol: StandaloneAiSettings['protocol']; baseUrl: string; apiKey: string; modelIds: Set<string> } | undefined;
  type EndpointConfig = Pick<StandaloneAiSettings, 'protocol' | 'baseUrl' | 'apiKey'>;
  const matchesEndpoint = (a: EndpointConfig, b: EndpointConfig): boolean =>
    a.protocol === b.protocol && a.baseUrl === b.baseUrl && a.apiKey === b.apiKey;
  function matchesVerifiedSettings(
    settings: Pick<StandaloneAiSettings, 'protocol' | 'baseUrl' | 'model' | 'apiKey'>,
  ): boolean {
    return (
      !!verifiedSettings && matchesEndpoint(verifiedSettings, settings) && verifiedSettings.model === settings.model
    );
  }
  function candidateSettings(
    input: TestConnectionInput,
  ): Pick<StandaloneAiSettings, 'protocol' | 'baseUrl' | 'model' | 'apiKey'> {
    const current = store.current();
    return {
      protocol: (input.protocol ?? current.protocol) as StandaloneAiSettings['protocol'],
      baseUrl: (input.baseUrl !== undefined ? input.baseUrl : current.baseUrl).trim(),
      model: (input.model !== undefined ? input.model : current.model).trim(),
      apiKey: (input.apiKey !== undefined && input.apiKey !== '' ? input.apiKey : current.apiKey).trim(),
    };
  }
  let savedVerification: Promise<{ ok: boolean; message: string; reply?: string }> | undefined;
  const testConnection = async (
    input: TestConnectionInput,
  ): Promise<{ ok: boolean; message: string; reply?: string }> => {
    if (runtime.disposed) return { ok: false, message: '服务已关闭' };
    if (!store.initialized()) return notInitialized();
    const candidate = candidateSettings(input);
    const result = await testAiConnection(runtime.fetcher, store.current(), input);
    if (result.ok) {
      verifiedSettings = candidate;
      if (matchesVerifiedSettings(store.current())) runtime.paused = false;
    } else if (matchesVerifiedSettings(store.current()) && matchesVerifiedSettings(candidate)) {
      verifiedSettings = undefined;
    }
    return result;
  };
  const verifySavedSettings = (): Promise<{ ok: boolean; message: string; reply?: string }> => {
    if (savedVerification) return savedVerification;
    if (!store.initialized()) return Promise.resolve(notInitialized());
    savedVerification = (async () => {
      if (runtime.disposed) return { ok: false, message: '服务已关闭' };
      const candidate = candidateSettings({});
      const result = await discoverModels(runtime.fetcher, store.current(), {});
      if (!result.ok) {
        if (matchesVerifiedSettings(store.current())) verifiedSettings = undefined;
        return { ok: false, message: result.message };
      }
      if (!result.models.some((model) => model.id === candidate.model)) {
        if (matchesVerifiedSettings(store.current())) verifiedSettings = undefined;
        return { ok: false, message: '所选模型不在服务商返回的模型列表中' };
      }
      verifiedSettings = candidate;
      runtime.paused = false;
      return { ok: true, message: '模型列表验证成功，所选模型可用' };
    })().finally(() => {
      savedVerification = undefined;
    });
    return savedVerification;
  };
  const modelOf = (): string => store.current().model;

  const service: StandaloneAiService = {
    initialize: () => store.initialize(),
    currentSelection: () => ({ provider: PROVIDER, model: runtime.ready() ? modelOf() : '' }),
    listProviders: () => (runtime.ready() ? [{ id: PROVIDER, name: 'Standalone AI' }] : []),
    listModels: async (provider) =>
      runtime.ready() && provider === PROVIDER ? [{ id: modelOf(), name: modelOf() }] : [],
    resolveModelInfo: async (provider = PROVIDER, model, signal) => {
      if (!runtime.ready() || signal?.aborted || provider !== PROVIDER) return undefined;
      const currentModel = modelOf();
      return model === undefined || model === currentModel ? { id: currentModel, name: currentModel } : undefined;
    },
    stream: createTextStream(runtime),
    getSettings: () => store.publicSettings(),
    saveSettings: async (input) => {
      const saved = await saveSettings(runtime, store, input);
      const current = store.current();
      if (verifiedSettings && !matchesVerifiedSettings(current)) verifiedSettings = undefined;
      if (discoveredModelProof && !matchesEndpoint(discoveredModelProof, current)) {
        discoveredModelProof = undefined;
      }
      if (discoveredModelProof?.modelIds.has(current.model)) {
        verifiedSettings = candidateSettings({});
        runtime.paused = false;
      }
      return saved;
    },
    isReady: () => runtime.ready(),
    balanceAuth: () =>
      store.initialized()
        ? { provider: store.current().balanceProvider, apiKey: store.current().apiKey }
        : { provider: '', apiKey: '' },
    deepseekKey: () => (store.initialized() ? store.current().deepseekApiKey : ''),
    testConnection,
    verifySavedSettings,
    discoverModels: async (input) => {
      if (runtime.disposed) return { ok: false, code: 'input', message: '服务已关闭' };
      if (!store.initialized()) return { ok: false, code: 'unavailable', message: '系统安全存储尚未初始化' };
      const current = store.current();
      const result = await discoverModels(runtime.fetcher, current, input);
      const candidate = candidateSettings(input);
      discoveredModelProof = result.ok
        ? {
            protocol: candidate.protocol,
            baseUrl: candidate.baseUrl,
            apiKey: candidate.apiKey,
            modelIds: new Set(result.models.map((model) => model.id)),
          }
        : undefined;
      if (matchesEndpoint(candidate, current)) {
        if (result.ok && result.models.some((model) => model.id === current.model)) {
          verifiedSettings = candidateSettings({});
          runtime.paused = false;
        } else if (matchesVerifiedSettings(current)) {
          // 静默自动验证失败时撤销旧的“已验证”证明，让其它 AI 入口立即显示未就绪。
          verifiedSettings = undefined;
        }
      }
      return result;
    },
    queryBalance: async () => {
      if (runtime.disposed) return { ok: false, provider: '', reason: 'unsupported' };
      if (!store.initialized()) {
        return {
          ok: false,
          provider: '',
          reason: 'credential-missing',
          message: '系统安全存储尚未初始化',
        };
      }
      return queryStandaloneBalance(store.current().balanceProvider, store.current().apiKey);
    },
    dispose() {
      runtime.disposed = true;
      runtime.active?.abort();
    },
  };
  if (dependencies.deferInitialization !== true) {
    try {
      service.initialize();
    } catch {
      // 纯 Node CLI 或缺失系统密钥环时保持 AI 未就绪；桌宠本身仍可继续运行。
      logger.error('Cannot initialize standalone AI safe storage.');
    }
  }
  return service;
}
