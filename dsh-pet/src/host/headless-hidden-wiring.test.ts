import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file: string): string => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

describe('headless hidden wiring', () => {
  test('完整隐藏由 Page Visibility 防抖进入，移动主流程不调用 stopMove', () => {
    const events = read('runtime/electron-helper/events.js');
    assert.match(events, /document\.addEventListener\('visibilitychange'/);
    assert.match(events, /s\.setPageHidden\(hidden\)/);
    const runtime = read('runtime/electron-helper/sprite/headless-hidden.js');
    assert.match(runtime, /HEADLESS_HIDE_DEBOUNCE_MS = 300/);
    assert.match(runtime, /activeMoveState \|\| this\.pendingMove/);
    assert.doesNotMatch(runtime, /this\.stopMove\(/);
    assert.match(runtime, /this\.finishMoveTarget\(\)/);
    assert.match(runtime, /sampleHeadlessMovement\(\)/);
    assert.match(runtime, /this\.tryMove\(undefined, undefined, false\)/);
    assert.doesNotMatch(events, /stopStateLoop|stateLoopController/);
    assert.match(events, /window\.__dshPetWindowHidden === true/);
    const playback = read('runtime/electron-helper/sprite/playback.js');
    assert.match(playback, /if \(this\.headlessHidden\) \{/);
    assert.match(playback, /this\.startHeadlessMoveFromPending\(\)/);
  });

  test('新模块已接入渲染页且后台节流开启', () => {
    assert.match(read('runtime/electron-helper/index.html'), /sprite\/headless-hidden\.js/);
    assert.match(read('runtime/electron-helper/main/windows.js'), /backgroundThrottling: true/);
    // 可见性监听与节流切换按职责拆到 window-runtime-watchers.js。
    assert.match(read('runtime/electron-helper/main/window-runtime-watchers.js'), /setBackgroundThrottling\(hidden\)/);
    assert.match(read('runtime/electron-helper/preload.js'), /onWindowVisibility/);
    assert.match(read('runtime/electron-helper/sprite/startup.js'), /sprite\.setPageHidden\(pageHidden\)/);
    assert.match(read('runtime/electron-helper/events.js'), /s\.setPageHidden\(hidden\)/);
    assert.match(read('runtime/electron-helper/renderer.js'), /visibility-transitions\.js/);
    assert.match(read('runtime/electron-helper/visibility-transitions.js'), /__dshPetWindowHidden/);
  });
});
