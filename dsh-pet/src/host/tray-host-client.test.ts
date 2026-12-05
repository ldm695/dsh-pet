import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';

const require = createRequire(import.meta.url);
interface TrayMenuTemplateItem {
  label?: string;
  type?: string;
  checked?: boolean;
  submenu?: TrayMenuTemplateItem[];
  click?: () => void;
}

const { createTrayHostClient } = require('../../runtime/electron-helper/main/tray-host-client.js') as {
  createTrayHostClient(options: Record<string, unknown>): {
    start(): void;
    update(data: unknown): void;
    stop(): void;
  };
};
const { buildTrayMenuTemplate } = require('../../runtime/electron-helper/tray-menu-model.js') as {
  buildTrayMenuTemplate(data: unknown, onAction: (action: string, petId?: string) => void): TrayMenuTemplateItem[];
};

describe('独立托盘宿主', () => {
  test('启动参数独立、不继承 DPI 强制开关，并通过 IPC 收发菜单动作', () => {
    const child = Object.assign(new EventEmitter(), {
      sent: [] as unknown[],
      killed: false,
      send(message: unknown) {
        this.sent.push(message);
      },
      kill() {
        this.killed = true;
      },
    });
    const received = {
      value: null as { command: string; args: string[]; options: Record<string, unknown> } | null,
    };
    const actions: unknown[][] = [];
    const client = createTrayHostClient({
      electronPath: 'electron.exe',
      helperDir: 'helper',
      env: { DSH_HOME: 'D:/dsh', DSH_PET_TRAY_ICON: 'D:/tray.png', DSH_PET_FORCE_DSF: '1', ELECTRON_RUN_AS_NODE: '1' },
      spawnImpl: (command: string, args: string[], options: Record<string, unknown>) => {
        received.value = { command, args, options };
        return child;
      },
      onAction: (action: string, petId?: string) => actions.push([action, petId]),
    });

    client.update({ iconPath: 'D:/icons/tray.png', items: [{ label: '设置' }], submenu: [] });
    assert.equal(received.value?.command, 'electron.exe');
    assert.match(received.value?.args[0] ?? '', /tray-host\.js$/);
    assert.equal((received.value?.options.stdio as string[] | undefined)?.[3], 'ipc');
    const childEnv = received.value?.options.env as Record<string, unknown> | undefined;
    assert.equal(childEnv?.DSH_PET_FORCE_DSF, undefined);
    assert.equal(childEnv?.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(child.sent.length, 1);
    assert.equal((child.sent[0] as { iconPath: string }).iconPath, 'D:/icons/tray.png');

    client.update({ iconPath: 'D:/public/icon.png', items: [{ label: '工作台' }], submenu: [] });
    assert.equal((child.sent[1] as { iconPath: string }).iconPath, 'D:/public/icon.png');

    child.emit('message', { type: 'action', action: 'show-all' });
    assert.deepEqual(actions, [['show-all', undefined]]);
    client.stop();
    assert.deepEqual(child.sent[child.sent.length - 1], { type: 'quit' });
  });

  test('菜单数据转换为 Electron 原生 Tray Menu 模板', () => {
    const calls: unknown[][] = [];
    const template = buildTrayMenuTemplate(
      {
        items: [
          { label: '设置', action: 'settings' },
          { type: 'separator' },
          {
            label: '桌宠显示',
            submenu: true,
          },
        ],
        submenu: [
          { label: '全部显示', action: 'show-all', checked: true },
          { label: 'DSH Pet', action: 'toggle-pet', petId: 'main', checked: false },
        ],
      },
      (action: string, petId?: string) => calls.push([action, petId]),
    );
    assert.equal(template[0].label, '设置');
    assert.equal(template[1].type, 'separator');
    assert.equal(template[2].label, '桌宠显示');
    const submenu = template[2].submenu ?? [];
    assert.equal(submenu[0]?.type, 'checkbox');
    assert.equal(submenu[0]?.checked, true);
    assert.equal(typeof submenu[1]?.click, 'function');
    submenu[1]?.click?.();
    assert.deepEqual(calls, [['toggle-pet', 'main']]);
  });
});
