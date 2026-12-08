/**
 * 设置页启动：分区切换、初次加载与保存按钮接线。
 *
 * 配置页把桌宠与 AI 两块放在同一个面板里，各自加载各自的接口：桌宠读 /config，
 * AI 读 /standalone-ai/settings，两套保存互不影响。
 * 缺令牌时只提示、不发任何请求——本页所有写操作都依赖那次运行有效的凭证。
 * @module dsh-pet/src/standalone/settings-page/script/boot
 */
import { settingsNavigationScript } from './navigation.ts';
import { settingsDataLoadersScript } from './data-loaders.ts';
import { settingsSaveFlowScript } from './save-flow.ts';

/** 生成启动片段。 */
export function bootScript(): string {
  return `
let protocolSelect = null;
let balanceSelect = null;
let pendingSettingsPet = null;

${settingsNavigationScript()}

${settingsDataLoadersScript()}

function mountProtocolSelect() {
  const host = byId('protocol-host');
  if (!host) return;
  protocolSelect = createSelect(
    [
      { value: 'openai-compatible', label: 'OpenAI 兼容' },
      { value: 'anthropic', label: 'Anthropic' },
    ],
    'openai-compatible',
    () => {
      forgetModelOptions();
      markAiDirty(true);
    },
  );
  protocolSelect.root.firstElementChild.setAttribute('aria-labelledby', 'protocol-label');
  host.append(protocolSelect.root);
}

function mountBalanceSelect() {
  const host = byId('balance-provider-host');
  if (!host) return;
  balanceSelect = createSelect(
    [
      { value: '', label: '不查询余额' },
      { value: 'deepseek-official', label: 'DeepSeek 官方' },
      { value: 'opencode-go', label: 'opencode Go' },
      { value: 'commandcode', label: 'commandcode' },
    ],
    '',
    () => {
      markAiDirty(true);
      updateBalanceButton();
      const result = byId('balance-result');
      if (result) {
        result.textContent = '';
        result.dataset.ok = '';
        result.dataset.error = '';
        if (result.parentElement) result.parentElement.hidden = true;
      }
    },
  );
  balanceSelect.root.firstElementChild.setAttribute('aria-labelledby', 'balance-provider-label');
  host.append(balanceSelect.root);
}

${settingsSaveFlowScript()}

function boot() {
  wireTabs();
  wireSettingCategories();
  window.__dshPetApplyOpenIntent = applySettingsOpenIntent;
  const initialIntent = window.__dshPetOpenIntentParams;
  if (initialIntent.tab || initialIntent.entry || initialIntent.petId) applySettingsOpenIntent(initialIntent);
  else selectTab('chat');
  // 刷新后地址栏里的令牌已被清掉，此时靠首次访问换来的 HttpOnly cookie 继续；
  // cookie 也没了的时候，各面板自己的请求会失败并显示重新打开设置的提示。
  mountProtocolSelect();
  mountBalanceSelect();
  wireAiPanel();
  byId('save-all').addEventListener('click', saveAllSettings);
  window.__dshPetAllowUnload = false;
  window.__dshPetHandleCloseRequest = async function () {
    if (!state.configDirty && !state.aiDirty) {
      window.__dshPetAllowUnload = true;
      return 'clean';
    }
    if (state.saving) {
      setStatus(byId('save-status'), '当前正在保存，请稍后再关闭。', 'error');
      return 'stay';
    }
    const choice = await unsavedChangesDialog();
    if (choice === 'cancel') return 'cancel';
    if (choice === 'discard') {
      window.__dshPetAllowUnload = true;
      return 'discard';
    }
    if (choice === 'save' && (await saveAllSettings())) {
      window.__dshPetAllowUnload = true;
      return 'saved';
    }
    return 'stay';
  };
  window.addEventListener('beforeunload', (event) => {
    if (window.__dshPetAllowUnload) return;
    if (!state.configDirty && !state.aiDirty) return;
    event.preventDefault();
    event.returnValue = '';
  });
  let confineNoticeOpen = false;
  function handleConfineAutoDisabled() {
    syncConfineAutoDisabledInDraft();
    const box = byId('g-confine');
    if (box) box.checked = false;
    if (confineNoticeOpen) return;
    confineNoticeOpen = true;
    void confirmDialog({
      title: '已自动关闭「锁定在当前屏幕」',
      text: '由于屏幕拓扑变化导致桌宠原所在屏幕已移除，「锁定在当前屏幕」已自动关闭。',
      confirmLabel: '知道了',
      cancelLabel: null,
    }).finally(() => {
      confineNoticeOpen = false;
    });
  }
  window.dshPetSettings?.onConfineAutoDisabled?.(handleConfineAutoDisabled);
  // 目录先于配置渲染：voiceCard 要用它决定下拉里有哪些音色与识别实现
  loadVoiceCatalog()
    .then(loadPets)
    .then(() => {
      void window.dshPetSettings?.consumeConfineAutoDisabledNotice?.().then((had) => {
        if (had) handleConfineAutoDisabled();
      });
    });
  loadAi();
}
`;
}
