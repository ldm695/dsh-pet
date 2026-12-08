/**
 * 按配置锚点或会话内比例位置解析精灵位置，并同步外部原生窗口移动。
 *
 * 由启动、屏幕拓扑变化、拖拽落点和菜单操作共同调用；实际窗口几何由 window-fit.js 处理。
 * @module dsh-pet/runtime/electron-helper/sprite-positioning
 */
'use strict';

Object.assign(PetSprite.prototype, {
  // 角落/边距 → 本体位置；拖拽后按会话内位置（比例）还原。
  // 边界只由 sendBounds 的窗口落位负责，且与网页端同一条规则：命中区至少留 24px 在屏幕内，其余可挂出去。
  position() {
    const W = VIEW.w;
    const H = VIEW.h;
    let x;
    let y;
    if (this.customPos) {
      x = this.customPos.rx * W - this.halfW;
      y = this.customPos.ry * H - this.halfH;
    } else {
      // 角落取主屏而不是外接矩形：不规则多屏布局下外接矩形的角落可能不属于任何显示器，
      // 配了该角落的宠物会开机即隐身。
      const anchor = S.anchorPixel({
        corner: this.pet.position.corner,
        // marginX/marginY 是配置里的绝对像素：页面级缩放已统一放大整窗，配置值不再乘 scale
        marginX: this.pet.position.marginX,
        // macOS 顶部边距对齐身体命中盒，扣掉动画画布头顶留白。
        marginY:
          this.pet.position.marginY -
          (this.pet.position.corner.startsWith('top-') ? this.size * CONFIG.topInsetRatio : 0),
        size: this.size,
        W,
        H,
        area: PRIMARY_AREA || undefined,
      });
      x = anchor.x;
      y = anchor.y;
      // 纵坐标偏移为 0 时保持初始角落贴合工作区边界，避免 Math.round 向上进 0.5px 顶出屏幕底边触发边缘回归
      if (this.pet.position.marginY >= 0 && PRIMARY_AREA) {
        if (this.pet.position.corner.startsWith('bottom-')) {
          y = Math.min(y, Math.floor(PRIMARY_AREA.y + PRIMARY_AREA.height - this.height));
        } else if (this.pet.position.corner.startsWith('top-') && Math.round(y) + this.hitRect.y < PRIMARY_AREA.y) {
          y = Math.ceil(PRIMARY_AREA.y - this.hitRect.y);
        }
      }
    }
    this.sendBounds(x, y);
    this.reportMoveTarget();
    this.startDisplayContainmentMove();
  },

  /** 外部脚本或系统直接移动原生窗口时，同步宠物逻辑位置与运行记忆。 */
  applyExternalMove(bounds) {
    if (!bounds || !this.pos) return;
    if (this.dragState.active || this.throwRef !== null) return;
    const x = Number(bounds.x);
    const y = Number(bounds.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const interruptedMove = this.stopMove();
    this.topologyAnchor = null;
    const nextX = Math.round(toLocal(x) - VIEW.x + this.winOffset.x);
    const nextY = Math.round(toLocal(y) - VIEW.y + this.winOffset.y);
    this.pos = { x: nextX, y: nextY };
    if (VIEW.w > 0 && VIEW.h > 0) {
      this.customPos = {
        rx: (nextX + this.halfW) / VIEW.w,
        ry: (nextY + this.halfH) / VIEW.h,
      };
    }
    window.__dshPetDebug.dragPos = { x: this.pos.x, y: this.pos.y };
    this.reportWindow(this.fitWindow());
    if (this.tipOn) this.renderTip();
    void this.flushPose();
    this.reportMoveTarget();
    if (interruptedMove && !this.hasActiveMove?.()) this.recoverInterruptedMove?.();
  },
});
