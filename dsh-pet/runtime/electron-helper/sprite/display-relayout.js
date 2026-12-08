/**
 * 显示器拓扑变化时重挂桌宠位置，并保留正在进行的输入/移动状态。
 * 不负责边缘回归动画；物理命中区纠正由 display-containment.js 处理。
 * @module dsh-pet/runtime/electron-helper/sprite-display-relayout
 */
'use strict';

Object.assign(PetSprite.prototype, {
  /**
   * 显示器几何变化后就地重挂：抛掷空间作废，并把宠物从可能变成空洞的位置拉回可见区。
   * 拖拽中不动它（用户正握着），飞行中也不动（下一帧物理会按新边界夹取）。
   *
   * 角落模式的位置是声明式的：每次都按新主屏工作区、配置角落与边距重算，夹取结果绝不写成位置——
   * 远程桌面接入会先给一块临时大屏再收窄，写下去就把「跟角落」变成「锁在右边缘」。
   * 自定义位置才按视口比例重算，保住世界坐标。
   */
  relayout(prevView, prevTopology = null) {
    this.space = null;
    if (this.menuOpen && typeof this.menuClose === 'function') this.menuClose();
    if (this.dragState.active || this.throwRef !== null) {
      // 拖拽或飞行途中若虚拟桌面原点平移（如左/上屏增减），同步平移坐标避免瞬移跳屏
      const dx = (prevView ? prevView.x : VIEW.x) - VIEW.x;
      const dy = (prevView ? prevView.y : VIEW.y) - VIEW.y;
      if (dx !== 0 || dy !== 0) {
        if (this.pos) this.pos = { x: this.pos.x + dx, y: this.pos.y + dy };
        if (this.dragState.active) {
          this.dragState.petX += dx;
          this.dragState.petY += dy;
          if (Number.isFinite(this.dragState.anchorX)) this.dragState.anchorX += dx;
          if (Number.isFinite(this.dragState.anchorY)) this.dragState.anchorY += dy;
          if (this.dragTarget) this.dragTarget = { x: this.dragTarget.x + dx, y: this.dragTarget.y + dy };
        }
        if (this.throwState) {
          this.throwState.x += dx;
          this.throwState.y += dy;
        }
      }
      return;
    }
    const interruptedMove = this.stopMove();
    if (!this.pos) {
      // 还没摆过位（position() 首次调用前）：没有旧位置可守恒，直接按新几何定位
      this.position();
      if (interruptedMove && !this.hasActiveMove?.()) this.recoverInterruptedMove?.();
      return;
    }
    if (this.customPos) {
      const from = prevView || VIEW;
      const centerOld = { x: this.pos.x + this.halfW, y: this.pos.y + this.halfH };
      const nextTopology = S.groupingTopologySignature(AREAS);
      const res = S.resolveTopologyRelayout({
        centerOld,
        fromView: from,
        toView: VIEW,
        areas: AREAS,
        prevTopology,
        nextTopology,
        anchor: this.topologyAnchor,
        insetHalfW: this.pet.desktopFixedEnabled === true ? this.halfW : this.halfW + Math.round(this.size * 0.25),
        insetHalfH:
          this.pet.desktopFixedEnabled === true
            ? this.halfH
            : Math.max(this.halfH + this.bottomPad, Math.round(this.size * 0.35)),
      });
      this.topologyAnchor = res.nextAnchor;
      this.customPos = { rx: res.center.x / VIEW.w, ry: res.center.y / VIEW.h };
    }
    this.position();
    if (interruptedMove && !this.hasActiveMove?.()) {
      this.recoverInterruptedMove?.();
    }
  },
});
