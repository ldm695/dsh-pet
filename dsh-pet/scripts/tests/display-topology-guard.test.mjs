import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  DISPLAY_SYNC_DEBOUNCE_MS,
  TOPOLOGY_SETTLE_SUPPRESS_MS,
  createTopologyGuard,
} = require('../../runtime/electron-helper/main/display-topology-guard.js');
const { createConfineAutoDisabler } = require('../../runtime/electron-helper/main/confine-auto-disabler.js');
const {
  geometrySignature,
  rectIntersectsAnyDisplay,
  clampWindowToActiveDisplays,
} = require('../../runtime/electron-helper/main/display-geometry.js');
const { createDisplaySync } = require('../../runtime/electron-helper/main/displays.js');
const {
  DEFAULT_DEBOUNCE_MS,
  createExternalMoveTracker,
  attachExternalMoveWatcher,
} = require('../../runtime/electron-helper/main/external-move-sync.js');

const GEO_TWO_SCREENS = {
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

const GEO_ONE_SCREEN = {
  hull: { x: 0, y: 0, width: 1920, height: 1080 },
  areas: [{ x: 0, y: 0, width: 1920, height: 1080 }],
  workAreas: [{ x: 0, y: 0, width: 1920, height: 1040 }],
};

test('topology guard blocks bounds during transition and outside active displays', () => {
  const guard = createTopologyGuard({ initialGeo: GEO_TWO_SCREENS });
  const primaryOnly = [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }];
  const onPrimary = { x: 100, y: 100, width: 200, height: 200 };
  const onDisconnectedSecondary = { x: 2200, y: 100, width: 200, height: 200 };

  assert.equal(guard.canApplyBounds(onPrimary, primaryOnly), true);
  assert.equal(guard.canApplyBounds(onDisconnectedSecondary, primaryOnly), false);
  assert.equal(guard.canApplyBounds(onPrimary, []), false);

  assert.equal(guard.beginTransition(), true);
  assert.equal(guard.beginTransition(), false);
  assert.equal(guard.isPending(), true);
  assert.equal(guard.canApplyBounds(onPrimary, primaryOnly), false);

  assert.notEqual(geometrySignature(GEO_TWO_SCREENS), '');
  assert.notEqual(geometrySignature(GEO_TWO_SCREENS), geometrySignature(GEO_ONE_SCREEN));
  guard.deferBounds(1, onPrimary);
  assert.equal(guard.settle(GEO_TWO_SCREENS), false);
  assert.deepEqual(guard.takeDeferredBounds(), [[1, onPrimary]]);
  assert.equal(guard.isPending(), false);
  assert.equal(guard.canApplyBounds(onPrimary, primaryOnly), true);

  assert.equal(guard.beginTransition(), true);
  guard.deferBounds(1, onPrimary);
  assert.equal(guard.settle(GEO_ONE_SCREEN), true);
  assert.deepEqual(guard.takeDeferredBounds(), []);
  assert.equal(guard.getLastSignature(), geometrySignature(GEO_ONE_SCREEN));
  assert.equal(rectIntersectsAnyDisplay(onDisconnectedSecondary, primaryOnly), false);
});

test('createDisplaySync debounces bursts and skips broadcast when geometry reverts', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const listeners = new Map();
  const sent = [];
  let currentGeo = GEO_TWO_SCREENS;
  let clearedBoundsCount = 0;

  const win = {
    id: 1,
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      send: (channel, payload) => sent.push([channel, payload]),
    },
  };

  const screen = {
    on(event, fn) {
      listeners.set(event, fn);
    },
  };
  const petWindows = {
    geometry: () => currentGeo,
    keepOffTaskbar: () => {},
    closeAll: () => {},
    create: () => {},
    state: {
      windows: new Map([['main', win]]),
      lastRequestedBounds: {
        clear: () => {
          clearedBoundsCount += 1;
        },
      },
    },
  };
  const dpi = {
    forcedScale: 0,
    primaryScale: 1,
    probePrimaryScaleAsync: async () => 1,
    writeCachedPrimaryScale: () => true,
    setPrimaryScale: () => {},
  };

  let topologyChangedCount = 0;
  const sync = createDisplaySync({
    screen,
    petWindows,
    dpi,
    onTopologyChanged: () => {
      topologyChangedCount += 1;
    },
  });
  assert.equal(sync.topologyGuard.isPending(), false);

  // Simulate transient disconnect then quick reconnect within debounce window
  currentGeo = GEO_ONE_SCREEN;
  listeners.get('display-removed')();
  t.mock.timers.tick(300);
  assert.equal(sync.topologyGuard.isPending(), true);
  assert.deepEqual(sent, [['pet:topology-pending', true]]);

  currentGeo = GEO_TWO_SCREENS;
  listeners.get('display-added')();
  t.mock.timers.tick(DISPLAY_SYNC_DEBOUNCE_MS);

  assert.equal(sync.topologyGuard.isPending(), false);
  assert.equal(clearedBoundsCount, 0);
  assert.equal(topologyChangedCount, 0);
  assert.deepEqual(sent, [
    ['pet:topology-pending', true],
    ['pet:topology-pending', false],
  ]);

  // Simulate persistent disconnect: broadcasts pet:displays once after debounce
  sent.length = 0;
  currentGeo = GEO_ONE_SCREEN;
  listeners.get('display-removed')();
  t.mock.timers.tick(DISPLAY_SYNC_DEBOUNCE_MS);

  assert.equal(sync.topologyGuard.isPending(), false);
  assert.equal(clearedBoundsCount, 1);
  assert.equal(topologyChangedCount, 1);
  assert.deepEqual(sent, [
    ['pet:topology-pending', true],
    ['pet:displays', GEO_ONE_SCREEN],
  ]);
});

test('createConfineAutoDisabler parses hostRequest response body and silently saves confineToScreen=false', async () => {
  const requests = [];
  let disabledCount = 0;
  const samplePets = [
    {
      id: 'main',
      name: 'main',
      size: 480,
      balanceEnabled: true,
      desktopVisible: true,
      webVisible: true,
      position: { corner: 'bottom-right', marginX: 20, marginY: 20 },
    },
  ];
  const disable = createConfineAutoDisabler({
    petRoute: '/dsh-pet',
    hostRequest: async (method, url, body) => {
      requests.push({ method, url, body });
      if (method === 'GET') {
        return { status: 200, body: JSON.stringify({ main: { pets: samplePets, confineToScreen: true } }) };
      }
      return { status: 200, body: JSON.stringify({ main: { pets: samplePets, confineToScreen: false } }) };
    },
    onDisabled: () => {
      disabledCount += 1;
    },
  });

  const ok = await disable();
  assert.equal(ok, true);
  assert.equal(disabledCount, 1);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].method, 'GET');
  assert.equal(requests[0].url, '/dsh-pet/config');
  assert.equal(requests[1].method, 'PUT');
  assert.equal(requests[1].url, '/dsh-pet/config?deferRestart=1');
  assert.deepEqual(JSON.parse(requests[1].body), { pets: samplePets, confineToScreen: false });
});

test('clampWindowToActiveDisplays keeps visible windows untouched and recovers off-screen/oversized settings windows', () => {
  const primary = {
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  };

  // Window already comfortably inside primary display -> null (no move)
  assert.equal(
    clampWindowToActiveDisplays({ x: 200, y: 120, width: 1040, height: 800 }, [primary], primary.workArea),
    null,
  );

  // Window stranded on disconnected secondary screen -> centered into primary work area
  assert.deepEqual(
    clampWindowToActiveDisplays({ x: 2400, y: 100, width: 1040, height: 800 }, [primary], primary.workArea),
    { x: 440, y: 120, width: 1040, height: 800 },
  );

  // Window larger than smaller fallback display -> clamped to fit work area
  assert.deepEqual(
    clampWindowToActiveDisplays(
      { x: 2400, y: 100, width: 2200, height: 1200 },
      [{ workArea: { x: 0, y: 0, width: 1280, height: 720 } }],
      { x: 0, y: 0, width: 1280, height: 720 },
    ),
    { x: 0, y: 0, width: 1280, height: 720 },
  );
});

test('topology guard suppresses external move events during transition and post-settle cooldown', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { EventEmitter } = require('node:events');
  let clock = 1000;
  const guard = createTopologyGuard({
    initialGeo: GEO_TWO_SCREENS,
    settleSuppressMs: TOPOLOGY_SETTLE_SUPPRESS_MS,
    now: () => clock,
  });

  assert.equal(guard.isExternalMoveSuppressed(), false);
  guard.beginTransition();
  assert.equal(guard.isExternalMoveSuppressed(), true);

  guard.settle(GEO_ONE_SCREEN);
  assert.equal(guard.isPending(), false);
  assert.equal(guard.isExternalMoveSuppressed(), true, 'cooldown stays active right after settle');

  const win = new EventEmitter();
  win.id = 9;
  win.isDestroyed = () => false;
  win.isMinimized = () => false;
  let bounds = { x: 200, y: 200, width: 320, height: 180 };
  win.getContentBounds = () => ({ ...bounds });

  const tracker = createExternalMoveTracker();
  tracker.markProgrammatic(win.id, { ...bounds });
  const received = [];
  const stop = attachExternalMoveWatcher({
    win,
    tracker,
    isReady: () => true,
    isSuppressed: () => guard.isExternalMoveSuppressed(),
    onExternalMove: (next) => received.push(next),
  });

  // Trailing OS edge clamp / WM_MOVE right after topology settle is ignored during cooldown
  clock += 200;
  bounds = { x: 185, y: 200, width: 320, height: 180 };
  win.emit('move');
  t.mock.timers.tick(DEFAULT_DEBOUNCE_MS + 20);
  assert.equal(received.length, 0);

  // After cooldown expires, genuine external jump is forwarded as usual
  clock += TOPOLOGY_SETTLE_SUPPRESS_MS;
  assert.equal(guard.isExternalMoveSuppressed(), false);
  bounds = { x: 600, y: 300, width: 320, height: 180 };
  win.emit('move');
  t.mock.timers.tick(DEFAULT_DEBOUNCE_MS + 20);
  assert.deepEqual(received, [{ x: 600, y: 300, width: 320, height: 180 }]);

  stop();
});
