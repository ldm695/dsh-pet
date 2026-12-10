'use strict';
/** 聚集定位后的桌宠渐显表现。 */

/** 收到主进程安排的聚集点时淡出、移动并淡入。 */
PetSprite.prototype.gatherToPoint = function gatherToPoint(payload) {
  const point = Array.isArray(payload?.points) ? payload.points.find((entry) => entry.id === this.pet.id) : null;
  if (!point || this.dragState.active || !this.el) return;
  const duration = Math.max(120, Number(payload.durationMs) || 260);
  const delayMs = Math.max(0, Number(payload.appearanceDelays?.[this.pet.id]) || 0);
  this._groupingFadeIn = true;
  this._groupingAppearanceDelayMs = delayMs;
  this.fadeOutWithFade(duration).then((faded) => {
    if (!faded || this.disposed || !this.el) return;
    const rx = (toLocal(point.x) - VIEW.x) / VIEW.w;
    const ry = (toLocal(point.y) - VIEW.y) / VIEW.h;
    this.moveToCenter(rx, ry, 'instant', 0);
    if (this.disposed || !this.el) return;
    this.showWithFade(delayMs, () => {
      this.resumeVisibleAnimation({ restart: true });
      window.setTimeout(() => {
        if (this.el) this.el.style.transition = '';
        this._groupingFadeIn = false;
      }, 280);
    });
  });
};
