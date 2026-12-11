import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { ControlClient, type RuntimeGoneEvent } from './control-client.ts';

const require = createRequire(import.meta.url);
const { createControlHub } = require('../../../runtime/electron-helper/main/control-hub.js');
const { createTray } = require('../../../runtime/electron-helper/main/tray.js');

function makeClient(): ControlClient {
  return new ControlClient({
    surface: 'web',
    displayName: 'DSH Web',
    openTarget: 'web',
    appMode: false,
    settingsUrl: 'http://localhost/',
    bridgeHandler: async () => ({ id: 0, status: 200 }),
  });
}

function waitFor(condition: () => boolean, timeoutMs = 1500): Promise<void> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const poll = (): void => {
      if (condition()) resolve();
      else if (Date.now() - startedAt >= timeoutMs) reject(new Error('condition timed out'));
      else setTimeout(poll, 5);
    };
    poll();
  });
}

test('发现有效运行端点后，在注册完成前拒绝写入，并在运行端点消失后恢复写入', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-control-client-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  mkdirSync(join(home, 'dsh-pet'), { recursive: true });
  writeFileSync(
    join(home, 'dsh-pet', 'control-runtime.json'),
    JSON.stringify({ endpoint: '\\\\.\\pipe\\dsh-pet-nonexistent', token: 'test-token', protocol: 1 }),
  );
  const client = makeClient();
  t.after(() => {
    client.stop();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
  });

  client.start();
  assert.equal(client.allowsWrites(), false);
  assert.equal(await client.connect(), false);
  unlinkSync(join(home, 'dsh-pet', 'control-runtime.json'));
  assert.equal(await client.connect(), false);
  assert.equal(client.allowsWrites(), true);
});

test('没有有效运行端点时，设置页仍可独立写入', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-control-client-empty-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const client = makeClient();
  t.after(() => {
    client.stop();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
  });

  client.start();
  assert.equal(client.allowsWrites(), true);
});

test('停止连接后立即撤销旧控制权与写入权限', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-control-client-stop-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const hub = createControlHub({ home });
  const client = makeClient();
  t.after(() => {
    client.stop();
    hub.close();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
  });

  await hub.listen();
  assert.equal(await client.connect(), true);
  assert.equal(client.isActiveController(), true);
  assert.equal(client.allowsWrites(), true);

  client.stop();
  assert.equal(client.getAuthority(), null);
  assert.equal(client.isActiveController(), false);
  assert.equal(client.allowsWrites(), false);
  assert.deepEqual(await client.requestRuntimeCommand('rebuild'), { ok: false, reason: 'stale-controller' });
});

test('Standalone 接管后由它响应运行时请求，退出后回退到 Desktop', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-control-client-handoff-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const hub = createControlHub({ home });
  const calls: string[] = [];
  const commands: string[] = [];
  let desktopAuthority: string | null = null;
  let standaloneAuthority: string | null = null;
  const desktop = new ControlClient({
    surface: 'desktop',
    displayName: 'DSH Desktop',
    openTarget: 'desktop',
    appMode: false,
    settingsUrl: 'http://desktop.local/',
    bridgeHandler: async () => {
      calls.push('desktop');
      return { id: 1, status: 200, body: 'desktop' };
    },
    onCommand: async (name) => {
      commands.push(`desktop:${name}`);
      return { ok: true };
    },
    onAuthorityChange: (authority) => {
      desktopAuthority = authority?.surface ?? null;
    },
  });
  const standalone = new ControlClient({
    surface: 'standalone',
    displayName: 'Standalone',
    openTarget: 'standalone',
    appMode: true,
    settingsUrl: 'http://standalone.local/',
    bridgeHandler: async () => {
      calls.push('standalone');
      return { id: 2, status: 200, body: 'standalone' };
    },
    onCommand: async (name) => {
      commands.push(`standalone:${name}`);
      return { ok: true };
    },
    onAuthorityChange: (authority) => {
      standaloneAuthority = authority?.surface ?? null;
    },
  });
  t.after(() => {
    standalone.stop();
    desktop.stop();
    hub.close();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
  });

  await hub.listen();
  assert.equal(await desktop.connect(), true);
  assert.equal(desktopAuthority, 'desktop');
  assert.equal(await standalone.connect(), true);
  assert.equal(standalone.isActiveController(), true);
  await waitFor(() => desktopAuthority === 'standalone');
  assert.deepEqual(await hub.command('quit', {}, standalone.getAuthority()?.epoch), { ok: true });
  assert.deepEqual(commands, ['standalone:quit']);

  assert.deepEqual(await hub.requestHost('GET', '/desktop-state'), {
    id: 2,
    status: 200,
    body: 'standalone',
  });
  assert.deepEqual(calls, ['standalone']);

  standalone.stop();
  await waitFor(() => desktopAuthority === 'desktop');
  await waitFor(() => standaloneAuthority === null);
  assert.equal(desktopAuthority, 'desktop');
  assert.deepEqual(await hub.requestHost('GET', '/desktop-state'), {
    id: 1,
    status: 200,
    body: 'desktop',
  });
  assert.deepEqual(calls, ['standalone', 'desktop']);
});

test('优先级切换贯通托盘菜单名称、入口和图标，并在 Standalone 退出后回退', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-control-tray-handoff-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  let authority: Record<string, unknown> | null = null;
  const menus: Array<{ appName: string; iconPath?: string; items: Array<{ label?: string; action?: string }> }> = [];
  const tray = createTray({
    app: { quit() {} },
    hostRequest: async (_method: string, url: string) =>
      url.endsWith('/config')
        ? {
            status: 200,
            body: JSON.stringify({ main: { trayEnabled: true, pets: [{ id: 'main', display: 'both' }] } }),
          }
        : { status: 200, body: JSON.stringify({ canQuit: false }) },
    callbackUrl: () => 'http://127.0.0.1:1/bridge',
    isBridge: true,
    appMode: false,
    petRoute: '/dsh-pet-7340',
    trayHost: {
      update(data: (typeof menus)[number]) {
        menus.push(data);
      },
      stop() {},
      isRunning: () => true,
    },
    appDisplayName: 'DSH Web',
    getAuthority: () => authority,
    controlCommand: async () => ({ ok: true }),
    openSettings() {},
    openLog() {},
  });
  const hub = createControlHub({
    home,
    onAuthorityChange(next: Record<string, unknown>) {
      authority = next;
      void tray.refresh();
    },
  });
  const clients = (['web', 'desktop', 'standalone'] as const).map(
    (surface) =>
      new ControlClient({
        surface,
        displayName: surface === 'web' ? 'DSH Web' : surface === 'desktop' ? 'DSH Desktop' : 'DSH Pet',
        openTarget: surface,
        appMode: surface === 'standalone',
        settingsUrl: `http://${surface}.local/`,
        trayIconPath: `D:/${surface}/icon.png`,
        bridgeHandler: async () => ({ id: 0, status: 200 }),
      }),
  );
  t.after(() => {
    clients.forEach((client) => client.stop());
    tray.destroy();
    hub.close();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
  });

  await hub.listen();
  await clients[0]!.connect();
  await waitFor(() => menus[menus.length - 1]?.appName === 'DSH · Web');
  assert.equal(menus[menus.length - 1]?.iconPath, 'D:/web/icon.png');
  assert.equal(menus[menus.length - 1]?.items[0]?.label, '打开工作台');

  await clients[1]!.connect();
  await waitFor(() => menus[menus.length - 1]?.appName === 'DSH · Desktop');
  assert.equal(menus[menus.length - 1]?.iconPath, 'D:/desktop/icon.png');
  assert.equal(menus[menus.length - 1]?.items[0]?.label, '打开工作台');

  await clients[2]!.connect();
  await waitFor(() => menus[menus.length - 1]?.appName === 'DSH Pet · Standalone');
  assert.equal(menus[menus.length - 1]?.iconPath, 'D:/standalone/icon.png');
  assert.equal(menus[menus.length - 1]?.items[0]?.label, '打开设置');
  assert.equal(
    menus[menus.length - 1]?.items.some((item) => item.action === 'quit'),
    true,
  );

  clients[2]!.stop();
  await waitFor(() => menus[menus.length - 1]?.appName === 'DSH · Desktop');
  assert.equal(menus[menus.length - 1]?.iconPath, 'D:/desktop/icon.png');
  assert.equal(menus[menus.length - 1]?.items[0]?.label, '打开工作台');
});

test('连接断开时以 lost 上报断开前的控制权快照', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-control-client-lost-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const events: RuntimeGoneEvent[] = [];
  const hub = createControlHub({ home });
  const client = new ControlClient({
    surface: 'web',
    displayName: 'DSH Web',
    openTarget: 'web',
    appMode: false,
    settingsUrl: 'http://web.local/',
    bridgeHandler: async () => ({ id: 0, status: 200 }),
    onRuntimeGone: (event) => events.push(event),
  });
  t.after(() => {
    client.stop();
    hub.close();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
  });

  await hub.listen();
  assert.equal(await client.connect(), true);
  hub.close();

  await waitFor(() => events.some((event) => event.reason === 'lost'));
  const lost = events.find((event) => event.reason === 'lost');
  assert.equal(lost?.authority?.surface, 'web');

  const beforeStop = events.length;
  client.stop();
  assert.equal(events.length, beforeStop);
});

test('存在存活中枢 PID 但端点不可达时，暂停重复拉起 Helper 并仅记录一次告警', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-control-client-blocked-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;

  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', () => resolve()));
  const address = probe.address();
  const closedPort = typeof address === 'object' && address ? address.port : 0;
  await new Promise<void>((resolve) => probe.close(() => resolve()));

  mkdirSync(join(home, 'dsh-pet'), { recursive: true });
  writeFileSync(
    join(home, 'dsh-pet', 'control-runtime.json'),
    JSON.stringify({
      endpoint: `tcp://127.0.0.1:${closedPort}`,
      host: '127.0.0.1',
      port: closedPort,
      token: 'test-token',
      pid: process.pid,
      protocol: 1,
    }),
  );

  let unavailableCalls = 0;
  const warnings: string[] = [];
  const client = new ControlClient({
    surface: 'desktop',
    displayName: 'DSH Desktop',
    openTarget: 'desktop',
    appMode: false,
    settingsUrl: 'http://desktop.local/',
    bridgeHandler: async () => ({ id: 0, status: 200 }),
    onRuntimeGone: ({ reason }) => {
      if (reason === 'unavailable') unavailableCalls += 1;
    },
    logger: {
      warn: (message) => warnings.push(message),
    },
  });
  t.after(() => {
    client.stop();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
  });

  client.start();
  await waitFor(() => client.isRuntimeBlocked());
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(unavailableCalls, 0);
  assert.equal(warnings.length, 1);

  assert.equal(await client.connect(), false);
  assert.equal(warnings.length, 1);
});

test('拒绝连接非 127.0.0.1 回环主机的控制端点', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-control-client-non-loopback-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  mkdirSync(join(home, 'dsh-pet'), { recursive: true });
  writeFileSync(
    join(home, 'dsh-pet', 'control-runtime.json'),
    JSON.stringify({
      endpoint: 'tcp://192.168.1.10:12345',
      host: '192.168.1.10',
      port: 12345,
      token: 'test-token',
      protocol: 1,
    }),
  );
  const client = makeClient();
  t.after(() => {
    client.stop();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
  });

  assert.equal(await client.connect(), false);
  assert.equal(client.isRuntimeConnected(), false);
});

test('Web 先启动后 Desktop 接管时，两边均可通过本机端口正常读写配置', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-control-client-web-desktop-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const hub = createControlHub({ home });
  const web = new ControlClient({
    surface: 'web',
    displayName: 'DSH Web',
    openTarget: 'web',
    appMode: false,
    settingsUrl: 'http://web.local/',
    bridgeHandler: async () => ({
      id: 1,
      status: 200,
      contentType: 'application/json; charset=utf-8',
      body: '{"source":"web"}',
    }),
  });
  const desktop = new ControlClient({
    surface: 'desktop',
    displayName: 'DSH Desktop',
    openTarget: 'desktop',
    appMode: false,
    settingsUrl: 'http://desktop.local/',
    bridgeHandler: async () => ({
      id: 2,
      status: 200,
      contentType: 'application/json; charset=utf-8',
      body: '{"source":"desktop"}',
    }),
  });
  t.after(() => {
    web.stop();
    desktop.stop();
    hub.close();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
  });

  await hub.listen();
  assert.equal(await web.connect(), true);
  assert.equal(web.isActiveController(), true);

  assert.equal(await desktop.connect(), true);
  assert.equal(desktop.isActiveController(), true);
  assert.equal(desktop.allowsWrites(), true);
  await waitFor(() => !web.isActiveController());

  const forwarded = await web.forwardConfigRequest('GET', '/dsh-pet-7340/config');
  assert.equal(forwarded?.status, 200);
  assert.equal(forwarded?.body, '{"source":"desktop"}');
});

test('活动端触发 rebuild-config 后会广播 config-changed 给其它已连接宿主', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-control-client-config-broadcast-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const hub = createControlHub({
    home,
    onRuntimeCommand: async (name: string) => ({ ok: name === 'rebuild-config' }),
  });
  let webReloads = 0;
  let desktopReloads = 0;
  const web = new ControlClient({
    surface: 'web',
    displayName: 'DSH Web',
    openTarget: 'web',
    appMode: false,
    settingsUrl: 'http://web.local/',
    bridgeHandler: async () => ({ id: 1, status: 200 }),
    onConfigChanged: () => {
      webReloads += 1;
    },
  });
  const desktop = new ControlClient({
    surface: 'desktop',
    displayName: 'DSH Desktop',
    openTarget: 'desktop',
    appMode: false,
    settingsUrl: 'http://desktop.local/',
    bridgeHandler: async () => ({ id: 2, status: 200 }),
    onConfigChanged: () => {
      desktopReloads += 1;
    },
  });
  t.after(() => {
    web.stop();
    desktop.stop();
    hub.close();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
  });

  await hub.listen();
  assert.equal(await web.connect(), true);
  assert.equal(await desktop.connect(), true);
  await waitFor(() => desktop.isActiveController());

  assert.deepEqual(await desktop.requestRuntimeCommand('rebuild-config'), { ok: true });
  await waitFor(() => webReloads === 1);
  assert.equal(webReloads, 1);
  assert.equal(desktopReloads, 0);
});
