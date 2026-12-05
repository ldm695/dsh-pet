import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { GroupingCenterRuntime } from './grouping-center.ts';
import { GROUP_CENTER_MAX_AGE_MS } from '../shared/pet-grouping.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(options: { active?: boolean; intervalSec?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-grouping-center-'));
  dirs.push(dir);
  let now = 1_000_000;
  let active = options.active ?? true;
  let intervalSec = options.intervalSec ?? 3600;
  const changes: unknown[] = [];
  const runtime = new GroupingCenterRuntime({
    file: join(dir, 'grouping-center.json'),
    intervalSec: () => intervalSec,
    isActive: () => active,
    onChange: (snapshot) => changes.push(snapshot),
    now: () => now,
  });
  return {
    dir,
    runtime,
    changes,
    setNow: (value: number) => {
      now = value;
    },
    getNow: () => now,
    advance: (ms: number) => {
      now += ms;
    },
    setActive: (value: boolean) => {
      active = value;
    },
    setInterval: (value: number) => {
      intervalSec = value;
    },
  };
}

test('中心与剩余活动时间跨进程恢复，关闭期间不计时', () => {
  const f = fixture();
  f.runtime.reportCenter('desktop', { x: 0.7, y: 0.4 }, 'topology-a', 1_000_000);
  f.advance(60_000);
  f.runtime.tick();
  assert.equal(f.runtime.snapshot().desktop.remainingMs, 3_540_000);
  f.runtime.dispose();

  f.advance(24 * 60 * 60 * 1000);
  const restored = new GroupingCenterRuntime({
    file: join(f.dir, 'grouping-center.json'),
    intervalSec: () => 3600,
    isActive: () => true,
    onChange: () => {},
    now: f.getNow,
  });
  assert.deepEqual(restored.snapshot().desktop.center, { x: 0.7, y: 0.4 });
  assert.equal(restored.snapshot().desktop.remainingMs, 3_540_000);
  restored.dispose();
});

test('聚集不活跃时暂停倒计时', () => {
  const f = fixture();
  f.runtime.reportCenter('web', { x: 0.4, y: 0.6 }, 'viewport-a', 1_000_000);
  f.setActive(false);
  f.advance(120_000);
  f.runtime.tick();
  assert.equal(f.runtime.snapshot().web.remainingMs, 3_600_000);
});

test('中心墙上时间超过一周时强制重建', () => {
  const f = fixture();
  f.runtime.reportCenter('desktop', { x: 0.2, y: 0.3 }, 'topology-a', 1_000_000);
  f.advance(GROUP_CENTER_MAX_AGE_MS);
  f.runtime.tick();
  const state = f.runtime.snapshot().desktop;
  assert.equal(state.center, null);
  assert.ok(state.generation > 1_000_000);
});

test('缩短刷新周期时夹取剩余时间，换拓扑时接受新中心', () => {
  const f = fixture({ intervalSec: 3600 });
  f.runtime.reportCenter('desktop', { x: 0.2, y: 0.3 }, 'topology-a', 1_000_000);
  f.setInterval(1800);
  f.runtime.tick();
  assert.equal(f.runtime.snapshot().desktop.remainingMs, 1_800_000);

  const moved = f.runtime.reportCenter('desktop', { x: 0.8, y: 0.7 }, 'topology-b', 1_000_000);
  assert.deepEqual(moved.center, { x: 0.8, y: 0.7 });
  assert.equal(moved.remainingMs, 1_800_000);
});

test('损坏状态回退为空状态而不阻断启动', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-grouping-center-bad-'));
  dirs.push(dir);
  const file = join(dir, 'grouping-center.json');
  writeFileSync(file, '{ broken', 'utf8');
  const warnings: string[] = [];
  const runtime = new GroupingCenterRuntime({
    file,
    intervalSec: () => 3600,
    isActive: () => false,
    onChange: () => {},
    warn: (message) => warnings.push(message),
    now: () => 1_000_000,
  });
  assert.equal(runtime.snapshot().desktop.center, null);
  assert.equal(warnings.length, 1);
});

test('首次没有状态文件时静默创建，不误报损坏', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-grouping-center-new-'));
  dirs.push(dir);
  const warnings: string[] = [];
  const runtime = new GroupingCenterRuntime({
    file: join(dir, 'grouping-center.json'),
    intervalSec: () => 3600,
    isActive: () => false,
    onChange: () => {},
    warn: (message) => warnings.push(message),
    now: () => 1_000_000,
  });
  assert.equal(runtime.snapshot().desktop.center, null);
  assert.deepEqual(warnings, []);
});
