/**
 * 设置页启动：分区切换、初次加载与保存按钮接线。
 *
 * 配置页把桌宠与 AI 两块放在同一个面板里，各自加载各自的接口：桌宠读 /config，
 * AI 读 /standalone-ai/settings，两套保存互不影响。
 * 缺令牌时只提示、不发任何请求——本页所有写操作都依赖那次运行有效的凭证。
 * @module dsh-pet/src/standalone/settings-page/script/boot
 */

/** 生成启动片段。 */
export function bootScript(): string {
  return `
let protocolSelect = null;
let balanceSelect = null;
let pendingSettingsPet = null;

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

function selectTab(name) {
  for (const cell of document.querySelectorAll('[data-tab]')) {
    const active = cell.dataset.tab === name;
    cell.setAttribute('aria-selected', active ? 'true' : 'false');
    const panel = byId('panel-' + cell.dataset.tab);
    if (panel) panel.hidden = !active;
    if (active && cell.dataset.title) {
      const title = byId('page-title');
      if (title) title.textContent = cell.dataset.title;
    }
  }
  const saveButton = byId('save-all');
  if (saveButton) saveButton.hidden = name !== 'config';
  const saveStatus = byId('save-status');
  if (saveStatus) saveStatus.hidden = name !== 'config';
  if (name === 'config') {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(syncActiveSettingCategory);
    else syncActiveSettingCategory();
  }
}

function applySettingsOpenIntent(intent) {
  if (intent && (intent.tab === 'chat' || intent.tab === 'config')) selectTab(intent.tab);
  if (!intent || typeof intent.entry !== 'string' || typeof intent.petId !== 'string') return;
  window.__dshPetChatPetId = intent.petId;
  window.dispatchEvent(new CustomEvent('dsh-pet-chat-select', { detail: { petId: intent.petId } }));
  const petsTab = document.querySelector('[data-setting-target="setting-panel-pets"]');
  if (petsTab && !petsTab.hidden) petsTab.click();
  if (!selectSettingsPet(intent.entry, intent.petId)) {
    pendingSettingsPet = { entry: intent.entry, petId: intent.petId };
  } else {
    pendingSettingsPet = null;
  }
}

function wireTabs() {
  const cells = Array.prototype.slice.call(document.querySelectorAll('.navCell'));
  cells.forEach((cell, index) => {
    cell.addEventListener('click', () => selectTab(cell.dataset.tab));
    cell.addEventListener('keydown', (event) => {
      const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight';
      const backward = event.key === 'ArrowUp' || event.key === 'ArrowLeft';
      if (!forward && !backward) return;
      event.preventDefault();
      const step = forward ? 1 : -1;
      const next = cells[(index + step + cells.length) % cells.length];
      next.focus();
      selectTab(next.dataset.tab);
    });
  });
}

function sectionHasContent(section) {
  if (!section) return false;
  if (typeof section.querySelector === 'function') {
    return Boolean(section.querySelector('.card, form, .empty'));
  }
  const globalHost =
    section.id && section.id.startsWith('setting-panel-')
      ? byId('global-' + section.id.slice('setting-panel-'.length))
      : null;
  if (globalHost) return Array.isArray(globalHost.children) && globalHost.children.length > 0;
  return true;
}

function visibleSettingSections() {
  const cells = Array.prototype.slice.call(document.querySelectorAll('[data-setting-target]'));
  return cells
    .filter((cell) => !cell.hidden)
    .map((cell) => byId(cell.dataset.settingTarget))
    .filter((section) => section && !section.hidden);
}

function updateSettingCategory(name) {
  for (const cell of document.querySelectorAll('[data-setting-target]')) {
    if (cell.dataset.settingTarget === name && !cell.hidden) cell.setAttribute('aria-current', 'location');
    else cell.removeAttribute('aria-current');
  }
}

function syncActiveSettingCategory() {
  const scroller = typeof document.querySelector === 'function' ? document.querySelector('.settingsScroll') : null;
  const sections = visibleSettingSections();
  if (sections.length === 0) {
    updateSettingCategory('');
    return;
  }
  if (!scroller || typeof scroller.getBoundingClientRect !== 'function') {
    updateSettingCategory(sections[0].id);
    return;
  }
  const scrollerRect = scroller.getBoundingClientRect();
  if (!(scrollerRect.height > 0)) {
    updateSettingCategory(sections[0].id);
    return;
  }
  if (scroller.scrollHeight > scroller.clientHeight && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) {
    updateSettingCategory(sections[sections.length - 1].id);
    return;
  }
  const marker = scrollerRect.top + 36;
  let active = sections[0];
  for (const section of sections) {
    if (section.getBoundingClientRect().top <= marker) active = section;
    else break;
  }
  if (active) updateSettingCategory(active.id);
}

function syncSettingCategories() {
  const cells = Array.prototype.slice.call(document.querySelectorAll('[data-setting-target]'));
  for (const cell of cells) {
    const section = byId(cell.dataset.settingTarget);
    const visible = sectionHasContent(section);
    cell.hidden = !visible;
    if (section) section.hidden = !visible;
  }
  syncActiveSettingCategory();
}

function wireSettingCategories() {
  const nav = typeof document.querySelector === 'function' ? document.querySelector('.settingsNav') : null;
  const scroller = typeof document.querySelector === 'function' ? document.querySelector('.settingsScroll') : null;
  let scrollFrame = 0;

  if (nav) {
    nav.addEventListener('click', (event) => {
      const target =
        event && event.target && typeof event.target.closest === 'function'
          ? event.target.closest('[data-setting-target]')
          : null;
      if (!target || target.hidden) return;
      const section = byId(target.dataset.settingTarget);
      if (!section || section.hidden || !scroller) return;
      updateSettingCategory(section.id);
      const top = section.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      scroller.scrollTo({ top, behavior });
    });
  }

  if (scroller) {
    scroller.addEventListener('scroll', () => {
      if (scrollFrame) cancelAnimationFrame(scrollFrame);
      scrollFrame = requestAnimationFrame(syncActiveSettingCategory);
    }, { passive: true });
  }
}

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

async function saveAllSettings() {
  if (state.saving) return false;
  if (!state.configDirty && !state.aiDirty) return true;
  const topStatus = byId('save-status');
  let restartAfterSave = false;
  if (state.configDirty && typeof pendingRestartDesktopItems === 'function') {
    const restartItems = pendingRestartDesktopItems();
    if (restartItems.length > 0) {
      const canRestart =
        typeof window.dshPetSettings?.restartApp === 'function' &&
        (state.meta?.runtimeDesktop ? state.meta.runtimeDesktop.canRestart === true : true);
      const choice = await restartRequiredDialog({ canRestart, changedItems: restartItems });
      if (choice === 'cancel-changes') {
        revertRestartDesktopChanges();
        const stillDirty = state.configDirty || state.aiDirty;
        setStatus(
          topStatus,
          stillDirty ? '已取消桌面性能与兼容项更改，其它未保存修改已保留。' : '已取消桌面性能与兼容项更改。',
        );
        return false;
      }
      restartAfterSave = choice === 'restart';
    }
  }
  state.saving = true;
  setStatus(topStatus, '正在保存…');
  updateSaveState();
  try {
    const aiWasDirty = state.aiDirty;
    const configWasDirty = state.configDirty;
    // 先保存 AI；宠物配置最后保存并立即热应用。
    if (state.aiDirty && !(await saveAiSettings())) {
      const detail = topStatus.textContent;
      setStatus(topStatus, detail ? 'AI 服务未保存：' + detail : 'AI 服务未保存，请修正问题后重试。', 'error');
      return false;
    }
    if (state.configDirty && !(await savePets())) {
      const detail = topStatus.textContent;
      const prefix = aiWasDirty ? '配置未保存；AI 服务已单独保存。' : '配置未保存。';
      setStatus(topStatus, detail ? prefix + ' ' + detail : prefix + '请检查后重试。', 'error');
      return false;
    }
    if (restartAfterSave && typeof window.dshPetSettings?.restartApp === 'function') {
      window.__dshPetAllowUnload = true;
      setStatus(topStatus, '已保存，正在重启应用…', 'ok');
      const restartRes = await window.dshPetSettings.restartApp();
      if (!restartRes || restartRes.ok !== true) {
        window.__dshPetAllowUnload = false;
        setStatus(
          topStatus,
          '已保存，但自动重启失败：' + ((restartRes && restartRes.message) || '请手动重启应用。'),
          'error',
        );
        return false;
      }
      return true;
    }
    setStatus(
      topStatus,
      configWasDirty
        ? state.configApplyFailed
          ? '已保存，即时应用失败，关闭设置时会重试。'
          : state.configNeedsRestart
            ? '已保存；窗口模式或硬件加速变更需重启应用生效。'
            : '已保存并立即生效。'
        : '已保存。',
      configWasDirty && state.configApplyFailed ? 'error' : 'ok',
    );
    return !state.configDirty && !state.aiDirty;
  } catch (error) {
    setStatus(topStatus, (error && error.message) || String(error), 'error');
    return false;
  } finally {
    state.saving = false;
    updateSaveState();
  }
}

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
