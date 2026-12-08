/**
 * 设置页脚本的公共层：令牌、请求封装、共享状态与 DOM 工具。
 *
 * 作为整页脚本的第一个片段被拼进同一个 IIFE，后续片段只调用这里导出的名字。
 * 令牌只放内存并随请求头送出，地址栏里的那一份读完即清；刷新后内存里没有令牌时，
 * 由首次访问换来的 HttpOnly cookie 继续认证，所以请求一律按同源凭据发出。
 * 片段里不许出现第二份枚举清单，取值一律由调用方注入。
 * @module dsh-pet/src/standalone/settings-page/script/core
 */

/** 脚本片段需要的枚举与默认值，全部由装配入口从源码常量注入。 */
export interface ScriptConsts {
  /** 可选音色（来自语音注册表的内置实现，id 已是限定 id；provider 是分组标题）。 */
  readonly voices: readonly {
    readonly id: string;
    readonly name: string;
    readonly tag: string;
    readonly provider: string;
  }[];
  /** 出厂默认音色；配置里没写这一项时页面显示它。 */
  readonly defaultVoice: string;
  /** 字体预设 id（来自 shared/fonts.ts）。 */
  readonly fonts: readonly string[];
  /** 字体预设 id 与 CSS 栈的共用映射。 */
  readonly fontStacks: readonly { readonly id: string; readonly stack: string }[];
  /** 默认界面主题。 */
  readonly uiTheme: string;
  /** 显示档（来自 shared/config.ts）。 */
  readonly displays: readonly string[];
  /** 虚拟中心更新间隔下限与默认值（秒）。 */
  readonly minGroupCenterIntervalSec: number;
  readonly defaultGroupCenterIntervalSec: number;
  /** 桌面窗口层级（来自 shared/config.ts）。 */
  readonly displayPriorities?: readonly string[];
  /** 桌面多宠窗口模式（来自 shared/config.ts）。 */
  readonly desktopWindowModes?: readonly string[];
  /** 停靠角落（来自 host/config/constants.ts）。 */
  readonly corners: readonly string[];
  /** 物理默认值（来自 shared/physics）。 */
  readonly physics: unknown;
  /** 字体默认值（来自 shared/fonts.ts）。 */
  readonly font: unknown;
  /** 动作频率默认值（来自 shared/weights.ts）。 */
  readonly weights: unknown;
}

/**
 * 生成公共层片段。
 *
 * @param routePath - 插件 HTTP 前缀，取自 shared/constants 的 ROUTE_SEGMENT。
 * @param consts - 枚举与默认值。
 * @returns 可直接拼进整页脚本的源码。
 */
export function coreScript(routePath: string, consts: ScriptConsts): string {
  return `
const TOKEN = new URLSearchParams(location.hash.slice(1)).get('token') || '';
const openIntentParams = new URLSearchParams(location.search);
window.__dshPetOpenIntentParams = {
  tab: openIntentParams.get('dshPetTab'),
  entry: openIntentParams.get('dshPetEntry'),
  petId: openIntentParams.get('dshPetId'),
};
history.replaceState(null, '', location.pathname);
const API = ${JSON.stringify(routePath)};
const VOICES = ${JSON.stringify(consts.voices)};
const DEFAULT_VOICE_ID = ${JSON.stringify(consts.defaultVoice)};
const FONT_IDS = ${JSON.stringify(consts.fonts)};
const FONT_STACKS = ${JSON.stringify(consts.fontStacks)};
const DEFAULT_UI_THEME = ${JSON.stringify(consts.uiTheme)};
const DISPLAYS = ${JSON.stringify(consts.displays)};
const MIN_GROUP_CENTER_INTERVAL_SEC = ${JSON.stringify(consts.minGroupCenterIntervalSec)};
const DEFAULT_GROUP_CENTER_INTERVAL_SEC = ${JSON.stringify(consts.defaultGroupCenterIntervalSec)};
const DISPLAY_PRIORITIES = ${JSON.stringify(consts.displayPriorities || ['always-on-top', 'hide-on-fullscreen', 'hide-on-fullscreen-or-maximized', 'normal'])};
const DESKTOP_WINDOW_MODES = ${JSON.stringify(consts.desktopWindowModes || ['per-display', 'per-pet'])};
const CORNERS = ${JSON.stringify(consts.corners)};
const FALLBACK_PHYSICS = ${JSON.stringify(consts.physics)};
const FALLBACK_FONT = ${JSON.stringify(consts.font)};
const FALLBACK_WEIGHTS = ${JSON.stringify(consts.weights)};
const FALLBACK_INTERVAL_SEC = 300;
const state = { config: null, meta: null, globals: null, pets: {}, prompts: {}, entry: 'main', petIndex: 0, configDirty: false, aiDirty: false, saving: false, configApplyFailed: false, voiceOptions: null, speechProviders: null, aiReady: false, autoStart: { supported: false, available: false, saved: false, draft: false } };

function byId(id) {
  return document.getElementById(id);
}

function applyFontFamily(font) {
  if (!font || font.applyToSettingsPage !== true) {
    document.documentElement.style.removeProperty('--dsh-pet-font-family');
    return;
  }
  const preset = FONT_STACKS.find((item) => item.id === font.family) || FONT_STACKS[0];
  if (preset) document.documentElement.style.setProperty('--dsh-pet-font-family', preset.stack);
}

function applyUiTheme(theme) {
  const mode = theme === 'light' || theme === 'dark' ? theme : DEFAULT_UI_THEME;
  document.documentElement.dataset.dshTheme = mode;
  document.documentElement.style.colorScheme = mode === 'system' ? 'light dark' : mode;
  document.documentElement.dataset.dshThemeReady = 'true';
}

function make(tag, props, kids) {
  const node = document.createElement(tag);
  if (props) {
    for (const key of Object.keys(props)) {
      const value = props[key];
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'value') node.value = value;
      else if (key === 'checked' || key === 'disabled' || key === 'hidden') node[key] = value === true;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
      else node.setAttribute(key, String(value));
    }
  }
  if (kids) {
    for (const kid of kids) {
      if (kid === null || kid === undefined || kid === false) continue;
      node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
  }
  return node;
}

function setStatus(node, text, kind) {
  if (!node) return;
  node.textContent = text;
  node.title = text;
  node.dataset.error = kind === 'error' ? 'true' : 'false';
  node.dataset.ok = kind === 'ok' ? 'true' : 'false';
}

function markDirty(value) {
  if (value === false) {
    state.configDirty = false;
  } else if (typeof isConfigDirty === 'function') {
    state.configDirty = isConfigDirty();
  } else {
    state.configDirty = Boolean(value);
  }
  updateSaveState();
}

function markAiDirty(value) {
  if (value === false) {
    state.aiDirty = false;
  } else if (typeof isAiDirty === 'function') {
    state.aiDirty = isAiDirty();
  } else {
    state.aiDirty = Boolean(value);
  }
  updateSaveState();
}

function setToggleRowDisabled(id, disabled) {
  const box = byId(id);
  if (!box) return;
  box.disabled = disabled;
  const row = typeof box.closest === 'function' ? box.closest('.rowCheck') : null;
  if (row) row.classList.toggle('is-disabled', disabled);
}

async function applyDesktopConfigNow() {
  state.configNeedsRestart = false;
  const bridge = window.dshPetSettings;
  if (typeof bridge?.applyConfig !== 'function') return true;
  try {
    bridge.configSaved?.();
  } catch {
    /* 非独立设置窗口没有这个桥；保存本身仍然有效。 */
  }
  try {
    const result = await bridge.applyConfig();
    state.configNeedsRestart = result?.needsRestart === true;
    return result?.ok === true;
  } catch {
    return false;
  }
}

function updateSaveState() {
  const dirty = state.configDirty || state.aiDirty;
  const badge = byId('dirty');
  const button = byId('save-all');
  if (badge) badge.hidden = !dirty;
  const status = byId('save-status');
  if (dirty && status?.dataset.ok === 'true') setStatus(status, '');
  if (button) {
    button.disabled = !dirty || state.saving;
    button.textContent = state.saving ? '保存中…' : '保存';
  }
}

async function callApi(method, path, body) {
  const response = await fetch(API + path, {
    method: method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: body
      ? { 'X-DSH-Pet-Token': TOKEN, 'Content-Type': 'application/json' }
      : { 'X-DSH-Pet-Token': TOKEN },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 403) throw new Error('打开凭据已失效，请从桌宠菜单重新打开设置。');
    if (response.status === 429) throw new Error('保存过于频繁，请稍等一分钟再试。');
    throw new Error((data && (data.message || data.error)) || '本机接口暂时无法处理请求');
  }
  return data;
}
`;
}
