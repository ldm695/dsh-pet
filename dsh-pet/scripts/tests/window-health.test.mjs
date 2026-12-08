import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  WINDOW_HEALTH_CHECK_DELAY_MS,
  REBUILD_COOLDOWN_MS,
  createWindowHealthChecker,
} = require('../../runtime/electron-helper/main/window-health.js');
const { inspectWindowHealth } = require('../../runtime/electron-helper/main/window-health-evaluation.js');
const { DISPLAY_SYNC_DEBOUNCE_MS } = require('../../runtime/electron-helper/main/display-topology-guard.js');
const { createDisplaySync } = require('../../runtime/electron-helper/main/displays.js');

const PRIMARY_DISPLAY = [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }];

test('inspectWindowHealth detects minimized, size mismatch, zoom drift, offscreen, and skips expanded menu', () => {
  const expected = { x: 100, y: 100, width: 480, height: 480 };

  assert.equal(
    inspectWindowHealth({
      bounds: { x: 100, y: 100, width: 484, height: 476 },
      expectedBounds: expected,
      displays: PRIMARY_DISPLAY,
      zoomFactor: 1.5,
      expectedScale: 1.5,
    }).ok,
    true,
  );

  // Expanded menu window intentionally widens width -> healthy
  assert.equal(
    inspectWindowHealth({
      bounds: { x: 100, y: 100, width: 1400, height: 480 },
      expectedBounds: expected,
      displays: PRIMARY_DISPLAY,
      menuExpanded: true,
    }).ok,
    true,
  );

  assert.equal(
    inspectWindowHealth({ bounds: expected, expectedBounds: expected, displays: PRIMARY_DISPLAY, minimized: true })
      .reason,
    'minimized',
  );
  assert.equal(
    inspectWindowHealth({
      bounds: { x: 100, y: 100, width: 720, height: 720 },
      expectedBounds: expected,
      displays: PRIMARY_DISPLAY,
    }).reason,
    'size-mismatch',
  );
  assert.equal(
    inspectWindowHealth({
      bounds: expected,
      expectedBounds: expected,
      displays: PRIMARY_DISPLAY,
      zoomFactor: 1.0,
      expectedScale: 1.5,
    }).reason,
    'zoom-drift',
  );
  assert.equal(
    inspectWindowHealth({
      bounds: { x: 2400, y: 100, width: 480, height: 480 },
      expectedBounds: expected,
      displays: PRIMARY_DISPLAY,
    }).reason,
    'offscreen',
  );
});

test('createWindowHealthChecker heals soft issues in place, rebuilds persistent distortion, and enforces cooldown', () => {
  let now = 10_000;
  const checker = createWindowHealthChecker({ now: () => now });
  const expected = { x: 200, y: 200, width: 480, height: 480 };

  // 1. Soft-recoverable: minimized + zoom drift + wrong size -> healed in place without rebuild
  let minimized = true;
  let zoom = 1.0;
  let bounds = { x: 200, y: 200, width: 720, height: 720 };
  const marked = [];
  const rebuilt = [];
  const healableWin = {
    id: 1,
    isDestroyed: () => false,
    isMinimized: () => minimized,
    restore: () => {
      minimized = false;
    },
    getContentBounds: () => ({ ...bounds }),
    setContentBounds: (next) => {
      bounds = { ...next };
    },
    webContents: {
      isDestroyed: () => false,
      isCrashed: () => false,
      getZoomFactor: () => zoom,
      setZoomFactor: (z) => {
        zoom = z;
      },
    },
  };

  const r1 = checker.checkAndHeal({
    petId: 'main',
    win: healableWin,
    expectedBounds: expected,
    displays: PRIMARY_DISPLAY,
    expectedScale: 1.5,
    markProgrammaticBounds: (_w, rect) => marked.push(rect),
    onRebuild: (id, reason) => rebuilt.push([id, reason]),
  });
  assert.deepEqual(r1, { status: 'healed', reason: 'minimized' });
  assert.equal(rebuilt.length, 0);
  assert.equal(marked.length, 1);
  assert.equal(zoom, 1.5);
  assert.deepEqual(bounds, expected);

  // 2. Unrecoverable distortion (OS ignores setContentBounds) -> triggers single-window rebuild
  const stuckWin = {
    id: 2,
    isDestroyed: () => false,
    isMinimized: () => false,
    getContentBounds: () => ({ x: 200, y: 200, width: 720, height: 720 }),
    setContentBounds: () => {},
    webContents: {
      isDestroyed: () => false,
      isCrashed: () => false,
      getZoomFactor: () => 1.5,
      setZoomFactor: () => {},
    },
  };

  const r2 = checker.checkAndHeal({
    petId: 'pet-2',
    win: stuckWin,
    expectedBounds: expected,
    displays: PRIMARY_DISPLAY,
    expectedScale: 1.5,
    onRebuild: (id, reason) => rebuilt.push([id, reason]),
  });
  assert.deepEqual(r2, { status: 'rebuilt', reason: 'size-mismatch' });
  assert.deepEqual(rebuilt, [['pet-2', 'size-mismatch']]);

  // 3. Second failure within cooldown -> skipped
  now += 1000;
  const r3 = checker.checkAndHeal({
    petId: 'pet-2',
    win: stuckWin,
    expectedBounds: expected,
    displays: PRIMARY_DISPLAY,
    expectedScale: 1.5,
    onRebuild: (id, reason) => rebuilt.push([id, reason]),
  });
  assert.deepEqual(r3, { status: 'cooldown-skipped', reason: 'size-mismatch' });
  assert.equal(rebuilt.length, 1);

  // 4. After cooldown -> allowed again
  now += REBUILD_COOLDOWN_MS;
  const r4 = checker.checkAndHeal({
    petId: 'pet-2',
    win: stuckWin,
    expectedBounds: expected,
    displays: PRIMARY_DISPLAY,
    expectedScale: 1.5,
    onRebuild: (id, reason) => rebuilt.push([id, reason]),
  });
  assert.deepEqual(r4, { status: 'rebuilt', reason: 'size-mismatch' });
  assert.equal(rebuilt.length, 2);
});

test('createDisplaySync schedules verifyWindowHealth after topology settles', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const listeners = new Map();
  let healthCalls = 0;
  let geo = {
    hull: { x: 0, y: 0, width: 3840, height: 1080 },
    areas: [
      { x: 0, y: 0, width: 1920, height: 1080 },
      { x: 1920, y: 0, width: 1920, height: 1080 },
    ],
    workAreas: [
      { x: 0, y: 0, width: 1920, height: 1040 },
      { x: 1920, y: 0, width: 1920, height: 1040 },
    ],
  };

  const screen = {
    on: (ev, fn) => listeners.set(ev, fn),
    getAllDisplays: () => PRIMARY_DISPLAY,
  };
  const petWindows = {
    geometry: () => geo,
    keepOffTaskbar: () => {},
    closeAll: () => {},
    create: () => {},
    verifyWindowHealth: () => {
      healthCalls += 1;
    },
    state: {
      windows: new Map(),
      lastRequestedBounds: { clear: () => {} },
    },
  };
  const dpi = {
    forcedScale: 0,
    primaryScale: 1,
    probePrimaryScaleAsync: async () => 1,
    writeCachedPrimaryScale: () => true,
    setPrimaryScale: () => {},
  };

  createDisplaySync({ screen, petWindows, dpi });
  geo = {
    hull: { x: 0, y: 0, width: 1920, height: 1080 },
    areas: [{ x: 0, y: 0, width: 1920, height: 1080 }],
    workAreas: [{ x: 0, y: 0, width: 1920, height: 1040 }],
  };
  listeners.get('display-removed')();
  t.mock.timers.tick(DISPLAY_SYNC_DEBOUNCE_MS);
  assert.equal(healthCalls, 0);

  t.mock.timers.tick(WINDOW_HEALTH_CHECK_DELAY_MS);
  assert.equal(healthCalls, 1);
});
