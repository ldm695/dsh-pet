'use strict';

/**
 * 活动控制端退出时的桌宠体感反馈：全部渐隐，短暂停留，再按错峰渐显恢复。
 *
 * 只在 Helper 由其他端托管并继续存活时调用——活动端自己持有的 Helper 会随宿主退出，
 * 没有播放机会。重复触发会取消上一轮，避免快速切换时动画叠加。
 * @module dsh-pet/runtime/electron-helper/main/active-exit-presentation
 */

const DEFAULT_HIDE_HOLD_MS = 1000;

function createActiveExitPresentation({
  petWindows,
  holdMs = DEFAULT_HIDE_HOLD_MS,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  logger = console,
}) {
  let holdTimer = null;
  let generation = 0;

  const currentPetIds = () => [...petWindows.state.windows.keys()];

  function cancel() {
    generation += 1;
    if (holdTimer) {
      clearTimeoutImpl(holdTimer);
      holdTimer = null;
    }
  }

  /** 让当前全部桌宠渐隐，停留后按错峰延迟重新渐显。 */
  function notifyActiveGone() {
    const ids = currentPetIds();
    if (ids.length === 0) return;
    cancel();
    const gen = generation;
    Promise.resolve()
      .then(() => petWindows.fadeOutPets(ids))
      .then(() => {
        if (gen !== generation) return;
        holdTimer = setTimeoutImpl(() => {
          holdTimer = null;
          if (gen !== generation) return;
          // 停留期间配置重载可能重建窗口，恢复时重新取当前窗口集合。
          const restoreIds = currentPetIds();
          if (restoreIds.length === 0) return;
          petWindows.restorePetOpacity(restoreIds);
        }, holdMs);
        holdTimer?.unref?.();
      })
      .catch((error) => {
        logger?.warn?.('[dsh-pet-desktop-helper] active exit presentation failed:', String(error?.message || error));
      });
  }

  function dispose() {
    cancel();
  }

  return { dispose, notifyActiveGone };
}

module.exports = { DEFAULT_HIDE_HOLD_MS, createActiveExitPresentation };
