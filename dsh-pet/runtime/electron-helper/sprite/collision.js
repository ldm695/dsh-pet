/** 桌面精灵的跨窗碰撞状态订阅与命中事件接线。 */
'use strict';

Object.assign(PetSprite.prototype, {
  /** 订阅其它宠物的飞行状态，并把跨窗命中交给本地碰撞处理。 */
  subscribeCollision() {
    this.others = {}; // petId -> {x,y,vx,vy,size,bottomPad}（其它宠物的最新状态，来自主进程广播）
    this.throwState = null; // 飞行中的实时状态（被撞查询 / 其它窗碰撞检测时上报用）
    this.pressScoreFired = false; // 按下瞬间已触发过积分（pointerdown 即触发；click 据此不重复弹，同浏览器）
    if (window.petBridge && window.petBridge.onFlightStates) {
      this.flightStatesUnsubscribe = window.petBridge.onFlightStates((states) => {
        if (this.disposed || !states || typeof states !== 'object') return;
        const next = {};
        for (const pid of Object.keys(states)) {
          if (pid === this.pet.id) continue; // 排除自己
          const s = states[pid];
          next[pid] = {
            // 碰撞 broker 协议单位是物理像素：÷scale 进本窗口 CSS 系
            x: toLocal(Number(s && s.x) || 0),
            y: toLocal(Number(s && s.y) || 0),
            vx: toLocal(Number(s && s.vx) || 0),
            vy: toLocal(Number(s && s.vy) || 0),
            size: toLocal(Number(s && s.size) || 0),
            bottomPad: toLocal(Number(s && s.bottomPad) || 0),
          };
        }
        this.others = next;
      });
      this.petHitUnsubscribe = window.petBridge.onPetHit((payload) => {
        if (this.disposed) return;
        if (payload && typeof payload.targetId === 'string' && payload.targetId !== this.pet.id) return;
        const vx = Number(payload && payload.vx);
        const vy = Number(payload && payload.vy);
        if (Number.isFinite(vx) && Number.isFinite(vy)) this.onDeskHit(toLocal(vx), toLocal(vy));
      });
    }
  },
});
