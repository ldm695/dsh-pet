/**
 * 桌面托盘与自绘右键菜单的行为契约。
 *
 * 托盘负责入口和动作，菜单窗口只渲染主进程交出的数据；两者用假实现拆开验证。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

interface TrayMenuItem {
  label?: string;
  action?: string;
  type?: string;
  checked?: boolean;
  petId?: string;
  submenu?: boolean;
}

interface TrayMenuData {
  appName: string;
  iconPath?: string;
  items: TrayMenuItem[];
  submenu: TrayMenuItem[];
}

interface TrayAuthority {
  surface: 'web' | 'desktop' | 'standalone' | null;
  openTarget?: 'web' | 'desktop' | 'standalone';
  displayName?: string;
  trayIconPath?: string;
}

interface TrayModule {
  createTray(deps: Record<string, unknown>): {
    start(): Promise<void>;
    refresh(): Promise<void>;
    handleAction(action: string, petId?: string): Promise<void>;
    exists(): boolean;
    destroy(): void;
  };
}

const { createTray } = createRequire(import.meta.url)('../../runtime/electron-helper/main/tray.js') as TrayModule;

function harness(options: {
  appMode?: boolean;
  isBridge?: boolean;
  canQuit?: boolean;
  pets?: Array<Record<string, unknown>>;
  failDisplay?: boolean;
  rejectedDisplay?: boolean;
  failApply?: boolean;
  authority?: TrayAuthority | null;
}) {
  const requests: string[] = [];
  const bodies: string[] = [];
  const quits: string[] = [];
  const commands: string[] = [];
  const settings: string[] = [];
  const logs: string[] = [];
  const opened: TrayMenuData[] = [];
  const fades: string[][] = [];
  const restores: string[][] = [];
  const applies: string[] = [];
  let authority = options.authority ?? null;
  const events: string[] = [];
  const trayHost = {
    update(data: TrayMenuData): void {
      opened.push(data);
    },
    stop(): void {},
    isRunning: () => true,
  };

  const deps = {
    app: { quit: () => quits.push('app.quit') },
    hostRequest: async (method: string, url: string, body?: string) => {
      requests.push(method + ' ' + url);
      events.push('request:' + method + ' ' + url);
      if (body !== undefined) bodies.push(body);
      if (options.failDisplay && method === 'POST' && url.includes('/pet-display')) {
        throw new Error('display write failed');
      }
      if (options.rejectedDisplay && method === 'POST' && url.includes('/pet-display')) {
        return { status: 200, body: JSON.stringify({ ok: false, reason: 'rejected' }) };
      }
      if (url.endsWith('/config')) {
        return { status: 200, body: JSON.stringify({ main: { trayEnabled: true, pets: options.pets ?? [] } }) };
      }
      if (url.endsWith('/quit')) {
        return { status: 200, body: JSON.stringify({ canQuit: options.canQuit === true }) };
      }
      return { status: 200, body: '{}' };
    },
    callbackUrl: () => 'http://127.0.0.1:1/bridge',
    isBridge: options.isBridge ?? false,
    appMode: options.appMode ?? false,
    petRoute: '/dsh-pet-7340',
    platform: { templateImage: false },
    trayHost,
    appDisplayName: 'DSH Pet',
    getAuthority: () => authority,
    controlCommand: async (name: string) => {
      commands.push(name);
      return { ok: true };
    },
    openSettings: () => settings.push('settings'),
    openLog: () => logs.push('logs'),
    fadeOutPets: async (ids: string[]) => {
      fades.push(ids);
      events.push('fade:' + ids.join(','));
    },
    restorePetOpacity: (ids: string[]) => {
      restores.push(ids);
      events.push('restore:' + ids.join(','));
    },
    applyDisplayVisibility: async () => {
      applies.push('apply');
      events.push('apply');
      if (options.failApply) throw new Error('apply failed');
    },
  };

  const tray = createTray(deps);
  return {
    tray,
    requests,
    bodies,
    quits,
    commands,
    settings,
    logs,
    opened,
    fades,
    restores,
    applies,
    events,
    setAuthority(next: TrayAuthority | null) {
      authority = next;
    },
  };
}

async function openMenu(h: ReturnType<typeof harness>): Promise<TrayMenuData> {
  await h.tray.start();
  const data = h.opened[h.opened.length - 1];
  assert.ok(data, '右键应打开自绘菜单');
  return data;
}

describe('createTray —— 旧 Fork 菜单结构', () => {
  test('主菜单包含设置、日志、桌宠显示子菜单和个性化退出项', async () => {
    const h = harness({ appMode: true, pets: [{ id: 'main', name: 'DSH Pet', display: 'both' }] });
    const data = await openMenu(h);
    assert.deepEqual(
      data.items.map((item) => item.label ?? item.type),
      ['打开工作台', '查看日志', 'separator', '桌宠显示', 'separator', '退出 DSH Pet'],
    );
    assert.equal(data.submenu[0].label, '全部显示');
    assert.equal(data.submenu[1].label, '全部隐藏');
    assert.equal(data.submenu[3].label, 'DSH Pet');
  });

  test('菜单和退出动作随 Web、Standalone、Desktop 控制权切换', async () => {
    const h = harness({
      isBridge: true,
      canQuit: false,
      authority: { surface: 'web', openTarget: 'web', displayName: 'DSH Web', trayIconPath: 'D:/public/icon.png' },
      pets: [{ id: 'main', name: 'DSH Pet', display: 'both' }],
    });
    let data = await openMenu(h);
    assert.equal(data.items[0]?.label, '打开工作台');
    assert.equal(
      data.items.some((item) => item.action === 'quit'),
      false,
    );
    assert.equal(data.iconPath, 'D:/public/icon.png');

    h.setAuthority({
      surface: 'standalone',
      openTarget: 'standalone',
      displayName: 'DSH Pet',
      trayIconPath: 'D:/icons/tray.png',
    });
    await h.tray.refresh();
    data = h.opened[h.opened.length - 1]!;
    assert.equal(data.items[0]?.label, '打开设置');
    assert.equal(data.items[data.items.length - 1]?.label, '退出 DSH Pet');
    assert.equal(data.iconPath, 'D:/icons/tray.png');
    await h.tray.handleAction('quit');
    assert.deepEqual(h.commands, ['quit']);
    assert.deepEqual(h.quits, []);
    assert.equal(
      h.requests.some((request) => request.startsWith('POST ') && request.endsWith('/quit')),
      false,
    );

    h.setAuthority({ surface: 'desktop', openTarget: 'desktop', displayName: 'DSH Desktop' });
    await h.tray.refresh();
    data = h.opened[h.opened.length - 1]!;
    assert.equal(data.items[0]?.label, '打开工作台');
    assert.equal(data.appName, 'DSH · Desktop');
    assert.equal(
      data.items.some((item) => item.action === 'quit'),
      false,
    );
  });

  test('菜单动作打开设置与日志', async () => {
    const h = harness({ appMode: true, pets: [{ id: 'main', name: 'DSH Pet', display: 'both' }] });
    await openMenu(h);
    await h.tray.handleAction('settings');
    assert.deepEqual(h.settings, ['settings']);
    await h.tray.handleAction('logs');
    assert.deepEqual(h.logs, ['logs']);
  });

  test('独立托盘进程使用原生 Tray/Menu，左键设置', () => {
    const source = readFileSync(new URL('../../runtime/electron-helper/tray-host.js', import.meta.url), 'utf8');
    assert.match(source, /new Tray\(/);
    assert.match(source, /Menu\.buildFromTemplate/);
    assert.match(source, /tray\.on\('click', \(\) => sendAction\('settings'\)\)/);
    assert.match(source, /tray\.setContextMenu\(currentMenu\)/);
    assert.match(source, /tray\.setToolTip\(String\(menuData\.appName \|\| appName\)\)/);
    assert.match(source, /const trayIconState = createTrayIconState\(process\.env\.DSH_PET_TRAY_ICON\)/);
    assert.match(source, /if \(!trayIconState\.setPath\(file\) \|\| !tray\) return/);
    assert.match(source, /tray = new Tray\(createIcon\(lastScale\)\)/);
  });

  test('全部显示/隐藏与单只切换只写入 desktopVisible', async () => {
    const h = harness({
      appMode: true,
      pets: [
        { id: 'a', name: 'A', display: 'both' },
        { id: 'b', name: 'B', display: 'web' },
      ],
    });
    await openMenu(h);
    await h.tray.handleAction('show-all');
    await h.tray.handleAction('hide-all');
    await h.tray.handleAction('toggle-pet', 'b');
    const bulkBodies = h.bodies
      .slice(0, 2)
      .map((body) => JSON.parse(body) as { ids: string[]; desktopVisible: boolean });
    assert.deepEqual(bulkBodies, [
      { ids: ['a', 'b'], desktopVisible: true },
      { ids: ['a', 'b'], desktopVisible: false },
    ]);
    assert.deepEqual(JSON.parse(h.bodies[2] ?? '{}'), { id: 'b', desktopVisible: true });
  });

  test('隐藏前先淡出，显示时直接写回配置', async () => {
    const h = harness({
      appMode: true,
      pets: [{ id: 'a', name: 'A', display: 'desktop' }],
    });
    await openMenu(h);
    await h.tray.handleAction('hide-all');
    assert.deepEqual(h.fades, [['a']]);
    assert.deepEqual(h.events.slice(-3), [
      'fade:a',
      'request:POST /dsh-pet-7340/pet-display/bulk?deferRestart=1',
      'apply',
    ]);
    assert.deepEqual(h.applies, ['apply']);

    await h.tray.handleAction('show-all');
    assert.deepEqual(h.fades, [['a']], '显示桌宠不应先执行淡出');
    assert.deepEqual(h.applies, ['apply', 'apply'], '显示也应走不重载其它窗口的直接应用');
  });

  test('单只从桌面隐藏时淡出，写回失败时恢复透明度', async () => {
    const h = harness({
      appMode: true,
      failDisplay: true,
      pets: [{ id: 'a', name: 'A', display: 'desktop' }],
    });
    await openMenu(h);
    await h.tray.handleAction('toggle-pet', 'a');
    assert.deepEqual(h.fades, [['a']]);
    assert.deepEqual(h.restores, [['a']]);
    assert.deepEqual(h.events.slice(-3), [
      'fade:a',
      'request:POST /dsh-pet-7340/pet-display?deferRestart=1',
      'restore:a',
    ]);
    assert.deepEqual(h.applies, [], '写回失败不得应用显示状态');

    const rejected = harness({
      appMode: true,
      rejectedDisplay: true,
      pets: [{ id: 'a', name: 'A', display: 'desktop' }],
    });
    await openMenu(rejected);
    await rejected.tray.handleAction('hide-all');
    assert.deepEqual(rejected.restores, [['a']]);

    const applyFailed = harness({
      appMode: true,
      failApply: true,
      pets: [{ id: 'a', name: 'A', display: 'desktop' }],
    });
    await openMenu(applyFailed);
    await applyFailed.tray.handleAction('toggle-pet', 'a');
    assert.deepEqual(applyFailed.restores, [], '配置已经写成功时不能把目标窗口恢复为可见');
  });
});

describe('createTray —— 勾选与退出', () => {
  test('勾选来自 desktop/both', async () => {
    const data = await openMenu(
      harness({
        appMode: true,
        pets: [
          { id: 'a', display: 'both' },
          { id: 'b', display: 'web' },
          { id: 'c', display: 'desktop' },
        ],
      }),
    );
    assert.deepEqual(
      data.submenu.slice(3).map((item) => item.checked),
      [true, false, true],
    );
    assert.equal(data.submenu[0].checked, false);
    assert.equal(data.submenu[1].checked, false);
  });

  test('应用模式自己退出；bridge 由宿主允许时交回宿主', async () => {
    const local = harness({ appMode: true, pets: [{ id: 'main', display: 'both' }] });
    await openMenu(local);
    await local.tray.handleAction('quit');
    assert.deepEqual(local.quits, ['app.quit']);

    const bridged = harness({ isBridge: true, canQuit: true, pets: [{ id: 'main', display: 'both' }] });
    await openMenu(bridged);
    await bridged.tray.handleAction('quit');
    assert.deepEqual(bridged.quits, []);
    assert.ok(bridged.requests.includes('POST /dsh-pet-7340/quit'));
  });

  test('bridge 不允许退出时不显示退出项', async () => {
    const data = await openMenu(harness({ isBridge: true, canQuit: false, pets: [{ id: 'main', display: 'both' }] }));
    assert.equal(
      data.items.some((item) => item.action === 'quit'),
      false,
    );
  });
});
