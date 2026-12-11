import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { createDisplayVisualController } =
  require('../../runtime/electron-helper/main/display-visual-controller.js') as {
    createDisplayVisualController(options: {
      ipcMain: EventEmitter;
      platform: string;
      initialPriority: string;
      getWindows(): FakeWindow[];
      getDisplayAreas?(): Rect[] | null;
      getZoomFactor?(win: FakeWindow): number;
      now?(): number;
    }): {
      syncWindow(win: FakeWindow, bounds: Rect): { hidden: boolean; stableKind: string } | null;
      setOccludedDisplayAreas(areas: Rect[], ready?: boolean): void;
      getWindowState(win: FakeWindow): { bodyTarget: boolean | null; kind: string; regions: Rect[] } | null;
      removeWindow(win: FakeWindow): void;
    };
  };

type Rect = { x: number; y: number; width: number; height: number };
type DisplayPayload = { id?: string | number; transitionId?: number; regions?: Rect[] };
const readSource = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

class FakeWebContents {
  readonly id: number;
  destroyed = false;
  readonly sent: Array<{ channel: string; payload: DisplayPayload }> = [];
  private readonly ipcMain: EventEmitter;

  constructor(id: number, ipcMain: EventEmitter) {
    this.id = id;
    this.ipcMain = ipcMain;
  }

  isDestroyed() {
    return this.destroyed;
  }

  getZoomFactor() {
    return 1;
  }

  send(channel: string, payload: DisplayPayload) {
    this.sent.push({ channel, payload });
    if (channel === 'pet:fullscreen-visibility-transition') {
      queueMicrotask(() => this.ipcMain.emit('pet:fullscreen-transition-complete', { sender: this }, payload.id));
    }
    if (channel === 'pet:display-clip-mask' && Number.isSafeInteger(payload.transitionId)) {
      queueMicrotask(() =>
        this.ipcMain.emit('pet:display-clip-transition-complete', { sender: this }, payload.transitionId),
      );
    }
  }
}

class FakeWindow {
  readonly id = 1;
  destroyed = false;
  visible = true;
  bareBounds: Rect = { x: 0, y: 0, width: 1920, height: 1080 };
  shapes: Rect[][] = [];
  private readonly contents: FakeWebContents;

  constructor(ipcMain: EventEmitter) {
    this.contents = new FakeWebContents(10, ipcMain);
  }

  get webContents() {
    if (this.destroyed) throw new Error('Object has been destroyed');
    return this.contents;
  }

  isDestroyed() {
    return this.destroyed;
  }

  isVisible() {
    return this.visible;
  }

  getBounds() {
    return this.bareBounds;
  }

  getContentBounds() {
    return this.bareBounds;
  }

  setShape(shape: Rect[]) {
    this.shapes.push(shape);
  }

  showInactive() {
    this.visible = true;
  }

  hide() {
    this.visible = false;
  }
}

function flushAsync() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

describe('显示视觉控制器', () => {
  test('逐帧移动会立即更新局部 Region，完全遮挡经过滞回后隐藏', async () => {
    const ipcMain = new EventEmitter();
    const win = new FakeWindow(ipcMain);
    let clock = 0;
    const controller = createDisplayVisualController({
      ipcMain,
      platform: 'win32',
      initialPriority: 'always-on-top',
      getWindows: () => [win],
      now: () => clock,
    });
    ipcMain.emit('pet:motion-preference', { sender: win.webContents }, true);

    win.bareBounds = { x: 1600, y: 200, width: 600, height: 400 };
    controller.setOccludedDisplayAreas([{ x: 0, y: 0, width: 1920, height: 1080 }]);
    controller.syncWindow(win, { x: 1600, y: 200, width: 600, height: 400 });
    assert.equal(controller.getWindowState(win)?.kind, 'partial');
    assert.deepEqual(win.shapes[win.shapes.length - 1], [{ x: 320, y: 0, width: 280, height: 400 }]);

    controller.syncWindow(win, { x: 1400, y: 200, width: 600, height: 400 });
    assert.deepEqual(win.shapes[win.shapes.length - 1], [{ x: 520, y: 0, width: 80, height: 400 }]);

    clock = 10;
    assert.equal(controller.syncWindow(win, { x: 1200, y: 300, width: 400, height: 300 })?.stableKind, 'partial');
    assert.equal(controller.getWindowState(win)?.bodyTarget, false);

    clock = 75;
    const covered = controller.syncWindow(win, { x: 1200, y: 300, width: 400, height: 300 });
    assert.equal(covered?.stableKind, 'covered');
    assert.equal(controller.getWindowState(win)?.bodyTarget, true);
    await flushAsync();
    assert.equal(win.visible, false);
  });

  test('完全遮挡解除后以最新部分 Region 渐显', async () => {
    const ipcMain = new EventEmitter();
    const win = new FakeWindow(ipcMain);
    let clock = 0;
    const controller = createDisplayVisualController({
      ipcMain,
      platform: 'win32',
      initialPriority: 'always-on-top',
      getWindows: () => [win],
      now: () => clock,
    });
    ipcMain.emit('pet:motion-preference', { sender: win.webContents }, true);
    const occupied = { x: 0, y: 0, width: 1920, height: 1080 };
    win.bareBounds = { x: 1200, y: 300, width: 400, height: 300 };
    controller.setOccludedDisplayAreas([occupied]);
    controller.syncWindow(win, { x: 1200, y: 300, width: 400, height: 300 });
    await flushAsync();
    assert.equal(win.visible, false);

    clock = 100;
    controller.syncWindow(win, { x: 1600, y: 200, width: 600, height: 400 });
    assert.equal(win.visible, false, '滞回期间保持完全隐藏');

    clock = 165;
    const partial = controller.syncWindow(win, { x: 1600, y: 200, width: 600, height: 400 });
    assert.equal(partial?.stableKind, 'partial');
    assert.deepEqual(win.shapes[win.shapes.length - 1], [{ x: 320, y: 0, width: 280, height: 400 }]);
    await flushAsync();
    assert.equal(win.visible, true);
  });

  test('连接处移动短暂离开遮挡时保持已提交裁切，超过滞回后才渐显', () => {
    const ipcMain = new EventEmitter();
    const win = new FakeWindow(ipcMain);
    let clock = 0;
    const controller = createDisplayVisualController({
      ipcMain,
      platform: 'win32',
      initialPriority: 'always-on-top',
      getWindows: () => [win],
      now: () => clock,
    });
    ipcMain.emit('pet:motion-preference', { sender: win.webContents }, true);

    win.bareBounds = { x: 1600, y: 200, width: 600, height: 400 };
    controller.setOccludedDisplayAreas([{ x: 0, y: 0, width: 1920, height: 1080 }]);
    const partialShape = win.shapes[win.shapes.length - 1];
    assert.deepEqual(partialShape, [{ x: 320, y: 0, width: 280, height: 400 }]);

    clock = 10;
    const pendingClear = controller.syncWindow(win, { x: 2500, y: 200, width: 600, height: 400 });
    assert.equal(pendingClear?.stableKind, 'partial');
    assert.deepEqual(win.shapes[win.shapes.length - 1], partialShape);

    clock = 75;
    const clear = controller.syncWindow(win, { x: 2500, y: 200, width: 600, height: 400 });
    assert.equal(clear?.stableKind, 'clear');
    assert.equal(controller.getWindowState(win)?.kind, 'full');
    assert.deepEqual(win.shapes[win.shapes.length - 1], [{ x: 0, y: 0, width: 600, height: 400 }]);
  });

  test('逐帧 bounds IPC 必须进入统一视觉控制器，显示层级轮询只发布遮挡区域', () => {
    // 逐帧 bounds 的 IPC 接线已按职责拆到 pet-window-sync-ipc.js（ipc.js 只做注册）。
    const ipc = readSource('../../runtime/electron-helper/main/pet-window-sync-ipc.js');
    const windows = readSource('../../runtime/electron-helper/main/windows.js');
    const priority = readSource('../../runtime/electron-helper/main/display-priority.js');
    assert.match(ipc, /petWindows\.updateWindowDisplayShape\(win, rect\)/);
    assert.match(windows, /displayVisual\.syncWindow\(win, rect\)/);
    assert.match(windows, /displayVisual\.setOccludedDisplayAreas\(areas, true\)/);
    assert.doesNotMatch(priority, /applyVisibility/);
  });

  test('渲染遮罩按窗口缩放换算，原生 Region 保持 DIP 坐标', () => {
    const ipcMain = new EventEmitter();
    const win = new FakeWindow(ipcMain);
    win.bareBounds = { x: 800, y: 100, width: 300, height: 200 };
    const controller = createDisplayVisualController({
      ipcMain,
      platform: 'win32',
      initialPriority: 'always-on-top',
      getWindows: () => [win],
      getZoomFactor: () => 2,
      now: () => 0,
    });
    ipcMain.emit('pet:motion-preference', { sender: win.webContents }, true);
    controller.setOccludedDisplayAreas([{ x: 0, y: 0, width: 960, height: 540 }]);

    assert.deepEqual(win.shapes[win.shapes.length - 1], [{ x: 160, y: 0, width: 140, height: 200 }]);
    const masks = win.webContents.sent.filter((event) => event.channel === 'pet:display-clip-mask');
    const mask = masks[masks.length - 1];
    assert.deepEqual(mask?.payload.regions, [{ x: 0, y: 0, width: 80, height: 100 }]);
  });

  test('closed 后清理不读取已销毁窗口的 webContents', () => {
    const ipcMain = new EventEmitter();
    const win = new FakeWindow(ipcMain);
    const controller = createDisplayVisualController({
      ipcMain,
      platform: 'win32',
      initialPriority: 'always-on-top',
      getWindows: () => [win],
      now: () => 0,
    });
    controller.syncWindow(win, win.getContentBounds());
    win.destroyed = true;

    assert.doesNotThrow(() => controller.removeWindow(win));
    assert.equal(controller.getWindowState(win), null);
  });

  test('静止窗口仅收到单次遮挡/解除事件时，滞回到期定时器自动补同步隐藏与恢复', async () => {
    const ipcMain = new EventEmitter();
    const win = new FakeWindow(ipcMain);
    const display = { x: 0, y: 0, width: 1920, height: 1080 };
    win.bareBounds = { x: 400, y: 300, width: 500, height: 400 };
    const controller = createDisplayVisualController({
      ipcMain,
      platform: 'win32',
      initialPriority: 'hide-on-fullscreen-or-maximized',
      getWindows: () => [win],
      getDisplayAreas: () => [display],
    });
    ipcMain.emit('pet:motion-preference', { sender: win.webContents }, true);

    controller.setOccludedDisplayAreas([]);
    await flushAsync();
    assert.equal(win.visible, true);

    // 仅发一次遮挡（模拟 display-priority 签名去重），不再产生任何移动帧
    controller.setOccludedDisplayAreas([display]);
    assert.equal(win.visible, true, '滞回期内尚未隐藏');
    await new Promise((resolve) => setTimeout(resolve, 95));
    await flushAsync();
    assert.equal(win.visible, false, '滞回定时补同步后自动隐藏');

    // 仅发一次解除遮挡，不再产生任何移动帧
    controller.setOccludedDisplayAreas([]);
    assert.equal(win.visible, false, '解除遮挡滞回期内保持隐藏');
    await new Promise((resolve) => setTimeout(resolve, 95));
    await flushAsync();
    assert.equal(win.visible, true, '解除遮挡滞回定时补同步后自动恢复显示');

    controller.removeWindow(win);
  });

  test('带屏外透明留白的独立窗口在所在屏全屏/最大化时判为 covered 并隐藏', async () => {
    const ipcMain = new EventEmitter();
    const win = new FakeWindow(ipcMain);
    const display = { x: 0, y: 0, width: 1920, height: 1080 };
    let clock = 0;
    // 窗口位于右下角，四周 50% 透明留白超出显示器右边界和底边界
    win.bareBounds = { x: 1450, y: 650, width: 924, height: 720 };
    const controller = createDisplayVisualController({
      ipcMain,
      platform: 'win32',
      initialPriority: 'hide-on-fullscreen-or-maximized',
      getWindows: () => [win],
      getDisplayAreas: () => [display],
      now: () => clock,
    });
    ipcMain.emit('pet:motion-preference', { sender: win.webContents }, true);

    controller.setOccludedDisplayAreas([]);
    assert.equal(controller.getWindowState(win)?.bodyTarget, false);

    clock = 10;
    controller.setOccludedDisplayAreas([display]);
    clock = 80;
    const result = controller.syncWindow(win, win.bareBounds);
    assert.equal(result?.stableKind, 'covered');
    await flushAsync();
    assert.equal(win.visible, false);

    controller.removeWindow(win);
  });
});
