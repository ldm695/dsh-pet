/**
 * 桌面 Helper 的余额、碎碎念、第三方点播与状态快照分发。
 *
 * 工作状态动画、气泡与多来源宠物分配由 work-status.js 提供；本文件负责通用事件叶子处理和轮询接线。
 * startLoops 是全部轮询的唯一入口，boot 成功后调用。依赖 constants.js / sprite.js / work-status.js。
 *
 * @module dsh-pet/runtime/electron-helper/events
 */
'use strict';

/** Shared expiration scheduling for event and work-status bubbles. */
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

// 余额事件：自动轮询按 balanceEnabled 门控，手动请求无条件。
// manual = 这次刷新是用户主动要的（右键「查看余额」/ `/balance` 命令）：不受开关限制，一律给答复。
PetSprite.prototype.onBalanceTick = function onBalanceTick(state, tick, manual) {
  if (!this.pet.balanceEnabled && !manual) return; // 自动轮询受开关门控；手动无条件通过（与浏览器一致）
  if (tick === 0 || tick === this.prevTick) return;
  this.prevTick = tick;
  // 占用锁：锁生效时不看自动余额（那是宠物自己的行为），手动请求照常（用户交互优先）。
  // 判在 tick 消费之后：占用期间这一拍就当过去了，解冻后不补播（事件是瞬时的）。
  if (this.frozen && !manual) return;
  this.showBalanceNow(state, manual);
};

// 余额不可用（服务商未登记 / 缺凭证 / 抓取失败）：只弹文字说明气泡，不播档位动画。
// 显隐与定时和成功路径同一套；不 stopMove——本次没有动画要抢前台。
// 门控：自动轮询要求 balanceEnabled，手动请求无条件弹（包括「服务商不支持」这件事）。
// 睡觉一票否决：与档位动画同一口径，手动请求也不打断睡姿。
PetSprite.prototype.showBalanceNotice = function showBalanceNotice(state, manual) {
  if (!this.pet.balanceEnabled && !manual) return; // 自动轮询受开关门控；手动无条件通过
  if (this.frozen && !manual) return; // 占用锁：自动来源不看；手动照常（用户问了就得有答复）
  if (this.sleeping) return; // 睡着不弹：睡姿优先于余额说明
  if (!state || state.ok) return;
  this.bubbleOn = true;
  this.balanceWrap = true; // 文字说明可能多行：renderBubble 据此套用紧凑变体（字号缩到 0.75、宽度下限更窄）
  this.balanceView = S.balanceBubbleView(state);
  this.balanceState = state; // 留着：不可用状态不可展开，但要防止上一次的余额读数残留在字段里
  this.balanceViewIndex = 0; // 文字说明只有一页（页数由 balancePageCount 从 state 算）
  this.renderBubble();
  this.scheduleTimedBubble('bubbleTimer', 'bubbleExpiresAt', 'bubbleOn');
};

// 碎碎念 / 命令气泡 / 对话回复 / 清空走同一条通道：都写进 S 的 pets.<id>.say，
// 由 /state 统一轮询分发到对应宠物（见 applySayLeaf）——本窗口只装一只宠物，按 id 命中即可。

// 推进说话气泡的收起计划并重排计时器：语音合成期间挂起，播完再留一小段尾巴。
// 计划与常量在 shared/bubble-hold，与浏览器端共用同一份（两端行为不能各自漂移）。
PetSprite.prototype.applyWhisperHold = function applyWhisperHold(event) {
  const next = S.reduceBubbleHold(this.whisperHold, event);
  if (next === this.whisperHold) return; // 同引用 = 无事发生，不白重排计时器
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

// 收起说话气泡（POST /bubble/clear 的落点）。只动气泡：正在播的动画、余额气泡、
// 工作状态气泡都不碰——气泡与动作是两把锁、分别释放。与浏览器端 clearWhisperBubble 同一语义。
PetSprite.prototype.clearWhisper = function clearWhisper() {
  this.whisperText = '';
  this.whisperView = null;
  this.whisperImage = '';
  this.whisperUrl = '';
  this.applyWhisperHold({ kind: 'clear' });
};

// 戳破说话气泡（用户点击的落点）：先播消失动画，播完再走 clearWhisper。
// 与 clearWhisper 同一语义——只收气泡，不碰动画与另两种气泡。
PetSprite.prototype.popWhisper = function popWhisper() {
  if (!this.whisperClickable()) return;
  this.bubble.classList.add('is-popping');
  window.setTimeout(() => {
    this.bubble.classList.remove('is-popping');
    this.clearWhisper();
  }, WHISPER_POP_MS);
};

// 碎碎念展示（本宠物）：随机抽 events.whisper 动画 + 弹文本气泡（与余额同一套定时语义）。
// image 是 host 随机抽定的配图名；url 是第三方自带的完整地址：两者二选一（host 判定层保证），
// 由字段名区分、不靠嗅探。anim === false 时整段跳过动画联动（不查池、不换源、不 stopMove），
// 于是缺 events.whisper 时只弹气泡也走得通。duration === 0 表示这一条不显示，且不动当前气泡
// （要收起请用 POST /bubble/clear，两件事不重叠）。
PetSprite.prototype.showWhisper = function showWhisper(text, image, url, duration, anim) {
  let name = null;
  if (anim !== false) {
    const pool = this.animations.events?.whisper;
    if (!pool || pool.length === 0) {
      console.error('[dsh-pet] 配置缺少 animations.events.whisper，无法播放碎碎念动画');
      return;
    }
    // 整池随机抽 1 槽（避开当前正播动画，避免连续重复）；槽位若为数组候选再档内随机（与浏览器一致）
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
  // 先起动画：它与气泡时长是两个独立参数（duration=0 时动画照播、只是不弹泡）
  // 睡觉：气泡照弹（拒绝台词就是这么来的），动画不换——自动来源不该打断睡姿（睡姿循环归睡觉状态机）。
  if (name !== null && !this.sleeping) {
    this.stopMoveForAnimation();
    this.playOnce(name);
  }
  if (duration === 0) return;
  // 新台词要看得见：清掉上一条戳破残留的消失动画。
  this.bubble.classList.remove('is-popping');
  this.whisperView = S.whisperBubbleView({ ok: true, text, ts: 0 });
  this.whisperText = text;
  this.whisperImage = typeof image === 'string' ? image : '';
  this.whisperUrl = typeof url === 'string' ? url : '';
  // 收起时机交给收起计划：这句要念时，随后的语音开始事件会把它挂起（见 applyWhisperHold）。
  this.applyWhisperHold({ durationMs: duration ?? BUBBLE_DURATION_MS, kind: 'show' });
};

// 余额展示（气泡 + 档位动画）：周期轮询与菜单点播共用同一展示路径，视觉与行为严格一致。
// 弹气泡：手动请求无条件弹（哪怕关了 balanceEnabled、哪怕没有百分比语义）；自动轮询要求有内容可展示，
// custom 形态不看百分比。档位动画只属于启用余额的宠物，且必须有百分比依据，关掉开关的点菜单也不演。
PetSprite.prototype.showBalanceNow = function showBalanceNow(state, manual) {
  if (!state || !state.ok) return;
  const p = S.balancePercent(state);
  if (!manual && p === undefined && state.shape !== 'custom') return; // 自动轮询没有百分比语义：没有档位依据，不弹（手动仍要给答复）
  this.bubbleOn = true;
  this.balanceWrap = false; // 正常余额气泡用常规尺寸，别继承上一次文字说明的紧凑变体
  this.balanceView = S.balanceBubbleView(state);
  this.balanceState = state; // 展开态按页现算窗口明细与用量行（balanceView 只是收起态那两行）
  this.balanceViewIndex = 0; // 新一轮查询一律从第一页开始（与浏览器一致）
  this.renderBubble();
  // 气泡 10s 定时消失（与动画解耦：即使动画被点击/拖拽打断，气泡也按时收起；重复触发先清旧定时器）
  this.scheduleTimedBubble('bubbleTimer', 'bubbleExpiresAt', 'bubbleOn');
  // 档位动画：开关关闭的宠物不演；没有百分比语义（纯余额金额）也没有档位可映射
  // 睡觉：气泡已经亮起，动画不换——自动来源不该打断睡姿（睡姿循环归睡觉状态机）。
  if (this.sleeping) return;
  if (!this.pet.balanceEnabled) return;
  if (p === undefined) return;
  const pool = this.animations.events?.balance;
  if (!pool || pool.length === 0) return;
  const idx = S.balanceEventIndex(p);
  const slot = pool[idx];
  if (!slot) return;
  const name = S.pickSlot(slot, this.anim); // 数组槽位档内随机抽 1，且避开当前正播动画（避免连续重复，与浏览器一致）
  this.stopMoveForAnimation();
  this.playOnce(name);
};

// 点余额气泡：切到下一页（末页回第一页），页数由 balancePageCount 决定。
// 淡出 → 换内容 → 淡入（250ms 后才重绘，否则内容会在半透明时被替换 = 硬切）；同时重置 10s 定时器，
// 否则第 8 秒才点开就只剩 2 秒。命中区由 renderBubble 末尾的 syncInputBusy() 重报。
PetSprite.prototype.toggleBalanceDetail = function toggleBalanceDetail() {
  if (!this.balanceClickable()) return;
  this.balanceViewIndex = (this.balanceViewIndex + 1) % this.balancePageCount();
  this.bubble.classList.add('is-fading');
  if (this.balanceFadeTimer !== null) window.clearTimeout(this.balanceFadeTimer);
  this.balanceFadeTimer = window.setTimeout(() => {
    this.balanceFadeTimer = null;
    this.bubble.classList.remove('is-fading');
    this.renderBubble(); // 重绘内容 + 重报控件矩形（展开态/换页宽度变了，矩形也得跟着变）
  }, BALANCE_FADE_MS);
  this.scheduleTimedBubble('bubbleTimer', 'bubbleExpiresAt', 'bubbleOn');
};

// 环境气泡（查询天气）：宿主写完 sections.env 后由 applyEnvLeaf 调到这里。
// 睡着不弹（睡姿优先）；占用锁不挡——用户主动点的一次性查询，与手动余额同口径。
// 计时器用自己的 envTimer：与余额共用 bubbleTimer 会互相提前收起。
PetSprite.prototype.showEnvNow = function showEnvNow(state) {
  if (!state || state.petId !== this.pet.id) return;
  if (this.sleeping) return;
  this.envState = state;
  this.envOn = true;
  this.renderBubble();
  this.scheduleTimedBubble('envTimer', 'envExpiresAt', 'envOn');
};

// 轮询组装：容器统一拉取与触发，与浏览器端同一套路径。

// 余额不可用 → 文字说明气泡（周期轮询与手动 /balance 共用这一条路径，判定在 shared）：
// explicit（手动触发）一律弹；自动轮询只在原因（含服务商）变化时弹一次，避免反复刷同一句话。
// petId 给了就只弹给那只（右键菜单点的那只），缺省照旧全员。
function applyBalanceNotice(state, explicit, petId) {
  const notice = S.decideBalanceNotice(state, balanceNoticeKey, explicit);
  balanceNoticeKey = notice.key;
  if (notice.show) {
    for (const s of sprites) {
      if (petId !== undefined && petId !== s.pet.id) continue;
      s.showBalanceNotice(state, explicit);
    }
  }
  // 未登记服务商是配置事实（已由气泡说明），不再刷 console；其余原因照旧显式报错，绝不伪造余额
  if (state.reason !== 'unsupported') {
    console.error('[dsh-pet] 余额查询失败 reason=' + state.reason + (state.message ? ' ' + state.message : ''));
  }
}

// 统一轮询（GET /state，长轮询）：与浏览器同一份数据来源与渲染入口。
// 每个叶子 = { counter, data }：首拉只记基线（不渲染），之后 counter 变了才渲染。
let stateBaseline = null;
/** 我手里这份 S 的版本号（undefined = 首拉，不带参数 → 立刻拿全量） */
let stateSince;
/** 宿主支持长轮询吗？响应带 counter = 支持；不带 = 老宿主（会立刻返回全量，必须退避） */
let stateLongPoll = true;

/** 余额叶子 → 展示（成功播档位动画 + 气泡；不可用按 shared 判定弹文字说明）。
 *  叶子带 petId 时只给那只宠物（右键菜单点的那只），不带则所有开了余额的照常显示。 */
function applyBalanceLeaf(leaf) {
  const hit = S.readBalance(leaf);
  if (!hit) return;
  balance = hit.state;
  window.__dshPetDebug.lastBalanceOk = hit.state && hit.state.ok === true;
  if (hit.state.ok) {
    balanceTick++;
    // 睡着一律不播：档位动画与气泡都不更新，手动请求也不例外（睡姿优先）
    for (const s of sprites) {
      if (s.sleeping) continue;
      if (hit.petId !== undefined && hit.petId !== s.pet.id) continue;
      s.onBalanceTick(hit.state, balanceTick, hit.manual);
    }
  } else {
    // 不可用：manual（用户主动要的）一律弹，周期刷新只在原因变化时弹一次
    applyBalanceNotice(hit.state, hit.manual, hit.petId);
  }
}

/** 环境叶子 → 对应宠物弹环境气泡。`petId` 是叶子写的「谁弹」，本窗口只装一只，按 id 命中。
 *  睡着不弹（不打断睡姿）；占用锁不挡——它是用户点「查询天气」发起的一次性查询。 */
function applyEnvLeaf(leaf) {
  const state = S.readEnv(leaf);
  if (!state) return;
  for (const s of sprites) s.showEnvNow(state);
}

/** 说话叶子 → 对应宠物播说话动画 + 气泡。`kind: 'clear'` = 收起气泡，其余 = 弹一个气泡。 */
function applySayLeaf(petId, leaf) {
  const said = S.readSay(leaf);
  if (!said || said.targetSurface === 'web') return;
  for (const s of sprites) {
    if (s.pet.id !== petId) continue;
    if (said.kind === 'clear') {
      s.clearWhisper();
      continue;
    }
    s.showWhisper(said.text, said.image, said.url, said.duration, said.anim);
    // 两端各判各的：叶子点名 desktop 才念，没点名或点了网页端就只弹气泡。
    // 必须留在按 petId 过滤的循环里：每个窗口都收到全部叶子（全局计数器唤醒所有窗口），
    // 放到循环外会让没装这只宠物的窗口跟着一起念，N 只桌面宠物就是 N 份语音。
    const mutedByHidden = window.__dshPetFullscreenHidden === true && s.pet.muteVoiceWhenHidden !== false;
    if (!mutedByHidden) S.playSayVoice(said, CONFIG.stageMode ? s.pet.id : undefined);
  }
}

/** 独立模式 DSH 桥接通知 → 经主进程按 revision 去重后弹出单次系统通知。 */
function applyNotifyLeaf(leaf) {
  const data = leaf && leaf.data;
  if (
    !data ||
    data.type !== 'standalone' ||
    data.source !== 'dsh' ||
    !config ||
    config.notificationsEnabled === false ||
    typeof data.title !== 'string' ||
    typeof data.body !== 'string'
  ) {
    return;
  }
  const notifyWhenFocused = config.notifyWhenFocused === true;
  if (!notifyWhenFocused && (data.sourceForeground === true || (document.hasFocus() && !document.hidden))) {
    return;
  }
  if (typeof window.petBridge?.showDshNotification === 'function') {
    window.petBridge.showDshNotification(leaf.counter, data, notifyWhenFocused);
  }
}

/** 点播动画叶子 → 对应宠物播该动画。
 *  name 复用右键菜单同一个处理函数（镜像修正、移动类走真实位移），url 是第三方完整地址、
 *  只换源播一次。facing 必须在换源之前赋给 sprite——switchTo 在 onReady 里按它贴 scaleX(-1)。
 *  没给 facing 就保持宠物当前朝向；给了则跳过「文字类动画点播前强制朝左」的修正。 */
function applyAnimLeaf(petId, leaf) {
  const hit = S.readAnim(leaf);
  if (!hit || hit.targetSurface === 'web') return;
  for (const s of sprites) {
    if (s.pet.id !== petId) continue;
    const explicitFacing = hit.facing !== undefined;
    if (explicitFacing) s.facing = hit.facing; // 必须在换源前：switchTo 里按它贴 scaleX(-1)
    if (hit.url !== undefined) s.playUrlOnce(hit.url, hit.playbackId);
    else if (hit.name !== undefined)
      s.onMenuAction({ label: hit.name, anim: hit.name, playbackId: hit.playbackId }, explicitFacing, true);
  }
}

/** 位置指令叶子 → 对应宠物挪过去；复用 sprite.moveToCenter，只分发、不重写运动学。 */
function applyPositionLeaf(petId, leaf) {
  const hit = S.readPosition(leaf);
  if (!hit || hit.targetSurface === 'web') return;
  for (const s of sprites) {
    if (s.pet.id === petId) s.moveToCenter(hit.x, hit.y, hit.mode, hit.duration);
  }
}

/** 抛掷指令叶子 → 按角度/力度飞出去；初速换算在 shared，下游全是既有抛掷物理。 */
function applyThrowLeaf(petId, leaf) {
  const hit = S.readThrow(leaf);
  if (!hit) return;
  for (const s of sprites) {
    if (s.pet.id === petId) s.throwWith(hit.angle, hit.power);
  }
}

/** 占用锁叶子 → 对应宠物冻结/解冻。它不是指令而是状态：sprite 自己按 expiresAt 定时解除，
 *  因为宿主侧过期是懒判的、不会推「锁没了」。 */
function applyLockLeaf(petId, leaf) {
  const hit = S.readLock(leaf);
  if (!hit || hit.targetSurface === 'web') return;
  for (const s of sprites) {
    if (s.pet.id === petId) s.setLock(hit);
  }
}

/** 睡觉叶子 → 对应宠物进睡/醒来。它同样是状态而不是指令：三段名由宿主挑定，sprite 只照播并
 *  自己推进「开始（一次）→ 循环（无限）→ 起来（一次）」——视频播完只有渲染端知道。 */
function applySleepLeaf(petId, leaf) {
  const data = leaf && leaf.data;
  if (!data || typeof data !== 'object' || data.targetSurface === 'web') return;
  let state;
  if (data.sleeping === false) {
    state = { sleeping: false };
  } else if (data.sleeping === true) {
    // sleeping: true 却缺任何一段名 = 形状非法：宁可不睡（保持现状），也不播一段不存在的动画
    for (const key of ['start', 'loop', 'end']) {
      if (typeof data[key] !== 'string' || data[key] === '') return;
    }
    state = { sleeping: true, start: data.start, loop: data.loop, end: data.end, restored: data.restored === true };
  } else {
    return; // 不认识的取值（老宿主 / 脏数据）：跳过这一拍
  }
  for (const s of sprites) {
    if (s.pet.id === petId) s.setSleep(state);
  }
}

let latestMenuItems = [];
window.__dshPetLatestMenuItems = () => latestMenuItems;

/** 第三方菜单快照叶子 → 灌进各宠物（右键菜单据此拼「更多」）。它是当前状态、不是事件，
 *  注册与覆盖时写一次，所有窗口共用同一份快照。 */
function applyMenuLeaf(leaf) {
  const items = S.readMenuItems(leaf ? leaf.data : null, 'desktop');
  latestMenuItems = items;
  for (const s of sprites) s.menuItems = items;
}

/** 聚集中心持久状态 → 各宠物；中心失效后用 generationAt 做确定性重选。 */
function applyGroupingLeaf(leaf) {
  const runtime = S.readGroupingCenterRuntime(leaf ? leaf.data : null);
  if (!runtime) return;
  if (config) config.groupingRuntime = runtime;
  for (const pet of stageAllDesktopPets.values()) pet.groupingRuntime = runtime;
  for (const s of sprites) s.pet.groupingRuntime = runtime;
}

/** 应用一份 /state 快照（主进程 IPC 推送与 HTTP 回退轮询共用同一条消费路径）。 */
function applyStateSnapshot(s) {
  if (!s || typeof s !== 'object') return false;
  // 响应带 counter = 宿主支持长轮询；不带 = 老宿主（不认识 since/timeout，会立刻返回全量），
  // 这时必须退回固定间隔轮询，否则这个循环就是忙等。
  stateLongPoll = typeof s.counter === 'number';
  if (stateLongPoll) {
    if (stateSince !== undefined && s.counter < stateSince) return true;
    if (stateBaseline !== null && s.counter === stateSince) return true;
    stateSince = s.counter;
  }
  if (stateBaseline === null) {
    stateBaseline = S.flattenCounters(s); // 首拉：只记基线，不渲染（避免启动/重载时重放旧气泡）
    // 第三方菜单项是状态而不是事件：首拉就要装上，否则 helper 重启后要等下次注册才出现
    applyMenuLeaf(s.sections ? s.sections.menu : null);
    applyGroupingLeaf(s.sections ? s.sections.grouping : null);
    // 睡觉同样是状态：helper 重启 / 重载配置后宿主仍记着它在睡，这里必须补一次；
    // 否则渲染端显示醒着，而宿主因「已在睡」不回写叶子，只能等宿主重启才恢复。
    for (const [petId, entry] of Object.entries((s && s.pets) || {})) {
      if (entry && entry.sleep && entry.sleep.data !== null) applySleepLeaf(petId, entry.sleep);
    }
    // 睡眠态对齐后立即同步本窗合格工作状态宠物，并接管已在进行中的外部工作状态。
    window.__dshPetWorkStatus.syncEligibility();
    if (s.sections && s.sections.workStatus && s.sections.workStatus.data !== null) {
      window.__dshPetWorkStatus.applyLeaf(s.sections.workStatus, { initial: true });
    }
    return true;
  }
  for (const change of S.takeChanged(s, stateBaseline)) {
    if (change.leaf.data === null) {
      if (change.path === 'sections.workStatus') window.__dshPetWorkStatus.reset?.();
      continue;
    }
    if (change.path === 'sections.balance') applyBalanceLeaf(change.leaf);
    else if (change.path === 'sections.env') applyEnvLeaf(change.leaf);
    else if (change.path === 'sections.workStatus') window.__dshPetWorkStatus.applyLeaf(change.leaf);
    else if (change.path === 'sections.notify') applyNotifyLeaf(change.leaf);
    else if (change.path === 'sections.menu') applyMenuLeaf(change.leaf);
    else if (change.path === 'sections.grouping') applyGroupingLeaf(change.leaf);
    else if (change.path.startsWith('pets.') && change.path.endsWith('.say')) {
      // 宠物 id 允许含点号：按前缀/后缀切片，绝不 split('.')
      applySayLeaf(change.path.slice('pets.'.length, -'.say'.length), change.leaf);
    } else if (change.path.startsWith('pets.') && change.path.endsWith('.anim')) {
      // 点播动画：同样按前缀/后缀切片（counter 每次写入都递增，连点两次也会分发两次）
      applyAnimLeaf(change.path.slice('pets.'.length, -'.anim'.length), change.leaf);
    } else if (change.path.startsWith('pets.') && change.path.endsWith('.position')) {
      // 位置指令：同样按前缀/后缀切片，绝不 split('.')
      applyPositionLeaf(change.path.slice('pets.'.length, -'.position'.length), change.leaf);
    } else if (change.path.startsWith('pets.') && change.path.endsWith('.throw')) {
      // 抛掷指令：同上
      applyThrowLeaf(change.path.slice('pets.'.length, -'.throw'.length), change.leaf);
    } else if (change.path.startsWith('pets.') && change.path.endsWith('.lock')) {
      // 占用锁：同上切片，绝不 split('.')。它是状态而不是指令（见 applyLockLeaf）
      applyLockLeaf(change.path.slice('pets.'.length, -'.lock'.length), change.leaf);
    } else if (change.path.startsWith('pets.') && change.path.endsWith('.sleep')) {
      // 睡觉：同上切片。它是状态而不是指令（见 applySleepLeaf）
      applySleepLeaf(change.path.slice('pets.'.length, -'.sleep'.length), change.leaf);
    }
  }
  return true;
}

/** 跑一拍 /state。返回 true = 按长轮询命中（宿主支持长轮询，可以立刻再请求）。 */
async function pollStateOnce() {
  try {
    const s = await S.fetchState(
      STATE_URL,
      stateLongPoll && stateSince !== undefined ? { since: stateSince, timeoutMs: STATE_WAIT_MS } : undefined,
    );
    return applyStateSnapshot(s);
  } catch {
    /* 轻量轮询失败静默：下一拍再试 */
    return false;
  }
}

function resetStateSync() {
  stateBaseline = null;
  stateSince = undefined;
  window.__dshPetWorkStatus?.reset?.();
}
window.__dshPetResetStateSync = resetStateSync;

function isPageHidden() {
  return (
    document.visibilityState === 'hidden' ||
    window.__dshPetWindowHidden === true ||
    window.__dshPetFullscreenHidden === true
  );
}
window.__dshPetIsPageHidden = isPageHidden;

function syncSpritePageVisibility() {
  const hidden = isPageHidden();
  for (const s of sprites) s.setPageHidden(hidden);
}
window.__dshPetSyncPageVisibility = syncSpritePageVisibility;

function startLoops() {
  if (loopsStarted) return;
  loopsStarted = true;

  // 语音状态一变就重绘气泡：转圈 → 喇叭（或退回无角标）要立刻反映出来，
  // 不能等到下一条消息把气泡重画。桌面端没有 react，只能靠订阅手动重绘。
  S.subscribeVoiceState(() => {
    for (const s of sprites) s.renderBubble();
  });

  // 语音每句的开始/结束推进气泡的收起计划：合成慢时气泡挂住，播完再收。
  // 按文本认句：本窗口只装一只宠物，但同一份状态是模块单例，认句才不会算到别人头上。
  S.subscribeVoiceUtterance((event) => {
    // 状态机只认 hold/release，语音给的是 start/end：翻译与网页端共用同一份，别再各写一遍。
    const hold = S.utteranceToHold(event);
    for (const s of sprites) {
      if (event.petId && s.pet.id !== event.petId) continue;
      if (s.whisperText === event.text) s.applyWhisperHold(hold);
    }
  });

  // 只有整页不可见才进入无头模式；部分遮挡仍由显示层级裁切并保持正常动画。
  document.addEventListener('visibilitychange', syncSpritePageVisibility);
  syncSpritePageVisibility();
  window.__dshPetWorkStatus.syncEligibility();

  // 优先走主进程单一 /state 长轮询广播，避免多只桌面宠物窗口争抢 Chromium 同源 6 连接池；
  // 缺少新桥接方法（旧 preload / 独立预览环境）时自动回退到渲染端长轮询。
  if (
    typeof window.petBridge?.onStateSnapshot === 'function' &&
    typeof window.petBridge?.getStateSnapshot === 'function'
  ) {
    window.petBridge.onStateSnapshot((snapshot) => {
      applyStateSnapshot(snapshot);
    });
    void window.petBridge
      .getStateSnapshot()
      .then((snapshot) => {
        if (snapshot) applyStateSnapshot(snapshot);
      })
      .catch(() => {});
    return;
  }

  // 统一轮询是自调度的长轮询（请求 → 处理 → 立刻再请求）：宿主在版本没变时挂起，空闲时
  // 1 请求/秒，叶子一变立刻收到。本窗口只装一只宠物，所以每个窗口各跑一份；全局计数器意味着
  // 任意写入会唤醒所有窗口（有意为之）。
  const stateLoop = async () => {
    const hit = await pollStateOnce();
    setTimeout(() => void stateLoop(), hit && stateLongPoll ? 0 : 1000);
  };
  void stateLoop();
}
