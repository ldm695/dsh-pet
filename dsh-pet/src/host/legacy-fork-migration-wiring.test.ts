/**
 * 自动迁移必须在任何 AI 初始化或配置读取之前接入所有启动入口。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file: string): string => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

describe('legacy fork migration startup wiring', () => {
  test('独立 App 与 CLI 在创建 AI 服务前迁移', () => {
    for (const file of ['src/app/main.ts', 'src/standalone/cli.ts']) {
      const source = read(file);
      const migrateAt = source.indexOf('migrateLegacyForkUserData(');
      const aiAt = source.indexOf('createStandaloneAi(');
      assert.ok(migrateAt >= 0, `${file} 缺少迁移调用`);
      assert.ok(aiAt >= 0, `${file} 缺少 AI 初始化`);
      assert.ok(migrateAt < aiAt, `${file} 必须先迁移旧 AI 配置，再初始化 AI 服务`);
    }
  });

  test('DSH 插件 setup 在配置路径建立后执行迁移', () => {
    const source = read('src/host/plugin/setup.ts');
    const pathsAt = source.indexOf('const configPaths: ConfigPaths =');
    const migrateAt = source.indexOf('migrateLegacyForkUserData({ home: dshHome, configPaths, log })');
    assert.ok(pathsAt >= 0 && migrateAt > pathsAt);
  });
});
