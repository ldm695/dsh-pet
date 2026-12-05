/**
 * 完整隐藏时的无头运行：仅停止视频解码与可见画面渲染，1:1 保留完整的移动时序（起手静止、位移、收尾静止）、
 * 聚集抽样和逻辑位置推进。
 *
 * 部分遮挡不会进入这里；只有 Page Visibility 报告整页不可见，且状态稳定超过防抖时间后启用。
 * 恢复可见时按虚拟视频播放头时间直接 seek 回原移动动画对应帧，无任何阶段删减或提前截断。
 * @module dsh-pet/runtime/electron-helper/sprite/headless-hidden
 */
'use strict';

const HEADLESS_HIDE_DEBOUNCE_MS = 300;
const HEADLESS_SAMPLE_MIN_MS = 6000;
const HEADLESS_SAMPLE_MAX_MS = 14000;
const HEADLESS_STEP_MS = 1000;
const HEADLESS_DEFAULT_MOVE_SEC = 10.09;
const HEADLESS_END_EPSILON_SEC = 0.2;

function headlessDelay() {
  return HEADLESS_SAMPLE_MIN_MS + Math.random() * (HEADLESS_SAMPLE_MAX_MS - HEADLESS_SAMPLE_MIN_MS);
}

/**
 * 按 1:1 虚拟视频播放头计算某时刻的逻辑中心坐标：
 * - [0, origLeadSec]：起手静止段，停留在起点；
 * - (origLeadSec, totalSec - origTailSec)：有效行走段，线性推进到终点；
 * - [totalSec - origTailSec, totalSec]：收尾静止段，停留在终点直至整段视频播完。
 */
function headlessPositionAt(route, virtualTime) {
  const startV = Math.max(0, Number(route.headlessVirtualStartSec) || 0);
  const totalSec = Math.max(startV + 0.001, Number(route.headlessTotalDurationSec) || HEADLESS_DEFAULT_MOVE_SEC);
  const origLead = Math.max(0, Number(route.origLeadSec ?? route.leadSec) || 0);
  const origTail = Math.max(0, Number(route.origTailSec ?? route.tailSec) || 0);
  const walkBegin = Math.max(startV, Math.min(origLead, Math.max(0, totalSec - 0.1)));
  const rawWalkEnd = Math.max(0, totalSec - origTail);
  let moveProgress;
  if (virtualTime >= rawWalkEnd) {
    moveProgress = 1;
  } else if (virtualTime <= walkBegin) {
    moveProgress = 0;
  } else {
    moveProgress = (virtualTime - walkBegin) / Math.max(0.001, rawWalkEnd - walkBegin);
  }
  return {
    xRatio: route.headlessStartRatio + (route.targetRatio - route.headlessStartRatio) * moveProgress,
    yRatio: route.headlessStartYRatio + (route.targetYRatio - route.headlessStartYRatio) * moveProgress,
    inLead: virtualTime < origLead && virtualTime < rawWalkEnd,
    inOutro: virtualTime >= rawWalkEnd,
  };
}

function resolveMoveLeadTail(animations, anim, source) {
  if (source?.vertical === true) {
    return {
      leadSec: Math.max(0, Number(source.origLeadSec ?? source.animLeadSec ?? source.leadSec) || 0),
      tailSec: Math.max(0, Number(source.origTailSec ?? source.tailSec) || 0),
    };
  }
  const moveDefault = animations?.moves?.default || {};
  const matchedAction = (animations?.moves?.actions || []).find((action) => action && action.name === anim);
  const animParams = Object.assign({}, moveDefault, matchedAction?.params || {});
  return {
    leadSec: Math.max(0, Number(animParams.leadSec ?? source?.origLeadSec ?? source?.leadSec) || 0),
    tailSec: Math.max(0, Number(animParams.tailSec ?? source?.origTailSec ?? source?.tailSec) || 0),
  };
}

Object.assign(PetSprite.prototype, {
  setPageHidden(next) {
    const hidden = next === true;
    if (this.pageVisibilityHidden === hidden) return;
    this.pageVisibilityHidden = hidden;
    if (this.headlessDebounceTimer !== null) {
      window.clearTimeout(this.headlessDebounceTimer);
      this.headlessDebounceTimer = null;
    }
    if (hidden) {
      if (this.headlessHidden) return;
      this.headlessDebounceTimer = window.setTimeout(() => {
        this.headlessDebounceTimer = null;
        if (!this.pageVisibilityHidden) return;
        this.enterHeadlessHidden();
      }, HEADLESS_HIDE_DEBOUNCE_MS);
      return;
    }
    if (this.headlessHidden) this.leaveHeadlessHidden();
    else if (!this.currentFrontVideo()?.currentSrc && !this.frozen && !this.sleeping) this.playIdle();
  },

  currentFrontVideo() {
    return this.front === 0 ? this.videoA : this.videoB;
  },

  headlessCenterRatio() {
    if (this.pos) {
      return { x: (this.pos.x + this.halfW) / VIEW.w, y: (this.pos.y + this.halfH) / VIEW.h };
    }
    return { x: this.currentCenterX() / VIEW.w, y: this.currentCenterY() / VIEW.h };
  },

  enterHeadlessHidden() {
    if (this.headlessHidden) return;
    if (this.dragState?.active || this.throwRef !== null) {
      this.headlessDebounceTimer = window.setTimeout(() => {
        this.headlessDebounceTimer = null;
        if (this.pageVisibilityHidden) this.enterHeadlessHidden();
      }, HEADLESS_HIDE_DEBOUNCE_MS);
      return;
    }
    this.headlessHidden = true;
    window.__dshPetDebug.headlessHidden = true;
    console.info('[dsh-pet] ' + this.pet.id + ' 完整隐藏：进入无头移动模式');
    // 若身体仍探入可见邻屏，在销毁实时移动与视频进度前立即交接给可见邻屏平滑续走，避免闪烁与动作重播。
    if (this.maybeTransferDisplay?.()) return;
    this.syncCrossDisplayGhost?.();
    this.captureHeadlessRoute();
    this.suspendHeadlessVisual();
    this.releaseHeadlessMedia();
    if (this.headlessRoute) this.startHeadlessMoveDrive();
    else this.scheduleHeadlessSample(0);
  },

  captureHeadlessRoute() {
    const source = this.activeMoveState || this.pendingMove || this.moveOutroState;
    if (!source) {
      this.headlessRoute = null;
      return;
    }
    const isPending = !this.activeMoveState && source === this.pendingMove;
    const isOutro = !this.activeMoveState && !this.pendingMove && source === this.moveOutroState;
    const current = this.headlessCenterRatio();
    const currentX = isOutro ? source.targetRatio : current.x;
    const currentY = isOutro ? source.targetYRatio : current.y;
    const frontEl = this.currentFrontVideo();
    const frontMatches = !isPending && Boolean(frontEl) && (!this._frontAnim || this._frontAnim === source.anim);
    const rawVideoDur =
      frontMatches && Number.isFinite(frontEl.duration) && frontEl.duration > 0 ? frontEl.duration : 0;
    const startOffset = Math.max(0, Number(source.startAnimTime) || 0);
    const totalDurationSec =
      rawVideoDur ||
      (Number(source.rawDuration) > 0 ? Number(source.rawDuration) : 0) ||
      (Number(source.headlessTotalDurationSec) > 0 ? Number(source.headlessTotalDurationSec) : 0) ||
      this.animationDurations.get(source.anim) ||
      (Number(source.duration) > 0 ? startOffset + Number(source.duration) : 0) ||
      (Number(source.remainingDuration) > 0 ? startOffset + Number(source.remainingDuration) : 0) ||
      HEADLESS_DEFAULT_MOVE_SEC;
    const timings = resolveMoveLeadTail(this.animations, source.anim, source);
    const origLeadSec = timings.leadSec;
    const origTailSec = timings.tailSec;
    let virtualStartSec;
    if (frontMatches && frontEl.seeking === true && startOffset > 0) {
      virtualStartSec = Math.min(totalDurationSec, startOffset);
    } else if (frontMatches && Number.isFinite(frontEl.currentTime) && frontEl.currentTime > 0) {
      virtualStartSec = Math.min(totalDurationSec, frontEl.currentTime);
    } else if (frontMatches && rawVideoDur > 0) {
      virtualStartSec = 0;
    } else if (isPending) {
      virtualStartSec = Math.min(totalDurationSec, startOffset);
    } else if (isOutro) {
      virtualStartSec = Math.min(totalDurationSec, Math.max(startOffset, Math.max(0, totalDurationSec - origTailSec)));
    } else {
      // 无真实 <video> 播放头时（例如单元测试或视频尚未就绪），按已走距离反推虚拟时间点。
      const totalDistance = Math.hypot(
        source.targetRatio - source.startRatio,
        source.targetYRatio - source.startYRatio,
      );
      const remainingDistance = Math.hypot(source.targetRatio - currentX, source.targetYRatio - currentY);
      const fraction = totalDistance > Number.EPSILON ? Math.max(0, Math.min(1, remainingDistance / totalDistance)) : 0;
      if (totalDistance <= Number.EPSILON || remainingDistance >= totalDistance - Number.EPSILON) {
        virtualStartSec = Math.min(totalDurationSec, startOffset);
      } else {
        const walkStart = Math.max(startOffset, origLeadSec);
        const walkEnd = Math.max(walkStart, totalDurationSec - origTailSec);
        virtualStartSec = walkStart + Math.max(0, walkEnd - walkStart) * (1 - fraction);
      }
    }
    const remainingSec = Math.max(0, totalDurationSec - virtualStartSec);
    if (isOutro && remainingSec < HEADLESS_END_EPSILON_SEC) {
      this.headlessRoute = null;
      return;
    }
    this.headlessRoute = {
      ...source,
      origLeadSec,
      origTailSec,
      rawDuration: totalDurationSec,
      headlessTotalDurationSec: totalDurationSec,
      headlessVirtualStartSec: virtualStartSec,
      headlessStartRatio: currentX,
      headlessStartYRatio: currentY,
      headlessDurationMs: Math.max(200, remainingSec * 1000),
      headlessTopology: S.groupingTopologySignature(AREAS),
    };
  },

  suspendHeadlessVisual() {
    this.moveToken++;
    this.finishMoveDrive = null;
    this.pendingMove = null;
    this.activeMoveState = null;
    this.moveOutroState = null;
    this.moveVertical = false;
    this.moveAnim = null;
    this.pendingSquash = false;
    if (this.moveRef !== null) {
      cancelAnimationFrame(this.moveRef);
      this.moveRef = null;
    }
  },

  releaseHeadlessMedia() {
    if (this.playback) {
      const playbackId = this.playback;
      this.playback = null;
      this.reportPlayback(playbackId, 'cancelled', 'hidden');
    }
    this.gen++;
    this.pending = null;
    for (const el of [this.videoA, this.videoB]) {
      if (!el) continue;
      el.onended = null;
      el.onerror = null;
      el.pause();
      el.removeAttribute('src');
      el.load();
      el.classList.remove('is-front');
    }
    this.front = 0;
  },

  scheduleHeadlessSample(delay) {
    if (this.headlessSampleTimer !== null) window.clearTimeout(this.headlessSampleTimer);
    this.headlessSampleTimer = null;
    if (!this.headlessHidden) return;
    this.headlessSampleTimer = window.setTimeout(
      () => {
        this.headlessSampleTimer = null;
        this.sampleHeadlessMovement();
      },
      Math.max(0, delay),
    );
  },

  sampleHeadlessMovement() {
    if (!this.headlessHidden) return;
    if (this.frozen || this.sleeping || this.pet.desktopFixedEnabled === true) {
      this.scheduleHeadlessSample(headlessDelay());
      return;
    }
    const kind = S.rollKind(Math.random(), this.weights, { fixed: false });
    if (kind === 'turn') {
      this.facing = this.facing === 'right' ? 'left' : 'right';
    } else if (kind === 'move') {
      this.tryMove(undefined, undefined, false);
      if (this.headlessRoute) return;
    }
    this.scheduleHeadlessSample(headlessDelay());
  },

  startHeadlessMoveFromPending() {
    const source = this.pendingMove;
    this.pendingMove = null;
    if (!source || !this.headlessHidden) {
      this.scheduleHeadlessSample(headlessDelay());
      return;
    }
    const current = this.headlessCenterRatio();
    const currentX = source.outroOnly === true ? source.targetRatio : current.x;
    const currentY = source.outroOnly === true ? source.targetYRatio : current.y;
    const timings = resolveMoveLeadTail(this.animations, source.anim, source);
    const origLeadSec = timings.leadSec;
    const origTailSec = timings.tailSec;
    let virtualStartSec = Math.max(0, Number(source.startAnimTime) || 0);
    const totalDurationSec =
      (Number(source.headlessTotalDurationSec) > 0 ? Number(source.headlessTotalDurationSec) : 0) ||
      (Number(source.rawDuration) > 0 ? Number(source.rawDuration) : 0) ||
      (virtualStartSec > 0 && Number(source.remainingDuration) > 0
        ? virtualStartSec + Number(source.remainingDuration)
        : 0) ||
      this.animationDurations.get(source.anim) ||
      (Number(source.remainingDuration) > 0 ? Number(source.remainingDuration) : 0) ||
      HEADLESS_DEFAULT_MOVE_SEC;
    if (virtualStartSec <= 0 && source.resumeFromTail === true && Number(source.remainingTravelSec) > 0) {
      const walkEnd = Math.max(origLeadSec, totalDurationSec - origTailSec);
      virtualStartSec = Math.max(origLeadSec, walkEnd - Number(source.remainingTravelSec));
    }
    const remainingSec = Math.max(0.2, totalDurationSec - virtualStartSec);
    this.headlessRoute = {
      ...source,
      origLeadSec,
      origTailSec,
      rawDuration: totalDurationSec,
      headlessTotalDurationSec: totalDurationSec,
      headlessVirtualStartSec: virtualStartSec,
      headlessStartRatio: currentX,
      headlessStartYRatio: currentY,
      headlessDurationMs: remainingSec * 1000,
      headlessTopology: S.groupingTopologySignature(AREAS),
    };
    this.startHeadlessMoveDrive();
  },

  startHeadlessMoveDrive() {
    if (this.headlessMoveTimer !== null) window.clearTimeout(this.headlessMoveTimer);
    this.headlessMoveTimer = null;
    const route = this.headlessRoute;
    if (!route || !this.headlessHidden) return;
    const startedAt = Date.now();
    route.headlessStartedAt = startedAt;
    const startV = Math.max(0, Number(route.headlessVirtualStartSec) || 0);
    const totalSec = Math.max(
      startV + 0.001,
      Number(route.headlessTotalDurationSec) ||
        startV + Math.max(0.2, (Number(route.headlessDurationMs) || 1000) / 1000),
    );
    const step = () => {
      if (!this.headlessHidden || this.headlessRoute !== route) return;
      const elapsedSec = Math.max(0, Date.now() - startedAt) / 1000;
      const virtualTime = Math.min(totalSec, startV + elapsedSec);
      const pos = headlessPositionAt(route, virtualTime);
      this.sendBounds(pos.xRatio * VIEW.w - this.halfW, pos.yRatio * VIEW.h - this.halfH);
      if (virtualTime >= totalSec) {
        this.finishHeadlessRoute(route);
        return;
      }
      const remMs = Math.max(0, (totalSec - virtualTime) * 1000);
      if (
        this.maybeTransferDisplay?.({
          headlessRoute: {
            ...route,
            headlessStartRatio: pos.xRatio,
            headlessStartYRatio: pos.yRatio,
            headlessVirtualStartSec: virtualTime,
            headlessTotalDurationSec: totalSec,
            headlessDurationMs: Math.max(200, remMs),
          },
        })
      ) {
        return;
      }
      this.headlessMoveTimer = window.setTimeout(step, Math.min(HEADLESS_STEP_MS, Math.max(50, remMs)));
    };
    step();
  },

  finishHeadlessRoute(route) {
    if (this.headlessRoute !== route) return;
    if (this.headlessMoveTimer !== null) window.clearTimeout(this.headlessMoveTimer);
    this.headlessMoveTimer = null;
    this.sendBounds(route.targetRatio * VIEW.w - this.halfW, route.targetYRatio * VIEW.h - this.halfH);
    this.customPos = { rx: route.targetRatio, ry: route.targetYRatio };
    this.finishMoveTarget();
    this.headlessRoute = null;
    this.displayCorrectionPending = false;
    this.displayCorrectionAfterMove = false;
    if (route.displayReturn) this.displayReturnReason = null;
    if (this.maybeTransferDisplay?.()) return;
    this.scheduleHeadlessSample(headlessDelay());
  },

  leaveHeadlessHidden() {
    this.headlessHidden = false;
    window.__dshPetDebug.headlessHidden = false;
    console.info('[dsh-pet] ' + this.pet.id + ' 恢复可见：退出无头移动模式');
    if (this.headlessDebounceTimer !== null) window.clearTimeout(this.headlessDebounceTimer);
    if (this.headlessSampleTimer !== null) window.clearTimeout(this.headlessSampleTimer);
    if (this.headlessMoveTimer !== null) window.clearTimeout(this.headlessMoveTimer);
    this.headlessDebounceTimer = null;
    this.headlessSampleTimer = null;
    this.headlessMoveTimer = null;
    const route = this.headlessRoute;
    this.headlessRoute = null;
    if (this.frozen) return;
    if (this.sleeping) {
      if (this.sleepSet?.loop) this.switchTo(this.sleepSet.loop, false);
      return;
    }
    if (route) {
      const startV = Math.max(0, Number(route.headlessVirtualStartSec) || 0);
      const totalSec = Math.max(
        startV + 0.001,
        Number(route.headlessTotalDurationSec) ||
          startV + Math.max(0.2, (Number(route.headlessDurationMs) || 1000) / 1000),
      );
      const elapsedSec = Number.isFinite(route.headlessStartedAt)
        ? Math.max(0, Date.now() - route.headlessStartedAt) / 1000
        : 0;
      const virtualTime = Math.min(totalSec, startV + elapsedSec);
      const pos = headlessPositionAt(route, virtualTime);
      this.sendBounds(pos.xRatio * VIEW.w - this.halfW, pos.yRatio * VIEW.h - this.halfH);
      const remainingSec = Math.max(0, totalSec - virtualTime);
      // 仅在整段视频（含完整收尾静止段）真正播完或不足 0.2s 时结束本次移动；绝不提前截断起手/位移/收尾。
      if (remainingSec < HEADLESS_END_EPSILON_SEC) {
        this.sendBounds(route.targetRatio * VIEW.w - this.halfW, route.targetYRatio * VIEW.h - this.halfH);
        this.customPos = { rx: route.targetRatio, ry: route.targetYRatio };
        this.finishMoveTarget();
        this.displayCorrectionPending = false;
        this.displayCorrectionAfterMove = false;
        if (route.displayReturn) this.displayReturnReason = null;
      } else {
        this.resumeVisibleMove({
          ...route,
          headlessStartRatio: pos.xRatio,
          headlessStartYRatio: pos.yRatio,
          headlessVirtualStartSec: virtualTime,
          headlessTotalDurationSec: totalSec,
          headlessDurationMs: remainingSec * 1000,
        });
        return;
      }
    }
    if (this.startDisplayContainmentMove()) return;
    if (this.resumeWorkStatusAnim()) return;
    this.playIdle();
  },

  /** 从离屏路线在可见窗口续建 pendingMove 并起播；若动画池为空返回 false。 */
  startVisibleMoveFromHeadlessRoute(route, { claimTarget = false, playbackId = null } = {}) {
    const verticalPool = this.animations.drag || [];
    const actionNames = (this.animations.moves.actions || []).map((action) => action.name);
    const pool = route.vertical === true ? verticalPool : actionNames.length > 0 ? actionNames : verticalPool;
    // 优先沿用原移动动画，仅在缺失或不在当前动画池时才从动画池兜底，避免短遮挡恢复后突兀切换动作。
    const anim = (route.anim && pool.includes(route.anim) ? route.anim : S.pick(pool, null)) || route.anim;
    if (!anim) {
      this.playIdle();
      return false;
    }
    const current = this.headlessCenterRatio();
    const timings = resolveMoveLeadTail(this.animations, anim, route);
    const animLead = timings.leadSec;
    const animTail = timings.tailSec;
    const hasVirtualPlayhead = Number.isFinite(route.headlessVirtualStartSec) && anim === route.anim;
    if (hasVirtualPlayhead) {
      const resumeTime = Math.max(0, Number(route.headlessVirtualStartSec));
      const totalDur = Math.max(
        resumeTime + HEADLESS_END_EPSILON_SEC,
        Number(route.headlessTotalDurationSec) ||
          Number(route.rawDuration) ||
          this.animationDurations.get(anim) ||
          HEADLESS_DEFAULT_MOVE_SEC,
      );
      const walkEnd = Math.max(0, totalDur - animTail);
      const outroOnly = resumeTime >= walkEnd;
      if (outroOnly) {
        this.sendBounds(route.targetRatio * VIEW.w - this.halfW, route.targetYRatio * VIEW.h - this.halfH);
        this.customPos = { rx: route.targetRatio, ry: route.targetYRatio };
      }
      this.pendingMove = {
        ...route,
        startRatio: outroOnly ? route.targetRatio : current.x,
        startYRatio: outroOnly ? route.targetYRatio : current.y,
        anim,
        origLeadSec: animLead,
        origTailSec: animTail,
        rawDuration: totalDur,
        leadSec: outroOnly ? 0 : Math.max(0, animLead - resumeTime),
        tailSec: outroOnly ? Math.max(0, totalDur - resumeTime) : animTail,
        remainingDuration: Math.max(HEADLESS_END_EPSILON_SEC, totalDur - resumeTime),
        startAnimTime: resumeTime,
        outroOnly,
        resumeFromTail: false,
        playbackId,
      };
    } else {
      const remainingTravelSec = Math.max(0.25, (Number(route.headlessDurationMs) || 1000) / 1000);
      this.pendingMove = {
        ...route,
        startRatio: current.x,
        startYRatio: current.y,
        anim,
        origLeadSec: animLead,
        origTailSec: animTail,
        leadSec: 0,
        tailSec: animTail,
        animLeadSec: animLead,
        remainingTravelSec,
        remainingDuration: remainingTravelSec + animTail,
        resumeFromTail: true,
        outroOnly: false,
        startAnimTime: 0,
        playbackId,
      };
    }
    this.moveAnim = anim;
    this.moveVertical = route.vertical === true;
    if (claimTarget && !this.pendingMove.outroOnly)
      this.beginMoveTarget(route.targetRatio, route.targetYRatio, 'claim');
    if (playbackId !== null) this.switchTo(anim, true, playbackId);
    else this.switchTo(anim, true);
    return true;
  },

  resumeVisibleMove(route) {
    if (route.headlessTopology !== S.groupingTopologySignature(AREAS)) {
      this.playIdle();
      return;
    }
    const target = { x: route.targetRatio * VIEW.w, y: route.targetYRatio * VIEW.h };
    if (!AREAS.some((area) => S.groupCenterWithinArea(target, area))) {
      this.playIdle();
      return;
    }
    this.startVisibleMoveFromHeadlessRoute(route);
  },

  stopHeadlessHidden() {
    this.pageVisibilityHidden = false;
    this.headlessHidden = false;
    if (this.headlessDebounceTimer !== null) window.clearTimeout(this.headlessDebounceTimer);
    if (this.headlessSampleTimer !== null) window.clearTimeout(this.headlessSampleTimer);
    if (this.headlessMoveTimer !== null) window.clearTimeout(this.headlessMoveTimer);
    this.headlessDebounceTimer = null;
    this.headlessSampleTimer = null;
    this.headlessMoveTimer = null;
    this.headlessRoute = null;
  },
});
