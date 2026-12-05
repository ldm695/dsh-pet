/**
 * 1. 零纵坐标边距回到初始位置（bottom-right / marginY=0）时不误触发边缘回归；
 * 2. 右键菜单根据 canQuit 能力显示「退出桌宠」并在睡眠态下也可安全触发退出 IPC。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const Module = require('node:module');

const sharedCoreScript = readFileSync(new URL('../../runtime/electron-helper/shared-core.js', import.meta.url), 'utf8');
const spriteScript = readFileSync(new URL('../../runtime/electron-helper/sprite.js', import.meta.url), 'utf8');
const windowFitScript = readFileSync(
  new URL('../../runtime/electron-helper/sprite/window-fit.js', import.meta.url),
  'utf8',
);
const containmentScript = readFileSync(
  new URL('../../runtime/electron-helper/sprite/display-containment.js', import.meta.url),
  'utf8',
);
const menuScript = readFileSync(new URL('../../runtime/electron-helper/sprite/menu.js', import.meta.url), 'utf8');

function createHomeSprite(size, marginY = 0) {
  const panel = { x: 0, y: 0, width: 3840, height: 2160 };
  const view = { x: 0, y: 0, w: 3840, h: 2160 };
  const context = {
    navigator: { platform: 'Win32', userAgent: 'test' },
    Math,
    Number,
    Object,
    Array,
    String,
    Boolean,
    Promise,
    Date,
    console,
    BASE: 'http://127.0.0.1:3080/dsh-pet-7340',
    ORIGIN: 'http://127.0.0.1:3080',
    OPEN_TARGET: 'standalone',
    CONFIG: { topInsetRatio: 0, isWindowClampedToWorkArea: true },
    VIEW: view,
    AREAS: [panel],
    WORK_AREAS: [panel],
    PANELS: [panel],
    PRIMARY_AREA: panel,
    WINDOW_MARGIN_RATIO: 0.25,
    toLocal: (n) => n,
    toScreen: (n) => n,
    window: { __dshPetDebug: {}, petBridge: null },
  };
  runInNewContext(sharedCoreScript, context);
  context.S = context.PetShared || context.window.PetShared;

  const proto = runInNewContext(
    `${spriteScript}\n${windowFitScript}\n${containmentScript}\n${menuScript}\nPetSprite.prototype`,
    context,
  );
  const sprite = Object.create(proto);
  const height = (size * 9) / 16;
  const bottomPad = (height * (context.S.CANVAS_H - context.S.FEET_Y)) / context.S.CANVAS_H;

  Object.assign(sprite, {
    pet: {
      id: 'main',
      name: '小桌宠',
      size,
      fixedEnabled: false,
      horizontalOnly: true,
      position: { corner: 'bottom-right', marginX: 0, marginY },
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
    margin: { t: 80, r: 80, b: 80, l: 80 },
    winOffset: { x: 80, y: 80 },
    el: { style: { left: '0px', top: '0px' }, isConnected: true },
    animations: {
      idle: ['idle-a'],
      moves: { default: { minDist: 80, maxDist: 160, leadSec: 0.2, tailSec: 0.2 }, actions: [{ name: 'walk-a' }] },
      drag: [],
      clicks: [],
      turn: [],
      sleep: ['sleep-start', 'sleep-loop', 'sleep-end'],
    },
    dragState: { active: false },
    throwRef: null,
    throwState: null,
    posFollow: null,
    moveRef: null,
    pendingMove: null,
    activeMoveState: null,
    moveAnim: null,
    headlessMoveTimer: null,
    headlessRoute: null,
    customPos: null,
    topologyAnchor: null,
    displayCorrectionPending: false,
    displayCorrectionAfterMove: false,
    displayReturnReason: null,
    displayReturnWakePending: false,
    sleeping: false,
    frozen: false,
    tipOn: false,
    menuOpen: false,
    menuOpening: false,
    menuItems: [],
    pos: { x: 0, y: 0 },
    stopThrow() {},
    stopMove() {
      return false;
    },
    finishMoveTarget() {},
    reportMoveTarget() {},
    beginMoveTarget() {},
    markPoseDirty() {},
    switchTo() {},
    renderTip() {},
    setInteractive() {},
    syncInputBusy() {},
    syncInputRegions() {},
    inputBusy: () => false,
    visibleClampRect: () => ({ x: 0, y: 0, width: 3840, height: 2160 }),
  });

  return { sprite, context, panel };
}

test('零纵坐标边距回到初始位置不触发边缘回归，真正拖出底边时仍正常回归', () => {
  // 测试整尺寸与带 .5 高度尺寸（200 * 9/16 = 112.5）
  for (const size of [462, 200]) {
    const { sprite, context, panel } = createHomeSprite(size, 0);
    // 先模拟曾被拖到屏幕中间后点击「回到初始位置」
    sprite.customPos = { rx: 0.5, ry: 0.5 };
    sprite.goHome();

    assert.equal(sprite.customPos, null, `size=${size} 回到初始位置后保持角落模式`);
    assert.equal(sprite.pendingMove, null, `size=${size} 不得在零边距初始位触发边缘回归`);
    assert.equal(sprite.displayReturnReason, null);
    assert.ok(sprite.pos.y + sprite.height <= panel.height, `size=${size} 底部贴合屏幕底沿`);

    // 真正把宠物下半身拖出底边 60px 时仍会触发边缘回归
    sprite.pos = { x: 1000, y: panel.height - sprite.height + 60 };
    context.window.__dshPetDebug.displayCorrection = null;
    assert.equal(sprite.startDisplayContainmentMove(), true);
    assert.equal(sprite.pendingMove.displayReturn, true);
  }
});

test('右键菜单在可退出模式显示「退出桌宠」，并在睡眠态放行退出 IPC', async () => {
  const { sprite, context } = createHomeSprite(320, 20);
  let mountedTree = null;
  let quitCalls = 0;

  context.S.mountContextMenu = ({ tree }) => {
    mountedTree = tree;
    return { close() {} };
  };
  context.window.petBridge = {
    standaloneAiReady: async () => false,
    canQuitApp: async () => true,
    quitApp: () => {
      quitCalls += 1;
    },
  };

  await sprite.onContextMenu({ preventDefault() {}, clientX: 100, clientY: 100 });
  const tailQuit = mountedTree.find((item) => item.action === 'quit');
  assert.equal(tailQuit?.label, '退出桌宠');
  assert.equal(tailQuit?.action, 'quit');

  // 即使在睡觉中点击「退出桌宠」也必须直接触发退出，而不是播拒醒台词
  sprite.sleeping = true;
  sprite.onMenuAction(tailQuit);
  assert.equal(quitCalls, 1);

  // canQuitApp 为 false（如 DSH 插件宿主内）时不出现退出项
  mountedTree = null;
  sprite.sleeping = false;
  context.window.petBridge.canQuitApp = async () => false;
  await sprite.onContextMenu({ preventDefault() {}, clientX: 100, clientY: 100 });
  assert.equal(
    mountedTree.some((item) => item.action === 'quit'),
    false,
  );
});

test('main/ipc 校验宠物窗口来源后转发 pet:can-quit 与 pet:quit-app', async () => {
  class MockBrowserWindow {
    static fromWebContents(sender) {
      return sender?.window ?? null;
    }
  }
  const originalLoad = Module._load;
  let registerIpc;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return { BrowserWindow: MockBrowserWindow, desktopCapturer: {} };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    registerIpc = require('../../runtime/electron-helper/main/ipc.js').registerIpc;
  } finally {
    Module._load = originalLoad;
  }

  const handlers = new Map();
  const listeners = new Map();
  const petWin = { id: 10, isDestroyed: () => false };
  const otherWin = { id: 99, isDestroyed: () => false };
  let quitCount = 0;

  registerIpc({
    app: { on() {} },
    ipcMain: {
      handle: (name, fn) => handlers.set(name, fn),
      on: (name, fn) => listeners.set(name, fn),
    },
    petWindows: {
      state: { windows: new Map([['main', petWin]]) },
      setExternalMoveSuppressor() {},
      setMenuExpandedChecker() {},
    },
    shell: { openExternal: async () => {} },
    screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
    settingsDpiScale: 1,
    openTarget: 'standalone',
    canQuit: async () => true,
    quitApp: () => {
      quitCount += 1;
    },
  });

  assert.equal(await handlers.get('pet:can-quit')({ sender: { window: petWin } }), true);
  assert.equal(await handlers.get('pet:can-quit')({ sender: { window: otherWin } }), false);
  listeners.get('pet:quit-app')({ sender: { window: otherWin } });
  assert.equal(quitCount, 0);
  listeners.get('pet:quit-app')({ sender: { window: petWin } });
  assert.equal(quitCount, 1);
});
