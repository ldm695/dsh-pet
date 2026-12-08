/**
 * 构建期初始化：运动与面板初值、DOM 骨架。
 *
 * 只由 constructor 调用一次；运行期的行为在 sprite-playback / sprite-motion / sprite-input。
 * PetSprite 由 sprite.js 定义，本文件只往原型上挂方法，必须在其后加载。
 * @module dsh-pet/runtime/electron-helper/sprite-init
 */
'use strict';

Object.assign(PetSprite.prototype, {
  /** 拖拽 / 抛掷 / 移动 / 挤压的帧句柄与状态；stop 之前这些只有一份。 */
  initMotion() {
    // 交互/移动
    this.dragState = { active: false, dragging: false, sx: 0, sy: 0, petX: 0, petY: 0 };
    this.justDragged = false;
    // 上一次按下的时刻（0 = 还没记过）：弹弓的判定依据是两次按下之间隔了多久，与松手时间无关。
    this.lastPressAt = 0;
    this._interactive = null; // 已上报的可交互状态（setInteractive 去重用）
    this._inputBusy = null; // 已上报的"正在用输入"状态（syncInputBusy 去重用）
    // 拖拽抛掷物理（纯计算在 shared）：弹簧跟随包围盒左上角，松手按指针轨迹估速 → 抛掷
    this.dragTrail = []; // 指针轨迹采样（screenX/Y + performance.now()，初速估算用）
    this.dragTarget = null;
    this.dragVel = { vx: 0, vy: 0 };
    this.dragFollow = null; // 弹簧跟随 rAF handle
    this.dragFollowToken = 0;
    this.throwRef = null; // 抛掷 rAF handle
    this.throwToken = 0;
    // 位置指令的跟随 rAF（spring 与 line 共用）：与拖拽跟手分开——这条有终点，收敛或到点必须自己收掉。
    this.posFollow = null;
    this.posFollowToken = 0;
    this.space = null; // 抛掷空间（逐屏 AABB）缓存；显示器变化时由 relayout() 置空重建
    // Q 弹挤压（点击回应 / 抛掷落地）：rAF + 待压标记（等新动画成为前台再压，压新首帧）
    this.squashRef = null;
    this.squashToken = 0;
    this.pendingSquash = false;
    this._interactive = null; // 当前可交互状态（null=未定；只在变化时发 IPC，避免逐帧刷屏）
    this.moveRef = null;
    this.moveToken = 0;
    this.pendingMove = null;
    this.activeMoveState = null;
    this.moveOutroState = null;
    this.animationDurations = new Map();
    this.displayCorrectionPending = false;
    this.displayCorrectionAfterMove = false;
    this.displayContainmentCheckPending = false;
    this.displayReturnReason = null;
    this.displayReturnWakePending = false;
    this.moveTargets = [];
    this.groupCenterOverride = null;
    this.groupingGatherUnsubscribe = window.petBridge?.onGroupingGather?.((payload) => this.gatherToPoint(payload));
    this.needsRelocation = false;
    this.needsMoveImmediately = false;
    this.moveTargetId = null;
    this.pageVisibilityHidden = false;
    this.headlessHidden = false;
    this.headlessDebounceTimer = null;
    this.headlessSampleTimer = null;
    this.headlessMoveTimer = null;
    this.headlessRoute = null;
    this.moveTargetsUnsubscribe = window.petBridge?.onMoveTargets?.((targets) => this.onMoveTargets(targets));
    this.groupCenterOverrideUnsubscribe = window.petBridge?.onGroupCenterOverride?.((payload) => {
      const point = payload?.point;
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        this.groupCenterOverride = null;
        return;
      }
      this.groupCenterOverride = {
        x: point.x,
        y: point.y,
        expiresAt: Number(payload.expiresAt) || 0,
      };
    });
    window.petBridge?.requestMoveTargets?.();
    const pose = this.pet.runtimeMemory?.pose;
    this.customPos =
      pose && Number.isFinite(pose.x) && Number.isFinite(pose.y)
        ? { rx: Math.max(0, Math.min(1, pose.x)), ry: Math.max(0, Math.min(1, pose.y)) }
        : null; // 拖拽后的会话内位置（{rx, ry} 比例）；无有效记忆时回配置角落
    this.topologyAnchor = null; // 断屏被迫迁出前的原屏世界坐标锚点；用户主动移位后清除
  },

  /** 菜单、气泡、提示、余额、碎碎念、工作状态、占用锁与对话弹窗的开关状态。 */
  initPanels() {
    // 第三方菜单项（/state 的 sections.menu 快照）：只在右键那一刻拼进菜单，不参与渲染。
    // 舞台模式下跨屏新建精灵直接继承本窗最新快照，避免跨屏后「更多」菜单项永久消失。
    this.menuItems = typeof window.__dshPetLatestMenuItems === 'function' ? window.__dshPetLatestMenuItems() : [];
    // 右键菜单（统一自绘组件，两端共用同一份：树+渲染均来自 shared-core）
    this.menuOpen = false; // 菜单开启期间强制整窗可交互（悬停菜单不触发穿透翻转）
    this.menuOpening = false; // 独立 AI 就绪状态异步查询期间阻止重复弹出菜单
    this.menuClose = null; // 当前菜单的 close()（打开时挂载，关闭后置空）
    // 余额气泡
    this.bubbleOn = false;
    this.bubbleTimer = null;
    // 悬浮提示（替代原生 title）：显隐 + 最近一次光标位置（视口坐标，见 renderTip）
    this.tipOn = false;
    this.tipCursor = null;
    this.balanceView = null;
    this.balanceWrap = false; // true = 当前余额气泡是不可用的「文字说明」（多行，需换行变体）
    this.balanceState = null; // 最近一次余额读数（展开态按页现算窗口明细与用量；balanceView 只是收起态的行）
    this.balanceViewIndex = 0; // 当前页：点一下切下一页（windows 是收起 / 窗口明细 / 用量，有用量才有第三页；custom 是 views.length 页）
    this.balanceFadeTimer = null; // 展开/收起的淡出等待（250ms 后才换内容，避免硬切）
    // 环境气泡（查询天气）：读数、显隐与自己的计时器（与余额共用 bubbleTimer 会互相清掉）
    this.envState = null;
    this.envOn = false;
    this.envTimer = null;
    this.prevTick = 0;
    // 说话（碎碎念/命令气泡/对话回复）：文本与配图由容器统一轮询 /state 后经 showWhisper 送进来。
    this.whisperOn = false;
    this.whisperTimer = null;
    this.whisperView = null;
    this.whisperText = '';
    // 收起计划：合成期间挂起计时，播完再留尾巴（状态机在 shared/bubble-hold，与浏览器端同一份）
    this.whisperHold = S.BUBBLE_HOLD_IDLE;
    // 配图名称（配置 memes 的键；whisperImageEnabled 开启时由 host 随机抽定，随文本一起来）
    this.whisperImage = '';
    // 配图地址（与 whisperImage 二选一）：两种形态由字段名区分，不靠嗅探。
    this.whisperUrl = '';
    // 工作状态联动：由 /state 状态变化驱动本宠物按档位播动画与气泡，未启用时完全免疫。
    // 气泡单槽优先级：终态任务 > whisper > balance > 非终态任务（见 renderBubble）。
    this.workOn = false;
    this.workTimer = null;
    this.workAnimDeferTimer = null;
    this.lastWorkAnimAt = 0;
    this._moveTargetWorking = false;
    this.workText = null;
    this.workState = null; // 最近一次工作状态（互动/事件动画播完恢复档位循环用）
    this.workSessionId = null; // 当前展示条目所属会话：有值才让工作气泡可点（点了跳过去）
    this.bubbleSlot = 'none'; // 当前显示的气泡槽位（renderBubble 写）：点击处理据此分清翻页与跳会话
    this.prevWorkState = null; // 上一档状态（气泡只在状态变化时点亮/收起）
    this.prevWorkTick = 0;
    // 占用锁：frozen = 此刻正被第三方占用；lockTimer 按叶子里的 expiresAt 自己到点解除
    // （宿主侧过期是懒判的，不会推「锁没了」）。
    this.frozen = false;
    this.lockTimer = null;
    this.lockExpiresAt = 0;
    this.workExpiresAt = 0;
    this.bubbleExpiresAt = 0;
    this.envExpiresAt = 0;
    // 睡觉：sleeping = 此刻处于睡觉态（含「起来」那段过渡），sleepSet = 宿主挑定的三段名，
    // sleepPhase = 当前段（start / loop / end）。阶段由 handleEnded 推进——视频播完只有渲染端知道。
    this.sleeping = false;
    this.sleepSet = null;
    this.sleepPhase = null;
    // 对话弹窗：当前挂载句柄（close / startHear / stopHear）+ 开启标记。chatOpen 是穿透守卫——
    // 弹窗是窗口内 DOM，期间整窗保持可交互，否则光标移到输入框就会被 onMouseMove 翻回穿透、点击全被透传。
    this.chatMount = null;
    this.chatOpen = false;
    // 快捷键「按住 M 说话」：按下开录、松手收尾。状态机在 shared（自动重复与失焦都要拦），
    // 本实例只负责把两个键盘事件原样送进去，动作落到 menu 的 startHearChat / stopHearChat。
    // 闸门两条：鼠标在宠物身上，或光标还在宠物自己的弹窗里——弹窗一开焦点就在输入框，
    // 那时恰恰是最想按住说话的时候（判定不看焦点，开录时由 chat/dom 把输入框 blur 掉）。
    this.hearHold = S.createHearHold({
      isArmed: () =>
        Boolean(this.hoverBody) || Boolean(this.chatMount && this.chatMount.el.contains(document.activeElement)),
      onPress: () => this.startHearChat(),
      onRelease: () => this.stopHearChat(),
    });
    // 待办面板：与对话弹窗同一套穿透守卫（面板同样是窗口内 DOM，而且比对话窗更大）。
    // todoPanel 是面板句柄（占气泡槽，节点塞在 this.bubble 里），todoOpen 是穿透守卫标记。
    this.todoPanel = null;
    this.todoOpen = false;
  },

  /** 建 DOM 并把首帧位置落到窗口；布局数值全部来自上面算好的 geometry。 */
  buildDom() {
    // DOM：sprite 摆在窗口内 (winOffset.x, winOffset.y)；宠物"位置"= sprite 位置，窗口随余量外扩。
    // 初值等于余量，窗口被系统钳回工作区后由 fitWindow 逐帧改成更大的偏移。
    this.el = document.createElement('div');
    this.el.className = 'pet-sprite';
    if (CONFIG.stageMode) {
      this.el.style.left = '0px';
      this.el.style.top = '0px';
      this.el.style.willChange = 'transform';
      this.el.style.contain = 'layout style';
      this.el.style.zIndex = String(++stageTopZ);
    } else {
      this.el.style.left = this.winOffset.x + 'px';
      this.el.style.top = this.winOffset.y + 'px';
    }
    this.el.style.setProperty('--pet-size', this.size + 'px');
    // 字号（配置 font）：按本宠物尺寸算好最终 px 注入，气泡与提示的 CSS 读这两个变量
    const fontPx = S.resolveFontPx(this.font, this.size);
    this.el.style.setProperty('--dsh-pet-font-bubble', fontPx.bubble + 'px');
    this.el.style.setProperty('--dsh-pet-font-tip', fontPx.tip + 'px');
    const stage = document.createElement('div');
    stage.className = 'pet-stage';
    // 位移恒定：拖拽中也不取消，否则视频会相对光标上跳、抓取点全程偏移 bottomPad。
    stage.style.transform = 'translateY(' + this.bottomPad + 'px)';
    this.videoA = document.createElement('video');
    this.videoA.className = 'pet-video is-front';
    this.videoB = document.createElement('video');
    this.videoB.className = 'pet-video';
    for (const v of [this.videoA, this.videoB]) {
      v.muted = true;
      v.playsInline = true;
      v.autoplay = true;
    }
    this.hit = document.createElement('div');
    this.hit.className = 'pet-hit';
    this.hit.style.left = (S.HIT_BOX.x0 / 640) * 100 + '%';
    this.hit.style.top = (S.HIT_BOX.y0 / 360) * 100 + '%';
    this.hit.style.width = ((S.HIT_BOX.x1 - S.HIT_BOX.x0) / 640) * 100 + '%';
    this.hit.style.height = ((S.HIT_BOX.y1 - S.HIT_BOX.y0) / 360) * 100 + '%';
    // 命中层挂 aria-label：原生 title 已换成自绘浮层，但无障碍名称不能跟着丢
    this.hit.setAttribute('aria-label', this.pet.name);
    this.bubble = document.createElement('div');
    this.bubble.className = 'pet-bubble';
    // 气泡点击按当前槽位分流：说话气泡戳破、工作气泡跳会话、余额气泡切页。都就地吞掉事件，别落到下面的本体命中层。
    this.bubble.addEventListener('click', (e) => {
      if (this.whisperClickable()) {
        e.stopPropagation();
        e.preventDefault();
        this.popWhisper();
        return;
      }
      if (this.workClickable()) {
        e.stopPropagation();
        e.preventDefault();
        this.openWorkSession();
        return;
      }
      if (!this.balanceClickable()) return;
      e.stopPropagation();
      e.preventDefault();
      this.toggleBalanceDetail();
    });
    // 悬浮提示：this.el 内的绝对定位浮层，位置与翻边由 renderTip 决定，样式走 shared 的 TOOLTIP_CSS。
    this.tip = document.createElement('div');
    this.tip.className = S.TOOLTIP_CLASS;
    this.tip.setAttribute('aria-hidden', 'true');
    if (CONFIG.stageMode) {
      this.tip.style.setProperty('--pet-size', this.size + 'px');
      this.tip.style.setProperty('--dsh-pet-font-tip', fontPx.tip + 'px');
      // 舞台模式下标签挂在 #root 与 .pet-sprite 同级，必须高于递增的 stageTopZ，同时低于菜单(2147483000)/对话窗(2147483001)。
      this.tip.style.zIndex = '2147482000';
    }

    stage.appendChild(this.videoA);
    stage.appendChild(this.videoB);
    stage.appendChild(this.hit);
    this.el.appendChild(this.bubble);
    if (!CONFIG.stageMode) this.el.appendChild(this.tip);
    this.el.appendChild(stage);
    rootEl.appendChild(this.el);
    if (CONFIG.stageMode) rootEl.appendChild(this.tip);
    if (!this._skipInitialPosition) this.position();
  },
});
