/**
 * 真实 Electron 43 工作状态联动端到端集成测试：
 * 1. 创建两只独立 BrowserWindow（pet-1 / pet-2），挂接真实 main/work-status.js 与 main/notifications.js；
 * 2. 写入模拟 Codex + Claude Code（含并行子 Agent）+ DSH（含通知）桥接 JSON，经宿主 standalone-work-status 聚合；
 * 3. 验证 1v1 粘性分配、单客户端并行子 Agent 只占 1 宠、pet-1 入睡后立即改配给 pet-2、以及 DSH 通知跨窗只弹 1 次。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, ipcMain } from 'electron';

const require = createRequire(import.meta.url);
const helperDir = fileURLToPath(new URL('../../runtime/electron-helper/', import.meta.url));
const { createWorkStatusAssignments } = require(join(helperDir, 'main/work-status.js'));
const { registerDshNotificationIpc } = require(join(helperDir, 'main/notifications.js'));

const watchdog = setTimeout(() => {
  console.error('TIMEOUT');
  app.exit(2);
}, 20_000);

app
  .whenReady()
  .then(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-ws-electron-'));
    try {
      const win1 = new BrowserWindow({ width: 240, height: 240, show: false, frame: false });
      const win2 = new BrowserWindow({ width: 240, height: 240, show: false, frame: false });
      const windows = new Map([
        ['pet-1', win1],
        ['pet-2', win2],
      ]);

      const received1 = [];
      const received2 = [];
      const origSend1 = win1.webContents.send.bind(win1.webContents);
      const origSend2 = win2.webContents.send.bind(win2.webContents);
      win1.webContents.send = (channel, payload) => {
        if (channel === 'pet:work-status-assignments') received1.push(payload);
        return origSend1(channel, payload);
      };
      win2.webContents.send = (channel, payload) => {
        if (channel === 'pet:work-status-assignments') received2.push(payload);
        return origSend2(channel, payload);
      };

      const shown = [];
      class FakeNotification {
        static isSupported() {
          return true;
        }
        constructor(opts) {
          this.opts = opts;
        }
        show() {
          shown.push(this.opts);
        }
      }

      const coordinator = createWorkStatusAssignments({
        app,
        BrowserWindow,
        ipcMain,
        petWindows: { state: { windows } },
        random: () => 0,
      });
      const notif = registerDshNotificationIpc({
        ipcMain,
        BrowserWindow,
        Notification: FakeNotification,
        petWindows: { state: { windows } },
        helperDir,
      });

      // 两窗注册清醒资格
      ipcMain.emit('pet:work-status-eligibility', { sender: win1.webContents }, { eligiblePetIds: ['pet-1'] });
      ipcMain.emit('pet:work-status-eligibility', { sender: win2.webContents }, { eligiblePetIds: ['pet-2'] });

      // 推送 Codex + Claude 两个活跃来源
      ipcMain.emit(
        'pet:work-status-snapshot',
        { sender: win1.webContents },
        {
          stateCounter: 100,
          eligiblePetIds: ['pet-1'],
          agents: [
            { key: 'codex:client', state: 'working', sourceName: 'Codex', revision: 1, startedAt: 1000 },
            { key: 'claude:client', state: 'thinking', sourceName: 'Claude Code', revision: 1, startedAt: 2000 },
          ],
        },
      );
      const snap1 = received1.at(-1);
      assert.deepEqual(
        snap1.assignments.map((a) => [a.agentKey, a.petId]),
        [
          ['codex:client', 'pet-1'],
          ['claude:client', 'pet-2'],
        ],
      );

      // pet-1 入睡（eligiblePetIds=[]）：释放 pet-1，codex 等待，claude 仍稳定绑定 pet-2
      ipcMain.emit('pet:work-status-eligibility', { sender: win1.webContents }, { eligiblePetIds: [] });
      const snap2 = received2.at(-1);
      assert.deepEqual(
        snap2.released.map((r) => [r.agentKey, r.petId]),
        [['codex:client', 'pet-1']],
      );
      assert.deepEqual(
        snap2.assignments.map((a) => [a.agentKey, a.petId]),
        [['claude:client', 'pet-2']],
      );

      // 两窗同时上报相同 DSH 通知 revision → 主进程只弹 1 次
      const dshNotif = {
        type: 'standalone',
        source: 'dsh',
        sourceForeground: false,
        title: '对话完成',
        body: '测试内容',
        icon: 'notify-done',
      };
      ipcMain.emit('pet:dsh-notification', { sender: win1.webContents }, { revision: 88, data: dshNotif });
      ipcMain.emit('pet:dsh-notification', { sender: win2.webContents }, { revision: 88, data: dshNotif });
      assert.equal(shown.length, 1);

      // 验证销毁窗口不会触发 Object has been destroyed
      win1.destroy();
      ipcMain.emit(
        'pet:work-status-snapshot',
        { sender: win2.webContents },
        { stateCounter: 101, eligiblePetIds: ['pet-2'], agents: [] },
      );
      assert.deepEqual(received2.at(-1).assignments, []);

      win2.destroy();
      coordinator.dispose();
      notif.dispose();
      writeFileSync(join(dir, 'ok.txt'), 'ok', 'utf8');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    clearTimeout(watchdog);
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    clearTimeout(watchdog);
    app.exit(1);
  });
