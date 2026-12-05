import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const helperDir = fileURLToPath(new URL('../../runtime/electron-helper/', import.meta.url));
const { createWorkStatusAssignments } = require(join(helperDir, 'main/work-status.js'));
const { registerDshNotificationIpc } = require(join(helperDir, 'main/notifications.js'));
const { createNotificationRevisionGate } = require(join(helperDir, 'notification-revisions.js'));

function fakeWindow(id, { focused = false, visible = true } = {}) {
  const sent = [];
  let destroyed = false;
  const webContents = new EventEmitter();
  webContents.id = id;
  webContents.isDestroyed = () => destroyed;
  webContents.send = (channel, payload) => {
    if (destroyed) throw new Error('Object has been destroyed');
    sent.push({ channel, payload });
  };
  return {
    webContents,
    sent,
    isDestroyed: () => destroyed,
    isFocused: () => focused,
    isVisible: () => visible,
    destroyNow: () => {
      destroyed = true;
      webContents.emit('destroyed');
    },
  };
}

describe('Electron Helper main/work-status 协调器', () => {
  test('多窗 1v1 分配、睡眠移出自动改配与旧 counter 忽略', () => {
    const app = new EventEmitter();
    const ipcMain = new EventEmitter();
    const win1 = fakeWindow(101);
    const win2 = fakeWindow(102);
    const windows = new Map([
      ['pet-1', win1],
      ['pet-2', win2],
    ]);
    const BrowserWindow = {
      fromWebContents: (sender) => (sender === win1.webContents ? win1 : sender === win2.webContents ? win2 : null),
    };

    const coordinator = createWorkStatusAssignments({
      app,
      BrowserWindow,
      ipcMain,
      petWindows: { state: { windows } },
      random: () => 0,
    });
    app.emit('web-contents-created', {}, win1.webContents);
    app.emit('web-contents-created', {}, win2.webContents);

    // 两窗启动注册清醒状态
    ipcMain.emit('pet:work-status-eligibility', { sender: win1.webContents }, { eligiblePetIds: ['pet-1'] });
    ipcMain.emit('pet:work-status-eligibility', { sender: win2.webContents }, { eligiblePetIds: ['pet-2'] });

    // 收到 1 个 Codex 任务（counter=10）→ 分给 pet-1
    ipcMain.emit(
      'pet:work-status-snapshot',
      { sender: win1.webContents },
      {
        stateCounter: 10,
        eligiblePetIds: ['pet-1'],
        agents: [{ key: 'codex:client', state: 'working', sourceName: 'Codex', revision: 1, startedAt: 100 }],
      },
    );
    const afterFirst = win1.sent.at(-1).payload;
    assert.deepEqual(
      afterFirst.assignments.map((a) => [a.agentKey, a.petId]),
      [['codex:client', 'pet-1']],
    );

    // pet-1 入睡（eligiblePetIds=[]）→ 自动释放 pet-1 并改配给清醒的 pet-2
    ipcMain.emit('pet:work-status-eligibility', { sender: win1.webContents }, { eligiblePetIds: [] });
    const afterSleep = win2.sent.at(-1).payload;
    assert.deepEqual(
      afterSleep.released.map((r) => [r.agentKey, r.petId]),
      [['codex:client', 'pet-1']],
    );
    assert.deepEqual(
      afterSleep.assignments.map((a) => [a.agentKey, a.petId]),
      [['codex:client', 'pet-2']],
    );

    // 旧 counter=5 的陈旧空快照不得回滚最新 agents
    ipcMain.emit(
      'pet:work-status-snapshot',
      { sender: win2.webContents },
      { stateCounter: 5, eligiblePetIds: ['pet-2'], agents: [] },
    );
    assert.equal(win2.sent.at(-1).payload.agents.length, 1);

    // 销毁 win2 不抛异常
    win2.destroyNow();
    coordinator.dispose();
  });
});

describe('Electron Helper main/notifications 与 revision 去重', () => {
  test('多宠物窗口上报相同 revision 时只弹 1 次通知，且遵守前台聚焦策略', () => {
    const ipcMain = new EventEmitter();
    const win1 = fakeWindow(201, { focused: false, visible: true });
    const win2 = fakeWindow(202, { focused: false, visible: true });
    const windows = new Map([
      ['pet-1', win1],
      ['pet-2', win2],
    ]);
    const BrowserWindow = {
      fromWebContents: (sender) => (sender === win1.webContents ? win1 : sender === win2.webContents ? win2 : null),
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

    const reg = registerDshNotificationIpc({
      ipcMain,
      BrowserWindow,
      Notification: FakeNotification,
      petWindows: { state: { windows } },
      helperDir,
    });

    const data = {
      type: 'standalone',
      source: 'dsh',
      sourceForeground: false,
      title: '对话完成',
      body: '好了',
      icon: 'notify-done',
    };
    ipcMain.emit('pet:dsh-notification', { sender: win1.webContents }, { revision: 42, data });
    ipcMain.emit('pet:dsh-notification', { sender: win2.webContents }, { revision: 42, data });
    assert.equal(shown.length, 1);

    // DSH 前台聚焦时默认不弹，开启 notifyWhenFocused 才弹
    const fgData = { ...data, sourceForeground: true };
    ipcMain.emit('pet:dsh-notification', { sender: win1.webContents }, { revision: 43, data: fgData });
    assert.equal(shown.length, 1);
    ipcMain.emit(
      'pet:dsh-notification',
      { sender: win1.webContents },
      { revision: 43, data: fgData, notifyWhenFocused: true },
    );
    assert.equal(shown.length, 2);

    const gate = createNotificationRevisionGate();
    assert.equal(gate.claim(1), true);
    assert.equal(gate.claim(1), false);
    assert.equal(gate.claim(0), false);

    reg.dispose();
  });
});
