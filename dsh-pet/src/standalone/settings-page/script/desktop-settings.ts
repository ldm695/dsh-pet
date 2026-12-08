/**
 * Standalone 桌面专属设置卡片片段：窗口模式、显示层级与屏幕移动约束。
 * 片段拼入 globalsScript 的同一 IIFE，共用其状态和 DOM builder。
 * @module dsh-pet/src/standalone/settings-page/script/desktop-settings
 */

/** 生成桌面专属设置 builder。 */
export function desktopSettingsScript(): string {
  return `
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

function desktopPetCount() {
  let count = 0;
  for (const list of Object.values(state.pets)) {
    for (const pet of Array.isArray(list) ? list : []) {
      if (pet.display === 'desktop' || pet.display === 'both') count += 1;
    }
  }
  return count;
}

async function saveCombinedModeAndGather(spec) {
  const status = byId('save-status');
  try {
    const mainBody = readSavedMainSnapshot();
    if (!mainBody) throw new Error('无法读取已保存配置，未能保存模式。');
    mainBody[spec.key] = state.globals[spec.key] === true;
    mainBody[spec.companionKey] = state.globals[spec.companionKey] === true;
    let merged = await callApi('PUT', '/config?deferRestart=1', mainBody);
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
        return;
      }
      merged = await callApi('PUT', '/config?force=1&deferRestart=1', mainBody);
    }
    if (!merged || merged.ok === false) {
      throw new Error((merged && (merged.message || merged.reason)) || '模式设置保存失败。');
    }
    if (savedSnapshot) savedSnapshot.main = JSON.stringify(mainBody);
    markDirty(true);

    const applied = await applyDesktopConfigNow();
    state.configApplyFailed = !applied;
    if (!applied) {
      setStatus(status, '模式设置已保存，但桌面即时应用失败，关闭设置时会重试。', 'error');
      return;
    }
    const result = await window.dshPetGrouping?.gather?.({ oneShot: true });
    const message =
      result?.ok !== true
        ? result?.reason === 'center-unavailable'
          ? '模式设置已保存，但没有有效的虚拟中心点。'
          : result?.reason === 'no-layout'
            ? '模式设置已保存，但没有找到安全的聚集位置。'
            : '模式设置已保存，但桌面 Helper 未能执行聚集。'
        : result.moved === 0
          ? '模式设置已保存；当前没有可聚集的桌宠。固定和仅横向移动的桌宠不会参与。'
          : '模式设置已保存，已安排 ' + result.moved + ' 只桌宠聚集。';
    setStatus(
      status,
      message,
      result?.ok === true && result.moved > 0 ? 'ok' : 'error',
    );
  } catch (error) {
    setStatus(status, error && error.message ? error.message : String(error), 'error');
  }
}

function combinedModeToggleRow(spec) {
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
    if (next && g[spec.companionKey]) {
      box.disabled = true;
      const confirmed = await confirmDialog({
        title: spec.confirmTitle,
        text: spec.confirmText,
        confirmLabel: '开启',
        immediateLabel: '保存并立即聚集',
      });
      box.disabled = false;
      if (!confirmed) {
        box.checked = false;
        return;
      }
      g[spec.key] = true;
      markDirty(true);
      if (confirmed === 'immediate') {
        await saveCombinedModeAndGather(spec);
      }
      if (spec.rerenderAlways || next) renderPetsPanel();
      return;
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
  return combinedModeToggleRow({
    id: 'g-confine',
    key: 'confineToScreen',
    companionKey: 'groupingEnabled',
    title: '锁定在当前屏幕',
    hint: '抛掷与自主漫游只在当前所在的这块屏幕里活动。',
    confirmTitle: '开启锁定在当前屏幕',
    confirmText: '开启后，桌宠会向虚拟中心所在屏幕聚集并留在该屏幕。睡眠桌宠将立即移动；固定和仅允许横向移动的桌宠会保留原屏限制，解除限制后再加入聚集。',
  });
}

function groupingToggleRow(available) {
  return combinedModeToggleRow({
    id: 'g-grouping',
    key: 'groupingEnabled',
    companionKey: 'confineToScreen',
    title: '聚集模式',
    hint: available ? '让多只桌宠围绕虚拟中心分散漫游，横向移动和睡眠宠物不参与。' : '仅当至少两只宠物显示在桌面时可用。',
    confirmTitle: '开启聚集模式',
    confirmText: '开启后，桌宠会向虚拟中心所在屏幕聚集并留在该屏幕。睡眠桌宠将立即移动；固定和仅允许横向移动的桌宠会保留原屏限制，解除限制后再加入聚集。',
    disabled: !available,
    rerenderAlways: true,
  });
}
`;
}
