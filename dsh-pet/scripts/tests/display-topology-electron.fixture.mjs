/**
 * 真实 Electron 43 屏幕拓扑防抖与过渡期保护集成测试脚本。
 *
 * 无需修改 Windows 物理显示器设置即可在 ~3 秒内自动复现并验证：
 * 1. 短时闪断（< 1000ms）：过渡期拦截旧坐标 setBounds；恢复原拓扑后零次 pet:displays 广播。
 * 2. 高频连发抖动：多次连续 display-* 事件合并为最终稳态后的唯一一次广播。
 * 3. 持续关屏（> 1000ms）：旧副屏坐标持续被拦截，新主屏坐标正常驱动真实 BrowserWindow 移动。
 * 4. 渲染端 preload/IPC：真实 BrowserWindow + preload.js 完整走通 onTopologyPending 与 onDisplays。
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, ipcMain } from 'electron';

const require = createRequire(import.meta.url);
const reportPath = process.env.DSH_TOPOLOGY_TEST_REPORT || '';
const results = [];
const writeReport = (payload) => {
  if (reportPath) writeFileSync(reportPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
};
const helperDir = fileURLToPath(new URL('../../runtime/electron-helper/', import.meta.url));
const { DISPLAY_SYNC_DEBOUNCE_MS, createTopologyGuard } = require(join(helperDir, 'main/display-topology-guard.js'));
const { createDisplaySync } = require(join(helperDir, 'main/displays.js'));
const { registerIpc } = require(join(helperDir, 'main/ipc.js'));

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
  writeReport({ ok: false, results, error: 'timed out' });
  console.error('[topology-test] FAIL: timed out');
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

    const win = new BrowserWindow({
      x: 120,
      y: 120,
      width: 240,
      height: 240,
      show: false,
      frame: false,
      resizable: false,
      webPreferences: {
        preload: join(helperDir, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    const html = `<!doctype html><script>
      window.__events = { pending: [], displays: [] };
      window.petBridge.onTopologyPending((p) => window.__events.pending.push(p));
      window.petBridge.onDisplays((g) => window.__events.displays.push(g));
    </script>`;
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));

    const boundsCalls = [];
    const origSetContentBounds = win.setContentBounds.bind(win);
    win.setContentBounds = (rect, animate) => {
      boundsCalls.push({ ...rect });
      return origSetContentBounds(rect, animate);
    };

    const petWindows = {
      geometry: () => currentGeo,
      keepOffTaskbar: () => {},
      closeAll: () => {},
      create: () => {},
      updateWindowDisplayShape: () => {},
      updatePetState: () => {},
      setWindowIgnore: () => {},
      state: {
        windows: new Map([['main', win]]),
        lastRequestedBounds: new Map(),
        winMargins: new Map(),
        petStates: new Map(),
        inputRegions: new Map(),
        inputBusy: new Map(),
      },
    };
    const dpi = {
      forcedScale: 0,
      primaryScale: 1,
      probePrimaryScaleAsync: async () => 1,
      writeCachedPrimaryScale: () => true,
      setPrimaryScale: () => {},
    };

    const topologyGuard = createTopologyGuard({ initialGeo: GEO_TWO });
    registerIpc({
      app,
      ipcMain,
      petWindows,
      shell: { openExternal: async () => {} },
      screen: fakeScreen,
      topologyGuard,
      settingsDpiScale: 1,
      openTarget: 'standalone',
    });
    createDisplaySync({ screen: fakeScreen, petWindows, dpi, topologyGuard });

    const sendBoundsFromRenderer = (x, y, w = 240, h = 240) =>
      win.webContents.executeJavaScript(
        `window.petBridge.setBounds(${x}, ${y}, ${w}, ${h}, ${x}, ${y}, 160, 0, 0, 0, 40, 40)`,
      );
    const readEvents = () => win.webContents.executeJavaScript('window.__events');

    // 场景 1：短时闪断（< 1000ms）+ 过渡期旧坐标拦截 + 恢复后去重跳过广播
    activeDisplays = ONE_DISPLAY;
    currentGeo = GEO_ONE;
    fakeScreen.emit('display-removed');
    await sleep(120);
    await sendBoundsFromRenderer(2200, 120); // 已断开副屏坐标
    await sendBoundsFromRenderer(260, 140); // 过渡期内主屏坐标同样应暂缓
    await sleep(120);
    assert.equal(boundsCalls.length, 0, '过渡期内不得调用 setContentBounds');

    activeDisplays = TWO_DISPLAYS;
    currentGeo = GEO_TWO;
    fakeScreen.emit('display-added');
    await sleep(DISPLAY_SYNC_DEBOUNCE_MS + 150);

    let events = await readEvents();
    assert.deepEqual(events.pending, [true, false], '闪断恢复后应只经历一次 true -> false');
    assert.equal(events.displays.length, 0, '闪断恢复原拓扑不应广播 pet:displays');
    assert.equal(boundsCalls.length, 1, '未变化结算应补发过渡期暂存的最后一条有效落位');
    assert.deepEqual(boundsCalls[0], { x: 260, y: 140, width: 240, height: 240 });
    boundsCalls.length = 0;
    results.push('PASS 1/3: 短时闪断拦截、稳态去重与暂存补发');
    console.log('[topology-test] PASS 1/3: 短时闪断拦截、稳态去重与暂存补发');

    // 场景 2：高频抖动连发，最终停在单屏 -> 合并为唯一一次广播
    await win.webContents.executeJavaScript('window.__events.pending.length = 0; window.__events.displays.length = 0;');
    for (let i = 0; i < 4; i++) {
      activeDisplays = i % 2 === 0 ? ONE_DISPLAY : TWO_DISPLAYS;
      currentGeo = i % 2 === 0 ? GEO_ONE : GEO_TWO;
      fakeScreen.emit('display-metrics-changed');
      await sleep(120);
    }
    activeDisplays = ONE_DISPLAY;
    currentGeo = GEO_ONE;
    fakeScreen.emit('display-removed');
    await sleep(300);
    events = await readEvents();
    assert.equal(events.displays.length, 0, '防抖未到期前不得提前广播');

    await sleep(DISPLAY_SYNC_DEBOUNCE_MS - 150);
    events = await readEvents();
    assert.equal(events.displays.length, 1, '连续抖动最终只应广播一次 pet:displays');
    assert.deepEqual(events.pending, [true], '过渡期间只广播一次 pending=true');
    results.push('PASS 2/3: 高频连发合并为单次结算');
    console.log('[topology-test] PASS 2/3: 高频连发合并为单次结算');

    // 场景 3：持续关屏后，旧副屏坐标仍被拦，新主屏坐标正常移动真实窗口
    await sendBoundsFromRenderer(2400, 160);
    await sleep(80);
    assert.equal(boundsCalls.length, 0, '结算后仍不得向已断开副屏坐标移动窗口');

    await sendBoundsFromRenderer(300, 180);
    await sleep(80);
    assert.equal(boundsCalls.length, 1, '合法主屏坐标应正常驱动 setContentBounds');
    assert.deepEqual(boundsCalls[0], { x: 300, y: 180, width: 240, height: 240 });
    results.push('PASS 3/3: 持续关屏越界拦截与主屏正常落位');
    console.log('[topology-test] PASS 3/3: 持续关屏越界拦截与主屏正常落位');

    clearTimeout(watchdog);
    writeReport({ ok: true, results });
    win.destroy();
    app.exit(0);
  })
  .catch((err) => {
    clearTimeout(watchdog);
    writeReport({ ok: false, results, error: String(err?.stack || err) });
    console.error('[topology-test] FAIL:', err);
    app.exit(1);
  });
