/**
 * 桌面宠物级显隐过渡：集中管理定时显现、渐显与渐隐。
 * @module dsh-pet/runtime/electron-helper/sprite-visibility-presentation
 */
'use strict';

const PET_VISIBILITY_FADE_MS = S.PET_VISIBILITY_FADE_MS;

Object.assign(PetSprite.prototype, {
  /** 在指定错峰延迟后渐显，并在可见时执行动画恢复回调。 */
  showWithFade(delayMs = 0, onShown = null) {
    this.cancelVisibilityTransition();
    const epoch = this.visibilityEpoch;
    if (!this.el || this.disposed) return;
    this.el.style.transition = 'none';
    this.el.style.opacity = '0';
    this.el.style.visibility = delayMs > 0 ? 'hidden' : '';
    const reveal = () => {
      this.visibilityTimer = null;
      if (this.disposed || !this.el || this.visibilityEpoch !== epoch) return;
      this.el.style.visibility = '';
      this.el.style.transition = `opacity ${PET_VISIBILITY_FADE_MS}ms ease`;
      window.requestAnimationFrame(() => {
        if (this.disposed || !this.el || this.visibilityEpoch !== epoch) return;
        this.el.style.opacity = '1';
        onShown?.();
        this.visibilityTimer = window.setTimeout(() => {
          if (this.el && this.visibilityEpoch === epoch) this.el.style.transition = '';
          this.visibilityTimer = null;
        }, PET_VISIBILITY_FADE_MS + 40);
      });
    };
    if (delayMs > 0) this.visibilityTimer = window.setTimeout(reveal, delayMs);
    else reveal();
  },

  /** 淡出当前宠物；调用方可在动画完成后销毁或移动它。 */
  fadeOutWithFade(durationMs = PET_VISIBILITY_FADE_MS) {
    this.cancelVisibilityTransition();
    const epoch = this.visibilityEpoch;
    if (!this.el || this.disposed) return Promise.resolve(false);
    this.el.style.visibility = '';
    this.el.style.transition = `opacity ${durationMs}ms ease`;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (faded) => {
        if (settled) return;
        settled = true;
        if (this.visibilityCancelResolve === cancel) this.visibilityCancelResolve = null;
        resolve(faded);
      };
      const cancel = () => finish(false);
      this.visibilityCancelResolve = cancel;
      const beginFade = () => {
        this.visibilityTimer = null;
        if (this.disposed || !this.el || this.visibilityEpoch !== epoch) return finish(false);
        window.requestAnimationFrame(() => {
          if (this.disposed || !this.el || this.visibilityEpoch !== epoch) return finish(false);
          this.el.style.opacity = '0';
          this.visibilityTimer = window.setTimeout(() => {
            if (this.el && this.visibilityEpoch === epoch) this.el.style.transition = '';
            this.visibilityTimer = null;
            finish(true);
          }, durationMs);
        });
      };
      beginFade();
    });
  },

  /** 使在途显隐定时器失效，防止销毁或反向切换后的延迟回调重新显示宠物。 */
  cancelVisibilityTransition() {
    this.visibilityEpoch = (this.visibilityEpoch || 0) + 1;
    if (this.visibilityTimer !== null && this.visibilityTimer !== undefined) {
      window.clearTimeout(this.visibilityTimer);
      this.visibilityTimer = null;
    }
    const resolveCanceled = this.visibilityCancelResolve;
    this.visibilityCancelResolve = null;
    resolveCanceled?.();
  },
});
