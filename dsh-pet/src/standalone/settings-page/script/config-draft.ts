/** Standalone 设置页的已保存基线、脏状态与仅草稿回退逻辑；与页面脚本共用同一 IIFE 状态。 */

/** 生成配置草稿跟踪脚本片段。 */
export function configDraftScript(): string {
  return `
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

/** 手动选点即时保存时，只推进固定中心的已保存基线，保留页面其它待保存改动。 */
function updateSavedGroupingCenter(point) {
  if (!savedSnapshot || !savedSnapshot.main) return;
  try {
    const saved = JSON.parse(savedSnapshot.main);
    saved.groupingFixedCenter = { x: Number(point.x), y: Number(point.y) };
    savedSnapshot.main = JSON.stringify(saved);
    markDirty(true);
  } catch {
    markDirty(true);
  }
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
`;
}
