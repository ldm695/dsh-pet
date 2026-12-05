/**
 * 拓扑变化与外部移窗打断移动时的状态回收回归测试：
 * 1. relayout / applyExternalMove 在移动加载期或位移期打断且未发起新移动时，
 *    作废未完成的移动视频加载并切回 idle / 工作状态 / 睡眠循环（禁止原地空播移动视频）；
 * 2. relayout 打断加载中的移动动画后紧接着重新发起同名回归移动时，不受 pending 防重影响正常启动位移；
 * 3. renderer resize 守卫跳过正在加载移动动画（pendingMove !== null）的宠物。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const spriteScript = readFileSync(new URL('../../runtime/electron-helper/sprite.js', import.meta.url), 'utf8');
const playbackScript = readFileSync(
  new URL('../../runtime/electron-helper/sprite/playback.js', import.meta.url),
  'utf8',
);
const motionScript = readFileSync(new URL('../../runtime/electron-helper/sprite/motion.js', import.meta.url), 'utf8');
const containmentScript = readFileSync(
  new URL('../../runtime/electron-helper/sprite/display-containment.js', import.meta.url),
  'utf8',
);
const rendererScript = readFileSync(new URL('../../runtime/electron-helper/renderer.js', import.meta.url), 'utf8');

function createFakeVideo() {
  const listeners = new Map();
  return {
    src: '',
    loop: false,
    muted: false,
    autoplay: false,
    playsInline: false,
    readyState: 0,
    duration: 10,
    currentTime: 0,
    paused: false,
    style: { transform: '' },
    classList: {
      classes: new Set(),
      add(c) {
        this.classes.add(c);
      },
      remove(c) {
        this.classes.delete(c);
      },
      contains(c) {
        return this.classes.has(c);
      },
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) listeners.delete(type);
    },
    emitLoadedData() {
      this.readyState = 2;
      const fn = listeners.get('loadeddata');
      if (fn) fn();
    },
    load() {},
    play() {
      this.paused = false;
      return Promise.resolve();
    },
    pause() {
      this.paused = true;
    },
  };
}

function createHarness() {
  let rafId = 0;
  let timerId = 0;
  const view = { x: 0, y: 0, w: 1920, h: 1040 };
  const area = { x: 0, y: 0, width: 1920, height: 1040 };

  const context = {
    navigator: { platform: 'Win32', userAgent: 'test' },
    Math,
    Number,
    Object,
    Array,
    String,
    Boolean,
    Set,
    Map,
    Promise,
    console,
    Date,
    BASE: 'http://127.0.0.1:3080/dsh-pet-7340',
    VIEW: view,
    AREAS: [area],
    PANELS: [area],
    PRIMARY_AREA: area,
    toLocal: (n) => n,
    toScreen: (n) => n,
    performance: { now: () => 0 },
    requestAnimationFrame: () => ++rafId,
    cancelAnimationFrame: () => {},
    window: {
      __dshPetDebug: {},
      setTimeout: () => ++timerId,
      clearTimeout: () => {},
    },
    S: {
      ANIMATION_EXT: '.webm',
      PET_REF_WIDTH: 462,
      WORK_STATUS_INDEX: { thinking: 0, working: 1, waiting: 2, success: 3, error: 4 },
      isTerminalWorkStatus: (state) => state === 'success' || state === 'error',
      isWorkingOverlapProtectedState: (state) => Boolean(state && state !== 'success' && state !== 'error'),
      workStatusSlotIncludes: (slot, anim) => (Array.isArray(slot) ? slot.includes(anim) : slot === anim),
      pick: (pool, current) => pool.find((x) => x !== current) || pool[0],
      pickSlot: (slot, current) => (Array.isArray(slot) ? slot.find((x) => x !== current) || slot[0] : slot),
      anchorPixel: () => ({ x: 400, y: 400 }),
      groupingTopologySignature: (areas) => areas.map((a) => `${a.x},${a.y},${a.width},${a.height}`).join('|'),
      resolveTopologyRelayout: ({ centerOld }) => ({ center: centerOld, nextAnchor: null }),
      planDisplayCorrection: () => null,
      randomBetween: (a) => a,
      sampleDisplayReturnRoute: () => null,
    },
  };

  const proto = runInNewContext(
    `${spriteScript}\n${playbackScript}\n${motionScript}\n${containmentScript}\nPetSprite.prototype`,
    context,
  );
  const sprite = Object.create(proto);
  const videoA = createFakeVideo();
  const videoB = createFakeVideo();
  videoA.classList.add('is-front');

  Object.assign(sprite, {
    pet: {
      id: 'main',
      fixedEnabled: false,
      horizontalOnly: true,
      position: { corner: 'bottom-right', marginX: 0, marginY: 0 },
    },
    size: 320,
    height: 180,
    halfW: 160,
    halfH: 90,
    hitRect: { x: 40, y: 20, w: 240, h: 140 },
    winOffset: { x: 0, y: 0 },
    animations: {
      idle: ['idle-a', 'idle-b'],
      turn: [],
      drag: [],
      clicks: [],
      moves: { default: { minDist: 80, maxDist: 160, leadSec: 0.2, tailSec: 0.2 }, actions: [{ name: 'walk-a' }] },
      events: { workStatus: ['work-think', ['work-busy-1', 'work-busy-2'], 'work-wait', 'work-ok', 'work-err'] },
    },
    animationDurations: new Map(),
    videoA,
    videoB,
    front: 0,
    gen: 0,
    anim: 'idle-a',
    once: false,
    pending: null,
    playback: null,
    pendingSquash: false,
    facing: 'left',
    facingY: 'down',
    assetBase: 'http://127.0.0.1:3080/dsh-pet-7340/assets/',
    pos: { x: 500, y: 500 },
    customPos: { rx: 660 / 1920, ry: 590 / 1040 },
    topologyAnchor: null,
    dragState: { active: false },
    throwRef: null,
    moveRef: null,
    moveToken: 0,
    pendingMove: null,
    activeMoveState: null,
    moveAnim: null,
    moveVertical: false,
    finishMoveDrive: null,
    headlessHidden: false,
    headlessMoveTimer: null,
    headlessRoute: null,
    posFollow: null,
    posFollowToken: 0,
    frozen: false,
    sleeping: false,
    sleepSet: null,
    sleepPhase: null,
    workState: null,
    tipOn: false,
    needsRelocation: false,
    displayCorrectionPending: false,
    displayCorrectionAfterMove: false,
    displayReturnReason: null,
    displayReturnWakePending: false,
    finishMoveTarget() {},
    reportMoveTarget() {},
    beginMoveTarget() {},
    fitWindow() {
      return { x: this.pos.x, y: this.pos.y, width: this.size, height: this.height, offsetX: 0, offsetY: 0 };
    },
    reportWindow() {},
    renderTip() {},
    markPoseDirty() {},
    flushPose() {
      return Promise.resolve(true);
    },
    reportPlayback() {},
    menuClose() {},
  });

  return { sprite, videoA, videoB, context };
}

test('relayout interrupting pending move invalidates old load and switches back to idle', () => {
  const { sprite, videoA, videoB } = createHarness();

  // Start a move that is still waiting for loadeddata (videoB is offscreen target)
  sprite.pendingMove = {
    startRatio: 0.3,
    startYRatio: 0.5,
    targetRatio: 0.6,
    targetYRatio: 0.5,
    dir: 1,
    leadSec: 0.2,
    tailSec: 0.2,
    anim: 'walk-a',
    playbackId: null,
  };
  sprite.switchTo('walk-a', true);
  assert.equal(sprite.anim, 'walk-a');
  assert.ok(sprite.pending, 'pending load tracked for walk-a');

  // Topology relayout completes cleanly inside primary screen (no containment move started)
  sprite.relayout({ x: 0, y: 0, w: 3840, h: 1040 });

  assert.equal(sprite.pendingMove, null);
  assert.equal(sprite.moveRef, null);
  assert.equal(sprite.anim, 'idle-a', 'interrupted move switches out of move anim back to idle');

  // Stale loadeddata from cancelled walk-a must NOT swap videoB to front or run walk-a in place
  videoB.emitLoadedData();
  assert.equal(sprite.front, 1, 'videoB now hosts idle-a load');
  assert.equal(sprite.moveRef, null, 'stale loadeddata did not start orphaned move drive');
  assert.ok(videoB.src.includes('idle-a'), 'recovered front video plays idle-a instead of walk-a');
  assert.equal(videoA.paused, true);
});

test('relayout interrupting pending move allows immediate containment re-picking the same move anim', () => {
  const { sprite, videoB, context } = createHarness();

  sprite.pendingMove = {
    startRatio: 0.3,
    startYRatio: 0.5,
    targetRatio: 0.6,
    targetYRatio: 0.5,
    dir: 1,
    leadSec: 0.2,
    tailSec: 0.2,
    anim: 'walk-a',
    playbackId: null,
  };
  sprite.switchTo('walk-a', true);

  // During relayout, startDisplayContainmentMove needs to return to primary display and picks walk-a again
  context.S.planDisplayCorrection = () => ({
    reason: 'edge',
    axis: 'horizontal',
    edges: ['right'],
    dx: -120,
    dy: 0,
    rect: { x: 380, y: 500, width: 320, height: 180 },
  });
  context.S.sampleDisplayReturnRoute = () => ({
    reason: 'edge',
    axis: 'horizontal',
    edges: ['right'],
    dx: -120,
    dy: 0,
    rect: { x: 380, y: 500, width: 320, height: 180 },
  });

  sprite.relayout({ x: 0, y: 0, w: 3840, h: 1040 });

  assert.ok(sprite.pendingMove, 'containment move scheduled a fresh pendingMove');
  assert.equal(sprite.pendingMove.anim, 'walk-a');
  assert.ok(
    sprite.pending && sprite.pending.anim === 'walk-a',
    'fresh switchTo load is active (not swallowed by old pending)',
  );

  videoB.emitLoadedData();
  assert.notEqual(sprite.moveRef, null, 'new containment move starts displacement upon loadeddata');
});

test('applyExternalMove recovers interrupted active move into idle or active workStatus instead of walking in place', () => {
  const { sprite, videoB } = createHarness();

  sprite.pendingMove = {
    startRatio: 0.3,
    startYRatio: 0.5,
    targetRatio: 0.6,
    targetYRatio: 0.5,
    dir: 1,
    leadSec: 0.2,
    tailSec: 0.2,
    anim: 'walk-a',
    playbackId: null,
  };
  sprite.switchTo('walk-a', true);
  videoB.emitLoadedData();
  assert.notEqual(sprite.moveRef, null, 'move drive is actively displacing');

  // External move while non-terminal workStatus is active -> restore workStatus loop, not idle
  sprite.workState = 'working';
  sprite.applyExternalMove({ x: 700, y: 400, width: 320, height: 180 });
  assert.equal(sprite.moveRef, null);
  assert.equal(
    sprite.anim,
    'work-busy-1',
    'restores current workStatus slot instead of leaving walk-a or clobbering with idle',
  );

  // Frozen state with pending move -> stop displacement, invalidate pending, pause video instead of switching
  sprite.workState = null;
  sprite.frozen = true;
  sprite.pendingMove = {
    startRatio: 0.3,
    startYRatio: 0.5,
    targetRatio: 0.6,
    targetYRatio: 0.5,
    dir: 1,
    leadSec: 0.2,
    tailSec: 0.2,
    anim: 'walk-a',
    playbackId: null,
  };
  sprite.switchTo('walk-a', true);
  sprite.applyExternalMove({ x: 800, y: 400, width: 320, height: 180 });
  assert.equal(sprite.pending, null, 'pending move load invalidated while frozen');
  assert.equal(sprite.anim, 'walk-a', 'frozen guard does not swap in a new animation');
  assert.equal(videoB.paused, true, 'active front video paused while frozen');
});

test('renderer resize guard skips sprites with pendingMove or posFollow active', () => {
  const resizeListeners = [];
  const positionCalls = [];
  const sprites = [
    {
      dragState: { active: false },
      throwRef: null,
      moveRef: null,
      pendingMove: { anim: 'walk-a' },
      posFollow: null,
      position: () => positionCalls.push('pendingMove'),
    },
    {
      dragState: { active: false },
      throwRef: null,
      moveRef: null,
      pendingMove: null,
      posFollow: 42,
      position: () => positionCalls.push('posFollow'),
    },
    {
      dragState: { active: false },
      throwRef: null,
      moveRef: null,
      pendingMove: null,
      posFollow: null,
      position: () => positionCalls.push('idle'),
    },
  ];

  // Execute only the tail listener block in renderer.js against controlled mocks
  const listenerMatch = rendererScript.match(/let topologyPending = false;[\s\S]*$/);
  assert.ok(listenerMatch, 'renderer topology/resize wiring exists');
  const tailWithoutBoot = listenerMatch[0].replace(/void boot\(\);\s*$/, '');

  runInNewContext(tailWithoutBoot, {
    document: { documentElement: { classList: { add() {} } }, head: { appendChild() {} } },
    injectAssets() {},
    S: { PET_ALPHA_FIX_ENABLED: false, THEME_CSS: '', MENU_CSS: '', TOOLTIP_CSS: '' },
    BASE: '',
    VIEW: { x: 0, y: 0, w: 1920, h: 1040 },
    AREAS: [],
    sprites,
    config: null,
    window: {
      petBridge: null,
      addEventListener(type, fn) {
        if (type === 'resize') resizeListeners.push(fn);
      },
    },
  });

  assert.equal(resizeListeners.length, 1);
  resizeListeners[0]();
  assert.deepEqual(positionCalls, ['idle'], 'only genuinely idle sprite runs position() on resize');
});

test('closing secondary display insets non-fixed evicted pet into active screen without triggering edge regression', () => {
  const sharedCoreScript = readFileSync(
    new URL('../../runtime/electron-helper/shared-core.js', import.meta.url),
    'utf8',
  );
  const primary = { x: 0, y: 0, width: 1920, height: 1040 };
  const dualAreas = [
    { x: 0, y: 0, width: 1920, height: 1040 },
    { x: 1920, y: 0, width: 1920, height: 1040 },
  ];
  const view = { x: 0, y: 0, w: 3840, h: 1040 };
  const areasRef = dualAreas;

  const context = {
    navigator: { platform: 'Win32', userAgent: 'test' },
    Math,
    Number,
    Object,
    Array,
    String,
    Boolean,
    Set,
    Map,
    Promise,
    console,
    Date,
    BASE: 'http://127.0.0.1:3080/dsh-pet-7340',
    CONFIG: { topInsetRatio: 0, isWindowClampedToWorkArea: false },
    VIEW: view,
    AREAS: areasRef,
    WORK_AREAS: areasRef,
    PANELS: dualAreas,
    PRIMARY_AREA: primary,
    toLocal: (n) => n,
    toScreen: (n) => n,
    performance: { now: () => 0 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    window: {
      __dshPetDebug: {},
      setTimeout: () => 1,
      clearTimeout: () => {},
    },
  };
  runInNewContext(sharedCoreScript, context);
  context.S = context.PetShared || context.window.PetShared;

  const proto = runInNewContext(
    `${spriteScript}\n${playbackScript}\n${motionScript}\n${containmentScript}\nPetSprite.prototype`,
    context,
  );
  const sprite = Object.create(proto);
  const size = 400;
  const height = (size * 9) / 16;
  const bottomPad = (height * (context.S.CANVAS_H - context.S.FEET_Y)) / context.S.CANVAS_H;

  Object.assign(sprite, {
    pet: {
      id: 'main',
      fixedEnabled: false,
      horizontalOnly: false,
      position: { corner: 'bottom-right', marginX: 0, marginY: 0 },
    },
    size,
    height,
    halfW: size / 2,
    halfH: height / 2,
    bottomPad,
    winH: height + bottomPad,
    hitRect: {
      x: (context.S.HIT_BOX.x0 / 640) * size,
      y: bottomPad + (context.S.HIT_BOX.y0 / 360) * height,
      w: ((context.S.HIT_BOX.x1 - context.S.HIT_BOX.x0) / 640) * size,
      h: ((context.S.HIT_BOX.y1 - context.S.HIT_BOX.y0) / 360) * height,
    },
    sideAllow: (context.S.HIT_BOX.x0 / 640) * size,
    margin: { t: 200, r: 200, b: 200, l: 200 },
    winOffset: { x: 200, y: 200 },
    pos: { x: 2600 - size / 2, y: 500 - height / 2 },
    customPos: { rx: 2600 / 3840, ry: 500 / 1040 },
    topologyAnchor: null,
    dragState: { active: false },
    throwRef: null,
    throwState: null,
    posFollow: null,
    moveRef: null,
    pendingMove: null,
    activeMoveState: null,
    displayCorrectionPending: false,
    displayCorrectionAfterMove: false,
    displayReturnReason: null,
    moveTargets: [],
    animations: {
      idle: ['idle-a'],
      moves: { default: { minDist: 80, maxDist: 200, leadSec: 0.2, tailSec: 0.2 }, actions: [{ name: 'walk-a' }] },
      drag: [],
      clicks: [],
      turn: [],
    },
    el: { style: { left: '200px', top: '200px' }, isConnected: true },
    videoA: createFakeVideo(),
    videoB: createFakeVideo(),
    front: 0,
    gen: 0,
    pending: null,
    anim: 'idle-a',
    tipOn: false,
    _facing: 'left',
    _facingY: 'down',
    poseTimer: null,
    fitWindow: () => ({ x: 0, y: 0, width: 800, height: 600, offsetX: 200, offsetY: 200 }),
    reportWindow: () => {},
    reportMoveTarget: () => {},
    markPoseDirty: () => {},
    finishMoveTarget: () => {},
  });

  const prevView = { x: 0, y: 0, w: 3840, h: 1040 };
  const prevTopology = context.S.groupingTopologySignature(dualAreas);
  // 模拟副屏关闭，仅保留主屏
  view.w = 1920;
  context.AREAS = [primary];
  context.WORK_AREAS = [primary];
  context.PANELS = [primary];

  sprite.relayout(prevView, prevTopology);

  const expectedMinGapFromRightEdge = sprite.halfW + Math.round(size * 0.25);
  const centerX = sprite.pos.x + sprite.halfW;
  assert.ok(
    centerX <= primary.width - expectedMinGapFromRightEdge + 1,
    `evicted pet center (${centerX}) should stay comfortably away from closed edge (${primary.width})`,
  );
  assert.equal(sprite.displayCorrectionPending, false, 'should not cling to edge and trigger edge regression');
  assert.equal(sprite.pendingMove, null, 'should not launch containment walk after display disconnect');
  assert.equal(sprite.topologyAnchor?.topology, prevTopology);
  assert.equal(sprite.topologyAnchor?.worldCenter?.x, 2600);
  assert.equal(sprite.topologyAnchor?.worldCenter?.y, 500);
});
