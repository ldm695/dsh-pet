/**
 * 「桌宠配置」面板的全局部分：开关、语音、外观、物理、移动端、对话模型与落盘位置。
 *
 * 全部读写 state.globals（main 条目的全局字段），由 ./pets 的保存一并提交。
 * 卡片按 builder 数组返回，渲染时机由 ./pets 决定——这里不自己找容器。
 * @module dsh-pet/src/standalone/settings-page/script/globals
 */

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

function desktopPerformanceCard() {
  const g = state.globals;
  const labels = {
    'per-display': '每屏合并',
    'per-pet': '独立窗口',
  };
  const overrides = state.meta && state.meta.envOverrides ? state.meta.envOverrides : null;
  const overrideHints = [];
  if (overrides && overrides.windowMode) overrideHints.push('DSH_PET_STAGE_MODE=' + overrides.windowMode);
  if (overrides && overrides.hwAccel) overrideHints.push(overrides.hwAccel);
  return card('桌面性能与兼容', '仅影响桌面模式：修改后双进程模式会自动重启桌宠，独立应用模式需重启应用生效。', [
    selectField(
      'g-desktop-window-mode',
      '多宠窗口模式',
      g.desktopWindowMode,
      DESKTOP_WINDOW_MODES.map((value) => ({ value, label: labels[value] || value })),
      (value) => setGlobal('desktopWindowMode', value),
      '每屏合并适合按显示器统一捕获同屏桌宠；独立窗口适合按桌宠分别捕获或单独检查窗口行为。',
    ),
    toggleRow(
      'g-desktop-hw-accel',
      '硬件加速渲染（Windows）',
      '开启后使用 GPU 渲染；关闭时使用软件渲染，可用于排查 Windows 显卡驱动或远程桌面环境中的透明异常。',
      g.desktopHardwareAcceleration === true,
      (value) => setGlobal('desktopHardwareAcceleration', value),
    ),
    overrideHints.length > 0
      ? make('p', {
          class: 'fieldHint',
          text: '提示：当前环境检测到外部覆盖变量（' + overrideHints.join('，') + '），启动时环境变量优先于此处配置。',
        })
      : null,
  ]);
}

function displayPriorityCard() {
  const g = state.globals;
  const labels = {
    'always-on-top': '始终置顶',
    'hide-on-fullscreen': '全屏时自动隐藏',
    'hide-on-fullscreen-or-maximized': '全屏或最大化时自动隐藏',
    normal: '不置顶',
  };
  return card('桌宠显示层级', '仅影响桌面模式：Windows 按前台全屏或最大化窗口隐藏桌宠，macOS 跟随全屏空间，Linux 暂不支持。', [
    selectField('g-display-priority', '桌宠显示层级', g.petDisplayPriority, DISPLAY_PRIORITIES.map((value) => ({ value, label: labels[value] })), (value) => setGlobal('petDisplayPriority', value)),
  ]);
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

function desktopPetCount() {
  let count = 0;
  for (const list of Object.values(state.pets)) {
    for (const pet of Array.isArray(list) ? list : []) {
      if (pet.display === 'desktop' || pet.display === 'both') count += 1;
    }
  }
  return count;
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

function exclusiveToggleRow(spec) {
  const g = state.globals;
  const disabled = spec.disabled === true;
  const box = make('input', {
    type: 'checkbox',
    id: spec.id,
    checked: g[spec.key] === true,
    disabled,
  });
  box.addEventListener('change', async () => {
    const next = box.checked;
    if (next && g[spec.conflictKey]) {
      box.disabled = true;
      const confirmed = await confirmDialog({
        title: spec.confirmTitle,
        text: spec.confirmText,
        confirmLabel: '开启',
      });
      box.disabled = false;
      if (!confirmed) {
        box.checked = false;
        return;
      }
      g[spec.conflictKey] = false;
    }
    g[spec.key] = next;
    markDirty(true);
    if (spec.rerenderAlways || next) renderPetsPanel();
  });
  return make('label', { class: 'rowCheck' + (disabled ? ' is-disabled' : '') }, [
    box,
    make('span', { class: 'rowCheckText' }, [
      make('span', { class: 'rowCheckTitle', text: spec.title }),
      make('span', { class: 'rowCheckHint', text: spec.hint }),
    ]),
  ]);
}

function confineToggleRow() {
  return exclusiveToggleRow({
    id: 'g-confine',
    key: 'confineToScreen',
    conflictKey: 'groupingEnabled',
    title: '锁定在当前屏幕',
    hint: '抛掷与自主漫游只在当前所在的这块屏幕里活动。',
    confirmTitle: '开启锁定在当前屏幕',
    confirmText: '开启后会关闭聚集模式。',
  });
}

function groupingToggleRow(available) {
  return exclusiveToggleRow({
    id: 'g-grouping',
    key: 'groupingEnabled',
    conflictKey: 'confineToScreen',
    title: '聚集模式',
    hint: available ? '让多只桌宠围绕虚拟中心分散漫游，横向移动和睡眠宠物不参与。' : '仅当至少两只宠物显示在桌面时可用。',
    confirmTitle: '开启聚集模式',
    confirmText: '开启后会关闭锁定在当前屏幕。',
    disabled: !available,
    rerenderAlways: true,
  });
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

function groupingActionButton(id, label, run) {
  const bridge = window.dshPetGrouping;
  const node = button(label, () => {
    if (!bridge || node.disabled) return;
    node.disabled = true;
    run(bridge).finally(() => {
      node.disabled = false;
    });
  });
  node.id = id;
  node.disabled = !bridge;
  return node;
}

function groupingCard() {
  const g = state.globals;
  const groupingAvailable = desktopPetCount() > 1;
  const bridgeAvailable = Boolean(window.dshPetGrouping);
  const feedback = make('p', { class: 'fieldHint', role: 'status', text: bridgeAvailable ? '' : '显示虚拟中心、刷新和手动选点仅支持独立桌面设置窗口。', hidden: bridgeAvailable });
  const setFeedback = (text, error) => {
    feedback.textContent = text;
    feedback.hidden = false;
    feedback.dataset.error = error ? 'true' : 'false';
  };
  const refresh = groupingActionButton('g-grouping-refresh', '刷新虚拟中心点', async (bridge) => {
    try {
      setFeedback('正在刷新虚拟中心…', false);
      const result = await bridge.refresh(g.groupingCenterIntervalSec, g.uiTheme, g.confineToScreen);
      if (!result || result.ok !== true) {
        setFeedback(result && result.reason === 'no-display' ? '没有可用显示器。' : '刷新虚拟中心失败。', true);
        return;
      }
      setFeedback('已刷新虚拟中心：' + Math.round(result.point.x) + ', ' + Math.round(result.point.y), false);
    } catch {
      setFeedback('刷新虚拟中心失败。', true);
    }
  });
  const pick = groupingActionButton('g-grouping-pick', '手动选取虚拟中心点', async (bridge) => {
    try {
      setFeedback('请在屏幕上点击目标位置，按 Esc 取消。', false);
      const result = await bridge.pick(
        g.groupingCenterIntervalSec,
        g.uiTheme,
        g.confineToScreen,
        g.font.family,
        g.font.applyToSettingsPage === true,
      );
      if (result && result.ok === true) {
        if (result.normalized) {
          g.groupingFixedCenter = { x: result.normalized.x, y: result.normalized.y };
          if (g.groupingFixedCenterEnabled) markDirty(true);
        }
        setFeedback('已设置虚拟中心：' + Math.round(result.point.x) + ', ' + Math.round(result.point.y), false);
      } else if (result && result.reason === 'cancelled') {
        setFeedback('已取消手动选点。', false);
      } else {
        setFeedback('手动选点失败。', true);
      }
    } catch {
      setFeedback('手动选点失败。', true);
    }
  });
  const showCenter = groupingActionButton('g-grouping-show-center', '显示虚拟中心点', async (bridge) => {
    try {
      setFeedback('正在显示虚拟中心点…', false);
      const result = await bridge.showCenter(g.groupingFixedCenterEnabled, g.groupingFixedCenter);
      if (result && result.ok === true) {
        setFeedback('已在桌面标出虚拟中心点，5 秒后自动消失。', false);
      } else if (result && result.reason === 'center-unavailable') {
        setFeedback('当前没有有效的虚拟中心点，或屏幕布局已变化。', true);
      } else {
        setFeedback('桌面 Helper 当前不可用。', true);
      }
    } catch {
      setFeedback('桌面 Helper 当前不可用。', true);
    }
  });
  if (!groupingAvailable || !g.groupingEnabled) {
    refresh.disabled = true;
    pick.disabled = true;
    showCenter.disabled = true;
  }
  if (g.groupingFixedCenterEnabled) refresh.disabled = true;
  const fixedHint = g.groupingFixedCenterEnabled
    ? '固定位置作为聚集中心，可用“手动选取”更换；当前：' +
      (Math.round(g.groupingFixedCenter.x * 1000) / 10) +
      '% × ' +
      (Math.round(g.groupingFixedCenter.y * 1000) / 10) +
      '%'
    : '';
  const centerIntervalMinutes = Math.round(g.groupingCenterIntervalSec / 60);
  return card('聚集模式', '开启后，至少两只桌宠会围绕虚拟中心聚集。', [
    groupingToggleRow(groupingAvailable),
    toggleRow('g-grouping-fixed-center', '固定聚焦点', '固定位置作为聚集中心，不再按周期刷新，可用“手动选取”更换。', g.groupingFixedCenterEnabled, (value) => {
      g.groupingFixedCenterEnabled = value;
      renderPetsPanel();
    }, !groupingAvailable),
    numberField('g-grouping-center-interval', '虚拟中心更新间隔（分钟）', centerIntervalMinutes, (value) => {
      g.groupingCenterIntervalSec = Math.round(Math.max(MIN_GROUP_CENTER_INTERVAL_SEC, value * 60));
    }, { min: Math.ceil(MIN_GROUP_CENTER_INTERVAL_SEC / 60), step: 1, disabled: g.groupingFixedCenterEnabled, hint: g.groupingFixedCenterEnabled ? '固定聚焦点开启时周期不生效。' : '最低 30 分钟，默认 60 分钟。' }),
    make('div', { class: 'testRow' }, [showCenter, refresh, pick]),
    fixedHint ? make('p', { class: 'fieldHint', text: fixedHint }) : null,
    feedback,
  ]);
}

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

function environmentCard() {
  const g = state.globals;
  const feedback = make('p', { class: 'fieldHint', text: '', hidden: true });
  const show = (text) => {
    feedback.textContent = text;
    feedback.hidden = false;
  };
  const input = make('input', { type: 'text', id: 'g-env-city', value: g.environmentCity || '' });
  input.placeholder = '留空 = 自动定位';
  input.addEventListener('input', () => {
    setGlobal('environmentCity', input.value);
    markDirty(true);
    feedback.hidden = true;
  });
  // 检测走宿主已有的环境查询（不带 pet = 纯查询，不点亮气泡），把 IP 定位结果回填。
  // 必带 fresh=1：不带就会读到 10 分钟内的缓存定位，用户点了检测却拿到旧城市。
  // 必带 ip=1：不带就会把配置里已填的城市原样回显，检测按钮等于没作用。
  // 回填后不自动保存——用户可能还要改，统一走页面底部的保存。
  const detect = button('检测', () => {
    detect.textContent = '检测中…';
    detect.disabled = true;
    callApi('POST', '/environment?fresh=1&ip=1')
      .then((facts) => {
        if (!facts || typeof facts.city !== 'string' || !facts.city) {
          show('宿主没有返回城市（IP 定位失败），请手动填写。');
          return;
        }
        input.value = facts.city;
        setGlobal('environmentCity', facts.city);
        markDirty(true);
        show('已填入：' + facts.city + '（点保存生效）');
      })
      .catch((error) => show('检测失败：' + (error && error.message ? error.message : String(error))))
      .finally(() => {
        detect.textContent = '检测';
        detect.disabled = false;
      });
  });
  return card('环境与定位', '天气查哪座城市。留空 = 按出口 IP 自动定位；填了城市名就按它查。', [
    fieldRow('g-env-city', '城市', make('div', { class: 'row' }, [input, detect]), '填城市名即可，「扬州」和「扬州市」都行。'),
    feedback,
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
