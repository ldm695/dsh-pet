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
});

window.__dshPetInitMountedSprites = function initMountedSprites(mounted, pageHidden, getDelayMs, isCurrent) {
  for (const sprite of mounted) {
    sprite.setPageHidden(pageHidden);
    const delayMs = getDelayMs(sprite);
    const start = () => {
      if (sprite.disposed || !isCurrent(sprite)) return;
      sprite.el.style.visibility = '';
      if (sprite.pet.runtimeMemory?.sleeping === true && sprite.pet.runtimeMemory.sleepSet)
        sprite.restoreSleep(sprite.pet.runtimeMemory.sleepSet);
      else if (!pageHidden) {
        const state = sprite.workState;
        const pool = sprite.animations.events?.workStatus ?? [];
        const slot = state ? pool[S.WORK_STATUS_INDEX[state]] : undefined;
        const workAnimationActive = slot !== undefined && S.workStatusSlotIncludes(slot, sprite.anim);
        if (!state || slot === undefined) sprite.playIdle();
        else if (!S.isTerminalWorkStatus(state) && !sprite.headlessHidden) {
          // A matching animation name can still carry stale one-shot/loop playback settings after startup recovery.
          sprite.resumeWorkStatusAnim(workAnimationActive);
        }
      }
    };
    if (delayMs > 0 && !pageHidden) {
      sprite.el.style.visibility = 'hidden';
      window.setTimeout(start, delayMs);
    } else {
      start();
    }
  }
};
