/**
 * 无头 1:1 虚拟视频播放头回归测试（起手静止 / 有效行走 / 收尾静止全时序完整保留）。
 *
 * 验证在无头模式进入、推进与恢复可见时（只停止视频解码，不删减任何移动阶段）：
 *   1. 起手静止段（leadSec）进入无头并恢复：保持原地不动，恢复时精确 seek 到当前虚拟时刻并续播剩余起手 + 完整位移 + 收尾；
 *   2. 有效行走段进入无头并恢复：按真实有效行走窗口线性推进，恢复时续播剩余位移并保留完整收尾静止段（如「原地左转奔跑」tailSec=4.8s）；
 *   3. 收尾静止段（moveOutroState）进入无头并恢复：留在终点，恢复时以 outroOnly 续播剩余收尾视频，不提前结束重抽新动作；
 *   4. 无头态内从头发起新移动：完整经历起手静止、位移、收尾静止全周期（10s），不提前跳过起手或收尾；
 *   5. 异步 seek 尚未落位时 startMoveDrive 保留 requestedOffset，不会首帧误判结束。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const headlessSource = readFileSync(
  new URL('../../runtime/electron-helper/sprite/headless-hidden.js', import.meta.url),
  'utf8',
);
const stageBridgeSource = readFileSync(
  new URL('../../runtime/electron-helper/sprite/stage-bridge.js', import.meta.url),
  'utf8',
);
const motionSource = readFileSync(new URL('../../runtime/electron-helper/sprite/motion.js', import.meta.url), 'utf8');
// stage-bridge.js 通过 window.DshPetStageMoveSeek.resolve 计算续播位置；该模块在 index.html 中先于
// sprite/stage-bridge.js 加载，测试上下文也要一并提供。
const stageMoveSeekSource = readFileSync(
  new URL('../../runtime/electron-helper/stage-move-seek.js', import.meta.url),
  'utf8',
);

interface FakeVideo {
  duration: number;
  currentTime: number;
  seeking: boolean;
  style?: { transform: string };
}

interface SpriteInstance {
  pet: { id: string; fixedEnabled: boolean };
  pos: { x: number; y: number };
  customPos: { rx: number; ry: number } | null;
  halfW: number;
  halfH: number;
  front: number;
  videoA: FakeVideo | null;
  videoB: FakeVideo | null;
  _frontAnim: string;
  animations: {
    drag: string[];
    moves: {
      default: { leadSec: number; tailSec: number };
      actions: Array<{ name: string; params?: { leadSec?: number; tailSec?: number } }>;
    };
  };
  animationDurations: Map<string, number>;
  activeMoveState: Record<string, unknown> | null;
  moveOutroState: Record<string, unknown> | null;
  pendingMove: Record<string, unknown> | null;
  headlessRoute: Record<string, unknown> | null;
  headlessHidden: boolean;
  headlessDebounceTimer: number | null;
  headlessSampleTimer: number | null;
  headlessMoveTimer: number | null;
  frozen: boolean;
  sleeping: boolean;
  moveRef: number | null;
  moveToken: number;
  facing: string;
  sendBounds(x: number, y: number): void;
  finishMoveTarget(): void;
  startDisplayContainmentMove(): boolean;
  resumeWorkStatusAnim(): boolean;
  playIdle(): void;
  switchTo(anim: string, once?: boolean, playbackId?: string | null): void;
  captureHeadlessRoute(): void;
  startHeadlessMoveFromPending(): void;
  startHeadlessMoveDrive(): void;
  leaveHeadlessHidden(): void;
  startVisibleMoveFromHeadlessRoute(route: Record<string, unknown>): boolean;
  prepareStageMoveSeek(el: FakeVideo, next: string): boolean;
  startMoveDrive(el: FakeVideo): void;
}

function createSprite(): {
  sprite: SpriteInstance;
  stepRaf: (now?: number) => void;
  advanceTime: (ms: number) => void;
  fireNextTimer: () => boolean;
  switchedAnims: string[];
  idleCount: () => number;
} {
  class PetSprite {}
  let nowMs = 10_000;
  let rafId = 0;
  const rafQueue = new Map<number, (now: number) => void>();
  let timerId = 0;
  const timers = new Map<number, { fn: () => void; at: number }>();
  const FakeDate = Object.assign(
    function FakeDate(...args: unknown[]) {
      return args.length === 0 ? new Date(nowMs) : new (Date as unknown as new (...a: unknown[]) => Date)(...args);
    },
    { now: () => nowMs },
  );
  const context: Record<string, unknown> = {
    PetSprite,
    CONFIG: { stageMode: true, stageDisplayIndex: 0 },
    PANELS: [{ x: 0, y: 0, width: 1920, height: 1080 }],
    VIEW: { w: 1920, h: 1080 },
    AREAS: [{ x: 0, y: 0, width: 1920, height: 1080 }],
    STAGE: { originX: 0, originY: 0 },
    sprites: [],
    stageTopZ: 0,
    requestAnimationFrame: (cb: (now: number) => void) => {
      const id = ++rafId;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id: number) => {
      rafQueue.delete(id);
    },
    S: {
      groupingTopologySignature: () => 'topo-1',
      pick: (pool: string[]) => pool[0],
      groupCenterWithinArea: () => true,
      ANIMATION_EXT: '.webm',
    },
    window: {
      __dshPetDebug: {},
      setTimeout: (fn: () => void, ms = 0) => {
        const id = ++timerId;
        timers.set(id, { fn, at: nowMs + ms });
        return id;
      },
      clearTimeout: (id: number) => {
        timers.delete(id);
      },
    },
    console,
    Date: FakeDate,
    Math,
  };
  runInNewContext(headlessSource, context);
  runInNewContext(stageMoveSeekSource, context);
  runInNewContext(stageBridgeSource, context);
  runInNewContext(motionSource, context);
  const sprite = new PetSprite() as unknown as SpriteInstance;
  const switchedAnims: string[] = [];
  let idleCalls = 0;
  sprite.pet = { id: 'pet-1', fixedEnabled: false };
  sprite.pos = { x: 284, y: 440 }; // center = (384, 540) => (0.2, 0.5)
  sprite.customPos = null;
  sprite.halfW = 100;
  sprite.halfH = 100;
  sprite.front = 0;
  sprite.videoA = null;
  sprite.videoB = null;
  sprite._frontAnim = '';
  sprite.moveRef = null;
  sprite.moveToken = 0;
  sprite.facing = 'right';
  sprite.frozen = false;
  sprite.sleeping = false;
  sprite.headlessDebounceTimer = null;
  sprite.headlessSampleTimer = null;
  sprite.headlessMoveTimer = null;
  sprite.animations = {
    drag: ['被鼠标拖拽悬空反馈'],
    moves: {
      default: { leadSec: 2, tailSec: 2 },
      actions: [{ name: '螃蟹走路' }, { name: '原地左转奔跑', params: { leadSec: 1.75, tailSec: 4.8 } }],
    },
  };
  sprite.animationDurations = new Map();
  sprite.activeMoveState = null;
  sprite.moveOutroState = null;
  sprite.pendingMove = null;
  sprite.headlessRoute = null;
  sprite.headlessHidden = false;
  sprite.sendBounds = (x: number, y: number) => {
    sprite.pos = { x, y };
  };
  sprite.finishMoveTarget = () => {};
  sprite.startDisplayContainmentMove = () => false;
  sprite.resumeWorkStatusAnim = () => false;
  sprite.playIdle = () => {
    idleCalls += 1;
  };
  sprite.switchTo = (anim: string) => {
    switchedAnims.push(anim);
  };
  return {
    sprite,
    stepRaf: (now = 100) => {
      const pending = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, fn] of pending) fn(now);
    },
    advanceTime: (ms: number) => {
      nowMs += ms;
    },
    fireNextTimer: () => {
      let nextEntry: [number, { fn: () => void; at: number }] | null = null;
      for (const entry of timers.entries()) {
        if (!nextEntry || entry[1].at < nextEntry[1].at) nextEntry = entry;
      }
      if (!nextEntry || nextEntry[1].at > nowMs) return false;
      timers.delete(nextEntry[0]);
      nextEntry[1].fn();
      return true;
    },
    switchedAnims,
    idleCount: () => idleCalls,
  };
}

describe('无头 1:1 虚拟播放头全阶段时序对齐', () => {
  test('起手静止段进入无头并恢复：保持原地不动并精准续播剩余起手、完整位移与收尾', () => {
    const { sprite, advanceTime, switchedAnims } = createSprite();
    sprite.videoA = { duration: 10, currentTime: 0.5, seeking: false, style: { transform: '' } };
    sprite._frontAnim = '螃蟹走路';
    sprite.activeMoveState = {
      startRatio: 0.2,
      startYRatio: 0.5,
      targetRatio: 0.8,
      targetYRatio: 0.5,
      anim: '螃蟹走路',
      duration: 10,
      rawDuration: 10,
      leadSec: 2,
      tailSec: 2,
      origLeadSec: 2,
      origTailSec: 2,
    };

    sprite.headlessHidden = true;
    sprite.captureHeadlessRoute();
    const route = sprite.headlessRoute as {
      headlessVirtualStartSec: number;
      headlessTotalDurationSec: number;
      headlessDurationMs: number;
    };
    assert.ok(Math.abs(route.headlessVirtualStartSec - 0.5) < 0.001);
    assert.ok(Math.abs(route.headlessTotalDurationSec - 10) < 0.001);
    assert.ok(Math.abs(route.headlessDurationMs - 9500) < 1);

    sprite.startHeadlessMoveDrive();
    advanceTime(700); // 0.5s -> 1.2s，仍处于 2.0s 起手静止段内
    sprite.leaveHeadlessHidden();

    // 起手段期间不得发生提前位移
    assert.ok(Math.abs((sprite.pos.x + sprite.halfW) / 1920 - 0.2) < 0.001);
    assert.deepEqual(switchedAnims, ['螃蟹走路']);

    const el: FakeVideo = { duration: 10, currentTime: 0, seeking: false };
    sprite.prepareStageMoveSeek(el, '螃蟹走路');
    const pm = sprite.pendingMove as {
      startAnimTime: number;
      leadSec: number;
      tailSec: number;
      remainingDuration: number;
      outroOnly: boolean;
    };
    assert.ok(Math.abs(el.currentTime - 1.2) < 0.001);
    assert.ok(Math.abs(pm.startAnimTime - 1.2) < 0.001);
    assert.ok(Math.abs(pm.leadSec - 0.8) < 0.001, '应保留剩余 0.8s 起手静止段');
    assert.ok(Math.abs(pm.tailSec - 2.0) < 0.001, '应保留完整 2.0s 收尾静止段');
    assert.ok(Math.abs(pm.remainingDuration - 8.8) < 0.001);
    assert.equal(pm.outroOnly, false);
  });

  test('有效行走段进入无头并恢复：原地左转奔跑（1.75s 起手 / 4.8s 收尾）1:1 对齐续播', () => {
    const { sprite, advanceTime } = createSprite();
    // 有效行走窗口 [1.75, 5.2]（总长 3.45s）。当前在 2.75s（已走 1.0/3.45）
    const startWalkX = 0.2 + (0.8 - 0.2) * (1.0 / 3.45);
    sprite.pos = { x: startWalkX * 1920 - sprite.halfW, y: 0.5 * 1080 - sprite.halfH };
    sprite.videoA = { duration: 10, currentTime: 2.75, seeking: false, style: { transform: '' } };
    sprite._frontAnim = '原地左转奔跑';
    sprite.activeMoveState = {
      startRatio: 0.2,
      startYRatio: 0.5,
      targetRatio: 0.8,
      targetYRatio: 0.5,
      anim: '原地左转奔跑',
      duration: 10,
      rawDuration: 10,
      leadSec: 1.75,
      tailSec: 4.8,
      origLeadSec: 1.75,
      origTailSec: 4.8,
    };

    sprite.headlessHidden = true;
    sprite.captureHeadlessRoute();
    sprite.startHeadlessMoveDrive();
    advanceTime(1450); // 2.75s -> 4.2s（仍剩 1.0s 行走 + 4.8s 收尾）
    sprite.leaveHeadlessHidden();

    const expectedX = 0.2 + (0.8 - 0.2) * ((4.2 - 1.75) / 3.45);
    assert.ok(Math.abs((sprite.pos.x + sprite.halfW) / 1920 - expectedX) < 0.001);

    const el: FakeVideo = { duration: 10, currentTime: 0, seeking: false };
    sprite.prepareStageMoveSeek(el, '原地左转奔跑');
    const pm = sprite.pendingMove as {
      startAnimTime: number;
      leadSec: number;
      tailSec: number;
      remainingDuration: number;
      outroOnly: boolean;
    };
    assert.ok(Math.abs(el.currentTime - 4.2) < 0.001);
    assert.ok(Math.abs(pm.startAnimTime - 4.2) < 0.001);
    assert.equal(pm.leadSec, 0);
    assert.ok(Math.abs(pm.tailSec - 4.8) < 0.001);
    assert.ok(Math.abs(pm.remainingDuration - 5.8) < 0.001);
    assert.equal(pm.outroOnly, false);
    // 位移结束时间点 = 4.2 + (5.8 - 4.8) = 5.2s = duration - 4.8s
    assert.ok(Math.abs(pm.startAnimTime + (pm.remainingDuration - pm.tailSec) - 5.2) < 0.001);
  });

  test('收尾静止段（moveOutroState）进入无头并恢复：续播剩余收尾，不提前重抽新动作', () => {
    const { sprite, stepRaf, advanceTime, switchedAnims, idleCount } = createSprite();
    // 1. 先经 startMoveDrive 走到 5.2s，触发 finishAtTarget 记录 moveOutroState
    sprite.pendingMove = {
      startRatio: 0.2,
      startYRatio: 0.5,
      targetRatio: 0.8,
      targetYRatio: 0.5,
      anim: '原地左转奔跑',
      dir: 1,
      leadSec: 1.75,
      tailSec: 4.8,
    };
    const runningEl: FakeVideo = { duration: 10, currentTime: 5.2, seeking: false, style: { transform: '' } };
    sprite.videoA = runningEl;
    sprite._frontAnim = '原地左转奔跑';
    sprite.startMoveDrive(runningEl);
    stepRaf(100);
    assert.equal(sprite.activeMoveState, null);
    assert.notEqual(sprite.moveOutroState, null, '到达终点进入收尾段时必须保留 moveOutroState');

    // 2. 收尾播到 6.0s 时最大化进入无头，1.5s 后（7.5s）最小化恢复可见
    runningEl.currentTime = 6.0;
    sprite.headlessHidden = true;
    sprite.captureHeadlessRoute();
    const route = sprite.headlessRoute as { headlessVirtualStartSec: number; headlessDurationMs: number };
    assert.ok(Math.abs(route.headlessVirtualStartSec - 6.0) < 0.001);
    assert.ok(Math.abs(route.headlessDurationMs - 4000) < 1);

    sprite.startHeadlessMoveDrive();
    advanceTime(1500);
    sprite.leaveHeadlessHidden();

    assert.equal(idleCount(), 0, '收尾段未结束前不得提前抽取新动作');
    assert.deepEqual(switchedAnims, ['原地左转奔跑']);
    const resumedEl: FakeVideo = { duration: 10, currentTime: 0, seeking: false, style: { transform: '' } };
    sprite.prepareStageMoveSeek(resumedEl, '原地左转奔跑');
    const pm = sprite.pendingMove as { startAnimTime: number; outroOnly: boolean; remainingDuration: number };
    assert.ok(Math.abs(resumedEl.currentTime - 7.5) < 0.001);
    assert.equal(pm.outroOnly, true);
    assert.ok(Math.abs(pm.remainingDuration - 2.5) < 0.001);

    // 3. startMoveDrive 接手 outroOnly：原地播放剩余 2.5s 收尾，不启动位移 rAF，且保持 moveOutroState
    sprite.startMoveDrive(resumedEl);
    assert.equal(sprite.moveRef, null);
    assert.equal(sprite.activeMoveState, null);
    assert.notEqual(sprite.moveOutroState, null);
    assert.ok(Math.abs((sprite.pos.x + sprite.halfW) / 1920 - 0.8) < 0.001);
  });

  test('无头态内从头发起移动：完整经历起手静止、位移、收尾静止全 10 秒周期', () => {
    const { sprite, advanceTime, fireNextTimer } = createSprite();
    sprite.headlessHidden = true;
    sprite.animationDurations.set('原地左转奔跑', 10);
    sprite.pendingMove = {
      startRatio: 0.2,
      startYRatio: 0.5,
      targetRatio: 0.8,
      targetYRatio: 0.5,
      anim: '原地左转奔跑',
      leadSec: 1.75,
      tailSec: 4.8,
    };

    sprite.startHeadlessMoveFromPending();
    assert.notEqual(sprite.headlessRoute, null);

    // t = 1.0s：仍处于 1.75s 起手静止段，位置不得变化
    advanceTime(1000);
    assert.equal(fireNextTimer(), true);
    assert.ok(Math.abs((sprite.pos.x + sprite.halfW) / 1920 - 0.2) < 0.001, '起手静止段不得提前移动');
    assert.notEqual(sprite.headlessRoute, null);

    // 推进到 t = 3.475s（有效行走 [1.75, 5.2] 正中点）
    advanceTime(1000);
    assert.equal(fireNextTimer(), true); // t = 2.0s
    advanceTime(1000);
    assert.equal(fireNextTimer(), true); // t = 3.0s
    advanceTime(475);
    // 手动再走完剩余 525ms 到 t = 4.0s 验证线性进度
    advanceTime(525);
    assert.equal(fireNextTimer(), true); // t = 4.0s
    const expectedAt4s = 0.2 + (0.8 - 0.2) * ((4.0 - 1.75) / 3.45);
    assert.ok(Math.abs((sprite.pos.x + sprite.halfW) / 1920 - expectedAt4s) < 0.001);

    // 推进到 t = 7.0s：已到达终点进入 4.8s 收尾静止段，但整段移动尚未结束
    for (let i = 0; i < 3; i += 1) {
      advanceTime(1000);
      assert.equal(fireNextTimer(), true);
    }
    assert.ok(Math.abs((sprite.pos.x + sprite.halfW) / 1920 - 0.8) < 0.001);
    assert.notEqual(sprite.headlessRoute, null, '收尾静止段期间不得提前结束路线');

    // 推进到 t = 10.0s：收尾完整结束，路线结算
    for (let i = 0; i < 3; i += 1) {
      advanceTime(1000);
      assert.equal(fireNextTimer(), true);
    }
    assert.equal(sprite.headlessRoute, null);
    assert.ok(Math.abs((sprite.customPos?.rx ?? 0) - 0.8) < 0.001);
  });

  test('异步 seek 尚未落位时 startMoveDrive 保留 requestedOffset，不会首帧误判结束', () => {
    const { sprite, stepRaf } = createSprite();
    let finished = 0;
    sprite.finishMoveTarget = () => {
      finished += 1;
    };
    sprite.pendingMove = {
      startRatio: 0.2,
      startYRatio: 0.5,
      targetRatio: 0.8,
      targetYRatio: 0.5,
      anim: '螃蟹走路',
      leadSec: 0,
      tailSec: 2,
      remainingDuration: 5.5,
      startAnimTime: 4.5,
    };
    // 模拟 Chromium 异步 seek 尚未完成：seeking=true 且 currentTime 仍为 0
    const el: FakeVideo = { duration: 10, currentTime: 0, seeking: true, style: { transform: '' } };
    sprite.startMoveDrive(el);
    assert.equal((sprite.activeMoveState as { startAnimTime: number }).startAnimTime, 4.5);

    stepRaf(100);
    assert.equal(finished, 0, 'seeking 期间不得结算终点');

    // seek 完成后落到 4.5s（t = 0），仍未到达 8.0s 终点
    el.seeking = false;
    el.currentTime = 4.5;
    stepRaf(200);
    assert.equal(finished, 0, 'seek 刚落位时不得瞬间跳到终点');
    assert.notEqual(sprite.moveRef, null);
  });
});
