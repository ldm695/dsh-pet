/**
 * 旧 Fork 用户数据迁移的端到端契约测试。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { validateSettings, DEFAULT_AI_SETTINGS } from '../standalone/ai-config.ts';
import { migrateLegacyForkUserData, type LegacyMigrationLogger } from './legacy-fork-migration.ts';
import type { ConfigPaths } from './config.ts';

interface Fixture {
  root: string;
  home: string;
  paths: ConfigPaths;
  mainPath: string;
  aiPath: string;
  logLines: string[];
  logger: LegacyMigrationLogger;
}

const DEFAULT_MAIN = {
  pets: [
    {
      id: 'main',
      name: '默认桌宠',
      size: 462,
      balanceEnabled: true,
      whisperEnabled: true,
      workStatusEnabled: true,
      fixedEnabled: false,
      horizontalOnly: false,
      muteVoiceWhenHidden: true,
      desktopVisible: true,
      webVisible: true,
      display: 'both',
      position: { corner: 'top-right', marginX: 24, marginY: 100 },
    },
  ],
  font: {
    family: 'candy',
    size: 21,
    followPet: true,
    applyToSettingsPage: false,
    applyToContextMenu: true,
  },
  physics: {
    gravity: 1400,
    restitution: 0.78,
    groundFriction: 2.5,
    ceilingBounce: true,
    throwPower: 1,
    petCollision: true,
    hapticEnabled: true,
    tiltGravity: true,
    shakeThrow: true,
  },
  eventsRefreshSec: { balance: 1800, whisper: 300, sleepTalk: 60 },
  voiceName: 'edge/zh-CN-XiaoyiNeural',
  speechProvider: 'dsh',
  whisperValleyOnly: false,
  groupingEnabled: false,
  groupingCenterIntervalSec: 3600,
  groupingFixedCenterEnabled: false,
  groupingFixedCenter: { x: 0.5, y: 0.5 },
  environmentCity: '',
  uiTheme: 'system',
  chatMemoryRounds: 10,
  chatImageLimit: 20,
};

const OLD_MAIN = {
  pets: [
    {
      id: 'main',
      name: 'DSH Pet',
      size: 510,
      balanceEnabled: true,
      whisperEnabled: true,
      workStatusEnabled: false,
      fixedEnabled: false,
      horizontalOnly: false,
      display: 'desktop',
      position: { corner: 'bottom-left', marginX: 0, marginY: 0 },
    },
    {
      id: 'pet-2',
      name: '小肥鱼',
      size: 320,
      balanceEnabled: true,
      whisperEnabled: true,
      workStatusEnabled: true,
      fixedEnabled: false,
      horizontalOnly: false,
      display: 'none',
      position: { corner: 'bottom-right', marginX: 120, marginY: 0 },
    },
  ],
  font: { family: 'candy', size: 21, followPet: true },
  physics: {
    gravity: 1600,
    restitution: 0.7,
    groundFriction: 2,
    ceilingBounce: true,
    throwPower: 0.8,
    petCollision: true,
  },
  voiceName: 'zh-CN-XiaoyiNeural',
  chatMemoryRounds: 5,
  chatImageLimit: 10,
  customTopLevel: { keep: true },
};

const OLD_AI = {
  protocol: 'deepseek-official',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  enabled: true,
  automaticWhispers: true,
  whispersOnlyOffPeak: true,
  whisperIntervalSec: 600,
  maxTokens: 1024,
  chatMemoryRounds: 5,
  chatImageLimit: 10,
  timeoutMs: 30000,
};

function fixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pet-migration-'));
  const home = join(root, 'home');
  const packageRoot = join(root, 'package');
  const userRoot = join(home, 'dsh-pet');
  mkdirSync(userRoot, { recursive: true });
  mkdirSync(join(packageRoot, 'assets'), { recursive: true });
  const defaultFile = join(packageRoot, 'assets', 'config.jsonc');
  writeFileSync(defaultFile, JSON.stringify(DEFAULT_MAIN, null, 2));
  const mainPath = join(userRoot, 'main-config.jsonc');
  const aiPath = join(userRoot, 'standalone-ai.json');
  const logLines: string[] = [];
  return {
    root,
    home,
    paths: {
      defaultFile,
      userFile: mainPath,
      legacyUserFile: join(userRoot, 'main-config.json'),
      petDir: join(userRoot, 'pet'),
    },
    mainPath,
    aiPath,
    logLines,
    logger: {
      info: (message) => logLines.push(message),
      warn: (message) => logLines.push(message),
    },
  };
}

function backups(f: Fixture): string[] {
  const dir = join(f.home, 'dsh-pet', 'backups');
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.startsWith('legacy-fork-'))
        .sort()
    : [];
}

const markerPath = (f: Fixture): string => join(f.home, 'dsh-pet', '.migrations', 'legacy-fork-v2.json');

describe('migrateLegacyForkUserData', () => {
  test('转换旧主配置和 AI 配置，备份原件并保持幂等', () => {
    const f = fixture();
    try {
      const oldMainText = JSON.stringify(OLD_MAIN, null, 2);
      const oldAiText = JSON.stringify(OLD_AI, null, 2);
      writeFileSync(f.mainPath, oldMainText);
      writeFileSync(f.aiPath, oldAiText);

      const result = migrateLegacyForkUserData({ home: f.home, configPaths: f.paths, log: f.logger });
      assert.equal(result.migrated, true);
      assert.equal(result.mainMigrated, true);
      assert.equal(result.aiMigrated, true);
      assert.ok(result.backupDir);
      assert.equal(readFileSync(join(result.backupDir, 'main-config.jsonc'), 'utf8'), oldMainText);
      assert.equal(readFileSync(join(result.backupDir, 'standalone-ai.json'), 'utf8'), oldAiText);

      const main = JSON.parse(readFileSync(f.mainPath, 'utf8')) as Record<string, unknown>;
      assert.equal(main.voiceName, 'edge/zh-CN-XiaoyiNeural');
      assert.equal(main.speechProvider, 'dsh');
      assert.equal(main.whisperValleyOnly, true);
      assert.deepEqual(main.eventsRefreshSec, { balance: 1800, whisper: 600, sleepTalk: 60 });
      assert.deepEqual(main.customTopLevel, { keep: true });
      const pets = main.pets as Array<Record<string, unknown>>;
      assert.deepEqual(
        pets.map((pet) => [pet.id, pet.desktopVisible, pet.webVisible, pet.display, pet.muteVoiceWhenHidden]),
        [
          ['main', true, false, 'desktop', true],
          ['pet-2', false, false, 'none', true],
        ],
      );
      const physics = main.physics as Record<string, unknown>;
      assert.equal(physics.gravity, 1600);
      assert.equal(physics.hapticEnabled, true);
      const font = main.font as Record<string, unknown>;
      assert.equal(font.applyToSettingsPage, false);
      assert.equal(font.applyToContextMenu, true);

      const ai = JSON.parse(readFileSync(f.aiPath, 'utf8')) as Record<string, unknown>;
      assert.equal(ai.protocol, 'openai-compatible');
      assert.equal(ai.balanceProvider, 'deepseek-official');
      assert.equal(ai.automaticWhispers, false);
      assert.equal('whispersOnlyOffPeak' in ai, false);
      assert.equal('chatMemoryRounds' in ai, false);
      assert.equal('chatImageLimit' in ai, false);
      assert.doesNotThrow(() => validateSettings(ai, DEFAULT_AI_SETTINGS));

      const marker = markerPath(f);
      assert.equal(existsSync(marker), true);
      const before = readFileSync(f.mainPath, 'utf8');
      const second = migrateLegacyForkUserData({ home: f.home, configPaths: f.paths, log: f.logger });
      assert.equal(second.migrated, false);
      assert.equal(backups(f).length, 1);
      assert.equal(readFileSync(f.mainPath, 'utf8'), before);
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  });

  test('只有旧 AI 配置且主配置缺失时，生成主配置承接旧行为', () => {
    const f = fixture();
    try {
      writeFileSync(f.aiPath, JSON.stringify(OLD_AI, null, 2));
      const result = migrateLegacyForkUserData({ home: f.home, configPaths: f.paths, log: f.logger });
      assert.equal(result.migrated, true);
      assert.equal(result.mainMigrated, true);
      const main = JSON.parse(readFileSync(f.mainPath, 'utf8')) as Record<string, unknown>;
      assert.equal(main.whisperValleyOnly, true);
      assert.equal((main.eventsRefreshSec as Record<string, unknown>).whisper, 600);
      assert.ok(result.backupDir);
      assert.equal(existsSync(join(result.backupDir, 'main-config.jsonc')), false);
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  });

  test('AI 配置校验失败时不改写任何文件', () => {
    const f = fixture();
    try {
      const mainText = JSON.stringify(OLD_MAIN, null, 2);
      const invalidAi = JSON.stringify({ ...OLD_AI, baseUrl: 'not a valid url' }, null, 2);
      writeFileSync(f.mainPath, mainText);
      writeFileSync(f.aiPath, invalidAi);
      assert.throws(
        () => migrateLegacyForkUserData({ home: f.home, configPaths: f.paths, log: f.logger }),
        /Invalid standalone AI settings/,
      );
      assert.equal(readFileSync(f.mainPath, 'utf8'), mainText);
      assert.equal(readFileSync(f.aiPath, 'utf8'), invalidAi);
      assert.deepEqual(backups(f), []);
      assert.equal(existsSync(markerPath(f)), false);
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  });

  test('新配置不触发迁移和备份', () => {
    const f = fixture();
    try {
      writeFileSync(f.mainPath, JSON.stringify(DEFAULT_MAIN, null, 2));
      writeFileSync(
        f.aiPath,
        JSON.stringify(
          {
            ...DEFAULT_AI_SETTINGS,
            baseUrl: 'https://api.deepseek.com',
            model: 'deepseek-flash',
            balanceProvider: 'deepseek-official',
          },
          null,
          2,
        ),
      );
      const result = migrateLegacyForkUserData({ home: f.home, configPaths: f.paths, log: f.logger });
      assert.equal(result.migrated, false);
      assert.deepEqual(backups(f), []);
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  });

  test('另一进程持有新鲜迁移锁时不读写用户配置', () => {
    const f = fixture();
    try {
      const mainText = JSON.stringify(OLD_MAIN, null, 2);
      writeFileSync(f.mainPath, mainText);
      writeFileSync(f.aiPath, JSON.stringify(OLD_AI, null, 2));
      mkdirSync(join(f.home, 'dsh-pet', '.migrations'), { recursive: true });
      writeFileSync(join(f.home, 'dsh-pet', '.migrations', 'legacy-fork-migration.lock'), 'other-process');
      assert.throws(
        () => migrateLegacyForkUserData({ home: f.home, configPaths: f.paths, log: f.logger }),
        /Another process is migrating DSH Pet data/,
      );
      assert.equal(readFileSync(f.mainPath, 'utf8'), mainText);
      assert.deepEqual(backups(f), []);
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  });
});
