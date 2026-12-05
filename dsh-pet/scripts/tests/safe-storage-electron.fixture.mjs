/**
 * 真实 Electron safeStorage 集成测试。
 *
 * 必须使用临时 DSH_HOME 和测试密钥；不得读取现有用户配置或凭据。
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app, safeStorage } from 'electron';

const externalHome = process.env.DSH_SAFE_STORAGE_HOME;
const home = externalHome || mkdtempSync(join(tmpdir(), 'dsh-pet-safe-storage-'));
const reportPath = process.env.DSH_SAFE_STORAGE_REPORT || join(home, 'result.json');
const chatKey = 'test-chat-key-never-use-in-production';
const speechKey = 'test-speech-key-never-use-in-production';
let phase = 'bootstrap';
const writeReport = (value) => writeFileSync(reportPath, JSON.stringify(value) + '\n', 'utf8');
const watchdog = setTimeout(() => {
  writeReport({ ok: false, phase, error: 'Electron safeStorage test timed out' });
  app.exit(2);
}, 20_000);

app
  .whenReady()
  .then(async () => {
    phase = 'ready';
    assert.equal(safeStorage.isEncryptionAvailable(), true, 'safeStorage must be available');
    const backend = safeStorage.getSelectedStorageBackend?.() || 'default';
    assert.notEqual(backend, 'basic_text');
    assert.notEqual(backend, 'unknown');

    phase = 'importing';
    const source = new URL('../../src/standalone/', import.meta.url);
    const { safeStorageApiKeyCodec } = await import(new URL('api-key-store.ts', source).href);
    const { createAiConfig } = await import(new URL('ai-config.ts', source).href);
    phase = 'save';
    const codec = safeStorageApiKeyCodec(safeStorage);
    const store = createAiConfig(home, { codec });
    store.initialize();
    await store.save({
      protocol: 'openai-compatible',
      baseUrl: 'https://example.test/v1',
      model: 'test-model',
      balanceProvider: 'deepseek-official',
      apiKey: chatKey,
      deepseekApiKey: speechKey,
      enabled: true,
    });

    const configPath = join(home, 'dsh-pet', 'standalone-ai.json');
    const chatPath = join(home, 'dsh-pet', 'standalone-ai-key.safe');
    const speechPath = join(home, 'dsh-pet', 'standalone-ai-deepseek-key.safe');
    const configText = readFileSync(configPath, 'utf8');
    assert.equal(configText.includes(chatKey), false);
    assert.equal(configText.includes(speechKey), false);
    assert.equal(existsSync(chatPath), true);
    assert.equal(existsSync(speechPath), true);

    phase = 'reload';
    const reloaded = createAiConfig(home, { codec });
    reloaded.initialize();
    assert.equal(reloaded.current().apiKey, chatKey);
    assert.equal(reloaded.current().deepseekApiKey, speechKey);
    assert.equal(reloaded.publicSettings().hasKey, true);
    assert.equal(reloaded.publicSettings().hasDeepseekKey, true);
    await reloaded.save({ clearApiKey: true, clearDeepseekKey: true });
    assert.equal(existsSync(chatPath), false);
    assert.equal(existsSync(speechPath), false);
    assert.equal(reloaded.publicSettings().hasKey, false);
    assert.equal(reloaded.publicSettings().hasDeepseekKey, false);

    phase = 'done';
    writeReport({
      ok: true,
      backend,
      plaintextRemoved: true,
      reloadDecrypted: true,
      cleared: true,
    });
  })
  .catch((error) => {
    writeReport({ ok: false, phase, error: error instanceof Error ? error.message : String(error) });
    process.exitCode = 1;
  })
  .finally(() => {
    clearTimeout(watchdog);
    try {
      if (!externalHome) rmSync(home, { recursive: true, force: true });
    } finally {
      app.quit();
    }
  });
