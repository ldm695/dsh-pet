/**
 * 桌面 Helper 的全屏与窗口可见性：同步隐藏状态、语音抑制和可见性过渡回执。
 *
 * 依赖已加载的 constants.js、events.js 与 stage-renderer.js；配置启动器通过 window.__dshPetVisibility 读取状态。
 * @module dsh-pet/runtime/electron-helper/visibility-transitions
 */
'use strict';

let activeFullscreenTransition = null;
let fullscreenHidden = false;
let muteVoiceWhenHidden = true;
window.__dshPetFullscreenHidden = false;

function finishFullscreenTransition(id) {
  if (!activeFullscreenTransition || activeFullscreenTransition.id !== id) return;
  clearTimeout(activeFullscreenTransition.timer);
  activeFullscreenTransition = null;
  document.body.classList.remove('dsh-pet-fullscreen-transition');
  window.petBridge?.completeFullscreenVisibilityTransition?.(id);
}

const fullscreenMotionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
const reportFullscreenMotionPreference = () =>
  window.petBridge?.setReducedMotionPreference?.(fullscreenMotionPreference.matches);
reportFullscreenMotionPreference();
fullscreenMotionPreference.addEventListener?.('change', reportFullscreenMotionPreference);

window.petBridge?.onFullscreenVisibilityTransition?.((payload) => {
  if (!payload || !Number.isSafeInteger(payload.id)) return;
  if (activeFullscreenTransition) {
    const previous = activeFullscreenTransition;
    clearTimeout(previous.timer);
    activeFullscreenTransition = null;
    window.petBridge?.completeFullscreenVisibilityTransition?.(previous.id);
  }
  const duration = Math.max(0, Number(payload.durationMs) || 0);
  fullscreenHidden = payload.hidden === true;
  window.__dshPetFullscreenHidden = fullscreenHidden;
  window.__dshPetSyncPageVisibility();
  if (CONFIG.stageMode && fullscreenHidden) {
    for (const sprite of [...sprites]) {
      if (sprite.pet.muteVoiceWhenHidden !== false) S.stopVoiceForPet(sprite.pet.id);
      if (!sprite.disposed && !sprite.dragState.active && sprite.throwRef === null) {
        sprite.maybeTransferDisplay();
      }
    }
  }
  S.setVoiceSuppressed(muteVoiceWhenHidden && fullscreenHidden);
  document.body.style.setProperty('--dsh-pet-fullscreen-fade-duration', `${duration}ms`);
  document.body.classList.toggle('dsh-pet-fullscreen-transition', payload.transitioning === true && duration > 0);
  document.body.classList.toggle('dsh-pet-fullscreen-hidden', payload.hidden === true);
  const transition = { id: payload.id, timer: null };
  activeFullscreenTransition = transition;
  transition.timer = setTimeout(
    () => finishFullscreenTransition(payload.id),
    payload.transitioning === true && duration > 0 ? duration + 80 : 0,
  );
});

window.petBridge?.onWindowVisibility?.((payload) => {
  window.__dshPetWindowHidden = payload?.hidden === true;
  if (CONFIG.stageMode && window.__dshPetWindowHidden) {
    window.__dshPetClearAllStageDragGhosts?.();
  }
  window.__dshPetSyncPageVisibility();
});

document.body.addEventListener('transitionend', (event) => {
  if (event.target === document.body && event.propertyName === 'opacity' && activeFullscreenTransition) {
    finishFullscreenTransition(activeFullscreenTransition.id);
  }
});

window.__dshPetVisibility = {
  isFullscreenHidden: () => fullscreenHidden,
  setMuteVoiceWhenHidden(next) {
    muteVoiceWhenHidden = next === true;
  },
  shouldMuteVoice: () => muteVoiceWhenHidden && fullscreenHidden,
};
