/**
 * 余额定时轮询门控测试：独立模式 AI 未就绪或未选余额服务商时跳过自动查询，避免弹出异常气泡。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';

import type { ConfigPaths } from '../config.ts';
import { registerLoops, type LoopsInput } from './loops.ts';

function runBalanceLoopOnce(options: {
  aiPolicy: { isReady(): boolean } | undefined;
  aiBalance?: { provider: string; apiKey: string } | undefined;
}): Promise<{ refreshCalls: Array<{ manual?: boolean; petId?: string }>; logs: string[] }> {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-balance-gate-'));
  const defaultFile = join(dir, 'default.json');
  const userFile = join(dir, 'user.json');
  const config = {
    pets: [
      {
        id: 'main',
        name: '小桌宠',
        size: 320,
        display: 'both',
        balanceEnabled: true,
        whisperEnabled: false,
        workStatusEnabled: false,
        fixedEnabled: false,
        position: { corner: 'bottom-right', marginX: 0, marginY: 0 },
      },
    ],
  };
  writeFileSync(defaultFile, JSON.stringify(config));
  writeFileSync(userFile, JSON.stringify({}));

  const configPaths = {
    defaultFile,
    userFile,
    legacyFiles: [],
  } as unknown as ConfigPaths;

  const refreshCalls: Array<{ manual?: boolean; petId?: string }> = [];
  const logs: string[] = [];
  const cleanups: Array<() => void> = [];

  const deps: LoopsInput = {
    ctx: {
      effect(fn: () => (() => void) | void) {
        const cleanup = fn();
        if (typeof cleanup === 'function') cleanups.push(cleanup);
      },
    } as unknown as LoopsInput['ctx'],
    balancePeriodSec: () => 1800,
    configPaths,
    lastWhisperAt: new Map(),
    lock: { locked: () => false } as unknown as LoopsInput['lock'],
    log: {
      info: (msg: string) => logs.push(msg),
      warn: (msg: string) => logs.push(msg),
      error: (msg: string) => logs.push(msg),
      debug: (msg: string) => logs.push(msg),
    } as unknown as LoopsInput['log'],
    publishWhisper: (async () => ({ ok: true, text: '' })) as unknown as LoopsInput['publishWhisper'],
    publishSleepTalk: (async () => ({ ok: true, text: '' })) as unknown as LoopsInput['publishSleepTalk'],
    refreshBalance: async (manual?: boolean, petId?: string) => {
      refreshCalls.push({ manual, petId });
    },
    sleep: { sleeping: () => false } as unknown as LoopsInput['sleep'],
    standaloneAiBalance: () => options.aiBalance,
    standaloneAiPolicy: () => options.aiPolicy,
    whisperPeriodSec: () => 300,
  };
  registerLoops(deps);

  return new Promise((resolve) => {
    setTimeout(() => {
      for (const cleanup of cleanups) cleanup();
      rmSync(dir, { recursive: true, force: true });
      resolve({ refreshCalls, logs });
    }, 20);
  });
}

test('独立模式 AI 未就绪时跳过余额查询，不触发异常气泡', async () => {
  const result = await runBalanceLoopOnce({
    aiPolicy: { isReady: () => false },
    aiBalance: { provider: '', apiKey: '' },
  });
  assert.equal(result.refreshCalls.length, 0);
  assert.ok(result.logs.some((line) => line.includes('独立模式 AI 未就绪')));
});

test('独立模式 AI 就绪但未选余额服务商（空串）时跳过自动查询', async () => {
  const result = await runBalanceLoopOnce({
    aiPolicy: { isReady: () => true },
    aiBalance: { provider: '', apiKey: 'chat-key' },
  });
  assert.equal(result.refreshCalls.length, 0);
  assert.ok(result.logs.some((line) => line.includes('未配置独立余额查询服务商')));
});

test('独立模式 AI 就绪且配置了余额服务商时正常轮询', async () => {
  const result = await runBalanceLoopOnce({
    aiPolicy: { isReady: () => true },
    aiBalance: { provider: 'deepseek-official', apiKey: 'sk-test' },
  });
  assert.deepEqual(result.refreshCalls, [{ manual: false, petId: 'main' }]);
});

test('DSH 插件模式（无 standaloneAiPolicy）保持原有轮询', async () => {
  const result = await runBalanceLoopOnce({
    aiPolicy: undefined,
  });
  assert.deepEqual(result.refreshCalls, [{ manual: false, petId: 'main' }]);
});
