import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { connect, createServer } from 'node:net';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { test } from 'node:test';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { createBridge } = require('../../runtime/electron-helper/main/bridge.js');
const { createControlHub, statePathFor } = require('../../runtime/electron-helper/main/control-hub.js');
const { createStatePoller } = require('../../runtime/electron-helper/main/state-poller.js');
const { createWorkStatusAssignments } = require('../../runtime/electron-helper/main/work-status.js');

function createPeer(target) {
  const socket =
    typeof target === 'string'
      ? connect(target)
      : connect(target.port ? { host: target.host || '127.0.0.1', port: target.port } : target.endpoint);
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  const messages = [];
  const waiters = [];
  socket.on('data', (chunk) => {
    buffer += decoder.write(chunk);
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      const waiterIndex = waiters.findIndex((waiter) => waiter.type === message.type);
      if (waiterIndex >= 0) waiters.splice(waiterIndex, 1)[0].resolve(message);
      else messages.push(message);
    }
  });
  return {
    socket,
    nextMessage(type) {
      const index = messages.findIndex((message) => message.type === type);
      if (index >= 0) return Promise.resolve(messages.splice(index, 1)[0]);
      return new Promise((resolve) => waiters.push({ type, resolve }));
    },
  };
}

async function startHub(t) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-control-hub-'));
  const hub = createControlHub({ home });
  t.after(() => {
    hub.close();
    rmSync(home, { recursive: true, force: true });
  });
  await hub.listen();
  const state = JSON.parse(readFileSync(statePathFor(home), 'utf8'));
  return { hub, state };
}

function register(peer, state, surface, displayName = surface, trayIconPath) {
  peer.socket.write(
    `${JSON.stringify({
      type: 'register',
      token: state.token,
      surface,
      displayName,
      openTarget: surface,
      trayIconPath,
    })}\n`,
  );
  return peer.nextMessage('registered');
}

test('控制权按 Web、Desktop、Standalone 排序，并在最高优先级退出后回退', async (t) => {
  const { hub, state } = await startHub(t);
  const web = createPeer(state);
  const desktop = createPeer(state);
  const standalone = createPeer(state);
  t.after(() => {
    web.socket.destroy();
    desktop.socket.destroy();
    standalone.socket.destroy();
  });

  await register(web, state, 'web');
  await register(desktop, state, 'desktop');
  await register(standalone, state, 'standalone', 'DSH Pet', 'D:/icons/tray.png');
  assert.equal(hub.getAuthority().surface, 'standalone');
  assert.equal(hub.getAuthority().trayIconPath, 'D:/icons/tray.png');

  const command = hub.command('refresh', {}, hub.getAuthority().epoch);
  const request = await standalone.nextMessage('command');
  assert.equal(request.name, 'refresh');
  standalone.socket.write(
    `${JSON.stringify({ type: 'command-response', requestId: request.requestId, response: { ok: true } })}\n`,
  );
  assert.deepEqual(await command, { ok: true });

  const standaloneClosed = once(standalone.socket, 'close');
  standalone.socket.destroy();
  await standaloneClosed;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(hub.getAuthority().surface, 'desktop');
});

test('分块到达的中文 UTF-8 字符可以完整解码', async (t) => {
  const { hub, state } = await startHub(t);
  const peer = createPeer(state);
  t.after(() => peer.socket.destroy());
  const frame = Buffer.from(
    `${JSON.stringify({
      type: 'register',
      token: state.token,
      surface: 'standalone',
      displayName: 'DSH Pet',
      openTarget: 'standalone',
    })}\n`,
  );
  const characterStart = frame.indexOf(Buffer.from('鲸'));
  peer.socket.write(frame.subarray(0, characterStart + 1));
  peer.socket.write(frame.subarray(characterStart + 1));
  await peer.nextMessage('registered');
  assert.equal(hub.getAuthority().displayName, 'DSH Pet');
});

test('接收可用的 10 MiB HTTP 正文及最坏情况 JSON 转义', async (t) => {
  const { hub, state } = await startHub(t);
  const peer = createPeer(state);
  t.after(() => peer.socket.destroy());
  await register(peer, state, 'desktop');

  const body = '"'.repeat(10 * 1024 * 1024);
  const heartbeat = setInterval(() => peer.socket.write('{"type":"heartbeat"}\n'), 2000);
  t.after(() => clearInterval(heartbeat));
  const requestPromise = hub.requestHost('POST', '/dsh-pet/test', body);
  const request = await peer.nextMessage('host-request');
  assert.equal(request.body.length, body.length);
  assert.equal(request.body, body);
  peer.socket.write(
    `${JSON.stringify({
      type: 'host-response',
      requestId: request.requestId,
      response: { status: 200, body: 'ok' },
    })}\n`,
  );
  assert.deepEqual(await requestPromise, { status: 200, body: 'ok' });
});

test('关闭发生在端点探测期间时，不会继续启动监听', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-control-hub-close-'));
  const hub = createControlHub({ home });
  t.after(() => {
    hub.close();
    rmSync(home, { recursive: true, force: true });
  });

  const listen = hub.listen();
  hub.close();
  await assert.rejects(listen, /control hub is closed/);
  assert.equal(hub.isListening(), false);
});

test('bridge 渲染端请求在控制权切换到 Standalone 后改走当前活动控制端并保留素材读盘', async (t) => {
  const { hub, state } = await startHub(t);
  const desktop = createPeer(state);
  const standalone = createPeer(state);
  const assetDir = mkdtempSync(join(tmpdir(), 'dsh-pet-bridge-asset-'));
  const assetFile = join(assetDir, 'clip.webm');
  writeFileSync(assetFile, Buffer.from('0123456789'));
  t.after(() => {
    desktop.socket.destroy();
    standalone.socket.destroy();
    rmSync(assetDir, { recursive: true, force: true });
  });

  await register(desktop, state, 'desktop');
  await register(standalone, state, 'standalone');

  const bridge = createBridge({
    isBridge: true,
    prefix: 'dsh-pet-bridge:',
    origin: 'http://127.0.0.1:0',
    controlHub: hub,
  });

  const configPromise = bridge.handle(new Request('dsh-pet-bridge://dsh-pet/dsh-pet-7340/config'));
  const configReq = await standalone.nextMessage('host-request');
  assert.equal(configReq.method, 'GET');
  assert.equal(configReq.url, '/dsh-pet-7340/config');
  standalone.socket.write(
    `${JSON.stringify({
      type: 'host-response',
      requestId: configReq.requestId,
      response: { status: 200, contentType: 'application/json; charset=utf-8', body: '{"main":{"pets":[]}}' },
    })}\n`,
  );
  const configRes = await configPromise;
  assert.equal(configRes.status, 200);
  assert.equal(await configRes.text(), '{"main":{"pets":[]}}');

  const assetPromise = bridge.handle(
    new Request('dsh-pet-bridge://dsh-pet/dsh-pet-7340/webm/clip.webm', { headers: { range: 'bytes=2-5' } }),
  );
  const assetReq = await standalone.nextMessage('host-request');
  assert.equal(assetReq.url, '/dsh-pet-7340/webm/clip.webm');
  standalone.socket.write(
    `${JSON.stringify({
      type: 'host-response',
      requestId: assetReq.requestId,
      response: { status: 200, contentType: 'video/webm', file: assetFile },
    })}\n`,
  );
  const assetRes = await assetPromise;
  assert.equal(assetRes.status, 206);
  assert.equal(assetRes.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(await assetRes.text(), '2345');
});

test('未在超时前完成 token 注册的空闲连接会被主动断开', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-control-hub-auth-timeout-'));
  const hub = createControlHub({ home, registerTimeoutMs: 80 });
  t.after(() => {
    hub.close();
    rmSync(home, { recursive: true, force: true });
  });
  await hub.listen();
  const state = JSON.parse(readFileSync(statePathFor(home), 'utf8'));
  const peer = createPeer(state);
  t.after(() => peer.socket.destroy());

  await once(peer.socket, 'close');
  assert.equal(hub.getAuthority(), null);
});

test('Windows 控制中枢绑定 127.0.0.1 随机端口，阻止重复占坑并自动回收已退出实例的陈旧状态', async (t) => {
  if (process.platform !== 'win32') return;
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-control-hub-win-tcp-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));

  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const deadPort = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));

  mkdirSync(join(home, 'dsh-pet'), { recursive: true });
  writeFileSync(
    statePathFor(home),
    JSON.stringify({
      endpoint: `tcp://127.0.0.1:${deadPort}`,
      host: '127.0.0.1',
      port: deadPort,
      token: 'stale-token',
      pid: 99999999,
      protocol: 1,
    }),
  );

  const hub1 = createControlHub({ home });
  t.after(() => hub1.close());
  await hub1.listen();
  const state = JSON.parse(readFileSync(statePathFor(home), 'utf8'));
  assert.equal(state.host, '127.0.0.1');
  assert.equal(typeof state.port, 'number');
  assert.ok(state.port > 0 && state.port <= 65535);
  assert.equal(state.endpoint, `tcp://127.0.0.1:${state.port}`);

  const hub2 = createControlHub({ home });
  t.after(() => hub2.close());
  await assert.rejects(hub2.listen(), /desktop runtime already owns the control endpoint/);
});

test('bridge 在活动控制端（Standalone）请求中途断开时自动重试回退到 Desktop', async (t) => {
  const { hub, state } = await startHub(t);
  const desktop = createPeer(state);
  const standalone = createPeer(state);
  t.after(() => {
    desktop.socket.destroy();
    standalone.socket.destroy();
  });

  await register(desktop, state, 'desktop');
  await register(standalone, state, 'standalone');

  const bridge = createBridge({
    isBridge: true,
    prefix: 'dsh-pet-bridge:',
    origin: 'http://127.0.0.1:0',
    controlHub: hub,
  });

  const configPromise = bridge.handle(new Request('dsh-pet-bridge://dsh-pet/dsh-pet-7340/config'));
  const firstReq = await standalone.nextMessage('host-request');
  assert.equal(firstReq.url, '/dsh-pet-7340/config');
  // 模拟 Standalone 在应答前突然退出，控制权立即回退到 Desktop。
  standalone.socket.destroy();

  const retryReq = await desktop.nextMessage('host-request');
  assert.equal(retryReq.url, '/dsh-pet-7340/config');
  desktop.socket.write(
    `${JSON.stringify({
      type: 'host-response',
      requestId: retryReq.requestId,
      response: { status: 200, contentType: 'application/json; charset=utf-8', body: '{"from":"desktop"}' },
    })}\n`,
  );
  const res = await configPromise;
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '{"from":"desktop"}');
});

test('workStatusAssignments.reset() 释放旧宿主的工作状态分配并允许新宿主更小计数器接管', () => {
  const listeners = new Map();
  const ipcMain = {
    on(channel, fn) {
      listeners.set(channel, fn);
    },
    removeListener(channel) {
      listeners.delete(channel);
    },
  };
  const broadcasts = [];
  const fakeWindow = {
    isDestroyed: () => false,
    webContents: {
      id: 1,
      isDestroyed: () => false,
      send(channel, payload) {
        if (channel === 'pet:work-status-assignments') broadcasts.push(payload);
      },
    },
  };
  const assignments = createWorkStatusAssignments({
    app: { on() {}, removeListener() {} },
    BrowserWindow: { fromWebContents: () => fakeWindow },
    ipcMain,
    petWindows: {
      state: { windows: new Map([['main', fakeWindow]]) },
      uniqueWindows: () => [fakeWindow],
    },
    random: () => 0,
  });

  const acceptSnapshot = listeners.get('pet:work-status-snapshot');
  acceptSnapshot(
    { sender: fakeWindow.webContents },
    {
      agents: [{ key: 'antigravity:1', state: 'thinking', task: '正在梳理接下来要做什么', revision: 1 }],
      eligiblePetIds: ['main'],
      stateCounter: 50,
    },
  );
  assert.equal(broadcasts.at(-1).assignments.length, 1);
  assert.equal(broadcasts.at(-1).assignments[0].petId, 'main');

  // 控制权切走后 reset：必须立刻释放旧分配，且之后接受 counter=2 的新宿主快照。
  assignments.reset();
  assert.equal(broadcasts.at(-1).assignments.length, 0);
  assert.equal(broadcasts.at(-1).released.length, 1);
  assert.equal(broadcasts.at(-1).released[0].petId, 'main');

  acceptSnapshot(
    { sender: fakeWindow.webContents },
    {
      agents: [{ key: 'dsh:1', state: 'working', task: '执行任务', revision: 1 }],
      eligiblePetIds: ['main'],
      stateCounter: 2,
    },
  );
  assert.equal(broadcasts.at(-1).assignments.length, 1);
  assert.equal(broadcasts.at(-1).assignments[0].agentKey, 'dsh:1');
  assignments.dispose();
});

test('statePoller.reset() 丢弃旧宿主在途响应并立刻无 since 全量拉取新宿主快照', async (t) => {
  const requests = [];
  let releaseOldPoll;
  let hostPhase = 'old';
  const broadcasts = [];
  const fakeWindow = {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      send(channel, payload) {
        if (channel === 'pet:state-snapshot') broadcasts.push(payload);
      },
    },
  };
  const poller = createStatePoller({
    ipcMain: { handle() {}, removeHandler() {} },
    petRoute: '/dsh-pet-7340',
    getWindows: () => [fakeWindow],
    hostRequest: async (_method, url) => {
      requests.push(url);
      if (hostPhase === 'old' && requests.length === 1) {
        return { status: 200, body: JSON.stringify({ counter: 20, sections: {} }) };
      }
      if (hostPhase === 'old') {
        return new Promise((resolve) => {
          releaseOldPoll = () => resolve({ status: 200, body: JSON.stringify({ counter: 21, sections: {} }) });
        });
      }
      return { status: 200, body: JSON.stringify({ counter: 3, sections: { fromNew: true } }) };
    },
  });
  t.after(() => poller.stop());

  poller.start();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(broadcasts[0]?.counter, 20);
  assert.match(requests[1], /\?since=20&/);

  hostPhase = 'new';
  poller.reset();
  releaseOldPoll?.();
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.equal(
    requests.some((url) => url === '/dsh-pet-7340/state'),
    true,
  );
  assert.equal(
    broadcasts.some((snap) => snap.counter === 21),
    false,
  );
  assert.equal(broadcasts.at(-1)?.counter, 3);
});

test('playback.js 在视频加载失败或 play() 拒绝后会触发动画链自愈恢复，不会永久定格', async () => {
  const timers = [];
  const sandbox = {
    PetSprite: function PetSprite() {},
    CONFIG: { stageMode: false },
    S: { ANIMATION_EXT: '.webm', isEventAnim: () => false, isTerminalWorkStatus: () => false },
    window: {
      setTimeout(fn, ms) {
        const entry = { id: timers.length + 1, fn, ms, cleared: false };
        timers.push(entry);
        return entry.id;
      },
      clearTimeout(id) {
        const entry = timers.find((item) => item.id === id);
        if (entry) entry.cleared = true;
      },
    },
    console: { log() {}, warn() {}, error() {} },
  };
  vm.runInNewContext(readFileSync('runtime/electron-helper/sprite/playback.js', 'utf8'), sandbox);

  const makeVideo = () => ({
    src: '',
    readyState: 0,
    style: {},
    classList: { add() {}, remove() {} },
    listeners: new Map(),
    addEventListener(type, fn) {
      this.listeners.set(type, fn);
    },
    removeEventListener(type) {
      this.listeners.delete(type);
    },
    load() {},
    pause() {},
    removeAttribute() {},
    play: () => Promise.resolve(),
  });

  let idleRecoveries = 0;
  const sprite = Object.assign(new sandbox.PetSprite(), {
    pet: { id: 'pet-2' },
    assetBase: 'dsh-pet-bridge://dsh-pet/dsh-pet-7340/webm/',
    disposed: false,
    headlessHidden: false,
    frozen: false,
    sleeping: false,
    dragState: { active: false },
    front: 0,
    gen: 0,
    pending: null,
    videoA: makeVideo(),
    videoB: makeVideo(),
    animations: { idle: ['待机'], events: {} },
    reportPlayback() {},
    stopMoveForAnimation() {},
    resumeWorkStatusAnim: () => false,
    playIdle() {
      idleRecoveries += 1;
    },
  });

  // 场景 1：视频加载报错 → 调度恢复并回到 playIdle。
  sprite.switchTo('动作A', true);
  sprite.videoB.onerror();
  const loadRecovery = timers.find((item) => !item.cleared && item.ms === 600);
  assert.ok(loadRecovery, '加载失败应调度自愈定时器');
  loadRecovery.fn();
  assert.equal(idleRecoveries, 1);

  // 场景 2：loadeddata 之后 play() 被拒绝 → 同样调度恢复。
  sprite.videoB.play = () => Promise.reject(new Error('NotAllowedError'));
  sprite.switchTo('动作B', true);
  sprite.videoB.listeners.get('loadeddata')();
  await new Promise((resolve) => setImmediate(resolve));
  const playRecovery = timers.find((item) => !item.cleared && item.ms === 600 && item !== loadRecovery);
  assert.ok(playRecovery, 'play() 失败应调度自愈定时器');
  playRecovery.fn();
  assert.equal(idleRecoveries, 2);
});

test('活动端退出时通知运行端，非活动端退出不通知', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-control-hub-gone-'));
  const gone = [];
  const hub = createControlHub({ home, onActiveClientGone: (event) => gone.push(event) });
  t.after(() => {
    hub.close();
    rmSync(home, { recursive: true, force: true });
  });
  await hub.listen();
  const state = JSON.parse(readFileSync(statePathFor(home), 'utf8'));
  const web = createPeer(state);
  const desktop = createPeer(state);
  const standalone = createPeer(state);
  t.after(() => {
    web.socket.destroy();
    desktop.socket.destroy();
    standalone.socket.destroy();
  });

  await register(web, state, 'web');
  await register(desktop, state, 'desktop');
  await register(standalone, state, 'standalone');
  assert.equal(hub.getAuthority().surface, 'standalone');

  const webClosed = once(web.socket, 'close');
  web.socket.destroy();
  await webClosed;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(gone.length, 0, '非活动端退出不应触发退出反馈');

  const standaloneClosed = once(standalone.socket, 'close');
  standalone.socket.destroy();
  await standaloneClosed;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(gone.length, 1);
  assert.equal(gone[0].surface, 'standalone');
  assert.equal(gone[0].authority.surface, 'desktop');
});
