/**
 * dsh-pet 桌面 Helper 的宠物本体（PetSprite 类）：播放、拖拽抛掷、跨窗碰撞、点击穿透、
 * 右键菜单、聊天弹窗与气泡渲染。
 * 事件联动（余额/碎碎念/广播/工作状态）不在此文件，见 events.js；纯逻辑与常量来自 shared-core.js。
 * 依赖 constants.js 的全局，须后加载。始终成立：所有位移都经 sendBounds 落到窗口，跨进程交换一律
 * 在 toScreen/toLocal 收口。
 * @module dsh-pet/runtime/electron-helper/sprite
 */
'use strict';

// 单只宠物：行为与浏览器 PetCard 一致，纯逻辑来自 src/shared
class PetSprite {
  constructor(pet, options = {}) {
    this.pet = pet; // 这只宠物的配置段（拍平后的成品实例，条目级字段已吹入）
    this._skipInitialPosition = options.skipInitialPosition === true;
    // 页面级缩放（主进程对窗口 setZoomFactor）统一放大整窗：pet.size 即 CSS 像素基准，
    // 不再手工乘 CONFIG.scale；跨进程交换由 constants.js 的 toScreen/toLocal 收口。
    this.size = pet.size;
    this.height = (this.size * 9) / 16;
    this.halfW = this.size / 2;
    this.halfH = this.height / 2;
    this.bottomPad = (this.size * (9 / 16) * (S.CANVAS_H - S.FEET_Y)) / S.CANVAS_H;
    // 窗口高 = 舞台高 + 脚底垫高（stage 被 translateY(bottomPad) 下移的余量，防底部被窗口裁剪）
    this.winH = this.height + this.bottomPad;
    // 可交互区域 = 身体命中区（像素，窗口坐标）。浏览器只有 .dsh-pet-hit 可交互，桌面严格对齐：
    // 命中区外（含透明像素）一律穿透到下层应用。HIT_BOX 是 640×360 舞台坐标：x 按窗口宽缩放，
    // y 除舞台高外还要加 bottomPad（舞台被下移）。
    this.hitRect = {
      x: (S.HIT_BOX.x0 / 640) * this.size,
      y: this.bottomPad + (S.HIT_BOX.y0 / 360) * this.height,
      w: ((S.HIT_BOX.x1 - S.HIT_BOX.x0) / 640) * this.size,
      h: ((S.HIT_BOX.y1 - S.HIT_BOX.y0) / 360) * this.height,
    };
    window.__dshPetDebug.hitRect = this.hitRect;
    // 左右透明边余量（视频盒内宠物身体居中）：让边界按身体贴边——宠物能走到屏幕边缘，但身体永不越界。
    this.sideAllow = (S.HIT_BOX.x0 / 640) * this.size;
    window.__dshPetDebug.sideAllow = this.sideAllow;
    const fontConf = pet.font || config.font || S.DEFAULT_FONT;
    this.margin = this.initialWindowMargin(fontConf);
    // 本体在窗口内的偏移：不钳制时等于上面的余量，窗口被系统钳回工作区时变大（见 fitWindow）。
    // 所有「窗口原点 = 本体位置 − 偏移」的推导都必须用它，不能再直接减 margin。
    this.winOffset = { x: this.margin.l, y: this.margin.t };
    window.__dshPetDebug.winOffset = { x: this.margin.l, y: this.margin.t };
    // 宠物包围盒左上角在【工作区】坐标系里的位置（本窗口的位置 = 宠物的位置）
    this.pos = { x: 0, y: 0 };

    // 配置派生字段：拍平的实例优先，其次全局，最后内置默认。
    // 拖拽抛掷物理参数
    this.physics = pet.physics || config.physics || S.DEFAULT_PHYSICS;
    // 字体：字号按本宠物尺寸算；字体族由 renderer.js 注入 documentElement（fontConf 见上，上边距用的是同一份）
    this.font = fontConf;
    // 抛掷锁定在当前屏幕：true = 只在松手时所在那块屏内弹（屏缝当墙），false = 照常跨屏飞行
    this.confineToScreen = pet.confineToScreen === true || config.confineToScreen === true;
    // 素材根按 assetRoot（文件宠物 = 配置文件前缀，多实例共享同一素材目录）或宠物 id 回落
    this.assetRoot = pet.assetRoot || pet.id;
    this.assetBase = S.animationAssetBaseUrl(BASE, this.assetRoot, pet.id);

    this.initPlayback(pet);
    this.initPose(pet);
    this.initMotion();
    this.initPanels();
    this.buildDom();
    this.bindEvents();
  }

  dispose() {
    this.disposed = true;
    this.gen = (this.gen || 0) + 1;
    this.pending = null;
    this.moveTargetsUnsubscribe?.();
    this.groupCenterOverrideUnsubscribe?.();
    this.groupingGatherUnsubscribe?.();
    this.flightStatesUnsubscribe?.();
    this.petHitUnsubscribe?.();
    this.ac.abort();
    this.inputRegionMutation?.disconnect?.();
    this.inputRegionResize?.disconnect?.();
    this.inputRegionElements?.clear?.();
    if (this.backVideoReleaseTimer != null) {
      clearTimeout(this.backVideoReleaseTimer);
      this.backVideoReleaseTimer = null;
    }
    this.clearPlaybackRecovery?.();
    if (this.poseTimer !== null) {
      clearTimeout(this.poseTimer);
      this.poseTimer = null;
    }
    if (this.lockTimer !== null) {
      clearTimeout(this.lockTimer);
      this.lockTimer = null;
    }
    if (this.bubbleTimer !== null) window.clearTimeout(this.bubbleTimer);
    if (this.whisperTimer !== null) window.clearTimeout(this.whisperTimer);
    if (this.workTimer !== null) window.clearTimeout(this.workTimer);
    if (this.workAnimDeferTimer !== null) window.clearTimeout(this.workAnimDeferTimer);
    if (this.chatMount) {
      this.chatMount.close();
      this.chatMount = null;
    }
    this.closeMenu();
    this.stopThrow();
    this.stopDragFollow();
    this.stopSquash();
    this.stopHeadlessHidden?.();
    this.stopMove();
    this.clearAdoptGhost?.();
    this.cancelVisibilityTransition?.();
    for (const v of [this.videoA, this.videoB]) {
      if (!v) continue;
      v.onended = null;
      v.onerror = null;
      v.pause?.();
      v.removeAttribute?.('src');
      v.load?.();
    }
    if (this._dragGhostActive) this.clearCrossDisplayGhostOnDispose?.();
    this.tip?.remove?.();
    this.el?.remove?.();
  }

  sendBounds(px, py, options = null) {
    if (this.disposed) return;
    this.pos = { x: Math.round(px), y: Math.round(py) };
    // 窗口落位与上报：系统把窗口钳回工作区时，钳掉的量转成本体在窗口内的偏移（见 fitWindow）
    const fit = this.fitWindow();
    // 偏移有上限：想要的位置超出可达范围时，本体只能停在实际能到的位置。这里把 pos 拉回现实，
    // 否则「想要」与「渲染」越差越远——往回拖要先走完这段虚位，宠物才会动，看着像拖不回来。
    this.pos = { x: Math.round(fit.x + fit.offsetX), y: Math.round(fit.y + fit.offsetY) };
    window.__dshPetDebug.dragPos = { x: this.pos.x, y: this.pos.y };
    this.reportWindow(fit);
    if (this._adoptGhostPending === true) {
      window.__dshPetSyncLocalAdoptGhost?.(this.pet.id, this.pos.x, this.pos.y, this._facing);
    }
    if (options?.skipGhost !== true) this.syncCrossDisplayGhost?.();
    // 位置变了：提示跟的是光标，而光标存视口坐标，窗口一移就必须重摆，否则提示会跟着窗口漂走。
    // 只在显示时重摆（漫游逐帧调本函数，没显示提示时不做无谓的 DOM 写入）。
    if (this.tipOn) this.renderTip();
    // 实况标脏（节流上报，见 markPoseDirty）：所有位移都收口在本函数，所以这里一处就够
    this.markPoseDirty();
  }

  currentCenterX() {
    if (this.customPos) return this.customPos.rx * VIEW.w;
    return this.pos.x + this.halfW;
  }
  currentCenterY() {
    if (this.customPos) return this.customPos.ry * VIEW.h;
    return this.pos.y + this.halfH;
  }
}
