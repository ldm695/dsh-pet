/**
 * 运动驱动：拖拽跟随、抛掷、位置指令与 Q 弹挤压的帧循环。
 *
 * PetSprite 由 sprite.js 定义，本文件只往原型上挂方法，必须在其后加载。
 * 每条驱动只管自己的帧句柄与世代号；停止由调用方决定，互不 import。
 * @module dsh-pet/runtime/electron-helper/sprite-motion
 */
'use strict';

Object.assign(PetSprite.prototype, {
  /** 返回缓存的逐屏抛掷空间；显示器或舞台变化后由 relayout 清空并重建。 */
  throwSpaceOf() {
    if (!this.space || this.space.areas !== AREAS || this.space.panels !== PANELS) {
      this.space = S.throwSpace({ areas: AREAS, panels: PANELS, size: this.size, sideAllow: this.sideAllow });
      for (const b of this.space.bounds) b.minY -= this.size * CONFIG.topInsetRatio;
    }
    return this.space;
  },

  startMoveDrive(el) {
    const pm = this.pendingMove;
    if (!pm || this.moveRef !== null) return;
    this.pendingMove = null;
    const { startRatio, startYRatio, targetRatio, leadSec, tailSec } = pm;
    const rawDuration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 10.09;
    const origLeadSec = Math.max(0, Number(pm.origLeadSec ?? leadSec) || 0);
    const origTailSec = Math.max(0, Number(pm.origTailSec ?? tailSec) || 0);
    const requestedOffset =
      Number.isFinite(pm.startAnimTime) && pm.startAnimTime > 0 && pm.startAnimTime < rawDuration - 0.15
        ? pm.startAnimTime
        : 0;
    const timeOffset =
      requestedOffset > 0 && (el.seeking === true || Math.abs((el.currentTime || 0) - requestedOffset) < 0.5)
        ? requestedOffset
        : 0;
    const maxPlayable = Math.max(0.1, rawDuration - timeOffset);
    const duration =
      Number.isFinite(pm.remainingDuration) && pm.remainingDuration > 0
        ? Math.min(maxPlayable, pm.remainingDuration)
        : maxPlayable;
    this.animationDurations.set(pm.anim, rawDuration);
    const actualDx = targetRatio - startRatio;
    const W = VIEW.w;
    const H = VIEW.h;
    // 无头/跨屏在收尾静止段（tailSec）恢复：宠物已抵达终点，无需启动位移 rAF，
    // 仅保留收尾状态让视频完整播完剩余收尾段，再由 onended 自然推进下一动作。
    if (pm.outroOnly === true) {
      this.moveAnim = pm.anim;
      this.moveVertical = pm.vertical === true;
      if (pm.dir === 1 || pm.dir === -1) {
        this.facing = pm.dir === 1 ? 'right' : 'left';
        el.style.transform = this.facing === 'right' ? 'scaleX(-1)' : '';
      }
      this.displayCorrectionPending = false;
      this.displayCorrectionAfterMove = pm.displayReturn === true || pm.displayCorrection !== true;
      this.sendBounds(targetRatio * W - this.halfW, pm.targetYRatio * H - this.halfH);
      this.customPos = { rx: targetRatio, ry: pm.targetYRatio };
      this.finishMoveTarget();
      this.finishMoveDrive = null;
      this.activeMoveState = null;
      this.moveOutroState = {
        anim: pm.anim,
        dir: pm.dir ?? (this.facing === 'right' ? 1 : -1),
        duration: rawDuration,
        rawDuration,
        origLeadSec,
        origTailSec,
        startAnimTime: timeOffset,
        startRatio: targetRatio,
        startYRatio: pm.targetYRatio,
        targetRatio,
        targetYRatio: pm.targetYRatio,
        vertical: pm.vertical === true,
        displayReturn: pm.displayReturn === true,
        displayCorrection: pm.displayCorrection === true,
        playbackId: pm.playbackId ?? null,
      };
      return;
    }
    this.moveOutroState = null;
    this.activeMoveState = {
      ...pm,
      duration,
      rawDuration,
      origLeadSec,
      origTailSec,
      startAnimTime: timeOffset,
      startRatio,
      startYRatio,
      targetRatio,
      targetYRatio: pm.targetYRatio,
    };
    const travelWindow = Math.max(0.1, duration - leadSec - tailSec);
    const token = ++this.moveToken;
    this.moveAnim = pm.anim;
    this.moveVertical = pm.vertical === true;
    // Vertical drift can still move horizontally; align facing to the route's real x delta.
    if (Math.abs(actualDx) > Number.EPSILON) {
      this.facing = actualDx > 0 ? 'right' : 'left';
      el.style.transform = this.facing === 'right' ? 'scaleX(-1)' : '';
    }
    const finishAtTarget = () => {
      if (this.moveToken !== token) return;
      this.moveToken++;
      if (this.moveRef !== null) cancelAnimationFrame(this.moveRef);
      this.moveRef = null;
      this.displayCorrectionPending = false;
      this.sendBounds(targetRatio * W - this.halfW, pm.targetYRatio * H - this.halfH);
      this.customPos = { rx: targetRatio, ry: pm.targetYRatio };
      this.finishMoveTarget();
      // Let the active move animation finish before starting display correction. The ended
      // handler consumes this marker, so the escape cannot be overwritten by playIdle().
      this.displayCorrectionAfterMove = pm.displayReturn === true || pm.displayCorrection !== true;
      // Keep the completed animation identity until its ended handler runs; vertical
      // movement uses that marker to resume the autonomous animation chain correctly.
      this.finishMoveDrive = null;
      this.activeMoveState = null;
      this.moveOutroState = {
        anim: pm.anim,
        dir: pm.dir ?? (this.facing === 'right' ? 1 : -1),
        duration: rawDuration,
        rawDuration,
        origLeadSec,
        origTailSec,
        startAnimTime: Math.max(0, rawDuration - origTailSec),
        startRatio: targetRatio,
        startYRatio: pm.targetYRatio,
        targetRatio,
        targetYRatio: pm.targetYRatio,
        vertical: pm.vertical === true,
        displayReturn: pm.displayReturn === true,
        displayCorrection: pm.displayCorrection === true,
        playbackId: pm.playbackId ?? null,
      };
      this.maybeTransferDisplay?.();
    };
    this.finishMoveDrive = finishAtTarget;
    // 普通自主漫游将移窗频率收敛到 ~30fps（与素材帧率一致），并在取整坐标未变化时跳过上报，
    // 减轻多宠同时漫游时的 SetWindowPos 与 DWM 重合成压力；拖拽与抛掷仍保留 60fps。
    const MOVE_BOUNDS_MIN_INTERVAL_MS = 33;
    let lastBoundsSentAt = -Infinity;
    let lastSentX = NaN;
    let lastSentY = NaN;
    const step = (now) => {
      if (this.moveToken !== token) return;
      if (el.seeking === true) {
        this.moveRef = requestAnimationFrame(step);
        return;
      }
      const t = Math.max(0, (el.currentTime || 0) - timeOffset);
      if (t >= duration - tailSec) {
        finishAtTarget();
        return;
      }
      const progress = t <= leadSec ? 0 : (t - leadSec) / travelWindow;
      // 按规划落点插值而不是 dir × 距离：minDist/maxDist 为负时符号必须保留，
      // 否则规划往左、驱动往右，走完再跳回原本的方向。
      const ratioX = startRatio + (targetRatio - startRatio) * progress;
      const ratioY = startYRatio + (pm.targetYRatio - startYRatio) * progress;
      const x = ratioX * W - this.halfW;
      const y = ratioY * H - this.halfH;
      const rx = Math.round(x);
      const ry = Math.round(y);
      if ((rx !== lastSentX || ry !== lastSentY) && now - lastBoundsSentAt >= MOVE_BOUNDS_MIN_INTERVAL_MS) {
        lastBoundsSentAt = now;
        lastSentX = rx;
        lastSentY = ry;
        // 移动的是窗口（宠物包围盒跟随）；本体在窗口内的偏移由 sendBounds 按钳制情况算
        this.sendBounds(x, y);
        if (this.maybeTransferDisplay?.()) return;
      }
      this.moveRef = requestAnimationFrame(step);
    };
    this.moveRef = requestAnimationFrame(step);
  },

  hasActiveMove() {
    return Boolean(
      this.pendingMove || this.activeMoveState || this.moveRef !== null || this.headlessMoveTimer !== null,
    );
  },

  stopMove() {
    const pm = this.pendingMove;
    const am = this.activeMoveState;
    const mo = this.moveOutroState;
    const moveAnim = this.moveAnim;
    const hadMove = Boolean(
      pm || am || mo || this.moveRef !== null || this.headlessMoveTimer !== null || this.headlessRoute || moveAnim,
    );
    const interruptedMoveAnim = (pm && pm.anim) || (am && am.anim) || (mo && mo.anim) || moveAnim || null;
    this.finishMoveTarget();
    this.displayCorrectionPending = false;
    this.displayCorrectionAfterMove = false;
    this.pendingMove = null;
    this.activeMoveState = null;
    this.moveOutroState = null;
    if (this.headlessMoveTimer !== null) window.clearTimeout(this.headlessMoveTimer);
    this.headlessMoveTimer = null;
    this.headlessRoute = null;
    this.moveAnim = null;
    this.moveVertical = false;
    this.moveToken++;
    this.finishMoveDrive = null;
    if (this.moveRef !== null) {
      cancelAnimationFrame(this.moveRef);
      this.moveRef = null;
    }
    // 失效尚未就绪的移动视频加载：避免 loadeddata 到达时因 pendingMove 已空而在原地空播整段移动视频，
    // 也防止紧接着重选同名移动动画时误命中 switchTo 的 pending 防重分支。
    if (interruptedMoveAnim && this.pending && this.pending.anim === interruptedMoveAnim) {
      this.pending = null;
      this.gen += 1;
    }
    // 位置指令的弹簧也是自主移动：停走路时一并停掉，否则两套运动系统会同时改窗口位置。
    this.stopPosFollow();
    return hadMove;
  },

  /** 停止移动动画，并在替代动画结束后复查屏幕边界。 */
  stopMoveForAnimation() {
    const stopped = this.stopMove();
    if (stopped) this.displayContainmentCheckPending = true;
    return stopped;
  },

  // 拖拽抛掷物理（弹簧跟手 + 甩抛 + 重力反弹）
  stopDragFollow() {
    this.dragFollowToken++;
    if (this.dragFollow !== null) {
      cancelAnimationFrame(this.dragFollow);
      this.dragFollow = null;
    }
    this.dragTarget = null;
    this.dragVel = { vx: 0, vy: 0 };
  },

  /** rAF 弹簧跟随：窗口朝拖拽目标过阻尼追赶（不再硬贴指针），抹平高频抖动 */
  startDragFollow() {
    if (this.dragFollow !== null) return;
    const token = ++this.dragFollowToken;
    let last = performance.now();
    const step = () => {
      if (this.dragFollowToken !== token) return;
      const target = this.dragTarget;
      if (!target) {
        this.dragFollow = null;
        return;
      }
      const now = performance.now();
      const dt = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      const vel = this.dragVel;
      let x = this.pos.x;
      let y = this.pos.y;
      vel.vx = S.springStep(vel.vx, x, target.x, dt, this.physics.throwPower);
      vel.vy = S.springStep(vel.vy, y, target.y, dt, this.physics.throwPower);
      x += vel.vx * dt;
      y += vel.vy * dt;
      this.sendBounds(x, y); // 移动的是窗口（this.pos 实时更新）；本体偏移与跨缝幽灵均在 sendBounds 统一处理
      this.dragFollow = requestAnimationFrame(step);
    };
    this.dragFollow = requestAnimationFrame(step);
  },

  /** 停止抛掷（空中被抓/点菜单/回家时定格在当前落点）。必须同时清 throwState——否则「抓住后温柔放下」
   *  会残留最后一次飞行速度，静止的宠物点一下就被误判成飞行中。 */
  stopThrow() {
    this.throwToken++;
    if (this.throwRef !== null) {
      cancelAnimationFrame(this.throwRef);
      this.throwRef = null;
    }
    this.throwState = null;
  },

  /** 抛掷驱动：重力 + 边缘反弹 + 落地摩擦，落定后写入 customPos */
  startThrow(px, py, vx, vy) {
    this.stopDragFollow();
    this.stopMove();
    this.suspendMoveTarget();
    // 边界 = 工作区并集：空洞是墙，屏缝不是墙（跨屏弹跳照旧）。confineToScreen 开启时改为锁定
    // 松手这一刻所在的那块屏，飞行途中不重取；relayout 改了屏数时由 throwStepRegion 退回不锁定。
    const lockScreen = this.confineToScreen ? S.screenOfBox(this.throwSpaceOf(), px, py) : -1;
    const token = ++this.throwToken;
    let state = { x: px, y: py, vx, vy };
    let last = performance.now();
    let prevGrounded = false; // 落地 Q 弹：只在空中→地面转换帧触发一次
    const step = () => {
      if (this.throwToken !== token) return;
      const now = performance.now();
      const dt = (now - last) / 1000;
      last = now;
      const fallingVy = state.vy; // 本帧积分前的竖直速度（正=下落）：即落地冲击速度
      // 每帧重取：显示器变化时 relayout() 会让缓存失效，res.screen 必须与这一份对应
      const sp = this.throwSpaceOf();
      // 细分积分：弹弓没有速度上限，一帧可能跨过上百 px；不拆会跳过落地/反弹那几帧，
      // Q 弹、地面摩擦与 atRest 判定都会漏。普通甩抛算出 1 步，与单步积分逐位相同。
      const substeps = S.throwSubsteps(state.vx, state.vy, dt);
      let res = S.throwStepRegion(state, dt / substeps, sp, this.physics, lockScreen);
      for (let i = 1; i < substeps && !res.atRest; i++) {
        res = S.throwStepRegion(res, dt / substeps, sp, this.physics, lockScreen);
      }
      state = { x: res.x, y: res.y, vx: res.vx, vy: res.vy };
      this.throwState = state;
      // 宠物间碰撞（仅 petCollision 开启）：飞行中的自己撞到其它宠物 → 动量弹开
      if (this.physics && this.physics.petCollision) {
        const myBody = S.bodyPixelBox({ x: state.x, y: state.y, size: this.size, bottomPad: this.bottomPad });
        const collided = this.checkStageLocalCollision?.(state, myBody) === true;
        if (!collided) {
          for (const pid of Object.keys(this.others || {})) {
            if (this.isSameStagePeer?.(pid)) continue;
            const o = this.others[pid];
            if (!o || !o.size) continue;
            const otherBody = S.bodyPixelBox({ x: o.x, y: o.y, size: o.size, bottomPad: o.bottomPad });
            if (!S.rectsOverlap(myBody, otherBody)) continue;
            const hit = S.collidePet(
              { x: state.x, y: state.y, vx: state.vx, vy: state.vy, size: this.size },
              { x: o.x, y: o.y, vx: o.vx, vy: o.vy, size: o.size },
            );
            if (hit) {
              // 飞行方：按动量结果继续弹开；被撞方：主进程转发给目标窗口 → 目标窗 startThrow
              state.vx = hit.fvx;
              state.vy = hit.fvy;
              this.throwState = state;
              if (window.petBridge && window.petBridge.reportCollide) {
                // 被撞方初速同为 broker 物理像素协议：×scale
                window.petBridge.reportCollide(pid, toScreen(hit.hvx), toScreen(hit.hvy));
              }
              break; // 一帧只处理一次碰撞（避免连锁触发抖动）
            }
          }
        }
      }
      this.sendBounds(res.x, res.y);
      if (!res.atRest && this.maybeTransferDisplay?.()) return;
      // 落地 Q 弹：只在空中→地面转换帧触发一次，力度随冲击速度；「地面」是当前所在屏的底边。
      const curBounds = sp.bounds[res.screen] || sp.bounds[0];
      const grounded = curBounds ? res.y >= curBounds.maxY - 1 : false;
      if (res.bounced && grounded && !prevGrounded) {
        const frontEl = this.front === 0 ? this.videoA : this.videoB;
        this.startSquash(frontEl, S.landingSquash(fallingVy));
      }
      prevGrounded = grounded;
      if (res.atRest) {
        this.throwRef = null;
        this.throwState = null;
        this.customPos = { rx: (this.pos.x + this.halfW) / VIEW.w, ry: (this.pos.y + this.halfH) / VIEW.h };
        if (this.maybeTransferDisplay?.()) return;
        this.reportMoveTarget();
        window.__dshPetDebug.lastDragRelease = { x: this.pos.x, y: this.pos.y };
        this.startDisplayContainmentMove();
        return;
      }
      this.throwRef = requestAnimationFrame(step);
    };
    this.throwRef = requestAnimationFrame(step);
  },

  // 位置 / 抛掷指令（POST /position、POST /throw）
  stopPosFollow() {
    this.posFollowToken++;
    if (this.posFollow !== null) {
      cancelAnimationFrame(this.posFollow);
      this.posFollow = null;
    }
  },

  /**
   * 位置指令：把宠物中心挪到归一化坐标 (rx, ry)，与 customPos 同一套语义。
   * mode 三选一：instant 一帧到位；spring 走过阻尼弹簧；line 在 duration 毫秒里直线走完
   * （duration <= 0 等同 instant）。用户正按着宠物时整拍静默丢弃——手指底下的东西不该跑。
   * 归一化空间是工作区并集的外接矩形，落点会被夹到 AREAS 并集（空洞不可达）。
   */
  moveToCenter(rx, ry, mode, duration) {
    if (this.dragState.active) return; // 用户交互优先
    this.stopThrow(); // 先显式接管：停掉飞行与走路（stopMove 顺带停掉上一次的位置跟随）
    const interruptedMove = this.stopMove();
    // 归一化空间是外接矩形，不规则布局里含大片空洞；position() 的 customPos 分支零夹取，
    // 不夹的话落进空洞的坐标会把宠物放进看不见的地方。鼠标拖拽到不了那里不是因为代码在拦，
    // 而是光标物理上出不去屏幕——位置接口必须自己补这道守卫：把身体中心夹到 AREAS 并集。
    const c = S.clampPointToRegion(AREAS, rx * VIEW.w, ry * VIEW.h);
    // 夹取后的比例才是要写进 customPos 的值：position() 会按它重算窗口位置。
    const fx = c.x / VIEW.w;
    const fy = c.y / VIEW.h;
    const px = c.x - this.halfW;
    const py = c.y - this.halfH;
    this.reportMoveTarget(true, { x: c.x, y: c.y });
    if (mode === 'instant' || (mode === 'line' && duration <= 0)) {
      this.sendBounds(px, py);
      this.customPos = { rx: fx, ry: fy };
      if (this.maybeTransferDisplay?.({ dropped: true })) return;
      this.reportMoveTarget();
      this.startDisplayContainmentMove();
      if (interruptedMove && !this.hasActiveMove()) this.recoverInterruptedMove();
      return;
    }
    if (interruptedMove && !this.hasActiveMove()) this.recoverInterruptedMove();
    const token = ++this.posFollowToken;
    if (mode === 'line') {
      // 直线补间：在像素空间插值——按归一化比例插值会把斜线走歪（外接矩形不是正方形）
      const fromX = this.pos.x;
      const fromY = this.pos.y;
      const t0 = performance.now();
      const step = () => {
        if (this.posFollowToken !== token) return;
        const elapsed = performance.now() - t0;
        const p = Math.min(elapsed / duration, 1);
        if (p >= 1) {
          // 精确落位：终点不留残余偏差（弹簧那条靠收敛阈值收尾，这条靠 p 到 1）
          this.posFollow = null;
          this.sendBounds(px, py);
          this.customPos = { rx: fx, ry: fy };
          if (this.maybeTransferDisplay?.({ dropped: true })) return;
          this.reportMoveTarget();
          this.startDisplayContainmentMove();
          return;
        }
        const x = fromX + (px - fromX) * p;
        const y = fromY + (py - fromY) * p;
        this.sendBounds(x, y);
        if (
          this.maybeTransferDisplay?.({
            posMove: { rx: fx, ry: fy, mode: 'line', duration: Math.max(0, duration - elapsed) },
          })
        ) {
          return;
        }
        this.posFollow = requestAnimationFrame(step);
      };
      this.posFollow = requestAnimationFrame(step);
      return;
    }
    // spring：过阻尼弹簧跟随——没有行程时间，靠收敛判定自己收尾
    let last = performance.now();
    const vel = { vx: 0, vy: 0 };
    const step = () => {
      if (this.posFollowToken !== token) return;
      const now = performance.now();
      const dt = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      let x = this.pos.x;
      let y = this.pos.y;
      vel.vx = S.springStep(vel.vx, x, px, dt, this.physics.throwPower);
      vel.vy = S.springStep(vel.vy, y, py, dt, this.physics.throwPower);
      x += vel.vx * dt;
      y += vel.vy * dt;
      this.sendBounds(x, y);
      // 收敛判定：足够近且足够慢 → 精确落位并提交。拖拽跟手靠指针松手结束，这条得自己判。
      if (Math.abs(px - x) < 0.5 && Math.abs(py - y) < 0.5 && Math.abs(vel.vx) < 1 && Math.abs(vel.vy) < 1) {
        this.posFollow = null;
        this.sendBounds(px, py);
        this.customPos = { rx: fx, ry: fy };
        if (this.maybeTransferDisplay?.({ dropped: true })) return;
        this.reportMoveTarget();
        this.startDisplayContainmentMove();
        return;
      }
      if (this.maybeTransferDisplay?.({ posMove: { rx: fx, ry: fy, mode: 'spring', duration: 0 } })) return;
      this.posFollow = requestAnimationFrame(step);
    };
    this.posFollow = requestAnimationFrame(step);
  },

  /**
   * 抛掷指令：角度（度，0 = 正右，逆时针为正）+ 力度倍率 → 初速度，交给 startThrow；
   * 下游的重力/反弹/摩擦/落地 Q 弹/跨窗碰撞全是既有行为。
   */
  throwWith(angleDeg, power) {
    if (this.dragState.active) return; // 用户交互优先
    const v = S.throwVelocity(angleDeg, power);
    this.startThrow(this.pos.x, this.pos.y, v.vx, v.vy);
  },

  /** 被撞回调（跨窗碰撞 broker 转发）：停当前动作，从落点以新初速抛出去（全复用现有物理） */
  onDeskHit(vx, vy) {
    this.stopMove();
    this.stopDragFollow();
    this.stopThrow();
    this.startThrow(this.pos.x, this.pos.y, vx, vy);
  },

  /** Q 弹挤压：前台视频垂直压扁（贴地锚定再回弹），曲线在 shared。depth = 下压幅度
   *  （点击固定 0.55，落地按冲击速度动态取）；reduce-motion 时跳过。 */
  startSquash(el, depth = S.SQ_SQUASH) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const token = ++this.squashToken;
    if (this.squashRef !== null) cancelAnimationFrame(this.squashRef);
    const origin = el.style.transformOrigin;
    el.style.transformOrigin = 'bottom';
    const t0 = performance.now();
    const step = () => {
      if (this.squashToken !== token) return;
      const u = Math.min((performance.now() - t0) / S.SQ_DURATION_MS, 1);
      const scale = S.squashScale(u, depth);
      el.style.transform = (this.facing === 'right' ? 'scaleX(-1) ' : '') + 'scaleY(' + scale + ')';
      if (u < 1) {
        this.squashRef = requestAnimationFrame(step);
      } else {
        this.squashRef = null;
        el.style.transformOrigin = origin;
        // 恢复纯镜像（若期间 switchTo 重置过 transform，也以镜像为准）
        el.style.transform = this.facing === 'right' ? 'scaleX(-1)' : '';
      }
    };
    this.squashRef = requestAnimationFrame(step);
  },

  stopSquash() {
    this.squashToken++;
    if (this.squashRef !== null) {
      cancelAnimationFrame(this.squashRef);
      this.squashRef = null;
    }
  },

  // 点击 vs 拖拽（阈值/抓取偏移/释放回循环待机；移动的是窗口）
});
