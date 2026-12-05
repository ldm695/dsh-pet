/**
 * 多桌宠优化冲突修复回归测试（Phase 1–6）：
 * 覆盖每屏合并舞台模式的新宠认领、空屏工作状态清空、按宠语音状态隔离、Windows GPU 沙箱保护与几何 displayIds。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { getVoiceState, stopVoiceForPet } from '../shared/voice.ts';

const require = createRequire(import.meta.url);
const { buildDeskGeometry } = require('../../runtime/electron-helper/desktop-geometry.js') as {
  buildDeskGeometry: (
    displays: Array<{ id: number; bounds: Record<string, number>; workArea: Record<string, number> }>,
    primaryId: number,
    platform: string,
  ) => { displayIds: string[]; panels: unknown[]; primaryIndex: number };
};
const { createWorkStatusAssignments } = require('../../runtime/electron-helper/main/work-status.js') as {
  createWorkStatusAssignments: (deps: Record<string, unknown>) => { dispose: () => void };
};
const { isMaximizedOverDisplay, overlapsBeyondSeamBorder } =
  require('../../runtime/electron-helper/win32-fullscreen.js') as {
    isMaximizedOverDisplay: (
      rect: { left: number; top: number; right: number; bottom: number },
      bounds: { left: number; top: number; right: number; bottom: number },
    ) => boolean;
    overlapsBeyondSeamBorder: (
      rect: { left: number; top: number; right: number; bottom: number },
      bounds: { left: number; top: number; right: number; bottom: number },
    ) => boolean;
  };

describe('多桌宠优化冲突修复回归验证', () => {
  test('desktop-geometry 导出与 panels 对齐的 displayIds，且 constants.js 暴露 CONFIG.primaryIndex', () => {
    const geo = buildDeskGeometry(
      [
        {
          id: 101,
          bounds: { x: 0, y: 0, width: 1920, height: 1080 },
          workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        },
        {
          id: 202,
          bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
          workArea: { x: 1920, y: 0, width: 1920, height: 1040 },
        },
      ],
      202,
      'win32',
    );
    assert.deepEqual(geo.displayIds, ['101', '202']);
    assert.equal(geo.primaryIndex, 1);

    const constantsSrc = readFileSync(new URL('../../runtime/electron-helper/constants.js', import.meta.url), 'utf8');
    assert.match(constantsSrc, /primaryIndex:\s*Number\(params\.get\('primaryIndex'/);
    assert.match(constantsSrc, /CONFIG\.stageDisplayId && Array\.isArray\(geo\.displayIds\)/);
  });

  test('软件渲染模式仍保留 --disable-gpu-sandbox 虚拟屏保护', () => {
    const mainSrc = readFileSync(new URL('../../runtime/electron-helper/main.js', import.meta.url), 'utf8');
    assert.match(mainSrc, /if \(!USE_WIN_HW_ACCEL\) app\.disableHardwareAcceleration\(\);/);
    assert.doesNotMatch(
      mainSrc,
      /if \(process\.platform === 'win32' && !USE_WIN_HW_ACCEL\) \{[\s\S]*?disable-gpu-sandbox/,
    );
  });

  test('work-status 在舞台模式空屏上报 [] 时清空旧宠物分配并通知全部舞台窗', () => {
    const handlers = new Map<string, (event: unknown, payload: unknown) => void>();
    const sent: Array<{ winId: number; channel: string; payload: { assignments: Array<{ petId: string }> } }> = [];
    const makeWin = (id: number) => ({
      id,
      isDestroyed: () => false,
      webContents: {
        id,
        isDestroyed: () => false,
        send: (channel: string, payload: { assignments: Array<{ petId: string }> }) =>
          sent.push({ winId: id, channel, payload }),
      },
    });
    const winA = makeWin(1);
    const winB = makeWin(2);
    const windows = new Map<string, ReturnType<typeof makeWin>>([['pet-a', winA]]);
    const petWindows = {
      isStageMode: true,
      state: { windows },
      uniqueWindows: () => [winA, winB],
    };
    const assignments = createWorkStatusAssignments({
      app: { on: () => {}, removeListener: () => {} },
      BrowserWindow: {
        fromWebContents: (sender: { id: number }) => (sender.id === 1 ? winA : sender.id === 2 ? winB : null),
      },
      ipcMain: {
        on: (ch: string, fn: (event: unknown, payload: unknown) => void) => handlers.set(ch, fn),
        removeListener: () => {},
      },
      petWindows,
      random: () => 0,
    });
    try {
      handlers.get('pet:work-status-snapshot')?.(
        { sender: winA.webContents },
        {
          agents: [{ key: 'codex:1', state: 'working', revision: 1 }],
          eligiblePetIds: ['pet-a'],
          stateCounter: 1,
        },
      );
      assert.equal(sent.filter((item) => item.winId === 2).length, 1, '空屏舞台窗也必须收到分配广播');

      // pet-a 迁离 winA 后，winA 变为 0 宠物空屏并上报 []，应成功清空 winA 的旧资格
      windows.set('pet-a', winB);
      sent.length = 0;
      handlers.get('pet:work-status-eligibility')?.({ sender: winA.webContents }, { eligiblePetIds: [] });
      const forB = sent.filter((item) => item.winId === 2);
      const lastForB = forB[forB.length - 1];
      assert.ok(lastForB, '空屏清空后应触发重算广播');
      assert.equal(lastForB.payload.assignments.length, 0, '旧屏清空后不应保留 pet-a 的陈旧资格');
    } finally {
      assignments.dispose();
    }
  });

  test('shared/voice 按 petId 隔离状态查询与停止，未播报宠物保持 idle', () => {
    assert.equal(getVoiceState('pet-1'), 'idle');
    assert.equal(getVoiceState('pet-2'), 'idle');
    stopVoiceForPet('pet-1');
    assert.equal(getVoiceState('pet-1'), 'idle');
    assert.equal(getVoiceState(), 'idle');
  });

  test('preload 暴露的 onFlightStates / onPetHit 返回退订函数', () => {
    const preloadPath = fileURLToPath(new URL('../../runtime/electron-helper/preload.js', import.meta.url));
    const src = readFileSync(preloadPath, 'utf8');
    assert.match(src, /onFlightStates\(cb\) \{[\s\S]*?return \(\) => ipcRenderer\.removeListener\('pet:flight-states'/);
    assert.match(src, /onPetHit\(cb\) \{[\s\S]*?return \(\) => ipcRenderer\.removeListener\('pet:hit'/);
  });

  test('Windows 单屏最大化 8px 跨缝边框不会连带隐藏邻屏桌宠，也不会把邻屏误判为非顶层', () => {
    const monitor1 = { left: 0, top: 0, right: 1920, bottom: 1080 };
    const monitor2 = { left: 1920, top: 0, right: 3840, bottom: 1080 };
    const maximizedOn1 = { left: -8, top: -8, right: 1928, bottom: 1048 };

    assert.equal(isMaximizedOverDisplay(maximizedOn1, monitor1), true);
    assert.equal(isMaximizedOverDisplay(maximizedOn1, monitor2), false);
    assert.equal(overlapsBeyondSeamBorder(maximizedOn1, monitor2), false);
    assert.equal(overlapsBeyondSeamBorder({ left: 2000, top: 100, right: 2400, bottom: 400 }, monitor2), true);
  });
});
