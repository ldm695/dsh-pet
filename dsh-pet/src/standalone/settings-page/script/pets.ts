/**
 * 「桌宠配置」面板的草稿与保存：条目切换、实例列表的读入、面板装配与两个写接口。
 *
 * 编辑的是一份草稿（state.pets），只有点保存才写盘：main 条目连同全局字段走 PUT /config，
 * 其余条目走 POST /pet-config。单只宠物的字段与增删见 ./pet-card，条目级全局字段见 ./globals。
 * @module dsh-pet/src/standalone/settings-page/script/pets
 */

/** 生成宠物面板片段。 */
export function petsScript(): string {
  return `
function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function allPetIds() {
  return Object.values(state.pets).flatMap((pets) => (Array.isArray(pets) ? pets.map((pet) => String(pet.id)) : []));
}

function finiteNumberOr(value, fallback, min) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  if (min !== undefined && num < min) return fallback;
  return num;
}

async function importPetPack() {
  const bridge = window.dshPetSettings;
  const status = byId('save-status');
  if (typeof bridge?.importPetPack !== 'function') {
    setStatus(status, '当前页面不支持导入桌宠包，请从桌宠设置窗口打开。', 'error');
    return;
  }
  if (isConfigDirty()) {
    const confirmed = await confirmDialog({
      title: '导入桌宠包',
      text: '重新载入配置会丢弃尚未保存的设置改动。是否继续？',
      confirmLabel: '继续导入',
      danger: true,
    });
    if (!confirmed) return;
  }
  setStatus(status, '请选择一个 .dshpet 桌宠包…');
  try {
    const result = await bridge.importPetPack(allPetIds());
    if (result?.canceled) {
      setStatus(status, '已取消导入。');
      return;
    }
    if (!result || result.ok !== true) throw new Error(result?.message || '桌宠包导入失败。');
    const config = await callApi('GET', '/config');
    if (!config || config.ok === false || !config[result.entry]) {
      throw new Error('桌宠包已安装，但宿主暂未识别新配置；重新打开设置即可刷新列表。');
    }
    initDrafts(config);
    state.entry = result.entry;
    state.petIndex = 0;
    renderPetsPanel();
    markDirty(false);
    state.configApplyFailed = !(await applyDesktopConfigNow());
    setStatus(
      status,
      state.configApplyFailed
        ? '已导入「' + result.name + '」，即时应用失败，关闭设置时会重试。'
        : '已导入「' + result.name + '」，可以在设置中编辑宠物实例。',
      state.configApplyFailed ? 'error' : 'ok',
    );
  } catch (error) {
    setStatus(status, error instanceof Error ? error.message : String(error), 'error');
  }
}

/** 原配置里的 physics 段，用来判断哪些可选键「本来就有」。 */
let physicsSource = null;
/** 最近一次已加载或已保存的配置快照，用于判断用户改后是否又还原回原值。 */
let savedSnapshot = null;

function normalizedPetForSnapshot(pet) {
  const copy = cloneJson(pet);
  if (typeof copy.whisperPrompt === 'string' && copy.whisperPrompt.trim() === '') {
    delete copy.whisperPrompt;
  }
  if (copy.sizePercent === null || copy.sizePercent === undefined) delete copy.sizePercent;
  return copy;
}

function normalizedPetsForSubmit(list) {
  return (Array.isArray(list) ? list : []).map((pet) => {
    const copy = normalizedPetForSnapshot(pet);
    delete copy._invalidSizePercent;
    return copy;
  });
}

function currentMainSnapshot() {
  const body = petsBody();
  body.pets = (Array.isArray(body.pets) ? body.pets : []).map(normalizedPetForSnapshot);
  return JSON.stringify(body);
}

function currentPackSnapshots() {
  const packs = {};
  for (const key of Object.keys(state.pets)) {
    if (key === 'main') continue;
    packs[key] = JSON.stringify((Array.isArray(state.pets[key]) ? state.pets[key] : []).map(normalizedPetForSnapshot));
  }
  return packs;
}

function captureConfigBaseline() {
  if (!state.globals) {
    savedSnapshot = null;
    return;
  }
  savedSnapshot = { main: currentMainSnapshot(), packs: currentPackSnapshots() };
}

function dirtyConfigScope() {
  if (!savedSnapshot || !state.globals) return { main: false, packs: [], autoStart: false };
  const main = currentMainSnapshot() !== savedSnapshot.main;
  const currentPacks = currentPackSnapshots();
  const packs = Object.keys(currentPacks).filter((key) => currentPacks[key] !== savedSnapshot.packs[key]);
  const autoStart = Boolean(
    state.autoStart &&
      state.autoStart.supported &&
      state.autoStart.available &&
      state.autoStart.draft !== state.autoStart.saved,
  );
  return { main, packs, autoStart };
}

function isConfigDirty() {
  const dirty = dirtyConfigScope();
  return dirty.main || dirty.packs.length > 0 || dirty.autoStart;
}

function readSavedMainSnapshot() {
  if (!savedSnapshot || !savedSnapshot.main) return null;
  try {
    return JSON.parse(savedSnapshot.main);
  } catch {
    return null;
  }
}

/** 返回本次草稿中已修改且需要重启生效的「桌面性能与兼容」项名称列表。 */
function pendingRestartDesktopItems() {
  if (!state.globals) return [];
  const saved = readSavedMainSnapshot();
  if (!saved) return [];
  const runtime = state.meta && state.meta.runtimeDesktop ? state.meta.runtimeDesktop : null;
  const items = [];
  const savedMode = DESKTOP_WINDOW_MODES.includes(saved.desktopWindowMode) ? saved.desktopWindowMode : 'per-pet';
  const nextMode = DESKTOP_WINDOW_MODES.includes(state.globals.desktopWindowMode)
    ? state.globals.desktopWindowMode
    : 'per-pet';
  if (nextMode !== savedMode && (!runtime || nextMode !== runtime.windowMode)) {
    items.push('多宠窗口模式');
  }
  const savedHw = saved.desktopHardwareAcceleration === true;
  const nextHw = state.globals.desktopHardwareAcceleration === true;
  const hwAffectsRuntime = !runtime || runtime.isWindows !== false;
  if (nextHw !== savedHw && hwAffectsRuntime && (!runtime || nextHw !== (runtime.hardwareAcceleration !== false))) {
    items.push('硬件加速渲染（Windows）');
  }
  return items;
}

/** 仅还原「桌面性能与兼容」两项草稿到上次已保存值，保留其它未保存修改。 */
function revertRestartDesktopChanges() {
  if (!state.globals) return;
  const saved = readSavedMainSnapshot();
  if (!saved) return;
  state.globals.desktopWindowMode = DESKTOP_WINDOW_MODES.includes(saved.desktopWindowMode)
    ? saved.desktopWindowMode
    : 'per-pet';
  state.globals.desktopHardwareAcceleration = saved.desktopHardwareAcceleration === true;
  renderPetsPanel();
  markDirty(true);
}

function syncConfineAutoDisabledInDraft() {
  if (state.globals) state.globals.confineToScreen = false;
  if (savedSnapshot && savedSnapshot.main) {
    try {
      const parsed = JSON.parse(savedSnapshot.main);
      parsed.confineToScreen = false;
      savedSnapshot.main = JSON.stringify(parsed);
    } catch {
      /* ignore */
    }
  }
  markDirty(true);
}

/** 动作频率权重：缺字段或非法项回落到内置默认，三项各自独立判定。 */
function pickWeights(raw) {
  const base = Object.assign({}, FALLBACK_WEIGHTS);
  if (!raw || typeof raw !== 'object') return base;
  for (const key of ['idle', 'turn', 'move']) {
    const value = Number(raw[key]);
    if (Number.isFinite(value) && value >= 0) base[key] = value;
  }
  return base;
}

function pickGlobals(main) {
  const source = main || {};
  const physics = source.physics && typeof source.physics === 'object' ? source.physics : null;
  physicsSource = physics;
  const whisperRaw = Number(source.eventsRefreshSec?.whisper);
  const fixedX = Number(source.groupingFixedCenter?.x);
  const fixedY = Number(source.groupingFixedCenter?.y);
  return {
    notificationsEnabled: source.notificationsEnabled !== false,
    // 与 voiceNotifyEnabled 同理：本项默认关，字段缺失时不能显示成已勾选，
    // 否则设置页显示「开」而消费端拿到 undefined 当成「关」，两边打架。
    notifyWhenFocused: source.notifyWhenFocused === true,
    clickSoundEnabled: source.clickSoundEnabled !== false,
    whisperImageEnabled: source.whisperImageEnabled === true,
    whisperValleyOnly: source.whisperValleyOnly === true,
    eventsRefreshSec: Object.assign(
      {},
      source.eventsRefreshSec && typeof source.eventsRefreshSec === 'object' && !Array.isArray(source.eventsRefreshSec)
        ? source.eventsRefreshSec
        : {},
    ),
    whisperPeriodSec: Number.isFinite(whisperRaw) && whisperRaw > 0 ? whisperRaw : 300,
    chatImageEnabled: source.chatImageEnabled === true,
    chatAnimationEnabled: source.chatAnimationEnabled === true,
    confineToScreen: source.confineToScreen === true,
    groupingEnabled: source.groupingEnabled === true,
    groupingCenterIntervalSec: finiteNumberOr(
      source.groupingCenterIntervalSec,
      DEFAULT_GROUP_CENTER_INTERVAL_SEC,
      MIN_GROUP_CENTER_INTERVAL_SEC,
    ),
    groupingFixedCenterEnabled: source.groupingFixedCenterEnabled === true,
    groupingFixedCenter:
      Number.isFinite(fixedX) && Number.isFinite(fixedY)
        ? { x: Math.min(1, Math.max(0, fixedX)), y: Math.min(1, Math.max(0, fixedY)) }
        : { x: 0.5, y: 0.5 },
    trayEnabled: source.trayEnabled !== false,
    petDisplayPriority: DISPLAY_PRIORITIES.includes(source.petDisplayPriority) ? source.petDisplayPriority : 'always-on-top',
    desktopWindowMode: DESKTOP_WINDOW_MODES.includes(source.desktopWindowMode) ? source.desktopWindowMode : 'per-pet',
    desktopHardwareAcceleration: source.desktopHardwareAcceleration === true,
    voiceEnabled: source.voiceEnabled === true,
    voiceName: typeof source.voiceName === 'string' && source.voiceName ? source.voiceName : DEFAULT_VOICE_ID,
    // 识别实现：独立模式只有内置几家，缺值时留空——空值不提交，服务端保留原值
    speechProvider: typeof source.speechProvider === 'string' ? source.speechProvider : '',
    // 天气城市覆盖：空串是有效值（= 跟随 IP 自动定位），与上面 speechProvider 的空值语义不同，照常提交
    environmentCity: typeof source.environmentCity === 'string' ? source.environmentCity : '',
    voiceVolume: typeof source.voiceVolume === 'number' ? source.voiceVolume : 1,
    voiceWhisperEnabled: source.voiceWhisperEnabled !== false,
    voiceTodoEnabled: source.voiceTodoEnabled !== false,
    // 与 voiceTodo/voiceWhisper 的 !== false 写法不同：本项默认关，字段缺失时不能显示成已勾选，
    // 否则设置页显示「开」而播放端拿到 undefined 当成「关」，两边打架。
    voiceNotifyEnabled: source.voiceNotifyEnabled === true,
    physics: Object.assign({}, FALLBACK_PHYSICS, source.physics || {}),
    font: Object.assign({}, FALLBACK_FONT, source.font || {}),
    uiTheme: source.uiTheme === 'light' || source.uiTheme === 'dark' ? source.uiTheme : 'system',
    chatMemoryRounds: finiteNumberOr(source.chatMemoryRounds, 0),
    chatImageLimit: finiteNumberOr(source.chatImageLimit, 0),
    animationWeights: pickWeights(source.animationWeights),
  };
}

function initDrafts(config) {
  state.config = config;
  state.globals = pickGlobals(config.main);
  applyFontFamily(state.globals.font);
  applyUiTheme(state.globals.uiTheme);
  state.pets = {};
  state.prompts = {};
  for (const key of Object.keys(config)) {
    const conf = config[key];
    if (!conf || !Array.isArray(conf.pets)) continue;
    state.pets[key] = cloneJson(conf.pets);
    if (typeof conf.whisperPrompt === 'string') state.prompts[key] = conf.whisperPrompt;
  }
  if (!state.pets.main) state.pets.main = [];
  if (!state.pets[state.entry]) state.entry = 'main';
  captureConfigBaseline();
}

function currentPets() {
  return state.pets[state.entry] || [];
}

function selectSettingsPet(entry, petId) {
  const list = state.pets[entry];
  if (!Array.isArray(list)) return false;
  const index = list.findIndex((pet) => String(pet.id) === petId);
  if (index < 0) return false;
  state.entry = entry;
  state.petIndex = index;
  renderPetsPanel();
  return true;
}

function entryTabs(keys) {
  const tabs = keys.map((key) => tabButton(
    key === 'main' ? '默认条目' : state.config[key]?.displayName || key,
    key === state.entry,
    () => {
    state.entry = key;
    state.petIndex = 0;
    renderPetsPanel();
    },
  ));
  return make('div', { class: 'tabs' }, tabs);
}

function entryToolbar(keys) {
  const tabs = keys.length > 1 ? entryTabs(keys) : make('div');
  const isPack = state.entry !== 'main';
  const actions = [];
  if (isPack) {
    const removeBtn = button('移除条目', removePetPack);
    removeBtn.className = 'btn dangerOutline';
    removeBtn.title = '移除会把该桌宠包的配置、动画和附带文件移入系统回收站';
    actions.push(removeBtn);
  }
  actions.push(button('导入桌宠包', importPetPack));
  const hint = isPack
    ? make('p', {
        class: 'fieldHint',
        text: '这个条目来自文件宠物，只保存它自己的实例；全局开关与语音外观在「默认条目」里改。移除条目会把配置、动画和附带文件移入系统回收站。',
      })
    : make('p', {
        class: 'fieldHint',
        text: '支持 .dshpet / .zip；包内需含配置与动画目录，可附带头像。',
        title: '配置文件与动画目录需使用相同素材名；可附带同名 -avatar.webp 作为默认头像。',
      });
  return make('div', { class: 'entryToolbar' }, [
    tabs,
    hint,
    make('div', { class: 'entryToolbarActions' }, actions),
  ]);
}

async function removePetPack() {
  const entry = state.entry;
  if (entry === 'main') return;
  const displayName = state.config[entry]?.displayName || entry;
  const confirmed = await confirmDialog({
    title: '移除桌宠包',
    text: '移除「' + displayName + '」及其宠物实例？桌宠包的配置、动画和附带文件会移入系统回收站。',
    confirmLabel: '移入回收站',
    danger: true,
  });
  if (!confirmed) return;
  const status = byId('save-status');
  const bridge = window.dshPetSettings;
  if (typeof bridge?.removePetPack !== 'function') {
    setStatus(status, '当前页面不支持移除桌宠包，请从桌宠设置窗口打开。', 'error');
    return;
  }
  setStatus(status, '正在移除桌宠包…');
  try {
    const result = await bridge.removePetPack(entry);
    if (!result || result.ok !== true) throw new Error(result?.message || '移除桌宠包失败。');
    const config = await callApi('GET', '/config');
    if (!config || config.ok === false || !config.main) throw new Error('桌宠包已移除，但配置列表刷新失败；重新打开设置即可刷新。');
    state.entry = 'main';
    state.petIndex = 0;
    initDrafts(config);
    markDirty(false);
    renderPetsPanel();
    state.configApplyFailed = !(await applyDesktopConfigNow());
    setStatus(
      status,
      state.configApplyFailed ? '已移除「' + displayName + '」，即时应用失败，关闭设置时会重试。' : '已移除「' + displayName + '」。桌宠包文件可从系统回收站恢复。',
      state.configApplyFailed ? 'error' : 'ok',
    );
  } catch (error) {
    setStatus(status, error instanceof Error ? error.message : String(error), 'error');
  }
}

function renderPetsPanel() {
  const host = byId('pet-cards');
  if (!host) return;
  host.textContent = '';
  const keys = Object.keys(state.pets);
  host.append(entryToolbar(keys));
  host.append(petCard());
  const cards = globalCards();
  for (const category of Object.keys(cards)) {
    const target = byId('global-' + category);
    if (!target) continue;
    target.textContent = '';
    if (state.entry === 'main') {
      for (const builder of cards[category]) target.append(builder());
    }
  }
  if (typeof syncSettingCategories === 'function') syncSettingCategories();
}

/** 提交用的 physics 段：原配置没写过的可选键不带出去，避免保存时凭空补键。 */
function physicsBody() {
  const out = Object.assign({}, state.globals.physics);
  for (const key of ['tiltGravity', 'shakeThrow', 'hapticEnabled']) {
    if (!physicsSource || !(key in physicsSource)) delete out[key];
  }
  return out;
}

function petsBody() {
  return Object.assign({ pets: state.pets.main }, {
    notificationsEnabled: state.globals.notificationsEnabled,
    notifyWhenFocused: state.globals.notifyWhenFocused,
    clickSoundEnabled: state.globals.clickSoundEnabled,
    whisperImageEnabled: state.globals.whisperImageEnabled,
    whisperValleyOnly: state.globals.whisperValleyOnly,
    eventsRefreshSec: Object.assign({}, state.globals.eventsRefreshSec, { whisper: state.globals.whisperPeriodSec }),
    chatImageEnabled: state.globals.chatImageEnabled,
    chatAnimationEnabled: state.globals.chatAnimationEnabled,
    confineToScreen: state.globals.confineToScreen,
    groupingEnabled: state.globals.groupingEnabled,
    groupingCenterIntervalSec: state.globals.groupingCenterIntervalSec,
    groupingFixedCenterEnabled: state.globals.groupingFixedCenterEnabled,
    groupingFixedCenter: state.globals.groupingFixedCenter,
    trayEnabled: state.globals.trayEnabled,
    petDisplayPriority: state.globals.petDisplayPriority,
    desktopWindowMode: state.globals.desktopWindowMode,
    desktopHardwareAcceleration: state.globals.desktopHardwareAcceleration,
    voiceEnabled: state.globals.voiceEnabled,
    voiceName: state.globals.voiceName,
    voiceVolume: state.globals.voiceVolume,
    voiceWhisperEnabled: state.globals.voiceWhisperEnabled,
    voiceTodoEnabled: state.globals.voiceTodoEnabled,
    voiceNotifyEnabled: state.globals.voiceNotifyEnabled,
    // 空串 = 还没读到成品值：不提交，免得用一个本地猜的实现覆盖配置
    ...(state.globals.speechProvider ? { speechProvider: state.globals.speechProvider } : {}),
    // 城市覆盖与上面不同：空串是有效值（= 恢复自动定位），必须照常提交
    environmentCity: state.globals.environmentCity || '',
    physics: physicsBody(),
    font: state.globals.font,
    uiTheme: state.globals.uiTheme,
    chatMemoryRounds: state.globals.chatMemoryRounds,
    chatImageLimit: state.globals.chatImageLimit,
    animationWeights: state.globals.animationWeights,
  });
}

async function savePets() {
  const status = byId('save-status');
  const scope = dirtyConfigScope();
  const targetMain = scope.main || (!scope.packs.length && !scope.autoStart && state.entry === 'main');
  const targetPacks = scope.packs.length > 0 ? scope.packs : (!targetMain && !scope.autoStart && state.entry !== 'main' ? [state.entry] : []);
  const entriesToCheck = [];
  if (targetMain) entriesToCheck.push({ key: 'main', list: state.pets.main || [] });
  for (const entry of targetPacks) entriesToCheck.push({ key: entry, list: state.pets[entry] || [] });
  for (const item of entriesToCheck) {
    if (item.list.length === 0) {
      setStatus(
        status,
        item.key === 'main' ? '默认条目至少要保留一只宠物，否则宿主会拒绝保存。' : '每个条目至少要留一只宠物，否则宿主会拒绝保存。',
        'error',
      );
      return false;
    }
    if (item.list.some((pet) => pet && typeof pet._invalidSizePercent === 'string')) {
      setStatus(status, '请检查占屏宽度（%）：留空或填写 ≥ 1 的数字。', 'error');
      return false;
    }
  }
  setStatus(status, '正在保存…');
  try {
    let merged = null;
    if (targetMain) {
      const mainBody = Object.assign({}, petsBody(), { pets: normalizedPetsForSubmit(state.pets.main) });
      merged = await callApi('PUT', '/config?deferRestart=1', mainBody);
      if (merged && merged.ok === false && merged.reason === 'user-config-unparsable') {
        const file = merged.userFile ? String(merged.userFile) : '用户配置';
        const confirmed = await confirmDialog({
          title: '配置文件无法解析',
          text: file + '\\n继续保存会按白名单重建这个文件，里面其它内容会丢失。',
          confirmLabel: '覆盖保存',
          danger: true,
        });
        if (!confirmed) {
          setStatus(status, '已取消保存。', 'error');
          return false;
        }
        merged = await callApi('PUT', '/config?force=1&deferRestart=1', mainBody);
      }
      if (!merged || merged.ok === false) {
        setStatus(status, (merged && (merged.message || merged.reason)) || '宿主拒绝了这次保存。', 'error');
        return false;
      }
      if (savedSnapshot) savedSnapshot.main = currentMainSnapshot();
    }
    for (const entry of targetPacks) {
      const submittedPets = normalizedPetsForSubmit(state.pets[entry]);
      const packRes = await callApi('POST', '/pet-config?deferRestart=1', {
        entry: entry,
        pets: submittedPets,
      });
      if (!packRes || packRes.ok === false) {
        setStatus(status, (packRes && (packRes.message || packRes.reason)) || '宿主拒绝了这次保存。', 'error');
        markDirty(true);
        return false;
      }
      merged = packRes;
      if (savedSnapshot) savedSnapshot.packs[entry] = JSON.stringify(submittedPets);
    }
    if (scope.autoStart) {
      const bridge = window.dshPetSettings;
      const failAutoStart = (message) => {
        if (merged) initDrafts(merged);
        markDirty(true);
        renderPetsPanel();
        setStatus(status, message, 'error');
        return false;
      };
      if (typeof bridge?.setAutoStartEnabled !== 'function') {
        return failAutoStart('当前环境不支持开机自启动设置。');
      }
      const autoRes = await bridge.setAutoStartEnabled(state.autoStart.draft === true);
      if (!autoRes || autoRes.ok !== true) {
        return failAutoStart((autoRes && autoRes.message) || '开机自启动设置失败。');
      }
      const applied = autoRes.enabled === true;
      state.autoStart.saved = applied;
      state.autoStart.draft = applied;
    }
    if (merged) initDrafts(merged);
    markDirty(false);
    renderPetsPanel();
    state.configApplyFailed = targetMain || targetPacks.length > 0 ? !(await applyDesktopConfigNow()) : false;
    setStatus(
      status,
      state.configApplyFailed
        ? '已保存，即时应用失败，关闭设置时会重试。'
        : state.configNeedsRestart
          ? '已保存；窗口模式或硬件加速变更需重启应用生效。'
          : '已保存到本机。',
      state.configApplyFailed ? 'error' : 'ok',
    );
    return true;
  } catch (error) {
    setStatus(status, error && error.message ? error.message : String(error), 'error');
    return false;
  }
}
`;
}
