import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadProtectedApiKey, safeStorageApiKeyCodec, saveProtectedApiKey } from './api-key-store.ts';

function fakeSafeStorage(options: { available?: boolean; backend?: string } = {}) {
  return {
    isEncryptionAvailable: () => options.available !== false,
    getSelectedStorageBackend: () => options.backend ?? 'default',
    encryptString: (value: string) => Buffer.from('safe:' + value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8').replace(/^safe:/, ''),
  };
}

test('safeStorage codec round-trips ciphertext and rejects unavailable or basic_text backends', () => {
  const codec = safeStorageApiKeyCodec(fakeSafeStorage());
  assert.equal(codec.decrypt(codec.encrypt('secret')), 'secret');
  assert.throws(() => safeStorageApiKeyCodec(fakeSafeStorage({ available: false })).assertAvailable(), /unavailable/);
  assert.throws(
    () => safeStorageApiKeyCodec(fakeSafeStorage({ backend: 'basic_text' })).assertAvailable(),
    /unavailable/,
  );
  assert.throws(() => safeStorageApiKeyCodec(fakeSafeStorage({ backend: 'unknown' })).assertAvailable(), /unavailable/);
});

test('protected key files round-trip and are deleted on clear', () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-ai-key-store-'));
  const path = join(home, 'key.safe');
  const codec = safeStorageApiKeyCodec(fakeSafeStorage());
  try {
    saveProtectedApiKey(path, 'secret-key', codec);
    assert.equal(loadProtectedApiKey(path, codec), 'secret-key');
    saveProtectedApiKey(path, '', codec);
    assert.equal(loadProtectedApiKey(path, codec), '');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
