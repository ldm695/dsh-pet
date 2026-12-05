import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const helper = '../../runtime/electron-helper/';
const { isNonInteractiveOverlayStyle } = require(helper + 'win32-fullscreen.js') as {
  isNonInteractiveOverlayStyle(style: number): boolean;
};

const readSource = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('Win32 fullscreen overlay filtering', () => {
  test('PerfOverlay 的 layered/transparent/tool/no-activate 样式不阻断全屏判定', () => {
    assert.equal(isNonInteractiveOverlayStyle(0x080800a8), true);
  });

  test('透明 hit-through 或 ToolWindow+NoActivate 视为非交互覆盖层', () => {
    assert.equal(isNonInteractiveOverlayStyle(0x00000020), true);
    assert.equal(isNonInteractiveOverlayStyle(0x08000080), true);
  });

  test('普通应用窗口仍会阻止背景全屏窗口被误判为前台全屏', () => {
    assert.equal(isNonInteractiveOverlayStyle(0x00040100), false);
    assert.equal(isNonInteractiveOverlayStyle(0x00000080), false);
  });

  test('Z 序检查必须调用覆盖层过滤器', () => {
    const source = readSource(helper + 'win32-fullscreen.js');
    assert.match(source, /isNonInteractiveOverlayStyle\(getWindowLong\(above, -20\)\)/);
  });
});
