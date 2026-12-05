/**
 * safeStorage 延迟初始化期间，所有公开 AI 能力都必须安全降级而不是读取未初始化存储。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createStandaloneAi } from './ai-provider.ts';

const silent = { info() {}, warn() {}, error() {}, debug() {} };

describe('standalone AI safeStorage 未初始化守卫', () => {
  test('查询类接口返回未就绪且不抛出', async () => {
    const home = mkdtempSync(join(tmpdir(), 'pet-ai-uninitialized-'));
    const ai = createStandaloneAi(home, silent, { deferInitialization: true });
    try {
      assert.equal(ai.isReady(), false);
      assert.deepEqual(await ai.resolveModelInfo(), undefined);
      assert.deepEqual(await ai.testConnection({}), { ok: false, message: '系统安全存储尚未初始化' });
      assert.deepEqual(await ai.verifySavedSettings(), { ok: false, message: '系统安全存储尚未初始化' });
      assert.deepEqual(await ai.discoverModels({}), {
        ok: false,
        code: 'unavailable',
        message: '系统安全存储尚未初始化',
      });
      assert.deepEqual(ai.balanceAuth(), { provider: '', apiKey: '' });
      assert.equal(ai.deepseekKey(), '');
      assert.deepEqual(await ai.queryBalance(), {
        ok: false,
        provider: '',
        reason: 'credential-missing',
        message: '系统安全存储尚未初始化',
      });
      assert.doesNotThrow(() => ai.getSettings());
    } finally {
      ai.dispose();
      rmSync(home, { recursive: true, force: true });
    }
  });

  test('纯 Node 无安全后端时保留桌宠服务并让 AI 保持未就绪', async () => {
    const home = mkdtempSync(join(tmpdir(), 'pet-ai-no-codec-'));
    const messages: string[] = [];
    const logger = {
      info() {},
      warn() {},
      debug() {},
      error(message: string) {
        messages.push(message);
      },
    };
    try {
      mkdirSync(join(home, 'dsh-pet'), { recursive: true });
      writeFileSync(join(home, 'dsh-pet', 'standalone-ai-key.safe'), 'encrypted-test-data');
      const ai = createStandaloneAi(home, logger);
      try {
        assert.equal(ai.isReady(), false);
        assert.deepEqual(ai.balanceAuth(), { provider: '', apiKey: '' });
        assert.ok(messages.includes('Cannot initialize standalone AI safe storage.'));
      } finally {
        ai.dispose();
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
