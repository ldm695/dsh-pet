import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const {
  AUTHORITY_STATE_VERSION,
  authorityStatePathFor,
  readAuthorityState,
  writeAuthorityState,
} = require('../../runtime/electron-helper/main/control-authority-state.js');
const {
  HANDOFF_MAX_DELAY_MS,
  HANDOFF_SETTLE_MS,
  PENDING_TTL_MS,
  createControlHandoffNotifier,
} = require('../../runtime/electron-helper/main/control-handoff-notification.js');

class FakeNotification {
  static isSupported() {
    return true;
  }
  static shown = [];
  constructor(options) {
    this.options = options;
  }
  show() {
    FakeNotification.shown.push(this.options);
  }
}

class UnsupportedNotification {
  static isSupported() {
    return false;
  }
}

function createHarness(t, { initialState, Notification = FakeNotification, env = {} } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-handoff-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const statePath = authorityStatePathFor(home);
  if (initialState) writeAuthorityState(statePath, initialState);
  FakeNotification.shown = [];

  let now = 0;
  const timers = [];
  const onShownCalls = [];
  const setTimeoutImpl = (fn, ms) => {
    const timer = { fn, due: now + ms, canceled: false, unref() {} };
    timers.push(timer);
    return timer;
  };
  const clearTimeoutImpl = (timer) => {
    if (timer) timer.canceled = true;
  };
  const advance = (ms) => {
    now += ms;
    for (const timer of [...timers]) {
      if (!timer.canceled && timer.due <= now) {
        timer.canceled = true;
        timer.fn();
      }
    }
  };

  const notifier = createControlHandoffNotifier({
    Notification,
    statePath,
    iconPath: 'notify.png',
    settleMs: HANDOFF_SETTLE_MS,
    maxDelayMs: HANDOFF_MAX_DELAY_MS,
    onShown: () => onShownCalls.push(now),
    env,
    now: () => now,
    setTimeoutImpl,
    clearTimeoutImpl,
    logger: { warn() {} },
  });

  return { notifier, statePath, advance, shown: FakeNotification.shown, onShownCalls };
}

const authority = (surface) => ({ surface, epoch: 1, displayName: surface });

test('首次 authority 只建立基线，不通知', (t) => {
  const { notifier, advance, shown, statePath } = createHarness(t);
  notifier.observe(authority('web'));
  advance(HANDOFF_MAX_DELAY_MS);
  assert.equal(shown.length, 0);
  assert.equal(readAuthorityState(statePath).activeSurface, 'web');
});

test('进程重启后首条 authority 不通知，即使持久化状态是另一个端', (t) => {
  const { notifier, advance, shown } = createHarness(t, {
    initialState: {
      version: AUTHORITY_STATE_VERSION,
      activeSurface: 'web',
      lastNonEmptySurface: 'web',
      updatedAt: 0,
      lastHandoff: null,
      pendingHandoff: null,
    },
  });
  notifier.observe(authority('desktop'));
  advance(HANDOFF_MAX_DELAY_MS);
  assert.equal(shown.length, 0);
});

test('旧 Helper 留下 pending 时，新 Helper 补发一次', (t) => {
  const { notifier, advance, shown, statePath } = createHarness(t, {
    initialState: {
      version: AUTHORITY_STATE_VERSION,
      activeSurface: 'standalone',
      lastNonEmptySurface: 'standalone',
      updatedAt: 0,
      lastHandoff: null,
      pendingHandoff: { from: 'web', to: 'standalone', at: 0 },
    },
  });
  notifier.observe(authority('standalone'));
  advance(HANDOFF_SETTLE_MS);
  assert.equal(shown.length, 1);
  assert.match(shown[0].body, /桌宠独立程序/);
  assert.equal(readAuthorityState(statePath).pendingHandoff, null);
});

test('pending 过期后不再补发', (t) => {
  const { notifier, advance, shown } = createHarness(t, {
    initialState: {
      version: AUTHORITY_STATE_VERSION,
      activeSurface: 'standalone',
      lastNonEmptySurface: 'standalone',
      updatedAt: 0,
      lastHandoff: null,
      pendingHandoff: { from: 'web', to: 'standalone', at: -PENDING_TTL_MS - 1 },
    },
  });
  notifier.observe(authority('standalone'));
  advance(HANDOFF_MAX_DELAY_MS);
  assert.equal(shown.length, 0);
});

test('pending 跨过 null 活动端仍能补发', (t) => {
  const { notifier, advance, shown } = createHarness(t, {
    initialState: {
      version: AUTHORITY_STATE_VERSION,
      activeSurface: null,
      lastNonEmptySurface: 'standalone',
      updatedAt: 0,
      lastHandoff: null,
      pendingHandoff: { from: 'web', to: 'standalone', at: 0 },
    },
  });
  notifier.observe({ surface: null, epoch: 2 });
  notifier.observe(authority('standalone'));
  advance(HANDOFF_SETTLE_MS);
  assert.equal(shown.length, 1);
});

test('pending 的目标已回退到原端时不通知', (t) => {
  const { notifier, advance, shown } = createHarness(t, {
    initialState: {
      version: AUTHORITY_STATE_VERSION,
      activeSurface: 'standalone',
      lastNonEmptySurface: 'standalone',
      updatedAt: 0,
      lastHandoff: null,
      pendingHandoff: { from: 'web', to: 'standalone', at: 0 },
    },
  });
  notifier.observe(authority('web'));
  advance(HANDOFF_MAX_DELAY_MS);
  assert.equal(shown.length, 0);
});

test('同一进程内发生切换，窗口结束时通知一次', (t) => {
  const { notifier, advance, shown } = createHarness(t);
  notifier.observe(authority('web'));
  notifier.observe(authority('standalone'));
  advance(HANDOFF_SETTLE_MS);
  assert.equal(shown.length, 1);
  assert.match(shown[0].body, /桌宠独立程序/);
});

test('同一活动端重复上报不通知', (t) => {
  const { notifier, advance, shown } = createHarness(t);
  notifier.observe(authority('web'));
  notifier.observe(authority('web'));
  advance(HANDOFF_MAX_DELAY_MS);
  assert.equal(shown.length, 0);
});

test('窗口内来回切换净变化为零时不通知，且不残留 pending', (t) => {
  const { notifier, advance, shown, statePath } = createHarness(t);
  notifier.observe(authority('web'));
  notifier.observe(authority('standalone'));
  advance(500);
  notifier.observe(authority('web'));
  advance(HANDOFF_MAX_DELAY_MS);
  assert.equal(shown.length, 0);
  assert.equal(readAuthorityState(statePath).pendingHandoff, null);

  const restarted = createHarness(t, { initialState: readAuthorityState(statePath) });
  restarted.notifier.observe(authority('web'));
  restarted.advance(HANDOFF_MAX_DELAY_MS);
  assert.equal(restarted.shown.length, 0);
});

test('活动端消失时取消已排程的定时器', (t) => {
  const { notifier, advance, shown, statePath } = createHarness(t);
  notifier.observe(authority('web'));
  notifier.observe(authority('standalone'));
  notifier.observe({ surface: null, epoch: 2 });
  advance(HANDOFF_MAX_DELAY_MS);
  assert.equal(shown.length, 0);
  assert.equal(readAuthorityState(statePath).activeSurface, null);
});

test('宿主通过环境变量传递的 pending 会被新 Helper 补发', (t) => {
  const { notifier, advance, shown, statePath } = createHarness(t, {
    env: { DSH_PET_PENDING_HANDOFF_FROM: 'standalone' },
  });
  notifier.observe(authority('web'));
  advance(HANDOFF_SETTLE_MS);
  assert.equal(shown.length, 1);
  assert.match(shown[0].body, /DeepSeek Harness 网页版插件/);
  assert.equal(readAuthorityState(statePath).pendingHandoff, null);
});

test('窗口内连续切换只提示最终接管者', (t) => {
  const { notifier, advance, shown } = createHarness(t);
  notifier.observe(authority('web'));
  notifier.observe(authority('desktop'));
  advance(500);
  notifier.observe(authority('standalone'));
  advance(HANDOFF_SETTLE_MS);
  assert.equal(shown.length, 1);
  assert.match(shown[0].body, /桌宠独立程序/);
});

test('dispose 清掉待发通知，不补发', (t) => {
  const { notifier, advance, shown } = createHarness(t);
  notifier.observe(authority('web'));
  notifier.observe(authority('standalone'));
  notifier.dispose();
  advance(HANDOFF_MAX_DELAY_MS);
  assert.equal(shown.length, 0);
});

test('活动端消失时不通知，后续新端重新建立基线', (t) => {
  const { notifier, advance, shown } = createHarness(t);
  notifier.observe(authority('web'));
  notifier.observe({ surface: null, epoch: 2 });
  notifier.observe(authority('standalone'));
  advance(HANDOFF_MAX_DELAY_MS);
  assert.equal(shown.length, 0);
});

test('通知不受支持时只告警，不抛异常', (t) => {
  const { notifier, advance } = createHarness(t, { Notification: UnsupportedNotification });
  assert.doesNotThrow(() => {
    notifier.observe(authority('web'));
    notifier.observe(authority('standalone'));
    advance(HANDOFF_MAX_DELAY_MS);
  });
});

test('通知显示后调用 onShown 回调', (t) => {
  const { notifier, advance, onShownCalls } = createHarness(t);
  notifier.observe(authority('web'));
  notifier.observe(authority('standalone'));
  advance(HANDOFF_SETTLE_MS);
  assert.equal(onShownCalls.length, 1);
});
