/**
 * Standalone 设置页的统一保存协调流程。
 *
 * AI 设置与桌宠配置由各自模块保存，本流程负责串接、重启确认和页面状态反馈。
 * @module dsh-pet/src/standalone/settings-page/script/save-flow
 */

/** 生成统一保存脚本片段。 */
export function settingsSaveFlowScript(): string {
  return `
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
`;
}
