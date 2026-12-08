/**
 * 真实 Electron 43 第 5 点集成测试：
 * 在跨屏选点遮罩打开、小尺寸菜单窗口扩展、以及设置窗位于已关闭副屏三种状态下触发 display-removed，
 * 验证 1000ms 防抖结算后：
 * 1. 选点遮罩自动销毁且 IPC Promise 以 null 返回（不卡死设置按钮）；
 * 2. 菜单扩窗状态清空（isExpanded=false）；
 * 3. 位于副屏的设置窗自动归位到主屏工作区。
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow } from 'electron';

const require = createRequire(import.meta.url);
const helperDir = fileURLToPath(new URL('../../runtime/electron-helper/', import.meta.url));
const { DISPLAY_SYNC_DEBOUNCE_MS, createTopologyGuard } = require(join(helperDir, 'main/display-topology-guard.js'));
const { clampWindowToActiveDisplays } = require(join(helperDir, 'main/display-geometry.js'));
const { createDisplaySync } = require(join(helperDir, 'main/displays.js'));
const { registerGroupPickerIpc } = require(join(helperDir, 'main/group-picker.js'));
const { registerMenuWindowIpc } = require(join(helperDir, 'main/menu-window.js'));

const reportPath = process.env.DSH_STEP5_REPORT || '';
const writeReport = (payload) => {
  if (reportPath) writeFileSync(reportPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const TWO_DISPLAYS = [
  { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
  {
    id: 2,
    bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
    workArea: { x: 1920, y: 0, width: 1920, height: 1040 },
  },
];
const ONE_DISPLAY = [TWO_DISPLAYS[0]];
const GEO_TWO = {
  hull: { x: 0, y: 0, width: 3840, height: 1080 },
  areas: TWO_DISPLAYS.map((d) => d.bounds),
  workAreas: TWO_DISPLAYS.map((d) => d.workArea),
};
const GEO_ONE = {
  hull: { x: 0, y: 0, width: 1920, height: 1080 },
  areas: ONE_DISPLAY.map((d) => d.bounds),
  workAreas: ONE_DISPLAY.map((d) => d.workArea),
};

const watchdog = setTimeout(() => {
  writeReport({ ok: false, error: 'timed out' });
  app.exit(2);
}, 20_000);

app
  .whenReady()
  .then(async () => {
    const fakeScreen = new EventEmitter();
    let activeDisplays = TWO_DISPLAYS;
    let currentGeo = GEO_TWO;
    fakeScreen.getAllDisplays = () => activeDisplays;
    fakeScreen.getPrimaryDisplay = () => activeDisplays[0];
    fakeScreen.getDisplayMatching = () => activeDisplays[0];

    const petWin = new BrowserWindow({ x: 40, y: 120, width: 320, height: 320, show: false, frame: false });
    const fakeSettingsWin = new BrowserWindow({ x: 2200, y: 120, width: 900, height: 700, show: false });

    const petWindows = {
      geometry: () => currentGeo,
      keepOffTaskbar: () => {},
      closeAll: () => {},
      create: () => {},
      markProgrammaticBounds: () => {},
      state: {
        windows: new Map([['pet-3', petWin]]),
        lastRequestedBounds: new Map(),
      },
    };
    const dpi = {
      forcedScale: 0,
      primaryScale: 1,
      probePrimaryScaleAsync: async () => 1,
      writeCachedPrimaryScale: () => true,
      setPrimaryScale: () => {},
    };

    const handlers = new Map();
    const fakeIpc = {
      on: () => {},
      handle: (name, fn) => handlers.set(name, fn),
    };

    let settingsMovedTo = null;
    const origSetBounds = fakeSettingsWin.setBounds.bind(fakeSettingsWin);
    fakeSettingsWin.setBounds = (rect, animate) => {
      settingsMovedTo = { ...rect };
      return origSetBounds(rect, animate);
    };
    const settingsAdapter = {
      getWindow: () => fakeSettingsWin,
      isSender: () => true,
      present: () => {},
      ensureOnScreen: () => {
        const next = clampWindowToActiveDisplays(
          fakeSettingsWin.getBounds(),
          fakeScreen.getAllDisplays(),
          fakeScreen.getPrimaryDisplay().workArea,
        );
        if (next) fakeSettingsWin.setBounds(next, false);
        return Boolean(next);
      },
    };

    const groupPicker = registerGroupPickerIpc({
      app,
      ipcMain: fakeIpc,
      screen: fakeScreen,
      settingsDpiScale: 1,
      petWindows,
      settingsWindow: settingsAdapter,
    });
    const menuWindow = registerMenuWindowIpc({ ipcMain: fakeIpc, screen: fakeScreen, petWindows });

    const topologyGuard = createTopologyGuard({ initialGeo: GEO_TWO });
    createDisplaySync({
      screen: fakeScreen,
      petWindows,
      dpi,
      topologyGuard,
      onTopologyChanged: () => {
        groupPicker.close(null);
        menuWindow.resetAllExpanded();
        settingsAdapter.ensureOnScreen();
      },
    });

    // 1. 触发小尺寸菜单扩窗
    const expanded = await handlers.get('pet:menu-window-expand')({ sender: petWin.webContents });
    assert.equal(expanded, true, '菜单窗口应已进入扩展态');
    assert.equal(menuWindow.isExpanded(petWin), true);

    // 2. 启动跨屏选点遮罩（不点击确认，保持打开状态）
    const pickPromise = handlers.get('pet:grouping-center-pick')({}, { intervalSec: 3600, theme: 'dark' });
    await sleep(100);

    // 3. 在三者同时打开的状态下关闭副屏
    activeDisplays = ONE_DISPLAY;
    currentGeo = GEO_ONE;
    fakeScreen.emit('display-removed');
    await sleep(DISPLAY_SYNC_DEBOUNCE_MS + 150);

    const pickResult = await pickPromise;
    assert.equal(pickResult.ok, false, '拓扑变化时选点遮罩应自动取消并返回结果');
    assert.equal(pickResult.reason, 'cancelled');
    assert.equal(menuWindow.isExpanded(petWin), false, '菜单扩窗状态应已清空');
    assert.ok(settingsMovedTo && settingsMovedTo.x >= 0 && settingsMovedTo.x < 1920, '副屏设置窗应归位至主屏工作区');

    clearTimeout(watchdog);
    writeReport({
      ok: true,
      results: [
        'PASS 1/3: 跨屏选点遮罩在断屏后自动取消关闭，Promise 正常返回不卡死',
        'PASS 2/3: 小尺寸菜单扩窗状态在断屏后自动清空复位',
        'PASS 3/3: 位于副屏的设置窗在断屏后自动归位主屏工作区',
      ],
      settingsMovedTo,
    });
    petWin.destroy();
    fakeSettingsWin.destroy();
    app.exit(0);
  })
  .catch((err) => {
    clearTimeout(watchdog);
    writeReport({ ok: false, error: String(err?.stack || err) });
    app.exit(1);
  });
