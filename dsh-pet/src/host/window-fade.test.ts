import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { fadeOutWindow, restoreWindowOpacity } = require('../../runtime/electron-helper/main/window-fade.js') as {
  fadeOutWindow(win: FakeFadeWindow, options?: { platform?: string; durationMs?: number }): Promise<boolean>;
  restoreWindowOpacity(win: FakeFadeWindow, options?: { platform?: string }): boolean;
};

class FakeFadeWindow {
  destroyed = false;
  visible = true;
  readonly opacities: number[] = [];

  isDestroyed() {
    return this.destroyed;
  }

  isVisible() {
    return this.visible;
  }

  setOpacity(value: number) {
    this.opacities.push(value);
  }
}

describe('托盘窗口淡出', () => {
  test('把窗口透明度平滑降到 0', async () => {
    const win = new FakeFadeWindow();
    assert.equal(await fadeOutWindow(win, { platform: 'win32', durationMs: 30 }), true);
    assert.ok(win.opacities.length >= 3);
    assert.equal(win.opacities[0], 1);
    assert.equal(win.opacities[win.opacities.length - 1], 0);
    for (let index = 1; index < win.opacities.length; index += 1) {
      assert.ok(win.opacities[index] <= win.opacities[index - 1]);
    }
  });

  test('已销毁窗口不执行淡出，也不抛错', async () => {
    const win = new FakeFadeWindow();
    win.destroyed = true;
    assert.equal(await fadeOutWindow(win, { platform: 'win32', durationMs: 30 }), false);
    assert.deepEqual(win.opacities, []);
  });

  test('失败恢复把所有仍存在的窗口设回完全不透明', () => {
    const win = new FakeFadeWindow();
    assert.equal(restoreWindowOpacity(win, { platform: 'win32' }), true);
    assert.deepEqual(win.opacities, [1]);
    win.destroyed = true;
    assert.equal(restoreWindowOpacity(win, { platform: 'win32' }), false);
  });
});
