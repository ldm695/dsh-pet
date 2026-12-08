'use strict';
/** 聚集定位后的桌宠渐显表现。 */

/** 在舞台接收聚集移交时淡入桌宠，避免传送落位突兀出现。 */
PetSprite.prototype.fadeInAfterGrouping = function fadeInAfterGrouping() {
  this.el.style.transition = 'opacity 260ms ease';
  this.el.style.opacity = '0';
  window.requestAnimationFrame(() => {
    if (!this.el) return;
    this.el.style.opacity = '1';
    window.setTimeout(() => {
      if (this.el) this.el.style.transition = '';
    }, 280);
  });
};

/** 收到主进程安排的聚集点时淡出、移动并淡入。 */
PetSprite.prototype.gatherToPoint = function gatherToPoint(payload) {
  const point = Array.isArray(payload?.points) ? payload.points.find((entry) => entry.id === this.pet.id) : null;
  if (!point || this.dragState.active || !this.el) return;
  const duration = Math.max(120, Number(payload.durationMs) || 260);
  this._groupingFadeIn = true;
  this.el.style.transition = `opacity ${duration}ms ease`;
  this.el.style.opacity = '0';
  window.setTimeout(() => {
    if (this.disposed || !this.el) return;
    const rx = (toLocal(point.x) - VIEW.x) / VIEW.w;
    const ry = (toLocal(point.y) - VIEW.y) / VIEW.h;
    this.moveToCenter(rx, ry, 'instant', 0);
    if (this.disposed || !this.el) return;
    window.requestAnimationFrame(() => {
      if (!this.el) return;
      this.el.style.opacity = '1';
      window.setTimeout(() => {
        if (this.el) this.el.style.transition = '';
        this._groupingFadeIn = false;
      }, duration);
    });
  }, duration);
};
