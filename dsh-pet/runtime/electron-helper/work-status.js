/**
 * 桌面 Helper 工作状态表现与多来源宠物分配。
 * 将 Fork 专属的状态动画、气泡、语音通知和宠物分配从通用 events.js 中隔离。
 * 须在 sprite 相关脚本后、events.js 前加载。
 * @module dsh-pet/runtime/electron-helper/work-status
 */
'use strict';

(() => {
  let workTick = 0;

  // 工作状态联动：容器轮询 /state，多来源快照由主进程 1v1 分配器交给清醒且启用的宠物，传统单状态保持兼容。
  // 气泡驻留：thinking/working/result/waiting 常驻到状态切走，success/error 10s 自动收起，state=null 收起。
  // 动画：进行中档位循环播，终态播一遍回 idle 链；回空闲时把正在循环的那段改成「播完即停」。
  const formatWorkStatusText = S.formatWorkStatusText;

  PetSprite.prototype.clearWorkAnimDefer = function clearWorkAnimDefer() {
    if (this.workAnimDeferTimer !== null) {
      window.clearTimeout(this.workAnimDeferTimer);
      this.workAnimDeferTimer = null;
    }
  };

  PetSprite.prototype.syncMoveTargetWorking = function syncMoveTargetWorking() {
    const busy = Boolean(this.pet.workStatusEnabled && S.isWorkingOverlapProtectedState(this.workState));
    if (busy === this._moveTargetWorking) return;
    this._moveTargetWorking = busy;
    this.setMoveTargetWorking(busy);
  };

  PetSprite.prototype.syncWorkSlotLoop = function syncWorkSlotLoop(once) {
    const nextOnce = Boolean(once);
    this.once = !nextOnce;
    if (this.pending && this.pending.anim === this.anim) this.pending.once = nextOnce;
    const frontEl = this.front === 0 ? this.videoA : this.videoB;
    if (!frontEl) return;
    frontEl.loop = !nextOnce;
    frontEl.onended = nextOnce
      ? () => {
          if (!this.pending && this.anim) this.handleEnded();
        }
      : null;
    if (nextOnce && frontEl.ended && !this.pending && this.anim) {
      this.handleEnded();
    }
  };

  PetSprite.prototype.onWorkTick = function onWorkTick(snapshot, tick, animateWorkStatus = true) {
    if (!this.pet.workStatusEnabled) return; // 未启用工作状态联动 -> 该宠物完全免疫（与浏览器一致）
    if (tick === 0 || tick === this.prevWorkTick) return;
    this.prevWorkTick = tick;
    const state = snapshot && snapshot.state ? snapshot.state : null;
    this.workState = state; // 当前工作状态：互动/事件/无头恢复动画播完恢复档位循环用
    // 当前展示条目所属会话：点气泡跳过去要用它。外部槽（`api`）宿主已写成 null，这里只认非空串。
    this.workSessionId =
      snapshot && typeof snapshot.sessionId === 'string' && snapshot.sessionId ? snapshot.sessionId : null;
    this.syncMoveTargetWorking();
    const stateChanged = this.prevWorkState !== state;
    this.prevWorkState = state;
    if (this.sleeping) return;
    // 占用锁：锁生效时不响应工作状态播放，解冻时由 applyFreeze → resumeWorkStatusAnim 对齐最新状态。
    if (this.frozen) return;
    if (!state) {
      this.clearWorkAnimDefer();
      // 回空闲：把正在循环播的进行中档位动画改成「播完即停」。进行中档位走 switchTo(name, false)
      // （loop=true），正常不触发 ended；这里不切动画，链就拿不到推进信号，
      // 宠物会卡在那段工作动画上。只改当前段：它结束后走 handleEnded → playIdle。
      // 无头隐藏时跳过视频 DOM 改动。
      if (!this.headlessHidden && S.poolIncludes(this.animations.events?.workStatus ?? [], this.anim)) {
        this.syncWorkSlotLoop(true);
      }
      // 空闲：收起常驻气泡
      if (this.workTimer !== null) window.clearTimeout(this.workTimer);
      this.workTimer = null;
      this.workExpiresAt = 0;
      this.workOn = false;
      this.workText = null;
      this.workSessionId = null;
      this.renderBubble();
      return;
    }
    if (!animateWorkStatus) {
      this.clearWorkAnimDefer();
      if (this.workTimer !== null) window.clearTimeout(this.workTimer);
      this.workTimer = null;
      this.workExpiresAt = 0;
      this.workOn = false;
      this.workText = null;
      this.renderBubble();
      return;
    }
    const pool = this.animations.events?.workStatus ?? [];
    const idx = S.WORK_STATUS_INDEX[state];
    const slot = pool[idx];
    // 气泡文本：success 支持 {{agent}} 替换来源名；其它档位任务详情优先，否则从 workStatusTexts[档位] 随机抽一句。
    const textGroup = Array.isArray(this.pet.workStatusTexts) ? this.pet.workStatusTexts[idx] : undefined;
    const configuredText =
      Array.isArray(textGroup) && textGroup.length > 0
        ? textGroup[Math.floor(Math.random() * textGroup.length)]
        : undefined;
    this.workText = formatWorkStatusText(state, configuredText, snapshot);
    const terminal = S.isTerminalWorkStatus(state);
    // 气泡点亮/收起只在状态变化时动作：同状态后续 tick 不重新点亮已自动收起的终态气泡，否则会被反复弹回。
    if (stateChanged) {
      this.workOn = true;
      if (terminal) {
        this.scheduleTimedBubble('workTimer', 'workExpiresAt', 'workOn');
      } else {
        if (this.workTimer !== null) window.clearTimeout(this.workTimer);
        this.workTimer = null;
        this.workExpiresAt = 0;
      }
    }
    this.renderBubble();
    // 没有对应动画时仍显示状态气泡，但不打断当前移动。
    if (slot === undefined) {
      this.clearWorkAnimDefer();
      // 切到没有动画的档位时，让旧工作动画播完后回到随机链，避免旧动画继续循环。
      if (!this.headlessHidden && S.poolIncludes(pool, this.anim)) {
        this.syncWorkSlotLoop(true);
      }
      return;
    }
    // 完整隐藏无头模式下不重启解码器：恢复可见时由 leaveHeadlessHidden → resumeWorkStatusAnim 续播。
    if (this.headlessHidden) return;
    this.stopMoveForAnimation();
    const decision = S.decideWorkStatusAnimationAction({
      nextState: state,
      slot,
      workPool: pool,
      currentAnim: this.anim,
      lastSwitchAt: this.lastWorkAnimAt || 0,
      now: Date.now(),
    });
    const rotating = !terminal && Array.isArray(slot) && slot.length > 1;
    if (decision.kind === 'keep') {
      this.clearWorkAnimDefer();
      this.syncWorkSlotLoop(terminal || rotating);
      return;
    }
    if (decision.kind === 'defer') {
      this.clearWorkAnimDefer();
      this.workAnimDeferTimer = window.setTimeout(() => {
        this.workAnimDeferTimer = null;
        if (!this.sleeping && !this.frozen && !this.headlessHidden && !this.dragState.active) {
          this.resumeWorkStatusAnim(true);
        }
      }, decision.waitMs);
      return;
    }
    this.clearWorkAnimDefer();
    const name = S.pickSlot(slot, this.anim); // 数组槽位档内随机抽 1，避开当前正播动画（与浏览器一致）
    console.log(
      '[dsh-pet] ' +
        new Date().toTimeString().slice(0, 8) +
        ' workStatus pet=' +
        this.pet.id +
        ' state=' +
        state +
        ' -> [' +
        idx +
        '] ' +
        name,
    );
    this.lastWorkAnimAt = Date.now();
    // 循环语义：终态播一遍回 idle；非终态多候选档位播一遍 → ended 轮换到下一候选；
    // 非终态单候选档位无限循环。
    if (terminal || rotating) this.playOnce(name);
    else this.switchTo(name, false); // 进行中循环播（单动画/单候选档位）
  };

  // 点工作气泡：发「切到这条会话」的意图，再请主进程把 DSH 主窗口提到前台。
  // 提窗口必须走主进程的 dsh://（与右键「打开工作台」同一条路）：页面侧的 iframe 唤不动被挡住的窗口。
  // 桌面宠物是独立渲染进程、拿不到页面的会话服务，跨进程这一跳只能经宿主中转（契约见 openapi 的 /focus-session）。
  PetSprite.prototype.openWorkSession = function openWorkSession() {
    const sessionId = this.workSessionId;
    if (!sessionId) return;
    S.postAction(FOCUS_SESSION_URL, { sessionId }).then((ok) => {
      if (!ok) console.warn('[dsh-pet] 跳会话：宿主未接受 pet=' + this.pet.id);
    });
    if (window.petBridge && typeof window.petBridge.focusDshHost === 'function') {
      window.petBridge.focusDshHost();
    }
  };

  const lastWorkStatusStates = new Map();
  const IN_PROGRESS_WORK_STATES = new Set(['thinking', 'working', 'result', 'waiting']);

  function eligibleWorkStatusPetIds() {
    return sprites
      .filter((s) => S.isDesktopVisible(s.pet.display) && s.pet.workStatusEnabled && !s.sleeping)
      .map((s) => s.pet.id);
  }

  function syncWorkStatusEligibility() {
    window.petBridge?.syncWorkStatusEligibility?.(eligibleWorkStatusPetIds());
  }

  function applyWorkStatusAssignmentResult(result) {
    if (!result || !Array.isArray(result.agents) || !Array.isArray(result.assignments)) return;
    const assignmentByPetId = new Map(result.assignments.map((assignment) => [assignment.petId, assignment]));

    for (const owner of result.released || []) {
      lastWorkStatusStates.delete(owner.agentKey);
      const sprite = sprites.find((candidate) => candidate.pet.id === owner.petId);
      if (sprite && !assignmentByPetId.has(owner.petId)) {
        sprite.onWorkTick({ state: null, task: null }, `${owner.agentKey}:released:${owner.assignmentRevision}`, true);
      }
    }

    for (const assignment of result.assignments) {
      const { agent, agentKey, petId, assignmentRevision } = assignment;
      const sprite = sprites.find((candidate) => candidate.pet.id === petId);
      if (!sprite) continue;
      const previousAgentState = lastWorkStatusStates.get(agentKey);
      lastWorkStatusStates.set(agentKey, agent.state);
      const tickSnapshot = {
        state: agent.state,
        task: agent.task ?? null,
        sourceName: agent.sourceName,
        sessionId: agent.sessionId ?? null,
      };
      sprite.onWorkTick(tickSnapshot, `${agentKey}:${agent.revision}:${assignmentRevision}`, true);
      const allowVoice = config && (config.notifyWhenFocused === true || !document.hasFocus() || document.hidden);
      if (
        previousAgentState &&
        previousAgentState !== agent.state &&
        config &&
        config.voiceNotifyEnabled === true &&
        ['success', 'error', 'waiting'].includes(agent.state) &&
        allowVoice
      ) {
        const idx = S.WORK_STATUS_INDEX[agent.state];
        const group = Array.isArray(sprite.pet.workStatusTexts) ? sprite.pet.workStatusTexts[idx] : undefined;
        const chosen = Array.isArray(group) && group.length > 0 ? group[Math.floor(Math.random() * group.length)] : '';
        const spoken = formatWorkStatusText(agent.state, chosen, tickSnapshot);
        const mutedByHidden = window.__dshPetFullscreenHidden === true && sprite.pet.muteVoiceWhenHidden !== false;
        if (spoken && !mutedByHidden) S.speakNotice(spoken, CONFIG.stageMode ? sprite.pet.id : undefined);
      }
    }
  }

  window.petBridge?.onWorkStatusAssignments?.(applyWorkStatusAssignmentResult);

  /** 工作状态叶子 → 多来源快照交由主进程 1v1 分配器；传统无 agents 快照回落单状态广播。 */
  function applyWorkStatusLeaf(leaf, { initial = false } = {}) {
    const snap = S.toWorkStatus(leaf ? leaf.data : null);
    if (!snap) return;
    if (Array.isArray(snap.agents)) {
      const agents = initial ? snap.agents.filter((agent) => IN_PROGRESS_WORK_STATES.has(agent.state)) : snap.agents;
      if (initial) {
        if (agents.length === 0) return;
        for (const agent of agents) lastWorkStatusStates.set(agent.key, agent.state);
      }
      if (typeof window.petBridge?.reconcileWorkStatus === 'function') {
        window.petBridge.reconcileWorkStatus(agents, eligibleWorkStatusPetIds(), leaf.counter);
        return;
      }
    }
    if (initial) return;
    workTick++;
    // 睡着不看不听：自动来源的工作状态整条跳过（动画与气泡都不更新），醒来后的下一次状态变化重新对齐
    for (const s of sprites) if (!s.sleeping) s.onWorkTick(snap, workTick);
  }

  /** 控制权切换到另一宿主时清理旧宿主残留的工作状态缓存与气泡，避免前宿主状态永久挂起。 */
  function resetWorkStatusState() {
    lastWorkStatusStates.clear();
    workTick++;
    for (const s of sprites) {
      if (s.workState || s.workOn) {
        s.onWorkTick({ state: null, task: null }, `authority-reset:${workTick}`, true);
      }
    }
  }

  window.__dshPetWorkStatus = {
    applyLeaf: applyWorkStatusLeaf,
    reset: resetWorkStatusState,
    syncEligibility: syncWorkStatusEligibility,
  };
})();
