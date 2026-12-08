/**
 * Standalone 宠物配置表单的校验、持久化与即时应用事务。
 * @module dsh-pet/src/standalone/settings-page/script/pet-save
 */

/** 生成宠物配置保存片段；由 pets.ts 拼进共享设置页 IIFE。 */
export function petSaveScript(): string {
  return `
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
