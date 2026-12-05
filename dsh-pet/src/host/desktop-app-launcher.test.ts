import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';

const require = createRequire(import.meta.url);
const { parseExecutableFromProtocolCommand, openDesktopApp } =
  require('../../runtime/electron-helper/main/desktop-app-launcher.js') as {
    parseExecutableFromProtocolCommand(value: string): string | null;
    openDesktopApp(options: Record<string, unknown>): Promise<{ method: string; executable: string | null }>;
  };

describe('DSH Desktop 启动器', () => {
  test('从协议命令中解析带引号或无引号的 exe', () => {
    assert.equal(
      parseExecutableFromProtocolCommand('"D:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe" "%1"'),
      'D:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe',
    );
    assert.equal(parseExecutableFromProtocolCommand('C:\\DSH\\DeepSeek.exe "%1"'), 'C:\\DSH\\DeepSeek.exe');
  });

  test('优先使用系统注册的 dsh://open 入口', async () => {
    const opened: string[] = [];
    let queried = 0;
    const result = await openDesktopApp({
      platform: 'win32',
      queryRegistry: () => {
        queried += 1;
        return 'D:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe';
      },
      exists: () => true,
      shell: {
        openExternal: async (url: string) => opened.push(url),
        openPath: async () => '',
      },
    });
    assert.equal(result.method, 'protocol');
    assert.deepEqual(opened, ['dsh://open']);
    assert.equal(queried, 0, '协议可用时不应提前查询注册表 exe');
  });

  test('协议唤起失败时优先由系统直接打开已安装 exe', async () => {
    const executable = 'D:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe';
    const openedPaths: string[] = [];
    let spawned = 0;
    const result = await openDesktopApp({
      platform: 'win32',
      queryRegistry: () => executable,
      exists: () => true,
      spawnImpl: () => {
        spawned += 1;
        throw new Error('不应直接 spawn');
      },
      shell: {
        openExternal: async () => {
          throw new Error('protocol unavailable');
        },
        openPath: async (path: string) => {
          openedPaths.push(path);
          return '';
        },
      },
    });
    assert.equal(result.method, 'open-path');
    assert.deepEqual(openedPaths, [executable]);
    assert.equal(spawned, 0);
  });

  test('协议和系统直接打开都失败时回退到进程启动，并清理 ELECTRON_RUN_AS_NODE', async () => {
    const executable = 'D:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe';
    const received: { options: { cwd?: string; env?: NodeJS.ProcessEnv } | null } = { options: null };
    const spawnImpl = (_exe: string, _args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv }) => {
      received.options = options;
      const child = new EventEmitter() as EventEmitter & { unref?: () => void };
      queueMicrotask(() => child.emit('spawn'));
      return child;
    };
    const result = await openDesktopApp({
      platform: 'win32',
      queryRegistry: () => executable,
      exists: () => true,
      spawnImpl,
      env: {
        PATH: 'test',
        ELECTRON_RUN_AS_NODE: '1',
        DSH_HOME: 'D:\\Projects\\_Custom\\DSHPet\\isolated-runtime',
      },
      shell: {
        openExternal: async () => {
          throw new Error('protocol unavailable');
        },
        openPath: async () => 'open-path failed',
      },
    });
    assert.equal(result.method, 'executable');
    assert.equal(received.options?.cwd, 'D:\\Program Files\\DeepSeek Harness');
    assert.equal(received.options?.env?.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(received.options?.env?.DSH_HOME, 'D:\\Projects\\_Custom\\DSHPet\\isolated-runtime');
  });
});
