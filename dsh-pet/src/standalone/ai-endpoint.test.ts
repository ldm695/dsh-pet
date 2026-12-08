/** 验证 Standalone AI 共享的 Base URL 安全规则。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSafeAiEndpoint } from './ai-endpoint.ts';

test('accepts an empty optional endpoint or a clean HTTP(S) address', () => {
  assert.equal(isSafeAiEndpoint(''), true);
  assert.equal(isSafeAiEndpoint('https://example.test/v1'), true);
  assert.equal(isSafeAiEndpoint('http://localhost:3080'), true);
});

test('rejects credentials, query, fragment, whitespace, backslash and other protocols', () => {
  for (const value of [
    ' https://example.test',
    'https://example.test ',
    'https://user:secret@example.test',
    'https://example.test/?key=secret',
    'https://example.test/#fragment',
    'https://example.test\\path',
    'file:///tmp/model',
  ]) {
    assert.equal(isSafeAiEndpoint(value), false, value);
  }
});
