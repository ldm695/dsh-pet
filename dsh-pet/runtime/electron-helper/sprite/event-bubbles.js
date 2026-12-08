/**
 * 宠物事件气泡表现：余额、碎碎念和环境结果共用气泡渲染，并按事件规则联动动画。
 *
 * PetSprite 由 sprite.js 定义；本文件只扩展宠物事件表现方法，须在 sprite.js 与 bubble.js 之后加载。
 * @module dsh-pet/runtime/electron-helper/sprite-event-bubbles
 */
'use strict';

/** 为事件气泡安排共享的过期计时器。 */
PetSprite.prototype.scheduleTimedBubble = function scheduleTimedBubble(
  timerKey,
  expiresKey,
  onKey,
  durationMs = BUBBLE_DURATION_MS,
) {
  if (this[timerKey] !== null) window.clearTimeout(this[timerKey]);
  this[expiresKey] = Date.now() + durationMs;
  this[timerKey] = window.setTimeout(() => {
    this[timerKey] = null;
    this[expiresKey] = 0;
    this[onKey] = false;
    this.renderBubble();
  }, durationMs);
};

/** 自动余额事件按开关与占用状态门控；手动请求始终响应。 */
PetSprite.prototype.onBalanceTick = function onBalanceTick(state, tick, manual) {
  if (!this.pet.balanceEnabled && !manual) return;
  if (tick === 0 || tick === this.prevTick) return;
  // 消费 tick 后再检查占用锁，解冻时不补播期间错过的瞬时事件。
  this.prevTick = tick;
  if (this.frozen && !manual) return;
  this.showBalanceNow(state, manual);
};

/** 展示不可用余额说明，不触发档位动画。 */
PetSprite.prototype.showBalanceNotice = function showBalanceNotice(state, manual) {
  if (!this.pet.balanceEnabled && !manual) return;
  if (this.frozen && !manual) return;
  if (this.sleeping) return;
  if (!state || state.ok) return;
  this.bubbleOn = true;
  this.balanceWrap = true; // 多行说明使用紧凑气泡变体。
  this.balanceView = S.balanceBubbleView(state);
  this.balanceState = state;
  this.balanceViewIndex = 0;
  this.renderBubble();
  this.scheduleTimedBubble('bubbleTimer', 'bubbleExpiresAt', 'bubbleOn');
};

/** 推进碎碎念气泡的收起计划，语音期间挂起并在结束后恢复计时。 */
PetSprite.prototype.applyWhisperHold = function applyWhisperHold(event) {
  // 收起计划由 shared reducer 维护，语音开始/结束与浏览器端共用同一套规则。
  const next = S.reduceBubbleHold(this.whisperHold, event);
  if (next === this.whisperHold) return;
  this.whisperHold = next;
  this.whisperOn = next.on;
  if (this.whisperTimer !== null) window.clearTimeout(this.whisperTimer);
  this.whisperTimer = null;
  if (next.delayMs !== null) {
    this.whisperTimer = window.setTimeout(() => {
      this.whisperTimer = null;
      this.applyWhisperHold({ kind: 'hide' });
    }, next.delayMs);
  }
  this.renderBubble();
};

/** 清空碎碎念气泡，不干扰正在播放的宠物动画或其他气泡。 */
PetSprite.prototype.clearWhisper = function clearWhisper() {
  // 只收起碎碎念，不干扰动画、余额气泡或工作状态气泡。
  this.whisperText = '';
  this.whisperView = null;
  this.whisperImage = '';
  this.whisperUrl = '';
  this.applyWhisperHold({ kind: 'clear' });
};

/** 播放气泡戳破动画，结束后清除碎碎念内容。 */
PetSprite.prototype.popWhisper = function popWhisper() {
  if (!this.whisperClickable()) return;
  this.bubble.classList.add('is-popping');
  window.setTimeout(() => {
    this.bubble.classList.remove('is-popping');
    this.clearWhisper();
  }, WHISPER_POP_MS);
};

/** 展示碎碎念文本，可选播放事件动画、配图和链接。 */
PetSprite.prototype.showWhisper = function showWhisper(text, image, url, duration, anim) {
  let name = null;
  if (anim !== false) {
    const pool = this.animations.events?.whisper;
    if (!pool || pool.length === 0) {
      console.error('[dsh-pet] 配置缺少 animations.events.whisper，无法播放碎碎念动画');
      return;
    }
    name = S.pickSlot(S.pick(pool, this.anim), this.anim);
  }
  console.log(
    '[dsh-pet] ' +
      new Date().toTimeString().slice(0, 8) +
      ' whisper pet=' +
      this.pet.id +
      (name === null ? ' （不联动动画）' : ' -> [' + name + ']') +
      ' 「' +
      text +
      '」' +
      (image ? ' [' + image + ']' : ''),
  );
  // duration=0 仍允许联动动画，但不改变当前气泡；睡眠状态只显示气泡，不打断睡姿。
  if (name !== null && !this.sleeping) {
    this.stopMoveForAnimation();
    this.playOnce(name);
  }
  if (duration === 0) return;
  this.bubble.classList.remove('is-popping');
  this.whisperView = S.whisperBubbleView({ ok: true, text, ts: 0 });
  this.whisperText = text;
  this.whisperImage = typeof image === 'string' ? image : '';
  this.whisperUrl = typeof url === 'string' ? url : '';
  this.applyWhisperHold({ durationMs: duration ?? BUBBLE_DURATION_MS, kind: 'show' });
};

/** 展示余额气泡，并在具备档位依据时联动相应动画。 */
PetSprite.prototype.showBalanceNow = function showBalanceNow(state, manual) {
  if (!state || !state.ok) return;
  const p = S.balancePercent(state);
  if (!manual && p === undefined && state.shape !== 'custom') return;
  this.bubbleOn = true;
  this.balanceWrap = false;
  this.balanceView = S.balanceBubbleView(state);
  this.balanceState = state;
  this.balanceViewIndex = 0;
  this.renderBubble();
  this.scheduleTimedBubble('bubbleTimer', 'bubbleExpiresAt', 'bubbleOn');
  // 气泡与动画分别处理：睡眠保留睡姿，关闭余额开关也仍可展示用户手动请求的数值。
  if (this.sleeping) return;
  if (!this.pet.balanceEnabled) return;
  if (p === undefined) return;
  const pool = this.animations.events?.balance;
  if (!pool || pool.length === 0) return;
  const idx = S.balanceEventIndex(p);
  const slot = pool[idx];
  if (!slot) return;
  const name = S.pickSlot(slot, this.anim);
  this.stopMoveForAnimation();
  this.playOnce(name);
};

/** 点余额气泡时切换明细页，淡出换页后再淡入，并重置气泡计时。 */
PetSprite.prototype.toggleBalanceDetail = function toggleBalanceDetail() {
  if (!this.balanceClickable()) return;
  this.balanceViewIndex = (this.balanceViewIndex + 1) % this.balancePageCount();
  this.bubble.classList.add('is-fading');
  if (this.balanceFadeTimer !== null) window.clearTimeout(this.balanceFadeTimer);
  this.balanceFadeTimer = window.setTimeout(() => {
    this.balanceFadeTimer = null;
    this.bubble.classList.remove('is-fading');
    this.renderBubble(); // 等淡出结束再换页，避免半透明时内容硬切。
  }, BALANCE_FADE_MS);
  this.scheduleTimedBubble('bubbleTimer', 'bubbleExpiresAt', 'bubbleOn');
};

/** 展示查询环境结果的气泡。 */
PetSprite.prototype.showEnvNow = function showEnvNow(state) {
  if (!state || state.petId !== this.pet.id) return;
  if (this.sleeping) return; // 查询结果不打断睡姿。
  this.envState = state;
  this.envOn = true;
  this.renderBubble();
  this.scheduleTimedBubble('envTimer', 'envExpiresAt', 'envOn');
};
