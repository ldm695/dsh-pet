/**
 * Standalone 设置页的数据读取流程。
 *
 * 这些加载函数共用设置页 IIFE 中的状态、请求与渲染函数；独立成片段后由 boot.ts 负责装配。
 * @module dsh-pet/src/standalone/settings-page/script/data-loaders
 */

/** 生成设置页数据加载脚本片段。 */
export function settingsDataLoadersScript(): string {
  return `
async function loadVoiceCatalog() {
  // 音色与识别实现都是宿主目录：注册了哪些实现，页面就列哪些。
  // 拉不到就回落构建期注入的内置清单，至少内置实现还能选。
  try {
    const body = await callApi('GET', '/voice/voices');
    if (body && Array.isArray(body.providers)) {
      state.voiceOptions = body.providers.flatMap((group) =>
        (group.voices || []).map((voice) => ({
          id: voice.id,
          name: voice.name,
          tag: voice.tag || '',
          provider: group.name,
        })),
      );
    }
  } catch {
    /* 回落内置清单 */
  }
  try {
    const body = await callApi('GET', '/voice/hear-providers');
    if (body && Array.isArray(body.providers)) state.speechProviders = body.providers;
  } catch {
    /* 回落空列表：下拉只显示当前值 */
  }
}

async function loadAutoStart() {
  const bridge = window.dshPetSettings;
  if (typeof bridge?.getAutoStartStatus !== 'function') {
    state.autoStart = { supported: false, available: false, saved: false, draft: false };
    return;
  }
  try {
    const res = await bridge.getAutoStartStatus();
    const supported = Boolean(res && res.supported === true);
    const available = supported && res.available !== false;
    const enabled = supported && available && res.enabled === true;
    state.autoStart = { supported, available, saved: enabled, draft: enabled };
  } catch {
    state.autoStart = { supported: false, available: false, saved: false, draft: false };
  }
}

async function loadPets() {
  const status = byId('save-status');
  try {
    const [config, meta] = await Promise.all([
      callApi('GET', '/config'),
      callApi('GET', '/config/meta').catch(() => null),
      loadAutoStart(),
    ]);
    if (!config || config.ok === false || !config.main) throw new Error('读取配置失败：宿主没有返回可用的配置。');
    state.meta = meta;
    initDrafts(config);
    if (pendingSettingsPet) {
      selectSettingsPet(pendingSettingsPet.entry, pendingSettingsPet.petId);
      pendingSettingsPet = null;
    }
    renderPetsPanel();
    markDirty(false);
  } catch (error) {
    applyUiTheme('system');
    setStatus(status, (error && error.message) || String(error), 'error');
  }
}

async function loadAi() {
  const status = byId('save-status');
  try {
    populateAi(await aiRequest('GET'));
    await verifySavedAiConnection();
  } catch (error) {
    state.aiReady = false;
    publishChatAiReadiness();
    markAiReadinessChecked();
    setStatus(status, (error && error.message) || String(error), 'error');
  }
}
`;
}
