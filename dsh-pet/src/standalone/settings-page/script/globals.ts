/**
 * 「桌宠配置」面板的全局部分：开关、语音、外观、物理、移动端、对话模型与落盘位置。
 *
 * 全部读写 state.globals（main 条目的全局字段），由 ./pets 的保存一并提交。
 * 卡片按 builder 数组返回，渲染时机由 ./pets 决定——这里不自己找容器。
 * @module dsh-pet/src/standalone/settings-page/script/globals
 */
import { groupingCardScript } from './grouping.ts';
import { desktopSettingsScript } from './desktop-settings.ts';
import { environmentCardScript } from './environment.ts';

/** 生成全局卡片片段。 */
export function globalsScript(): string {
  return `
function globalCards() {
  return {
    general: [globalFlagsCard],
    grouping: [groupingCard],
    displayPriority: [displayPriorityCard],
    whisper: [whisperCard],
    voice: [voiceCard],
    font: [fontCard],
    physics: [physicsCard],
    motion: [motionCard],
    context: [modelCard],
    environment: [environmentCard],
    desktopPerformance: [desktopPerformanceCard],
    advanced: [advancedCard],
  };
}

function setGlobal(key, value) {
  state.globals[key] = value;
}

function syncMuteVoiceHiddenAvailability() {
  setToggleRowDisabled('pet-mute-voice-hidden', !isAnyVoiceOutputEnabled());
}

function isAnyVoiceOutputEnabled() {
  const g = state.globals;
  return g.voiceEnabled || g.voiceWhisperEnabled || g.voiceTodoEnabled || g.voiceNotifyEnabled;
}

function voiceVolumeField(value) {
  const range = make('input', { type: 'range', id: 'g-voice-volume', min: '0', max: '1', step: '0.05', value: String(value) });
  const display = make('output', { class: 'rangeValue', text: Number(value).toFixed(2), for: 'g-voice-volume', 'aria-live': 'polite' });
  const control = make('div', { class: 'rangeControl' }, [range, display]);
  range.addEventListener('input', () => {
    const next = clampNumber(range.value, 0, 1, 1);
    display.value = next.toFixed(2);
    display.textContent = next.toFixed(2);
    setGlobal('voiceVolume', next);
    markDirty(true);
  });
  const field = fieldRow('g-voice-volume', '音量（0–1）', control, '拖动调整语音音量；0 为静音，1 为最大音量。');
  field.classList.add('voiceVolumeField');
  return field;
}

function autoStartToggleRow() {
  if (!state.autoStart || !state.autoStart.supported) return null;
  const available = state.autoStart.available !== false;
  return toggleRow(
    'g-auto-start',
    '开机自启动',
    available ? '登录 Windows 后通过任务计划自动启动桌宠。' : '仅已打包的桌面应用可用。',
    available && state.autoStart.draft === true,
    (value) => {
      if (!available) return;
      state.autoStart.draft = value;
    },
    !available,
  );
}

function globalFlagsCard() {
  const g = state.globals;
  return card('全局开关', '对所有宠物生效；保存后立即写盘。', [
    autoStartToggleRow(),
    toggleRow('g-notify', '系统通知', '对话完成、生成失败、权限申请等事件弹出系统通知。', g.notificationsEnabled, (value) => setGlobal('notificationsEnabled', value)),
    toggleRow('g-notify-focused', '前台聚焦时也提醒', '开着本页、窗口在前台时照样弹通知、照样播报工作状态语音。默认关闭。', g.notifyWhenFocused, (value) => setGlobal('notifyWhenFocused', value)),
    toggleRow('g-click', '点击音效', '点击宠物时播放内置音效。', g.clickSoundEnabled, (value) => setGlobal('clickSoundEnabled', value)),
    toggleRow('g-chat-image', '对话配图', '对话时把表情包清单交给模型按语境选图。', g.chatImageEnabled, (value) => setGlobal('chatImageEnabled', value)),
    toggleRow('g-chat-anim', '对话动作联动', '对话时让模型挑一个动作当场表演。', g.chatAnimationEnabled, (value) => setGlobal('chatAnimationEnabled', value)),
    confineToggleRow(),
    toggleRow('g-tray', '系统托盘图标', '桌面模式常驻托盘；关掉后只能从任务栏找回。', g.trayEnabled, (value) => setGlobal('trayEnabled', value)),
  ]);
}

${groupingCardScript()}
${desktopSettingsScript()}
${environmentCardScript()}
function whisperCard() {
  const g = state.globals;
  const unavailable = !state.aiReady;
  const warning = unavailable
    ? make('p', { class: 'fieldHint aiReadinessHint', role: 'status', text: '独立 AI 服务未就绪，请先在「模型连接」保存完整配置。' })
    : null;
  const period = Number(g.whisperPeriodSec) || FALLBACK_INTERVAL_SEC;
  return card('碎碎念', '控制自动碎碎念的频率与时段，手动触发不受限制。', [
    warning,
    numberField('g-whisper-period', '自动碎碎念间隔（秒）', period, (value) => {
      const next = Math.round(clampNumber(value, 1, 2147483, FALLBACK_INTERVAL_SEC));
      g.whisperPeriodSec = next;
      g.eventsRefreshSec = Object.assign({}, g.eventsRefreshSec, { whisper: next });
    }, { min: 1, max: 2147483, step: 1, disabled: unavailable, hint: '默认 300 秒（5 分钟），文件宠物可单独覆盖。' }),
    toggleRow('g-whisper-image', '碎碎念配图', '碎碎念时允许模型挑一张表情包。', g.whisperImageEnabled, (value) => setGlobal('whisperImageEnabled', value), unavailable),
    toggleRow('g-whisper-valley', '仅在谷价时碎碎念', '自动碎碎念仅在 DeepSeek 谷价时段生成。', g.whisperValleyOnly, (value) => setGlobal('whisperValleyOnly', value), unavailable),
  ]);
}

function voiceCard() {
  const g = state.globals;
  // 运行时目录优先：宿主注册了 Edge / DeepSeek 就都列出来；拉不到回落构建期的内置清单
  const voices = state.voiceOptions && state.voiceOptions.length > 0 ? state.voiceOptions : VOICES;
  const speechProviders = state.speechProviders || [];
  return card('语音', '四类语音各一个开关，互不从属；音色、识别实现与音量共用。', [
    toggleRow('g-voice', '手动播报', '右键菜单与斜杠命令触发的碎碎念、对话回复念出来。', g.voiceEnabled, (value) => { setGlobal('voiceEnabled', value); syncMuteVoiceHiddenAvailability(); }),
    selectField('g-voice-name', '音色', g.voiceName, voices.map((voice) => ({ value: voice.id, label: voice.name + (voice.tag ? ' · ' + voice.tag : ''), group: voice.provider })), (value) => setGlobal('voiceName', value)),
    voiceVolumeField(g.voiceVolume),
    toggleRow('g-voice-whisper', '周期碎碎念也念出来', '定时生成的那句碎碎念念出来。', g.voiceWhisperEnabled, (value) => { setGlobal('voiceWhisperEnabled', value); syncMuteVoiceHiddenAvailability(); }),
    toggleRow('g-voice-todo', '待办提醒也念出来', '到点的待办提醒念出来。', g.voiceTodoEnabled, (value) => { setGlobal('voiceTodoEnabled', value); syncMuteVoiceHiddenAvailability(); }),
    toggleRow('g-voice-notify', '通知播报', '任务完成、出错、等你确认时念一句配置的工作状态文案；页面被藏起来也照样念。', g.voiceNotifyEnabled, (value) => { setGlobal('voiceNotifyEnabled', value); syncMuteVoiceHiddenAvailability(); }),
    selectField('g-speech-provider', '语音识别', g.speechProvider, speechProviders.map((item) => ({ value: item.id, label: item.name })), (value) => setGlobal('speechProvider', value), '按住录音后交给哪个实现转写。装了对应插件才会出现多个选项；选中的实现不可用时识别会明确报错，不会自动换一个。'),
  ]);
}

function fontCard() {
  const g = state.globals;
  return card('外观与字体', '主题默认跟随 Windows，字体应用于 DSH Pet 自绘界面，字号只影响气泡和悬浮提示。', [
    selectField('g-ui-theme', '界面主题', g.uiTheme, [{ value: 'system', label: '跟随系统' }, { value: 'light', label: '日间' }, { value: 'dark', label: '夜间' }], (value) => { g.uiTheme = value; applyUiTheme(value); }),
    selectField('g-font-family', '字体', g.font.family, FONT_IDS.map((id) => ({ value: id, label: id })), (value) => { g.font = Object.assign({}, g.font, { family: value }); applyFontFamily(g.font); }),
    numberField('g-font-size', '字号（px）', g.font.size, (value) => { g.font = Object.assign({}, g.font, { size: clampNumber(value, 4, 200, 21) }); }, { min: 4, max: 200, step: 1, hint: '只影响气泡与悬浮提示，对话窗字号不变。' }),
    toggleRow('g-font-follow', '字号随宠物大小缩放', '关掉后恒为上面的字号，不随窗口尺寸变化。', g.font.followPet, (value) => { g.font = Object.assign({}, g.font, { followPet: value }); }),
    toggleRow('g-font-settings', '应用到设置页面', '关闭时设置页沿用系统字体；保存后生效。', g.font.applyToSettingsPage === true, (value) => { g.font = Object.assign({}, g.font, { applyToSettingsPage: value }); }),
    toggleRow('g-font-menu', '应用到右键菜单', '关闭时桌宠右键菜单沿用内置默认字体。', g.font.applyToContextMenu !== false, (value) => { g.font = Object.assign({}, g.font, { applyToContextMenu: value }); }),
  ]);
}

function physicsCard() {
  const g = state.globals;
  return card('拖拽与抛掷手感', '所有宠物共用；数值改动保存后生效。', [
    make('div', { class: 'grid2' }, [
      numberField('g-gravity', '重力加速度（px/s²）', g.physics.gravity, (value) => { g.physics = Object.assign({}, g.physics, { gravity: clampNumber(value, 0, 10000, 1400) }); }, { min: 0, max: 10000, step: 10 }),
      numberField('g-restitution', '碰壁弹性（0–1）', g.physics.restitution, (value) => { g.physics = Object.assign({}, g.physics, { restitution: clampNumber(value, 0, 1, 0.78) }); }, { min: 0, max: 1, step: 0.01 }),
    ]),
    make('div', { class: 'grid2' }, [
      numberField('g-friction', '接触面摩擦（/s）', g.physics.groundFriction, (value) => { g.physics = Object.assign({}, g.physics, { groundFriction: clampNumber(value, 0, 30, 2.5) }); }, { min: 0, max: 30, step: 0.1 }),
      numberField('g-power', '总力度', g.physics.throwPower, (value) => { g.physics = Object.assign({}, g.physics, { throwPower: clampNumber(value, 0.1, 5, 1) }); }, { min: 0.1, max: 5, step: 0.1 }),
    ]),
    toggleRow('g-ceiling', '顶部反弹', '关掉后上方没有边界，抛掷可以飞出屏幕顶部。', g.physics.ceilingBounce !== false, (value) => { g.physics = Object.assign({}, g.physics, { ceilingBounce: value }); }),
    toggleRow('g-collide', '宠物互相碰撞', '飞行中的宠物撞到其它宠物时按动量弹开。', g.physics.petCollision !== false, (value) => { g.physics = Object.assign({}, g.physics, { petCollision: value }); }),
  ]);
}

function motionCard() {
  const g = state.globals;
  const weights = g.animationWeights;
  const actionId = 'g-motion-action';
  const actionValue = () => String(Math.max(0, 100 - weights.idle - weights.turn - weights.move));
  const syncAction = () => {
    const node = byId(actionId);
    if (node) node.value = actionValue();
  };
  const weightField = (key, label) =>
    numberField('g-motion-' + key, label, weights[key], (value) => {
      const others = weights.idle + weights.turn + weights.move - weights[key];
      const max = Math.max(0, 100 - others);
      weights[key] = Math.round(Math.min(Math.max(value, 0), max));
      syncAction();
    }, { min: 0, max: 100, step: 1 });
  return card('动作频率', '四个框：待机 / 转向 / 移动可改，随机动作自动算（= 100 − 其余三项）。所有宠物共用；pet pack 可在自己种类文件里覆盖。', [
    make('div', { class: 'grid2' }, [
      weightField('idle', '待机（%）'),
      weightField('turn', '转向（%）'),
      weightField('move', '移动（%）'),
      numberField(actionId, '随机动作（%，自动）', actionValue(), () => {}, { min: 0, max: 100, step: 1, readOnly: true }),
    ]),
  ]);
}

function modelCard() {
  const g = state.globals;
  return card('对话上下文', '模型与接入方式在「AI 服务商」页配置；这里只管对话保留多少上下文。', [
    make('div', { class: 'grid2' }, [
      numberField('g-memory', '对话记忆轮数', g.chatMemoryRounds, (value) => setGlobal('chatMemoryRounds', Math.round(clampNumber(value, 0, 100, 0))), { min: 0, max: 100, step: 1, hint: '0 表示不带历史。' }),
      numberField('g-image-limit', '配图张数上限', g.chatImageLimit, (value) => setGlobal('chatImageLimit', Math.round(clampNumber(value, 0, 50, 0))), { min: 0, max: 50, step: 1, hint: '0 表示不限制。' }),
    ]),
  ]);
}

function pathRows() {
  const meta = state.meta || {};
  const rows = [];
  const pairs = [['用户配置', meta.user], ['内置默认', meta.default], ['动画配置', meta.animations], ['表情包', meta.memes], ['待办数据', meta.todos], ['日志', meta.logs]];
  for (const pair of pairs) {
    if (!pair[1]) continue;
    rows.push(make('div', { class: 'pathRow' }, [
      make('span', { class: 'pathKey', text: pair[0] }),
      make('span', { class: 'pathValue', text: String(pair[1]), title: String(pair[1]) }),
    ]));
  }
  if (Array.isArray(meta.storage)) {
    for (const item of meta.storage) {
      if (!item || !item.path) continue;
      rows.push(make('div', { class: 'pathRow' }, [
        make('span', { class: 'pathKey', text: item.exists === false ? '未生成' : '已存在' }),
        make('span', { class: 'pathValue', text: String(item.path), title: String(item.path) }),
      ]));
    }
  }
  return rows.length ? rows : [make('p', { class: 'empty', text: '读不到落盘位置信息。' })];
}

function advancedCard() {
  return card('高级', '手改配置文件时可以从这里找到位置；「同步」会用内置默认覆盖用户配置。', [
    make('div', {}, pathRows()),
    make('div', { class: 'testRow' }, [button('用内置默认覆盖用户配置', syncFromDefault)]),
  ]);
}

async function syncFromDefault() {
  const confirmed = await confirmDialog({
    title: '用内置默认覆盖用户配置',
    text: '现有的用户配置会被整份替换，这个操作不能撤销。',
    confirmLabel: '覆盖',
    danger: true,
  });
  if (!confirmed) return;
  const status = byId('save-status');
  setStatus(status, '正在同步…');
  try {
    const merged = await callApi('POST', '/config?deferRestart=1');
    initDrafts(merged);
    markDirty(false);
    renderPetsPanel();
    state.configApplyFailed = !(await applyDesktopConfigNow());
    setStatus(
      status,
      state.configApplyFailed
        ? '已用内置默认覆盖，即时应用失败，关闭设置时会重试。'
        : '已用内置默认覆盖用户配置。',
      state.configApplyFailed ? 'error' : 'ok',
    );
  } catch (error) {
    setStatus(status, error && error.message ? error.message : String(error), 'error');
  }
}
`;
}
