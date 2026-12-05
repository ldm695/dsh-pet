import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { sendToWindow } = require('../../runtime/electron-helper/main/window-send.js') as {
  sendToWindow(win: unknown, channel: string, payload?: unknown): boolean;
};
const { registerMoveCoordinator } = require('../../runtime/electron-helper/main/move-coordinator.js') as {
  registerMoveCoordinator(options: {
    ipcMain: EventEmitter;
    BrowserWindow: { fromWebContents(): null };
    windows: Map<string, unknown>;
    coordinator: { snapshot(): unknown[]; remove(): void };
  }): { remove(petId: string): void };
};

class FakeContents {
  destroyed = false;
  throwOnSend = false;
  readonly sent: Array<{ channel: string; payload: unknown }> = [];

  isDestroyed() {
    return this.destroyed;
  }

  send(channel: string, payload: unknown) {
    if (this.throwOnSend) throw new Error('Object has been destroyed');
    this.sent.push({ channel, payload });
  }
}

class FakeWindow {
  windowDestroyed = false;
  readonly contents = new FakeContents();

  isDestroyed() {
    return this.windowDestroyed;
  }

  get webContents() {
    if (this.windowDestroyed) throw new Error('Object has been destroyed');
    return this.contents;
  }
}

describe('窗口 IPC 安全发送', () => {
  test('窗口和 webContents 都存活时才发送', () => {
    const win = new FakeWindow();
    assert.equal(sendToWindow(win, 'alive', { ok: true }), true);
    assert.deepEqual(win.contents.sent, [{ channel: 'alive', payload: { ok: true } }]);

    win.contents.destroyed = true;
    assert.equal(sendToWindow(win, 'renderer-gone'), false);
    win.contents.destroyed = false;
    win.windowDestroyed = true;
    assert.equal(sendToWindow(win, 'window-gone'), false);
  });

  test('检查后瞬间销毁导致 send 抛错时不再冒泡', () => {
    const win = new FakeWindow();
    win.contents.throwOnSend = true;
    assert.equal(sendToWindow(win, 'race'), false);
  });

  test('退出时清理宠物后的协调器广播跳过已失去 renderer 的窗口', () => {
    const ipcMain = new EventEmitter();
    const alive = new FakeWindow();
    const rendererGone = new FakeWindow();
    rendererGone.contents.destroyed = true;
    const windows = new Map<string, FakeWindow>([
      ['alive', alive],
      ['gone', rendererGone],
    ]);
    const coordinator = registerMoveCoordinator({
      ipcMain,
      BrowserWindow: { fromWebContents: () => null },
      windows,
      coordinator: { snapshot: () => [], remove: () => {} },
    });

    assert.doesNotThrow(() => coordinator.remove('gone'));
    assert.deepEqual(alive.contents.sent, [{ channel: 'pet:move-target-snapshot', payload: [] }]);
    assert.deepEqual(rendererGone.contents.sent, []);
  });
});
