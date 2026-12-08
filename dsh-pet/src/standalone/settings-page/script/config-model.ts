/**
 * Standalone 桌宠配置的表单归一化与提交载荷映射。
 *
 * 读写结构在此与配置编辑和网络请求分开维护；脚本片段仍与表单共享原 IIFE 状态。
 * @module dsh-pet/src/standalone/settings-page/script/config-model
 */

/** 生成配置表单模型脚本片段。 */
export function configModelScript(): string {
  return `
function finiteNumberOr(value, fallback, min) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  if (min !== undefined && num < min) return fallback;
  return num;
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
`;
}
