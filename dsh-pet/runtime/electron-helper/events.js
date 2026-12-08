/**
 * 桌面 Helper 通用事件状态分发：轮询 /state 并把更新后的叶子应用到宠物。
 * 宠物事件气泡表现由 sprite/event-bubbles.js 提供；工作状态由 work-status.js 提供。
 * startLoops 是全部轮询的唯一入口，boot 成功后调用。
 * @module dsh-pet/runtime/electron-helper/events
 */
'use strict';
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
