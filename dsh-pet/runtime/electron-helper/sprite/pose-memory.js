/**
 * PetSprite 姿态记忆上报：统一节流方向/坐标变化，并提供生命周期边界上的立即冲刷。
 * @module dsh-pet/runtime/electron-helper/sprite-pose-memory
 */
'use strict';

Object.defineProperty(PetSprite.prototype, 'facing', {
  get() {
    return this._facing;
  },
  set(next) {
    const value = next === 'right' ? 'right' : 'left';
    if (this._facing === value) return;
    this._facing = value;
    this.markPoseDirty();
  },
});

Object.defineProperty(PetSprite.prototype, 'facingY', {
  get() {
    return this._facingY;
  },
  set(next) {
    const value = next === 'up' ? 'up' : 'down';
    if (this._facingY === value) return;
    this._facingY = value;
    this.markPoseDirty();
  },
});

Object.assign(PetSprite.prototype, {
  /** 使用配置中恢复的方向初始化姿态记忆，不触发首次上报。 */
  initPose(pet) {
    this._facing = pet.runtimeMemory?.pose?.facing === 'right' ? 'right' : 'left';
    this._facingY = pet.runtimeMemory?.pose?.facingY === 'up' ? 'up' : 'down';
    this.poseTimer = null;
  },

  /** 实况变了 → 交给节流器（连续变化被合并成一次冲刷）。 */
  markPoseDirty() {
    if (this.disposed || this.poseTimer !== null) return;
    this.poseTimer = window.setTimeout(() => {
      this.poseTimer = null;
      if (!this.disposed) void this.reportPose();
    }, POSE_THROTTLE_MS);
  },

  /** 立即冲刷待上报的姿态记忆（拖拽落位、外部移窗、配置热重载前调用）。 */
  flushPose() {
    if (this.poseTimer !== null) {
      clearTimeout(this.poseTimer);
      this.poseTimer = null;
    }
    if (this.disposed) return Promise.resolve(false);
    return this.reportPose();
  },

  /** 将中心坐标和两个方向写入宿主的运行记忆端点。 */
  reportPose() {
    if (this.disposed || !this.pos) return Promise.resolve(false);
    const body = {
      x: (this.pos.x + this.halfW) / VIEW.w,
      y: (this.pos.y + this.halfH) / VIEW.h,
      facing: this._facing,
      facingY: this._facingY,
    };
    return S.postAction(POSE_REPORT_URL + '?pet=' + encodeURIComponent(this.pet.id), body).then((ok) => {
      if (!ok) console.warn('[dsh-pet] 实况上报未送达 pet=' + this.pet.id);
      return ok;
    });
  },
});
