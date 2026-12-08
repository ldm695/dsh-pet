/**
 * Electron App 必须在 ready 后初始化 safeStorage，并在安全存储失败时继续运行桌宠。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../app/main.ts', import.meta.url), 'utf8');

describe('Electron safeStorage 接线', () => {
  test('注入 safeStorage codec 并延迟到 app ready 初始化', () => {
    assert.match(source, /safeStorageApiKeyCodec\(safeStorage\)/);
    assert.match(source, /deferInitialization:\s*true/);
    const readyAt = source.indexOf('app.whenReady()');
    const initAt = source.indexOf('ai.initialize()', readyAt);
    const authAt = source.indexOf('installDesktopAuth(', readyAt);
    assert.ok(readyAt >= 0 && initAt > readyAt && authAt > initAt);
  });

  test('safeStorage 初始化失败不得退出整个桌宠进程', () => {
    const initializationCatch = source.match(/ai\.initialize\(\);[\s\S]*?catch \(error\) \{([\s\S]*?)\n\s*\}/);
    assert.ok(initializationCatch, 'AI 初始化失败必须由局部 catch 承接');
    assert.match(initializationCatch[1], /无法用 safeStorage 初始化 API Key/);
    assert.doesNotMatch(initializationCatch[1], /app\.exit\(1\)/);
  });
});
