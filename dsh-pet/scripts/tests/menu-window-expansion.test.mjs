import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Module = require('node:module');

function loadRegisterIpc() {
  class MockBrowserWindow {
    static fromWebContents(sender) {
      return sender?.window ?? null;
    }
  }
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return { BrowserWindow: MockBrowserWindow, desktopCapturer: {} };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    return require('../../runtime/electron-helper/main/ipc.js').registerIpc;
  } finally {
    Module._load = originalLoad;
  }
}

function setup(bounds) {
  const registerIpc = loadRegisterIpc();
  const handlers = new Map();
  const listeners = new Map();
  const calls = [];
  const closedHandlers = [];
  const win = {
    id: 41,
    bounds: { ...bounds },
    isDestroyed: () => false,
    getContentBounds() {
      return { ...this.bounds };
    },
    setContentBounds(next) {
      this.bounds = { ...next };
      calls.push({ ...next });
    },
    once(event, callback) {
      if (event === 'closed') closedHandlers.push(callback);
    },
  };
  const ipcMain = {
    on(name, callback) {
      listeners.set(name, callback);
    },
    handle(name, callback) {
      handlers.set(name, callback);
    },
  };
  const petWindows = {
    state: {
      lastRequestedBounds: new Map(),
      winMargins: new Map(),
      windows: new Map(),
      petStates: new Map(),
      inputRegions: new Map(),
      inputBusy: new Map(),
    },
    updatePetState() {},
    setWindowIgnore() {},
  };
  registerIpc({
    app: { on() {} },
    ipcMain,
    petWindows,
    shell: { openExternal: async () => {} },
    screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 3840, height: 2160 } }) },
    settingsDpiScale: 1,
    openTarget: 'standalone',
    petRoute: '/dsh-pet',
  });
  return { handlers, listeners, calls, closedHandlers, petWindows, win, event: { sender: { window: win } } };
}

test('negative-x pet window expands to the work-area right edge and restores exact bounds', async () => {
  const original = { x: -180, y: 1509, width: 520, height: 434 };
  const { handlers, listeners, calls, petWindows, win, event } = setup(original);
  const expand = handlers.get('pet:menu-window-expand');
  const restore = handlers.get('pet:menu-window-restore');

  assert.equal(await expand(event), true);
  assert.deepEqual(win.getContentBounds(), { ...original, width: 4020 });
  assert.equal(await expand(event), true, 'repeated expand is idempotent');
  assert.equal(calls.length, 1);

  listeners.get('pet:set-bounds')(event, { x: 0, y: 0, width: 300, height: 400 });
  assert.equal(calls.length, 1, 'regular follow updates must not shrink the expanded window');

  assert.equal(await restore(event), true);
  assert.deepEqual(win.getContentBounds(), original);
  assert.equal(petWindows.state.lastRequestedBounds.get(win.id), '-180,1509,520,434');
  assert.equal(await restore(event), false, 'a second restore has no stale bounds');
});

test('does not expand when the window does not intersect the work area or has no room on the right', async () => {
  const fullyOffscreen = setup({ x: -5000, y: 100, width: 300, height: 400 });
  assert.equal(await fullyOffscreen.handlers.get('pet:menu-window-expand')(fullyOffscreen.event), false);
  assert.equal(fullyOffscreen.calls.length, 0);

  const noRightSpace = setup({ x: 3700, y: 100, width: 300, height: 400 });
  assert.equal(await noRightSpace.handlers.get('pet:menu-window-expand')(noRightSpace.event), false);
  assert.equal(noRightSpace.calls.length, 0);
});
