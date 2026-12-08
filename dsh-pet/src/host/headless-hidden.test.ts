import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(
  new URL('../../runtime/electron-helper/sprite/headless-hidden.js', import.meta.url),
  'utf8',
);
const motionSource = readFileSync(new URL('../../runtime/electron-helper/sprite/motion.js', import.meta.url), 'utf8');

function harness() {
  const timers = new Map<number, { fn: () => void; due: number }>();
  let timerId = 0;
  let now = 1000;
  class PetSprite {}
  const context: Record<string, unknown> = {
    PetSprite,
    document: { visibilityState: 'hidden' },
    window: {
      __dshPetDebug: {},
      setTimeout(fn: () => void, delay = 0) {
        const id = ++timerId;
        timers.set(id, { fn, due: now + delay });
        return id;
      },
      clearTimeout(id: number) {
        timers.delete(id);
      },
    },
    cancelAnimationFrame() {},
    VIEW: { w: 1000, h: 500 },
    AREAS: [{ x: 0, y: 0, width: 1000, height: 500 }],
    S: {
      groupingTopologySignature: () => 'topology-a',
      rollKind: () => 'idle',
      pick: (pool: string[]) => pool[0],
      groupCenterWithinArea: (
        point: { x: number; y: number },
        area: { x: number; y: number; width: number; height: number },
      ) => point.x >= area.x && point.x <= area.x + area.width && point.y >= area.y && point.y <= area.y + area.height,
    },
    console,
    Date: { now: () => now },
    Math,
  };
  runInNewContext(source, context);
  runInNewContext(motionSource, context);
  return {
    PetSprite,
    timers,
    runNext() {
      const next = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0];
      if (!next) return false;
      timers.delete(next[0]);
      now = Math.max(now, next[1].due);
      next[1].fn();
      return true;
    },
    advance(ms: number) {
      now += ms;
      for (;;) {
        const next = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0];
        if (!next || next[1].due > now) return;
        timers.delete(next[0]);
        next[1].fn();
      }
    },
  };
}

function baseFlags(sprite: Record<string, unknown>): void {
  Object.assign(sprite, {
    pet: { id: 'test', desktopFixedEnabled: false },
    pageVisibilityHidden: false,
    headlessHidden: false,
    headlessDebounceTimer: null,
    headlessSampleTimer: null,
    headlessMoveTimer: null,
    headlessRoute: null,
    frozen: false,
    sleeping: false,
    playIdle() {},
  });
}

describe('headless hidden performance', () => {
  test('短暂隐藏不会终止当前动画', () => {
    const h = harness();
    const sprite = new h.PetSprite() as unknown as Record<string, unknown> & {
      setPageHidden(value: boolean): void;
      currentFrontVideo(): null;
    };
    baseFlags(sprite);
    sprite.currentFrontVideo = () => null;
    sprite.setPageHidden(true);
    assert.equal(sprite.headlessHidden, false);
    assert.equal(h.timers.size, 1);
    sprite.setPageHidden(false);
    assert.equal(h.timers.size, 0);
    assert.equal(sprite.headlessHidden, false);
  });

  test('防抖到期后释放视频但保留移动终点', () => {
    const h = harness();
    const events: string[] = [];
    const video = () => ({
      pause: () => events.push('pause'),
      removeAttribute: () => events.push('remove-src'),
      load: () => events.push('load'),
      classList: { remove: () => events.push('unfront') },
    });
    const sprite = new h.PetSprite() as unknown as Record<string, unknown> & {
      setPageHidden(value: boolean): void;
      stopMove(): void;
    };
    baseFlags(sprite);
    Object.assign(sprite, {
      videoA: video(),
      videoB: video(),
      front: 0,
      gen: 1,
      playback: 'playback-1',
      reportPlayback: () => {},
      dragState: { active: false },
      throwRef: null,
      moveRef: null,
      moveToken: 0,
      pos: { x: 300, y: 200 },
      halfW: 100,
      halfH: 50,
      sendBounds() {},
      activeMoveState: {
        startRatio: 0.1,
        startYRatio: 0.5,
        targetRatio: 0.7,
        targetYRatio: 0.5,
        anim: 'walk',
        duration: 10,
      },
      animationDurations: new Map(),
      stopMove: () => assert.fail('稳定隐藏不得终止移动状态'),
    });
    sprite.setPageHidden(true);
    assert.equal(h.runNext(), true);
    assert.equal(sprite.headlessHidden, true);
    const route = sprite.headlessRoute as Record<string, number>;
    assert.equal(route.targetRatio, 0.7);
    assert.deepEqual(events.slice(0, 2), ['pause', 'remove-src']);
  });

  test('无头移动只按逻辑位置推进，结束时结算原终点', () => {
    const h = harness();
    const positions: Array<[number, number]> = [];
    let finished = 0;
    const sprite = new h.PetSprite() as unknown as Record<string, unknown> & {
      startHeadlessMoveDrive(): void;
    };
    baseFlags(sprite);
    Object.assign(sprite, {
      headlessHidden: true,
      headlessRoute: {
        headlessStartRatio: 0.2,
        headlessStartYRatio: 0.5,
        targetRatio: 0.8,
        targetYRatio: 0.5,
        headlessDurationMs: 3000,
      },
      halfW: 100,
      halfH: 50,
      sendBounds: (x: number, y: number) => positions.push([x, y]),
      finishMoveTarget: () => {
        finished += 1;
      },
      scheduleHeadlessSample: () => {},
    });
    sprite.startHeadlessMoveDrive();
    h.advance(1000);
    h.advance(2000);
    assert.equal(finished, 1);
    assert.deepEqual(positions[positions.length - 1], [700, 200]);
  });

  test('隐藏时保留原终点并换算剩余无头时长', () => {
    const h = harness();
    const sprite = new h.PetSprite() as unknown as Record<string, unknown> & {
      captureHeadlessRoute(): void;
      currentCenterX(): number;
      currentCenterY(): number;
    };
    baseFlags(sprite);
    sprite.activeMoveState = {
      startRatio: 0.1,
      startYRatio: 0.5,
      targetRatio: 0.7,
      targetYRatio: 0.5,
      anim: 'walk',
      duration: 10,
    };
    sprite.animationDurations = new Map();
    sprite.pos = { x: 300, y: 200 };
    sprite.halfW = 100;
    sprite.halfH = 50;
    sprite.captureHeadlessRoute();
    const route = sprite.headlessRoute as Record<string, number>;
    assert.equal(route.targetRatio, 0.7);
    assert.equal(route.targetYRatio, 0.5);
    assert.equal(route.headlessStartRatio, 0.4);
    assert.ok(Math.abs(route.headlessDurationMs - 5000) < 0.001);
  });

  test('恢复可见时从当前位置换动画前往原终点', () => {
    const h = harness();
    const calls: unknown[][] = [];
    const sprite = new h.PetSprite() as unknown as Record<string, unknown> & {
      leaveHeadlessHidden(): void;
      currentCenterX(): number;
      currentCenterY(): number;
    };
    baseFlags(sprite);
    Object.assign(sprite, {
      headlessHidden: true,
      headlessRoute: {
        startRatio: 0.1,
        startYRatio: 0.5,
        headlessStartRatio: 0.4,
        headlessStartYRatio: 0.5,
        headlessVirtualStartSec: 0,
        headlessTotalDurationSec: 3,
        headlessDurationMs: 3000,
        origLeadSec: 1,
        origTailSec: 2,
        targetRatio: 0.7,
        targetYRatio: 0.5,
        anim: 'walk-old',
        vertical: false,
        headlessTopology: 'topology-a',
      },
      animations: {
        drag: ['float'],
        moves: { actions: [{ name: 'walk-new' }], default: { leadSec: 1, tailSec: 2 } },
      },
      currentCenterX: () => 400,
      currentCenterY: () => 250,
      pos: { x: 300, y: 200 },
      halfW: 100,
      halfH: 50,
      sendBounds(x: number, y: number) {
        this.pos = { x, y };
      },
      switchTo: (...args: unknown[]) => calls.push(args),
    });
    sprite.leaveHeadlessHidden();
    const pending = sprite.pendingMove as Record<string, number | string>;
    assert.equal(pending.startRatio, 0.4);
    assert.equal(pending.targetRatio, 0.7);
    assert.equal(pending.anim, 'walk-new');
    assert.deepEqual(calls, [['walk-new', true]]);
  });
});
