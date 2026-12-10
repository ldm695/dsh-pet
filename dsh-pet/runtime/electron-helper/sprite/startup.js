/**
 * 桌面宠物挂载后的初始显示与动画恢复：统一单窗和舞台模式的启动流程。
 *
 * 调用方提供错峰延迟策略；本模块只处理页面可见性、精灵生命周期和初始待机/睡眠状态。
 * @module dsh-pet/runtime/electron-helper/sprite-startup
 */
'use strict';

Object.assign(PetSprite.prototype, {
  /** 从稳定运行记忆直接进入睡眠循环，不播放入睡过渡。 */
  restoreSleep(set) {
    if (!set || !set.loop) return;
    this.sleeping = true;
    this.setMoveTargetSleeping(true);
    this.sleepSet = { start: set.start, loop: set.loop, end: set.end };
    this.sleepPhase = 'loop';
    this.stopMove();
    if (this.workTimer !== null) window.clearTimeout(this.workTimer);
    this.workTimer = null;
    this.workOn = false;
    this.renderBubble();
    this.switchTo(set.loop, false);
  },

  /** 按当前睡眠、工作或待机状态恢复动画；显现后重开时可重置同批动画相位。 */
  resumeVisibleAnimation({ restart = false } = {}) {
    if (this.pet.runtimeMemory?.sleeping === true && this.pet.runtimeMemory.sleepSet) {
      this.restoreSleep(this.pet.runtimeMemory.sleepSet);
      return;
    }
    if (this.headlessHidden) return;
    const state = this.workState;
    const pool = this.animations.events?.workStatus ?? [];
    const slot = state ? pool[S.WORK_STATUS_INDEX[state]] : undefined;
    if (!state || slot === undefined) this.playIdle();
    else if (!S.isTerminalWorkStatus(state)) {
      const workAnimationActive = slot !== undefined && S.workStatusSlotIncludes(slot, this.anim);
      this.resumeWorkStatusAnim(restart ? false : workAnimationActive);
    }
  },
});

window.__dshPetInitMountedSprites = function initMountedSprites(mounted, pageHidden, getDelayMs, isCurrent) {
  for (const sprite of mounted) {
    sprite.setPageHidden(pageHidden);
    const delayMs = getDelayMs(sprite);
    const start = () => {
      if (sprite.disposed || !isCurrent(sprite)) return;
      sprite.resumeVisibleAnimation();
    };
    if (pageHidden) {
      if (sprite.pet.runtimeMemory?.sleeping === true && sprite.pet.runtimeMemory.sleepSet)
        sprite.restoreSleep(sprite.pet.runtimeMemory.sleepSet);
      else sprite.el.style.visibility = '';
    } else {
      sprite.showWithFade(delayMs, start);
    }
  }
};
