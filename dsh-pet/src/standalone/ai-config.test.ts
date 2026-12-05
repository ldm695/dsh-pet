import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAiConfig, validateSettings, DEFAULT_AI_SETTINGS } from './ai-config.ts';
import { ApiKeyStorageUnavailableError, loadProtectedApiKey, type ApiKeyCodec } from './api-key-store.ts';

const testCodec: ApiKeyCodec = {
  assertAvailable() {},
  encrypt: (value) => Buffer.from('encrypted:' + value, 'utf8'),
  decrypt: (value) => value.toString('utf8').replace(/^encrypted:/, ''),
  backend: () => 'test',
};

function createStore(home: string) {
  const store = createAiConfig(home, { codec: testCodec });
  store.initialize();
  return store;
}

const configured = {
  protocol: 'openai-compatible',
  baseUrl: 'https://example.test/v1',
  model: 'chosen-model',
  apiKey: 'test-secret',
  enabled: true,
};

test('validates safe endpoints and explicit configuration with fixed redacted errors', () => {
  for (const baseUrl of [
    'ftp://example.test',
    'https://u:p@example.test',
    'https://example.test/?key=secret',
    'https://example.test/#secret',
    'javascript:alert(1)',
    'https://example.test\\v1',
  ]) {
    assert.throws(
      () => validateSettings({ ...configured, baseUrl }, DEFAULT_AI_SETTINGS),
      /^Error: Invalid standalone AI settings\.$/,
    );
  }
  for (const baseUrl of [
    'http://192.168.1.100:8000/v1',
    'http://localhost:1234/v1',
    'http://127.0.0.1:8080',
    'http://[::1]:8080',
    'https://example.test/v1',
  ]) {
    assert.equal(validateSettings({ ...configured, baseUrl }, DEFAULT_AI_SETTINGS).baseUrl, baseUrl);
  }
  // 配置填一半是允许保存的：它只是暂时不可用，不该连保存都拒绝。
  assert.equal(validateSettings({ model: '' }, DEFAULT_AI_SETTINGS).model, '');
  for (const patch of [
    { timeoutMs: 60001 },
    { whisperIntervalSec: 59 },
    { maxTokens: 100000 },
    { hasKey: true },
    { enabled: 'true' },
    { apiKey: 'bad\nkey' },
  ]) {
    assert.throws(
      () => validateSettings({ ...configured, ...patch }, DEFAULT_AI_SETTINGS),
      /Invalid standalone AI settings/,
    );
  }
});

test('余额服务商：默认不查询，只接受三条可用路由，且随配置持久化', async () => {
  assert.equal(DEFAULT_AI_SETTINGS.balanceProvider, '');
  assert.equal(validateSettings({}, DEFAULT_AI_SETTINGS).balanceProvider, '');
  for (const balanceProvider of ['deepseek-official', 'opencode-go', 'commandcode']) {
    assert.equal(validateSettings({ balanceProvider }, DEFAULT_AI_SETTINGS).balanceProvider, balanceProvider);
  }
  // deepseek-account 读的是 DSH 登录态，独立模式没有账号服务，因此不进可选集合。
  for (const balanceProvider of ['deepseek-account', 'openai', 'DEEPSEEK-OFFICIAL', ' ']) {
    assert.throws(() => validateSettings({ balanceProvider }, DEFAULT_AI_SETTINGS), /Invalid standalone AI settings/);
  }
  const home = mkdtempSync(join(tmpdir(), 'pet-ai-balance-'));
  try {
    const store = createStore(home);
    assert.equal(store.publicSettings().balanceProvider, '');
    const saved = await store.save({ ...configured, balanceProvider: 'deepseek-official' });
    assert.equal(saved.balanceProvider, 'deepseek-official');
    assert.equal(createStore(home).publicSettings().balanceProvider, 'deepseek-official');
    // 不传该字段时保留上一份值，不会被默认值冲掉。
    assert.equal((await store.save({ model: 'next-model' })).balanceProvider, 'deepseek-official');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('语音密钥独立于对话密钥：单独保存、单独清空、互不影响', async () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-ai-speech-'));
  try {
    const store = createStore(home);
    assert.equal(store.publicSettings().hasDeepseekKey, false, '默认没有语音密钥');
    const saved = await store.save({ ...configured, deepseekApiKey: 'speech-secret' });
    assert.equal(saved.hasDeepseekKey, true);
    assert.equal('deepseekApiKey' in saved, false, '密钥不回显');
    // 清对话密钥不能连语音那把一起清掉：两者是给不同服务商用的
    assert.equal((await store.save({ clearApiKey: true })).hasDeepseekKey, true);
    assert.equal(store.current().deepseekApiKey, 'speech-secret');
    assert.equal(store.current().apiKey, '');
    // 清语音密钥同样不动对话密钥
    await store.save({ apiKey: 'talk-secret' });
    assert.equal((await store.save({ clearDeepseekKey: true })).hasDeepseekKey, false);
    assert.equal(store.current().deepseekApiKey, '');
    assert.equal(store.current().apiKey, 'talk-secret');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('语音密钥与对话密钥同时清空又写入时拒绝，意图不明', () => {
  assert.throws(
    () => validateSettings({ clearDeepseekKey: true, deepseekApiKey: 'x' }, DEFAULT_AI_SETTINGS),
    /Invalid standalone AI settings/,
  );
});

test('persists only in isolated home, redacts keys, supports keep and clear, reloads offline', async () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-ai-'));
  try {
    const store = createStore(home);
    assert.equal(store.publicSettings().hasKey, false);
    const saved = await store.save(configured);
    assert.equal(saved.hasKey, true);
    assert.equal('apiKey' in saved, false);
    assert.equal(saved.maxTokens, 1024);
    assert.equal(saved.whisperIntervalSec, 300);
    assert.equal((await store.save({ apiKey: '', automaticWhispers: true })).hasKey, true);
    assert.equal(createStore(home).publicSettings().model, 'chosen-model');
    const configText = readFileSync(join(home, 'dsh-pet', 'standalone-ai.json'), 'utf8');
    assert.doesNotMatch(configText, /test-secret/);
    assert.match(readFileSync(join(home, 'dsh-pet', 'standalone-ai-key.safe'), 'utf8'), /encrypted:/);
    // 启用位只为旧文件保留：无论传什么，落盘一律为 true，对外视图也不再暴露。
    const forced = await store.save({ enabled: false });
    assert.equal('enabled' in forced, false);
    assert.match(readFileSync(join(home, 'dsh-pet', 'standalone-ai.json'), 'utf8'), /"enabled":true/);
    assert.equal((await store.save({ clearApiKey: true })).hasKey, false);
    assert.equal(createStore(home).publicSettings().hasKey, false);
    writeFileSync(join(home, 'dsh-pet', 'standalone-ai.json'), '{broken');
    assert.throws(() => createAiConfig(home), /^Error: Cannot securely load standalone AI settings\.$/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('旧配置文件缺后加字段：铺默认值后仍可读，不因 strict 校验整体失败', async () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-ai-legacy-'));
  try {
    mkdirSync(join(home, 'dsh-pet'), { recursive: true });
    // 升级前的落盘形状：没有 balanceProvider。
    writeFileSync(
      join(home, 'dsh-pet', 'standalone-ai.json'),
      JSON.stringify({
        protocol: 'openai-compatible',
        baseUrl: 'https://example.test/v1',
        model: 'legacy-model',
        apiKey: 'legacy-secret',
        enabled: true,
        automaticWhispers: false,
        whisperIntervalSec: 300,
        maxTokens: 1024,
        timeoutMs: 30000,
      }),
    );
    const store = createStore(home);
    assert.equal(store.publicSettings().model, 'legacy-model');
    assert.equal(store.publicSettings().hasKey, true);
    assert.equal(store.publicSettings().balanceProvider, '', '缺的新字段用默认值补齐');
    assert.equal(store.current().apiKey, 'legacy-secret');
    assert.doesNotMatch(readFileSync(join(home, 'dsh-pet', 'standalone-ai.json'), 'utf8'), /legacy-secret/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('没有安全后端时拒绝保存密钥或迁移旧明文，绝不回退明文', async () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-ai-no-codec-'));
  try {
    const store = createAiConfig(home);
    store.initialize();
    await store.save({ model: 'no-key-model' });
    await assert.rejects(store.save({ apiKey: 'must-not-save' }), ApiKeyStorageUnavailableError);
    assert.doesNotMatch(readFileSync(join(home, 'dsh-pet', 'standalone-ai.json'), 'utf8'), /must-not-save/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }

  const legacyHome = mkdtempSync(join(tmpdir(), 'pet-ai-legacy-no-codec-'));
  try {
    mkdirSync(join(legacyHome, 'dsh-pet'), { recursive: true });
    writeFileSync(
      join(legacyHome, 'dsh-pet', 'standalone-ai.json'),
      JSON.stringify({ ...DEFAULT_AI_SETTINGS, apiKey: 'legacy-plaintext' }),
    );
    const store = createAiConfig(legacyHome);
    assert.throws(() => store.initialize(), /encryption is unavailable/);
  } finally {
    rmSync(legacyHome, { recursive: true, force: true });
  }
});

test('普通配置写入失败时恢复上一份加密密钥', async () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-ai-rollback-'));
  const configPath = join(home, 'dsh-pet', 'standalone-ai.json');
  const keyPath = join(home, 'dsh-pet', 'standalone-ai-key.safe');
  try {
    const store = createStore(home);
    await store.save({ ...configured, apiKey: 'old-secret' });
    assert.equal(loadProtectedApiKey(keyPath, testCodec), 'old-secret');

    unlinkSync(configPath);
    mkdirSync(configPath);
    await assert.rejects(store.save({ apiKey: 'new-secret' }), /Cannot securely save/);
    assert.equal(loadProtectedApiKey(keyPath, testCodec), 'old-secret');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
