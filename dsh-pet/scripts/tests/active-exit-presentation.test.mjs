import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const {
  DEFAULT_HIDE_HOLD_MS,
  createActiveExitPresentation,
} = require('../../runtime/electron-helper/main/active-exit-presentation.js');

function createFakePetWindows(ids = ['a', 'b']) {
  const calls = { faded: [], restored: [] };
  const windows = new Map(ids.map((id) => [id, { id }]));
  return {
    calls,
    windows,
    petWindows: {
      state: { windows },
      async fadeOutPets(list) {
        calls.faded.push([...list]);
      },
      restorePetOpacity(list) {
        calls.restored.push([...list]);
      },
    },
  };
}

function createManualTimers() {
  const scheduled = new Set();
  return {
    scheduled,
    setTimeoutImpl(fn, delay) {
      const handle = { unref() {} };
      scheduled.add({ fn, delay, handle });
      return handle;
    },
    clearTimeoutImpl(handle) {
      for (const entry of scheduled) {
        if (entry.handle === handle) scheduled.delete(entry);
      }
    },
    fire() {
      const entries = [...scheduled];
      scheduled.clear();
      for (const entry of entries) entry.fn();
    },
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('活动端退出后全部渐隐，停留期满按最新宠物集合恢复', async () => {
  const fake = createFakePetWindows(['a', 'b']);
  const timers = createManualTimers();
  const view = createActiveExitPresentation({ petWindows: fake.petWindows, holdMs: 700, ...timers });
  view.notifyActiveGone();
  await flush();
  assert.deepEqual(fake.calls.faded, [['a', 'b']]);
  assert.deepEqual(fake.calls.restored, []);
  assert.equal([...timers.scheduled].length, 1);
  assert.equal([...timers.scheduled][0].delay, 700);

  // 停留期间配置重载可能重建窗口：恢复时以当前窗口集合为准。
  fake.windows.set('c', { id: 'c' });
  timers.fire();
  assert.deepEqual(fake.calls.restored, [['a', 'b', 'c']]);
});

test('重复触发会取消上一轮并只保留一次恢复', async () => {
  const fake = createFakePetWindows(['a']);
  const timers = createManualTimers();
  const view = createActiveExitPresentation({ petWindows: fake.petWindows, ...timers });
  view.notifyActiveGone();
  await flush();
  fake.windows.set('b', { id: 'b' });
  view.notifyActiveGone();
  await flush();
  assert.equal([...timers.scheduled].length, 1);
  timers.fire();
  assert.deepEqual(fake.calls.faded, [['a'], ['a', 'b']]);
  assert.deepEqual(fake.calls.restored, [['a', 'b']]);
});

test('dispose 后不再执行恢复', async () => {
  const fake = createFakePetWindows(['a']);
  const timers = createManualTimers();
  const view = createActiveExitPresentation({ petWindows: fake.petWindows, ...timers });
  view.notifyActiveGone();
  await flush();
  view.dispose();
  assert.equal([...timers.scheduled].length, 0);
  timers.fire();
  assert.deepEqual(fake.calls.restored, []);
});

test('没有桌宠时不触发任何动画', async () => {
  const fake = createFakePetWindows([]);
  const timers = createManualTimers();
  const view = createActiveExitPresentation({ petWindows: fake.petWindows, ...timers });
  view.notifyActiveGone();
  await flush();
  assert.deepEqual(fake.calls.faded, []);
  assert.equal([...timers.scheduled].length, 0);
});

test('默认停留时长可用于调用方参考', () => {
  assert.equal(DEFAULT_HIDE_HOLD_MS, 1000);
});
