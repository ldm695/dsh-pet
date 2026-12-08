/**
 * 1. 桌面渲染端工作状态同档位免重切、1.5s 最小驻留延后与状态避让 IPC 同步；
 * 2. 主进程 move-coordinator 接收 pet:move-target-working 后向重叠空闲宠物广播立即让位。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const { registerMoveCoordinator } = require('../../runtime/electron-helper/main/move-coordinator.js');
const { MoveTargets } = require('../../runtime/electron-helper/shared-core.js');

const sharedCoreScript = readFileSync(new URL('../../runtime/electron-helper/shared-core.js', import.meta.url), 'utf8');
const workStatusScript = readFileSync(new URL('../../runtime/electron-helper/work-status.js', import.meta.url), 'utf8');

test('onWorkTick 同槽位免重切、1.5s 内推迟切换并在入工作态时上报 working 障碍', () => {
  let fakeNow = 10_000;
  let nextTimerId = 1;
  const timers = new Map();
  const workingSignals = [];
  const switches = [];

  class FakeDate extends Date {
    constructor(...args) {
      super(...(args.length === 0 ? [fakeNow] : args));
    }
    static now() {
      return fakeNow;
    }
  }

  function FakePetSprite() {}
  const context = {
    PetSprite: FakePetSprite,
    Date: FakeDate,
    Math,
    Number,
    Object,
    Array,
    String,
    Boolean,
    console,
    BUBBLE_DURATION_MS: 10_000,
    FOCUS_SESSION_URL: 'http://127.0.0.1:1/focus',
    navigator: { platform: 'Win32', userAgent: 'test' },
    sprites: [],
    config: {},
    window: {
      __dshPetDebug: {},
      setTimeout(fn, delay) {
        const id = nextTimerId++;
        timers.set(id, { fn, delay });
        return id;
      },
      clearTimeout(id) {
        timers.delete(id);
      },
      petBridge: null,
    },
  };
  runInNewContext(sharedCoreScript, context);
  context.S = context.PetShared || context.window.PetShared;
  runInNewContext(workStatusScript, context);

  const frontEl = { loop: false, onended: null };
  const sprite = Object.create(FakePetSprite.prototype);
  Object.assign(sprite, {
    pet: { id: 'main', workStatusEnabled: true, workStatusTexts: [] },
    animations: {
      idle: ['idle1'],
      events: {
        workStatus: [['think1', 'think2'], 'work1', 'result1', 'wait1', 'success1', 'error1'],
      },
    },
    anim: 'idle1',
    front: 0,
    videoA: frontEl,
    videoB: { loop: false, onended: null },
    sleeping: false,
    frozen: false,
    headlessHidden: false,
    dragState: { active: false },
    prevWorkTick: 0,
    prevWorkState: null,
    workState: null,
    workTimer: null,
    workAnimDeferTimer: null,
    lastWorkAnimAt: 0,
    _moveTargetWorking: false,
    workOn: false,
    workText: null,
    workSessionId: null,
    renderBubble() {},
    scheduleTimedBubble() {},
    stopMove() {},
    stopMoveForAnimation() {},
    setMoveTargetWorking(busy) {
      workingSignals.push(busy);
    },
    switchTo(name, once) {
      this.anim = name;
      switches.push({ kind: 'switchTo', name, once });
    },
    playOnce(name) {
      this.anim = name;
      switches.push({ kind: 'playOnce', name });
    },
    resumeWorkStatusAnim() {
      const slot = this.animations.events.workStatus[context.S.WORK_STATUS_INDEX[this.workState]];
      const name = context.S.pickSlot(slot, this.anim);
      this.playOnce(name);
      return true;
    },
  });

  // 1. 从 idle 首次进入 thinking：立即切换并上报 working=true
  sprite.onWorkTick({ state: 'thinking', task: '步骤 1' }, 1, true);
  assert.equal(switches.length, 1);
  assert.equal(switches[0].name.startsWith('think'), true);
  assert.deepEqual(workingSignals, [true]);

  // 2. 同档位再推一次 tick：保持播放不切动画，但文本照常刷新
  sprite.onWorkTick({ state: 'thinking', task: '步骤 2' }, 2, true);
  assert.equal(switches.length, 1);
  assert.equal(sprite.workText, '步骤 2');

  // 3. 400ms 后切换到 working：未满 1.5s 推迟切动画，气泡立即刷新为 working
  fakeNow += 400;
  sprite.onWorkTick({ state: 'working', task: '运行测试' }, 3, true);
  assert.equal(switches.length, 1);
  assert.equal(sprite.workText, '运行测试');
  assert.equal(timers.size, 1);

  // 4. 补足等待到定时器触发：切换到 work1
  const pendingTimer = [...timers.values()][0];
  timers.clear();
  pendingTimer.fn();
  assert.equal(switches.length, 2);
  assert.equal(switches[1].name, 'work1');

  // 5. 切到终态 success：立即播放并撤掉 working=false 避让保护
  fakeNow += 200;
  sprite.onWorkTick({ state: 'success', task: '完成' }, 4, true);
  assert.equal(switches.length, 3);
  assert.equal(switches[2].name, 'success1');
  assert.deepEqual(workingSignals, [true, false]);
});

test('主进程 move-coordinator 收到 pet:move-target-working 后广播立即让位', () => {
  const listeners = new Map();
  const sent = [];
  const winWorker = {
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, send: (ch, data) => sent.push({ to: 'worker', ch, data }) },
  };
  const winIdle = {
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, send: (ch, data) => sent.push({ to: 'idle', ch, data }) },
  };
  const windows = new Map([
    ['worker', winWorker],
    ['idle', winIdle],
  ]);
  const coordinator = new MoveTargets();
  coordinator.update('worker', { x: 400, y: 100, size: 100, groupEligible: true });
  coordinator.update('idle', { x: 410, y: 100, size: 100, groupEligible: true });

  registerMoveCoordinator({
    ipcMain: {
      on(ch, fn) {
        listeners.set(ch, fn);
      },
    },
    BrowserWindow: {
      fromWebContents: (wc) => (wc === winWorker.webContents ? winWorker : winIdle),
    },
    windows,
    coordinator,
  });

  const handler = listeners.get('pet:move-target-working');
  assert.equal(typeof handler, 'function');
  handler({ sender: winWorker.webContents }, true);

  const lastSnapshot = sent.filter((item) => item.to === 'idle' && item.ch === 'pet:move-target-snapshot').at(-1)?.data;
  const workerEntry = lastSnapshot?.find((entry) => entry.petId === 'worker');
  const idleEntry = lastSnapshot?.find((entry) => entry.petId === 'idle');
  assert.equal(workerEntry?.needsMove, false);
  assert.equal(idleEntry?.needsMove, true);
  assert.equal(idleEntry?.needsMoveImmediately, true);
});
