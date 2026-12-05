/**
 * 每屏单窗舞台模式（per-display）的 PetSprite 原型扩展：
 * 把 Fork 专属的跨屏幽灵同步、跨屏归属移交、首帧无缝替换、视频尾部续播与同屏本地碰撞隔离在此，
 * 避免侵入上游 sprite.js / playback.js / motion.js 核心代码，降低后续高频合并上游时的冲突面。
 *
 * 须在 index.html 中排在 sprite.js 与其它 sprite/*.js 之后加载。
 * @module dsh-pet/runtime/electron-helper/sprite-stage-bridge
 */
'use strict';

Object.assign(PetSprite.prototype, {
  /** 每屏舞台模式下把当前交互宠物提到最上层。 */
  bringToFront() {
    if (!CONFIG.stageMode || !this.el) return;
    this.el.style.zIndex = String(++stageTopZ);
  },

  /** 清理跨屏接管期间的占位幽灵与兜底定时器。 */
  clearAdoptGhost() {
    if (this._adoptGhostTimer != null) {
      window.clearTimeout(this._adoptGhostTimer);
      this._adoptGhostTimer = null;
    }
    if (!this._adoptGhostPending) return;
    this._adoptGhostPending = false;
    this._adoptDropTransition = false;
    window.__dshPetClearStageDragGhost(this.pet.id);
  },

  /** 销毁宠物时若曾向外屏投射过跨缝幽灵，则广播清除。 */
  clearCrossDisplayGhostOnDispose() {
    if (!this._dragGhostActive) return;
    this._dragGhostActive = false;
    window.petBridge?.stageSendDragGhost?.({ petId: this.pet.id, clear: true });
  },

  /** 每屏舞台模式下将可见工作区矩形转换为当前舞台窗局部坐标。 */
  stageVisibleClampRect(area) {
    if (!area) return null;
    return {
      x: area.x - STAGE.originX,
      y: area.y - STAGE.originY,
      w: area.width,
      h: area.height,
    };
  },

  /**
   * 跨屏接管或无头恢复时，在 loadeddata 阶段计算并定位视频续播时间点：
   * - `resumeFromTail` 将剩余有效行走时长 `remainingTravelSec` 锚定到有效行走窗口 `[leadSec, duration - tailSec]`
   *   的末端，使视频从正在迈步的帧起播、到达终点时恰好进入 `tailSec` 原地收尾段，彻底避免前摇/收尾滑步；
   * - `startAnimTime` 直接续接原屏视频帧进度，避免动作从头重播。
   * 返回 true 表示触发了异步 seek，供首帧无缝替换等待 `seeked`。
   */
  prepareStageMoveSeek(el, next) {
    if (!this.pendingMove || this.pendingMove.anim !== next) return false;
    if (this.pendingMove.resumeFromTail === true && Number.isFinite(el.duration) && el.duration > 0) {
      const origLead = Math.max(0, Number(this.pendingMove.animLeadSec ?? this.pendingMove.leadSec) || 0);
      const origTail = Math.max(0, Number(this.pendingMove.tailSec) || 0);
      const walkStart = Math.min(origLead, Math.max(0, el.duration - 0.25));
      const walkEnd = Math.max(walkStart + 0.1, el.duration - origTail);
      const maxWalkSec = Math.max(0.1, walkEnd - walkStart);
      const rawTravel =
        Number.isFinite(this.pendingMove.remainingTravelSec) && this.pendingMove.remainingTravelSec > 0
          ? this.pendingMove.remainingTravelSec
          : Number.isFinite(this.pendingMove.remainingDuration) && this.pendingMove.remainingDuration > 0
            ? Math.max(0.1, this.pendingMove.remainingDuration - origTail)
            : maxWalkSec;
      const clampedTravel = Math.min(maxWalkSec, Math.max(0.1, rawTravel));
      const tailSeek = Math.max(walkStart, walkEnd - clampedTravel);
      const effectiveTail = Math.max(0, el.duration - walkEnd);
      this.pendingMove.startAnimTime = tailSeek < el.duration - 0.15 ? tailSeek : 0;
      this.pendingMove.leadSec = Math.max(0, walkStart - this.pendingMove.startAnimTime);
      this.pendingMove.tailSec = effectiveTail;
      this.pendingMove.remainingDuration = Math.max(0.25, el.duration - this.pendingMove.startAnimTime);
      this.pendingMove.resumeFromTail = false;
    } else if (
      this.pendingMove.resumeFromTail !== true &&
      Number.isFinite(el.duration) &&
      el.duration > 0 &&
      Number.isFinite(this.pendingMove.startAnimTime) &&
      this.pendingMove.startAnimTime > 0
    ) {
      // 1:1 虚拟播放头续播：用真实素材时长重新校准起手/收尾分界，不跳任何阶段。
      const realDur = el.duration;
      const origLead = Math.max(0, Number(this.pendingMove.origLeadSec ?? this.pendingMove.leadSec) || 0);
      const origTail = Math.max(0, Number(this.pendingMove.origTailSec ?? this.pendingMove.tailSec) || 0);
      const clampedSeek = Math.min(this.pendingMove.startAnimTime, Math.max(0, realDur - 0.15));
      const walkEnd = Math.max(0, realDur - origTail);
      const inOutro = this.pendingMove.outroOnly === true || clampedSeek >= walkEnd;
      this.pendingMove.rawDuration = realDur;
      this.pendingMove.startAnimTime = clampedSeek;
      this.pendingMove.remainingDuration = Math.max(0.15, realDur - clampedSeek);
      this.pendingMove.outroOnly = inOutro;
      if (inOutro) {
        this.pendingMove.leadSec = 0;
        this.pendingMove.tailSec = Math.max(0, realDur - clampedSeek);
      } else {
        this.pendingMove.leadSec = Math.max(0, origLead - clampedSeek);
        this.pendingMove.tailSec = origTail;
      }
    }
    const resumeMoveTime =
      Number.isFinite(this.pendingMove.startAnimTime) &&
      this.pendingMove.startAnimTime > 0 &&
      Number.isFinite(el.duration) &&
      el.duration > 0 &&
      this.pendingMove.startAnimTime < el.duration - 0.15
        ? this.pendingMove.startAnimTime
        : 0;
    if (resumeMoveTime > 0) {
      try {
        el.currentTime = resumeMoveTime;
        return el.seeking === true || Math.abs((Number(el.currentTime) || 0) - resumeMoveTime) > 0.05;
      } catch {
        /* ignore seek failure */
      }
    }
    return false;
  },

  /**
   * 跨屏接管首帧无缝替换：若有异步 seek 先等 `seeked`，再等新视频目标帧解码就绪
   * （requestVideoFrameCallback，配兜底超时），免 0.18s 淡入直出真身并在同一帧移除占位幽灵、
   * 同步真实动画进度给邻屏，消除跨缝交接时的首帧错位与空白闪烁。
   */
  attachStageAdoptSwap(el, gen, options = null) {
    const awaitSeek = options?.awaitSeek === true;
    const fade = options?.fade === true;
    let swapped = false;
    let fallbackTimer = null;
    // 用 0.001（8-bit 帧缓冲完全不可见）替代 opacity: 0 保持视频合成层活跃，
    // 防止 Chromium 跳过首帧 GPU 纹理上传而推迟 requestVideoFrameCallback。
    el.style.transition = 'none';
    el.style.opacity = '0.001';
    const onSeeked = () => {
      if (swapped || this.disposed) return;
      scheduleFrameSwap();
    };
    const finishAdoptSwap = () => {
      if (swapped || this.disposed) return;
      swapped = true;
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      if (this._adoptGhostTimer != null) {
        window.clearTimeout(this._adoptGhostTimer);
        this._adoptGhostTimer = null;
      }
      el.removeEventListener('seeked', onSeeked);
      if (this.gen === gen) {
        const crossfade = fade && window.__dshPetFadeStageDragGhost?.(this.pet.id) === true;
        el.style.transition = 'none';
        el.style.opacity = crossfade ? '0.001' : '';
        el.classList.add('is-front');
        void el.offsetWidth;
        this.syncCrossDisplayGhost();
        if (crossfade) {
          // 松手时沿用普通视频换源的双向 180ms opacity 交叉淡化，完成后再移除旧屏画面。
          const finishFade = () => {
            if (this.disposed) return;
            if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
            fallbackTimer = null;
            el.removeEventListener('transitionend', onFadeEnd);
            el.style.transition = '';
            el.style.opacity = '';
            this.clearAdoptGhost();
          };
          const onFadeEnd = (event) => {
            if (event.target === el && event.propertyName === 'opacity') finishFade();
          };
          el.addEventListener('transitionend', onFadeEnd);
          el.style.transition = 'opacity 180ms ease';
          el.style.opacity = '1';
          fallbackTimer = window.setTimeout(finishFade, 240);
        } else {
          // 其它跨屏接管保持首帧就绪后立即替换，避免过缝时闪空。
          requestAnimationFrame(() => {
            if (!this.disposed) this.clearAdoptGhost();
            requestAnimationFrame(() => {
              if (!this.disposed && el) el.style.transition = '';
            });
          });
        }
      } else {
        el.style.opacity = '';
        el.style.transition = '';
        this.clearAdoptGhost();
      }
    };
    const scheduleFrameSwap = () => {
      if (swapped || this.disposed) return;
      if (typeof el.requestVideoFrameCallback === 'function') {
        el.requestVideoFrameCallback(finishAdoptSwap);
      } else {
        requestAnimationFrame(finishAdoptSwap);
      }
    };
    if (awaitSeek && el.seeking) {
      el.addEventListener('seeked', onSeeked, { once: true });
      fallbackTimer = window.setTimeout(finishAdoptSwap, 360);
    } else {
      scheduleFrameSwap();
      fallbackTimer = window.setTimeout(finishAdoptSwap, 160);
    }
  },

  /** 每屏舞台模式下先直连同屏内存中的其它宠物做抛掷碰撞（零 IPC）。 */
  checkStageLocalCollision(state, myBody) {
    if (!CONFIG.stageMode) return false;
    for (const other of sprites) {
      if (!other || other === this || !other.pos || !other.size) continue;
      const otherBody = S.bodyPixelBox({
        x: other.pos.x,
        y: other.pos.y,
        size: other.size,
        bottomPad: other.bottomPad,
      });
      if (!S.rectsOverlap(myBody, otherBody)) continue;
      const oVel = other.throwState || { vx: 0, vy: 0 };
      const hit = S.collidePet(
        { x: state.x, y: state.y, vx: state.vx, vy: state.vy, size: this.size },
        { x: other.pos.x, y: other.pos.y, vx: oVel.vx, vy: oVel.vy, size: other.size },
      );
      if (hit) {
        state.vx = hit.fvx;
        state.vy = hit.fvy;
        this.throwState = state;
        other.onDeskHit(hit.hvx, hit.hvy);
        return true;
      }
    }
    return false;
  },

  /** 判断某宠物 ID 是否与当前宠物位于同一舞台窗内（已在本地碰撞检测过，无需重复走跨进程表）。 */
  isSameStagePeer(pid) {
    return CONFIG.stageMode && sprites.some((s) => s.pet.id === pid);
  },

  /**
   * 跨屏接缝幽灵同步：拖拽、自主漫游、抛掷或停在屏缝时，只要包围盒探入邻屏，
   * 立即在邻屏舞台窗同步绘制另一半（并同步动画进度），消除跨屏连接处半身被裁切。
   */
  syncCrossDisplayGhost() {
    if (this.disposed || !CONFIG.stageMode || PANELS.length <= 1 || !this.pos) return;
    if (this.headlessHidden) {
      if (this._dragGhostActive) {
        this._dragGhostActive = false;
        window.petBridge?.stageSendDragGhost?.({ petId: this.pet.id, clear: true });
      }
      return;
    }
    const x = this.pos.x;
    const y = this.pos.y;
    const right = x + this.size;
    const bottom = y + this.winH;
    const targetDisplayIndexes = [];
    for (let i = 0; i < PANELS.length; i += 1) {
      if (i === CONFIG.stageDisplayIndex) continue;
      const p = PANELS[i];
      if (x < p.x + p.width && right > p.x && y < p.y + p.height && bottom > p.y) {
        targetDisplayIndexes.push(i);
      }
    }
    if (targetDisplayIndexes.length > 0) {
      this._dragGhostActive = true;
      const frontEl = this.front === 0 ? this.videoA : this.videoB;
      // 后台正在加载新动画（this.pending 非空）时，frontEl 仍是旧动画且持有旧进度：
      // 绝不能把新动画名配旧 currentTime 发给邻屏（否则拖拽等带前摇动画会在邻屏直接跳到中段悬浮态）。
      const activeAnim = this.pending ? this._frontAnim || '' : this.anim;
      window.petBridge?.stageSendDragGhost?.({
        petId: this.pet.id,
        targetDisplayIndex: targetDisplayIndexes[0],
        targetDisplayIndexes,
        x,
        y,
        facing: this._facing,
        anim: activeAnim,
        animTime: frontEl && Number.isFinite(frontEl.currentTime) ? frontEl.currentTime : 0,
        size: this.size,
        assetBase: this.assetBase,
        bottomPad: this.bottomPad,
        hitRect: this.hitRect ? { x: this.hitRect.x, y: this.hitRect.y, w: this.hitRect.w, h: this.hitRect.h } : null,
        dragging: this.dragState?.active === true,
      });
    } else if (this._dragGhostActive) {
      this._dragGhostActive = false;
      window.petBridge?.stageSendDragGhost?.({ petId: this.pet.id, clear: true });
    }
  },

  /**
   * 每屏舞台模式下，按非对称可见/遮挡规则将宠物完整运行态交接给目标屏舞台窗。
   * 返回 true 表示已完成交接并销毁本地实例，调用方应立刻终止当前驱动帧循环。
   */
  maybeTransferDisplay(overrides = null) {
    if (this.disposed || !CONFIG.stageMode || PANELS.length <= 1 || !this.pos) return false;
    const occludedSet = window.__dshPetOccludedDisplays;
    const body = S.bodyPixelBox({ x: this.pos.x, y: this.pos.y, size: this.size, bottomPad: this.bottomPad });
    const bodyOverlapsPanel = (panel) =>
      Boolean(
        panel &&
        body.left < panel.x + panel.width &&
        body.right > panel.x &&
        body.top < panel.y + panel.height &&
        body.bottom > panel.y,
      );
    const currentOccluded =
      this.headlessHidden ||
      window.__dshPetFullscreenHidden === true ||
      occludedSet?.has(CONFIG.stageDisplayIndex) === true;
    let targetDisplayIndex = window.__dshPetResolveDisplayIndexAt(this.pos.x + this.halfW, this.pos.y + this.halfH);
    // 无头/即将隐藏屏向可见屏走出，或当前屏刚被全屏/最大化遮挡且身体仍探入可见邻屏时：
    // 立刻交给可见邻屏接管绘制，避免等待 300ms 无头防抖导致跨缝闪烁停顿。
    if (currentOccluded && targetDisplayIndex === CONFIG.stageDisplayIndex) {
      for (let i = 0; i < PANELS.length; i += 1) {
        if (i === CONFIG.stageDisplayIndex || occludedSet?.has(i)) continue;
        if (bodyOverlapsPanel(PANELS[i])) {
          targetDisplayIndex = i;
          break;
        }
      }
    }
    if (targetDisplayIndex === CONFIG.stageDisplayIndex) return false;
    // 可见屏向被全屏/最大化遮挡的屏幕移动/回归时：只要可见身体还有像素留在当前可见屏，
    // 推迟交接，让当前可见屏把宠物平滑画到完全没入边缘后再转交，消除半路突然消失。
    if (
      !currentOccluded &&
      occludedSet?.has(targetDisplayIndex) &&
      overrides?.forceOccludedTransfer !== true &&
      bodyOverlapsPanel(PANELS[CONFIG.stageDisplayIndex])
    ) {
      return false;
    }
    const frontEl = this.front === 0 ? this.videoA : this.videoB;
    const curRx = VIEW.w > 0 ? (this.pos.x + this.halfW) / VIEW.w : 0;
    const curRy = VIEW.h > 0 ? (this.pos.y + this.halfH) / VIEW.h : 0;
    let transferredMove = null;
    if (this.activeMoveState) {
      const am = this.activeMoveState;
      const totalDist = Math.hypot(am.targetRatio - am.startRatio, am.targetYRatio - am.startYRatio);
      const remDist = Math.hypot(am.targetRatio - curRx, am.targetYRatio - curRy);
      const frac = totalDist > Number.EPSILON ? Math.max(0.05, Math.min(1, remDist / totalDist)) : 0.25;
      const prevOffset = Number.isFinite(am.startAnimTime) && am.startAnimTime > 0 ? am.startAnimTime : 0;
      const curTime =
        frontEl && Number.isFinite(frontEl.currentTime) && frontEl.currentTime > 0 ? frontEl.currentTime : 0;
      const rawVideoDur = frontEl && Number.isFinite(frontEl.duration) && frontEl.duration > 0 ? frontEl.duration : 0;
      const origDur = Number(am.duration) > 0 ? Number(am.duration) : rawVideoDur || 10.09;
      const origLead = Number(am.leadSec) || 0;
      const origTail = Number(am.tailSec) || 0;
      const fullLead = Math.max(0, Number(am.origLeadSec ?? origLead) || 0);
      const fullTail = Math.max(0, Number(am.origTailSec ?? origTail) || 0);
      const fullDur = rawVideoDur || Number(am.rawDuration) || prevOffset + origDur;
      const canResumeVideo = curTime > prevOffset && rawVideoDur > 0 && curTime < rawVideoDur - 0.25;
      const elapsed = canResumeVideo ? curTime - prevOffset : 0;
      if (canResumeVideo) {
        const remainingDuration = Math.max(0.25, origDur - elapsed);
        const nextLead = Math.max(0, origLead - elapsed);
        const nextTail = Math.min(origTail, Math.max(0, remainingDuration - nextLead - 0.1));
        transferredMove = {
          ...am,
          rawDuration: fullDur,
          origLeadSec: fullLead,
          origTailSec: fullTail,
          startRatio: curRx,
          startYRatio: curRy,
          leadSec: nextLead,
          tailSec: nextTail,
          remainingDuration,
          startAnimTime: curTime,
        };
      } else {
        const activeTravel = Math.max(0.1, origDur - origLead - origTail);
        const remainingTravelSec = Math.max(0.25, activeTravel * frac);
        transferredMove = {
          ...am,
          rawDuration: fullDur,
          origLeadSec: fullLead,
          origTailSec: fullTail,
          startRatio: curRx,
          startYRatio: curRy,
          leadSec: 0,
          tailSec: fullTail,
          animLeadSec: fullLead,
          remainingTravelSec,
          remainingDuration: remainingTravelSec + fullTail,
          resumeFromTail: true,
          startAnimTime: 0,
        };
      }
    } else if (this.moveOutroState) {
      const mo = this.moveOutroState;
      const curTime =
        frontEl && Number.isFinite(frontEl.currentTime) && frontEl.currentTime > 0
          ? frontEl.currentTime
          : Number(mo.startAnimTime) || 0;
      const rawVideoDur =
        frontEl && Number.isFinite(frontEl.duration) && frontEl.duration > 0
          ? frontEl.duration
          : Number(mo.rawDuration) || Number(mo.duration) || 10.09;
      if (curTime > 0 && curTime < rawVideoDur - 0.2) {
        const remOutro = Math.max(0.2, rawVideoDur - curTime);
        transferredMove = {
          ...mo,
          rawDuration: rawVideoDur,
          startRatio: mo.targetRatio,
          startYRatio: mo.targetYRatio,
          leadSec: 0,
          tailSec: remOutro,
          remainingDuration: remOutro,
          startAnimTime: curTime,
          outroOnly: true,
          resumeFromTail: false,
        };
      }
    }
    const payload = {
      petId: this.pet.id,
      targetDisplayIndex,
      pos: { x: this.pos.x, y: this.pos.y },
      customPos: this.customPos ? { rx: this.customPos.rx, ry: this.customPos.ry } : null,
      facing: this._facing,
      facingY: this._facingY,
      anim: this.anim,
      animTime: frontEl && Number.isFinite(frontEl.currentTime) ? frontEl.currentTime : 0,
      once: !this.once,
      sleeping: this.sleeping,
      sleepSet: this.sleepSet,
      sleepPhase: this.sleepPhase,
      lockExpiresAt: this.frozen && this.lockExpiresAt > Date.now() ? this.lockExpiresAt : 0,
      workState: this.workState,
      workText: this.workText,
      workOn: this.workOn,
      workSessionId: this.workSessionId,
      workExpiresAt: this.workOn && this.workExpiresAt > Date.now() ? this.workExpiresAt : 0,
      whisper: this.whisperOn
        ? { text: this.whisperText, image: this.whisperImage, url: this.whisperUrl, view: this.whisperView }
        : null,
      balanceBubble:
        this.bubbleOn && this.balanceView
          ? {
              view: this.balanceView,
              state: this.balanceState,
              wrap: this.balanceWrap,
              viewIndex: this.balanceViewIndex,
              expiresAt: this.bubbleExpiresAt || 0,
            }
          : null,
      envBubble: this.envOn && this.envState ? { state: this.envState, expiresAt: this.envExpiresAt || 0 } : null,
      throwState: this.throwState ? { ...this.throwState } : null,
      activeMoveState: transferredMove,
      pendingMove: this.pendingMove ? { ...this.pendingMove, startRatio: curRx, startYRatio: curRy } : null,
      headlessRoute: this.headlessRoute
        ? (() => {
            const hr = this.headlessRoute;
            const elapsedSec = Number.isFinite(hr.headlessStartedAt)
              ? Math.max(0, Date.now() - hr.headlessStartedAt) / 1000
              : 0;
            const startV = Math.max(0, Number(hr.headlessVirtualStartSec) || 0);
            const totalSec = Math.max(
              startV + 0.001,
              Number(hr.headlessTotalDurationSec) ||
                startV + Math.max(0.2, (Number(hr.headlessDurationMs) || 1000) / 1000),
            );
            const vTime = Math.min(totalSec, startV + elapsedSec);
            return {
              ...hr,
              headlessStartRatio: curRx,
              headlessStartYRatio: curRy,
              headlessVirtualStartSec: vTime,
              headlessTotalDurationSec: totalSec,
              headlessDurationMs: Math.max(200, (totalSec - vTime) * 1000),
            };
          })()
        : null,
      displayReturnReason: this.displayReturnReason ?? null,
      displayCorrectionPending: this.displayCorrectionPending === true,
      displayCorrectionAfterMove: this.displayCorrectionAfterMove === true,
      displayContainmentCheckPending: this.displayContainmentCheckPending === true,
      topologyAnchor: this.topologyAnchor,
      ...(overrides || {}),
    };
    // 必须在归属交接前先结束旧屏的移动占位，避免 dispose() 后才发 endMoveTarget 被主进程鉴权丢弃留下僵尸占位。
    this.finishMoveTarget();
    const idx = sprites.indexOf(this);
    if (idx !== -1) sprites.splice(idx, 1);
    // 源屏当前窗口仍可见（包括刚被遮挡、正在 220ms 平滑淡出期间）且目标屏可见、宠物与源屏有交叠时：
    // 原地复用当前 `this.el` 与已解码的前台 `<video>` 降级为源屏幽灵（不离树重挂），
    // 既避免正常跨缝交接时的空白真空，又避免最大化/全屏屏淡出中途「先闪灭、再被邻屏幽灵补画闪现」。
    const curPanel = PANELS[CONFIG.stageDisplayIndex];
    const overlapsCurPanel =
      curPanel &&
      this.pos.x < curPanel.x + curPanel.width &&
      this.pos.x + this.size > curPanel.x &&
      this.pos.y < curPanel.y + curPanel.height &&
      this.pos.y + this.winH > curPanel.y;
    const sourceWindowVisible = !this.headlessHidden && window.__dshPetWindowHidden !== true;
    if (
      sourceWindowVisible &&
      !occludedSet?.has(targetDisplayIndex) &&
      overlapsCurPanel &&
      frontEl &&
      frontEl.readyState >= 2 &&
      frontEl.getAttribute('src') &&
      typeof window.__dshPetAdoptSourceStageGhost === 'function'
    ) {
      this.stopSquash?.();
      this.closeMenu?.();
      const backEl = this.front === 0 ? this.videoB : this.videoA;
      const ghostSrc = frontEl.getAttribute('src') || '';
      const adopted = window.__dshPetAdoptSourceStageGhost(this.pet.id, {
        el: this.el,
        hit: this.hit,
        bubble: this.bubble,
        backVideo: backEl,
        video: frontEl,
        src: ghostSrc,
        x: this.pos.x,
        y: this.pos.y,
        facing: this._facing,
        size: this.size,
        bottomPad: this.bottomPad,
        hitRect: this.hitRect ? { x: this.hitRect.x, y: this.hitRect.y, w: this.hitRect.w, h: this.hitRect.h } : null,
        dragging: this.dragState?.active === true,
        targetDisplayIndex,
      });
      if (adopted) {
        this.el = null;
        if (this.front === 0) this.videoA = null;
        else this.videoB = null;
      }
    }
    // 交接归属后由目标屏接管跨缝幽灵，本地销毁不再广播 clear 以免误清目标屏反投的幽灵。
    this._dragGhostActive = false;
    window.petBridge?.stageTransferPet?.(payload);
    this.dispose();
    window.__dshPetStageAfterTransfer();
    return true;
  },
});
