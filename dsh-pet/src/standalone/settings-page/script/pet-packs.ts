/** 桌宠包导入、移除与条目切换工具栏；片段与设置脚本共用同一 IIFE 状态。 */

/** 生成桌宠包管理脚本片段。 */
export function petPacksScript(): string {
  return `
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
`;
}
