/**
 * 桌面端落点让位：只消费主进程同步的稳定占位，不检查移动途中的路线。
 * 屏幕回归由 sprite.js 既有流程优先处理；让位只在下一次自主走位机会发生。
 */
'use strict';

Object.assign(PetSprite.prototype, {
  captureArtworkMetrics() {
    const stage = this.el?.querySelector('.pet-stage');
    const video = this.front === 0 ? this.videoA : this.videoB;
    const stageRect = stage?.getBoundingClientRect();
    const rootRect = this.el?.getBoundingClientRect();
    if (!stageRect || !rootRect) return null;
    return {
      box: {
        x: stageRect.left - (rootRect.left + this.halfW),
        y: stageRect.top - (rootRect.top + this.halfH),
        width: stageRect.width,
        height: stageRect.height,
      },
      videoWidth: video?.videoWidth || 0,
      videoHeight: video?.videoHeight || 0,
    };
  },

  artworkRectLocalAt(center, metrics = null) {
    const resolved = metrics || this.captureArtworkMetrics();
    if (!resolved) return undefined;
    return S.containArtworkRect(resolved.box, resolved.videoWidth, resolved.videoHeight, center);
  },

  artworkRectAt(center, metrics = null) {
    const rect = this.artworkRectLocalAt(center, metrics);
    if (!rect) return undefined;
    return {
      x: toScreen(rect.x + VIEW.x),
      y: toScreen(rect.y + VIEW.y),
      width: toScreen(rect.width),
      height: toScreen(rect.height),
    };
  },

  reportMoveTarget(claim = true, center = null) {
    if (!this.pos || !window.petBridge?.updateMoveTarget) return;
    const point = center || { x: this.pos.x + this.halfW, y: this.pos.y + this.halfH };
    window.petBridge.updateMoveTarget(
      {
        x: toScreen(point.x + VIEW.x),
        y: toScreen(point.y + VIEW.y),
        size: toScreen(this.size),
        groupEligible:
          this.confineToScreen !== true &&
          this.pet.desktopHorizontalOnly !== true &&
          this.pet.desktopFixedEnabled !== true,
        fixed: this.pet.desktopFixedEnabled === true,
        artRect: this.artworkRectAt(point),
      },
      claim,
      this.pet.id,
    );
  },

  onMoveTargets(targets) {
    this.moveTargets = Array.isArray(targets) ? targets : [];
    const own = this.moveTargets.find((target) => target.petId === this.pet.id);
    this.needsRelocation = own?.needsMove === true;
    this.needsMoveImmediately = own?.needsMoveImmediately === true;
  },

  beginMoveTarget(targetRatio, targetYRatio, kind = 'claim') {
    const sleepEscape = kind === 'sleep-escape';
    this.needsMoveImmediately = sleepEscape ? false : this.endpointOverlapsProtected(targetRatio, targetYRatio);
    const moveId = String((window.__dshPetMoveSequence = (window.__dshPetMoveSequence || 0) + 1));
    this.moveTargetId = moveId;
    window.petBridge?.beginMoveTarget?.({
      petId: this.pet.id,
      moveId,
      point: {
        x: toScreen(targetRatio * VIEW.w + VIEW.x),
        y: toScreen(targetYRatio * VIEW.h + VIEW.y),
        size: toScreen(this.size),
        artRect: this.artworkRectAt({ x: targetRatio * VIEW.w, y: targetYRatio * VIEW.h }),
      },
      yielding: kind !== 'claim',
      sleepEscape,
    });
  },

  setMoveTargetSleeping(sleeping) {
    window.petBridge?.setMoveTargetSleeping?.(sleeping, this.pet.id);
    window.__dshPetWorkStatus.syncEligibility();
  },

  setMoveTargetWorking(working) {
    window.petBridge?.setMoveTargetWorking?.(Boolean(working), this.pet.id);
  },

  finishMoveTarget() {
    if (!this.moveTargetId || !this.pos) return;
    const moveId = this.moveTargetId;
    this.moveTargetId = null;
    window.petBridge?.endMoveTarget?.({
      petId: this.pet.id,
      moveId,
      point: {
        x: toScreen(this.pos.x + this.halfW + VIEW.x),
        y: toScreen(this.pos.y + this.halfH + VIEW.y),
        size: toScreen(this.size),
        artRect: this.artworkRectAt({ x: this.pos.x + this.halfW, y: this.pos.y + this.halfH }),
      },
    });
  },

  suspendMoveTarget() {
    window.petBridge?.suspendMoveTarget?.(this.pet.id);
  },

  endpointClearance(targetRatio, targetYRatio) {
    const nearest = S.pointBodyClearance(
      {
        x: toScreen(targetRatio * VIEW.w + VIEW.x),
        y: toScreen(targetYRatio * VIEW.h + VIEW.y),
        size: toScreen(this.size),
        bottomPad: toScreen(this.bottomPad),
      },
      this.moveTargets || [],
      this.pet.id,
    );
    return Number.isFinite(nearest) ? toLocal(nearest) : (this.size * 9) / 16;
  },

  endpointOverlapsProtected(targetRatio, targetYRatio) {
    return S.pointBodyOverlapsProtected(
      {
        x: toScreen(targetRatio * VIEW.w + VIEW.x),
        y: toScreen(targetYRatio * VIEW.h + VIEW.y),
        size: toScreen(this.size),
      },
      this.moveTargets || [],
      this.pet.id,
    );
  },
});
