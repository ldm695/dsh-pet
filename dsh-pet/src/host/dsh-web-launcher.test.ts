import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { createDshWebLauncher, extractDshWebUrl, parseEstablishedConnections } =
  require('../../runtime/electron-helper/main/dsh-web-launcher.js') as {
    createDshWebLauncher(options: Record<string, unknown>): {
      open(existingUrl?: string | null): Promise<{ url: string; started: boolean; reused: boolean }>;
      stop(): void;
      runIdleCheck(): Promise<boolean>;
    };
    extractDshWebUrl(text: string): string | null;
    parseEstablishedConnections(output: string, port: number): number;
  };

type SpawnOptionsSnapshot = { shell?: boolean; env?: NodeJS.ProcessEnv };

function fakeChild() {
  const child = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
    exitCode: number | null;
    signalCode: string | null;
    killed: boolean;
    pid: number;
    kill(): void;
  };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.killed = false;
  child.pid = 12345;
  child.kill = () => {
    child.killed = true;
  };
  return child;
}

describe('DSH Web 启动器', () => {
  test('解析 DSH Web 标准输出中的带令牌地址并移除 ANSI 色码', () => {
    assert.equal(
      extractDshWebUrl('\x1b[32mdsh web: http://127.0.0.1:43123/#token=abc\x1b[0m'),
      'http://127.0.0.1:43123/#token=abc',
    );
    assert.equal(extractDshWebUrl('DSH_WEB_URL=http://127.0.0.1:4000/#token=x'), 'http://127.0.0.1:4000/#token=x');
  });

  test('只把指定端口的已建立连接视为活动连接', () => {
    const output = [
      '  TCP    127.0.0.1:43123    127.0.0.1:55111    ESTABLISHED    1234',
      '  TCP    127.0.0.1:43123    0.0.0.0:0          LISTENING      1234',
      '  TCP    127.0.0.1:43124    127.0.0.1:55112    ESTABLISHED    5678',
    ].join('\r\n');
    assert.equal(parseEstablishedConnections(output, 43123), 1);
  });

  test('已有 DSH Web 地址时直接打开，不启动新进程', async () => {
    let spawnCount = 0;
    const opened: string[] = [];
    const launcher = createDshWebLauncher({
      shell: { openExternal: async (url: string) => opened.push(url) },
      stateFile: null,
      spawnImpl: () => {
        spawnCount += 1;
        throw new Error('不应启动');
      },
    });
    const result = await launcher.open('http://127.0.0.1:4000/#token=x');
    assert.equal(spawnCount, 0);
    assert.deepEqual(opened, ['http://127.0.0.1:4000/#token=x']);
    assert.equal(result.reused, true);
  });

  test('无地址时使用动态端口启动，保留 DSH_HOME 并清理桌宠运行时变量', async () => {
    const child = fakeChild();
    const opened: string[] = [];
    const received = {
      value: null as { command: string; args: string[]; options: SpawnOptionsSnapshot } | null,
    };
    const launcher = createDshWebLauncher({
      shell: { openExternal: async (url: string) => opened.push(url) },
      platform: 'win32',
      stateFile: null,
      timeoutMs: 1000,
      env: {
        PATH: 'test',
        DSH_HOME: 'D:\\isolated-home',
        DSH_PET_APP_MODE: '1',
        DSH_PET_SITE_URL: 'http://127.0.0.1:3081/#token=pet',
        DSH_PET_CONFIG_URL: 'http://127.0.0.1:3081/config',
      },
      spawnImpl: (command: string, args: string[], options: SpawnOptionsSnapshot) => {
        received.value = { command, args, options };
        queueMicrotask(() => child.stdout.emit('data', 'dsh web: http://127.0.0.1:43123/#token=abc\n'));
        return child;
      },
      logger: { info: () => {} },
    });

    const result = await launcher.open();
    assert.equal(received.value?.command, 'dsh');
    assert.deepEqual(received.value?.args, ['web', '--port', '0', '--no-open']);
    assert.equal(received.value?.options.shell, true);
    assert.equal(received.value?.options.env?.DSH_HOME, 'D:\\isolated-home');
    assert.equal(received.value?.options.env?.DSH_PET_APP_MODE, undefined);
    assert.equal(received.value?.options.env?.DSH_PET_SITE_URL, undefined);
    assert.equal(received.value?.options.env?.DSH_PET_CONFIG_URL, undefined);
    assert.deepEqual(opened, ['http://127.0.0.1:43123/#token=abc']);
    assert.equal(result.started, true);
  });

  test('启动后再次点击复用当前子进程', async () => {
    const child = fakeChild();
    let spawnCount = 0;
    let openCount = 0;
    const launcher = createDshWebLauncher({
      shell: { openExternal: async () => void (openCount += 1) },
      stateFile: null,
      timeoutMs: 1000,
      spawnImpl: () => {
        spawnCount += 1;
        queueMicrotask(() => child.stdout.emit('data', 'dsh web: http://127.0.0.1:43123/#token=abc\n'));
        return child;
      },
      logger: { info: () => {} },
    });

    await launcher.open();
    const second = await launcher.open();
    assert.equal(spawnCount, 1);
    assert.equal(openCount, 2);
    assert.equal(second.reused, true);
  });

  test('宠物退出时终止整棵 DSH Web 子进程树', async () => {
    const child = fakeChild();
    const killed: number[] = [];
    const launcher = createDshWebLauncher({
      shell: { openExternal: async () => {} },
      platform: 'win32',
      stateFile: null,
      timeoutMs: 1000,
      spawnImpl: () => {
        queueMicrotask(() => child.stdout.emit('data', 'dsh web: http://127.0.0.1:43123/#token=abc\n'));
        return child;
      },
      treeKillImpl: (proc: { pid: number }) => killed.push(proc.pid),
      logger: { info: () => {} },
    });

    await launcher.open();
    launcher.stop();
    assert.deepEqual(killed, [12345]);
  });

  test('连续 10 分钟没有浏览器连接后自动停止托管实例', async () => {
    const child = fakeChild();
    const killed: number[] = [];
    let nowMs = 1_000;
    const launcher = createDshWebLauncher({
      shell: { openExternal: async () => {} },
      stateFile: null,
      timeoutMs: 1000,
      idleStopMs: 10 * 60_000,
      idlePollMs: 30_000,
      now: () => nowMs,
      connectionProbe: async () => false,
      setIntervalImpl: () => 1,
      clearIntervalImpl: () => {},
      spawnImpl: () => {
        queueMicrotask(() => child.stdout.emit('data', 'dsh web: http://127.0.0.1:43123/#token=abc\n'));
        return child;
      },
      treeKillImpl: (proc: { pid: number }) => killed.push(proc.pid),
      logger: { info: () => {} },
    });

    await launcher.open();
    nowMs += 10 * 60_000 - 1;
    assert.equal(await launcher.runIdleCheck(), false);
    nowMs += 1;
    assert.equal(await launcher.runIdleCheck(), true);
    assert.deepEqual(killed, [12345]);
  });

  test('桌宠重启后复用状态文件中仍有效的 DSH Web', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-web-launcher-'));
    const stateFile = join(dir, 'dsh-web-runtime.json');
    const child = fakeChild();
    const firstOpened: string[] = [];
    const first = createDshWebLauncher({
      shell: { openExternal: async (url: string) => firstOpened.push(url) },
      stateFile,
      timeoutMs: 1000,
      spawnImpl: () => {
        queueMicrotask(() => child.stdout.emit('data', 'dsh web: http://127.0.0.1:43123/#token=abc\n'));
        return child;
      },
      logger: { info: () => {} },
    });

    try {
      await first.open();
      child.exitCode = 0;
      const reopened: string[] = [];
      let spawnCount = 0;
      const second = createDshWebLauncher({
        shell: { openExternal: async (url: string) => reopened.push(url) },
        stateFile,
        pidAlive: () => true,
        spawnImpl: () => {
          spawnCount += 1;
          throw new Error('不应启动新实例');
        },
      });

      const result = await second.open();
      assert.equal(spawnCount, 0);
      // 状态文件只保存 origin（不落盘登录 token），复用打开时同样只有 origin。
      assert.deepEqual(reopened, ['http://127.0.0.1:43123']);
      assert.equal(result.reused, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
