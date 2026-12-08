/** 生成 Standalone 设置页的聚集模式卡片脚本片段。 */
export function groupingCardScript(): string {
  return `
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
      const result = await bridge.refresh(g.groupingCenterIntervalSec, g.uiTheme, g.confineToScreen, g.groupingEnabled);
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
        g.groupingEnabled,
      );
      if (result && result.ok === true) {
        if (result.normalized) {
          g.groupingFixedCenter = { x: result.normalized.x, y: result.normalized.y };
          const saved = await callApi('PUT', '/config?field=groupingFixedCenter&deferRestart=1', {
            groupingFixedCenter: result.normalized,
          });
          if (!saved || saved.ok === false) throw new Error('虚拟中心已更新，但保存失败。');
          updateSavedGroupingCenter(result.normalized);
        }
        setFeedback('已设置虚拟中心：' + Math.round(result.point.x) + ', ' + Math.round(result.point.y), false);
      } else if (result && result.reason === 'cancelled') {
        setFeedback('已取消手动选点。', false);
      } else {
        setFeedback('手动选点失败。', true);
      }
    } catch (error) {
      setFeedback(error && error.message ? error.message : '手动选点失败。', true);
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
  const gatherNow = groupingActionButton('g-grouping-gather', '立即聚集', async (bridge) => {
    try {
      setFeedback('正在重新排列桌宠…', false);
      const result = await bridge.gather({ oneShot: true });
      setFeedback(result && result.ok === true ? '桌宠正在聚集。' : '无法立即聚集，请确认桌面 Helper 正在运行。', result?.ok !== true);
    } catch {
      setFeedback('无法立即聚集，请确认桌面 Helper 正在运行。', true);
    }
  });
  if (!groupingAvailable || !g.groupingEnabled) {
    refresh.disabled = true;
    pick.disabled = true;
    showCenter.disabled = true;
    gatherNow.disabled = true;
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
    make('div', { class: 'testRow' }, [showCenter, refresh, pick, gatherNow]),
    fixedHint ? make('p', { class: 'fieldHint', text: fixedHint }) : null,
    feedback,
  ]);
}
`;
}
