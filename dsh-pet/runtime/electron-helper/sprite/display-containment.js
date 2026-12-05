/** 屏幕连接处/外沿回归：把 Fork 运动策略从宠物核心类中隔离。 */
'use strict';

Object.assign(PetSprite.prototype, {
  /** 消费动作打断移动后留下的边界复查请求。 */
  runDeferredDisplayContainmentCheck() {
    if (!this.displayContainmentCheckPending) return false;
    this.displayContainmentCheckPending = false;
    return this.startDisplayContainmentMove();
  },

  /** 回归判定用的身体命中区：底边收在精灵脚底高度内，避免 HIT_BOX.y1 略低于 FEET_Y 的余量让零边距初始位触发误回归。 */
  containmentHitbox() {
    const bottom = Math.min(this.height, this.hitRect.y + this.hitRect.h);
    return {
      x: this.hitRect.x,
      y: this.hitRect.y,
      width: this.hitRect.w,
      height: Math.max(1, bottom - this.hitRect.y),
    };
  },

  /** Correct physical-hitbox clipping at monitor connections and the outer display edge. */
  startDisplayContainmentMove(rect = { x: this.pos.x, y: this.pos.y, width: this.size, height: this.height }) {
    if (this.pet.desktopFixedEnabled) {
      this.displayReturnReason = null;
      this.displayReturnWakePending = false;
      this.displayCorrectionPending = false;
      this.displayCorrectionAfterMove = false;
      return false;
    }
    const hitbox = this.containmentHitbox();
    const relocation = S.planDisplayCorrection(PANELS, rect, hitbox);
    if (!relocation) {
      this.displayReturnReason = null;
      this.displayCorrectionPending = false;
      return false;
    }
    this.displayReturnReason = relocation.reason;
    if (this.sleeping) {
      if (this.sleepPhase !== 'end' && !this.displayReturnWakePending) {
        this.displayReturnWakePending = true;
        this.postSleepAction('wake');
      }
      return false;
    }
    if (this.displayCorrectionPending || this.dragState.active || this.throwRef !== null) return false;

    const horizontalActions = this.animations.moves.actions;
    const verticalActions = this.animations.drag.map((name) => ({ name }));
    const selectActions = (axis) => {
      const preferred = axis === 'vertical' ? verticalActions : horizontalActions;
      return preferred.length ? preferred : axis === 'vertical' ? horizontalActions : verticalActions;
    };
    let chosen;
    let movement;
    let target = relocation.rect;
    let route = relocation;

    if (this.pet.desktopHorizontalOnly === true) {
      const actions = selectActions(relocation.axis);
      if (!actions.length) return false;
      chosen = actions[Math.floor(Math.random() * actions.length)];
      movement = Object.assign({}, this.animations.moves.default, chosen.params || {});
    } else {
      const distScale = this.size / S.PET_REF_WIDTH;
      route = S.sampleDisplayReturnRoute(
        PANELS,
        rect,
        hitbox,
        (axis) => {
          const actions = selectActions(axis);
          if (!actions.length) return null;
          chosen = actions[Math.floor(Math.random() * actions.length)];
          movement = Object.assign({}, this.animations.moves.default, chosen.params || {});
          const configuredMin = Number(movement.minDist) * distScale;
          const configuredMax = Number(movement.maxDist) * distScale;
          const min = Math.min(Math.abs(configuredMin), Math.abs(configuredMax));
          const max = Math.max(Math.abs(configuredMin), Math.abs(configuredMax));
          return S.randomBetween(min, max);
        },
        Math.random,
        128,
      );
      if (!route) return false;
      target = route.rect;
    }
    if (Math.abs(route.dx) < 0.5 && Math.abs(route.dy) < 0.5) return false;

    window.__dshPetDebug.displayCorrection = {
      edges: route.edges,
      axis: route.axis,
      dx: route.dx,
      dy: route.dy,
      reason: route.reason,
      randomRoute: this.pet.desktopHorizontalOnly !== true,
    };

    this.stopMove();
    this.displayCorrectionPending = true;
    this.pendingMove = {
      startRatio: (this.pos.x + this.halfW) / VIEW.w,
      startYRatio: (this.pos.y + this.halfH) / VIEW.h,
      targetRatio: (target.x + this.halfW) / VIEW.w,
      targetYRatio: (target.y + this.halfH) / VIEW.h,
      dir: target.x >= this.pos.x ? 1 : -1,
      vertical: route.axis === 'vertical',
      leadSec: movement.leadSec,
      tailSec: movement.tailSec,
      anim: chosen.name,
      playbackId: null,
      displayCorrection: true,
      displayReturn: true,
    };
    this.beginMoveTarget(
      this.pendingMove.targetRatio,
      this.pendingMove.targetYRatio,
      this.needsRelocation ? 'yield' : 'claim',
    );
    if (Math.abs(route.dx) > Number.EPSILON) this.facing = route.dx > 0 ? 'right' : 'left';
    if (Math.abs(route.dy) > Number.EPSILON) this.facingY = route.dy > 0 ? 'down' : 'up';
    this.switchTo(chosen.name, true);
    return true;
  },
});
