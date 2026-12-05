/**
 * 真实 Electron 43 外部移窗（move 事件）同步集成测试。
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow } from 'electron';

const require = createRequire(import.meta.url);
const helperDir = fileURLToPath(new URL('../../runtime/electron-helper/', import.meta.url));
const { DEFAULT_DEBOUNCE_MS, createExternalMoveTracker, attachExternalMoveWatcher } = require(
  join(helperDir, 'main/external-move-sync.js'),
);

const reportPath = process.env.DSH_EXT_MOVE_REPORT || '';
const writeReport = (payload) => {
  if (reportPath) writeFileSync(reportPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const watchdog = setTimeout(() => {
  writeReport({ ok: false, error: 'timed out' });
  app.exit(2);
}, 15_000);

app
  .whenReady()
  .then(async () => {
    writeReport({ ok: false, phase: 'ready' });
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
      window.__extMoves = [];
      window.petBridge.onExternalMove((b) => window.__extMoves.push(b));
    </script>`;
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));

    const tracker = createExternalMoveTracker();
    const initial = win.getContentBounds();
    tracker.markProgrammatic(win.id, initial);

    const stop = attachExternalMoveWatcher({
      win,
      tracker,
      isReady: () => true,
      isSuppressed: () => false,
      onExternalMove: (bounds) => {
        if (!win.isDestroyed()) win.webContents.send('pet:external-move', bounds);
      },
    });

    // 1. 程序自身移动：先登记再 setContentBounds -> 不应触发 pet:external-move
    const progRect = { x: 200, y: 180, width: 240, height: 240 };
    tracker.markProgrammatic(win.id, progRect);
    win.setContentBounds(progRect, false);
    await sleep(DEFAULT_DEBOUNCE_MS + 100);
    let received = await win.webContents.executeJavaScript('window.__extMoves');
    assert.equal(received.length, 0, '程序自身 setContentBounds 不应触发 external-move');

    // 2. 外部移动：直接修改原生窗口位置（不调用 markProgrammatic）-> 触发 move 并同步到渲染端
    win.setPosition(520, 340, false);
    await sleep(DEFAULT_DEBOUNCE_MS + 120);
    received = await win.webContents.executeJavaScript('window.__extMoves');
    assert.equal(received.length, 1, '外部移动应触发一次 pet:external-move');
    assert.ok(Math.abs(received[0].x - 520) <= 2 && Math.abs(received[0].y - 340) <= 2, '同步坐标应与新位置一致');

    stop();
    clearTimeout(watchdog);
    writeReport({ ok: true, received });
    win.destroy();
    app.exit(0);
  })
  .catch((err) => {
    clearTimeout(watchdog);
    writeReport({ ok: false, error: String(err?.stack || err) });
    app.exit(1);
  });
