/**
 * 旧 Fork 用户数据的一次性启动迁移。
 *
 * 旧版主配置与独立 AI 配置仍落在 `$DSH_HOME/dsh-pet`。新版启动时先完成字段转换、
 * 校验、备份和原子替换，再允许任何配置读取或 AI 初始化。迁移失败不写完成标记，
 * 下次启动可以安全重试。
 * @module dsh-pet/src/host/legacy-fork-migration
 */
import { existsSync, lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { atomicWriteText, backupFile, createBackupDir, withMigrationLock } from './legacy-fork-migration/filesystem.ts';
import { effectiveUserFile, migrateUserConfig, readJsonc, saveUserConfig, type ConfigPaths } from './config.ts';
import {
  isObject,
  legacyAiConfig,
  legacyMainConfig,
  needsAiToMainTransfer,
  normalizeAiConfig,
  normalizeMainConfig,
  type JsonObject,
} from './legacy-fork-migration/normalize.ts';

/** 迁移日志只接收已脱敏的路径和结果。 */
export interface LegacyMigrationLogger {
  info(message: string): void;
  warn(message: string): void;
}

export interface LegacyForkMigrationOptions {
  /** DSH_HOME。 */
  home: string;
  configPaths: ConfigPaths;
  log: LegacyMigrationLogger;
  /** 测试注入时钟。 */
  now?: () => Date;
}

export interface LegacyForkMigrationResult {
  migrated: boolean;
  backupDir?: string;
  mainMigrated: boolean;
  aiMigrated: boolean;
}

interface PlannedFile {
  path: string;
  existed: boolean;
  before: string;
  after: string;
}

const MIGRATION_VERSION = 2;
const MIGRATION_MARKER = 'legacy-fork-v2.json';
const AI_PATH = 'standalone-ai.json';

function canonical(value: unknown): string {
  return JSON.stringify(value);
}

function assertRegularFile(path: string): void {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Unsafe migration input: ${basename(path)}`);
}

function readJsonFile(path: string): JsonObject | undefined {
  if (!existsSync(path)) return undefined;
  assertRegularFile(path);
  const value = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  if (!isObject(value)) throw new Error(`Migration input is not an object: ${basename(path)}`);
  return value;
}

function readJsoncFile(path: string): JsonObject | undefined {
  if (!existsSync(path)) return undefined;
  assertRegularFile(path);
  const value = readJsonc(path);
  if (!value) throw new Error(`Migration input cannot be parsed: ${basename(path)}`);
  return value;
}

/**
 * 检测并迁移旧 Fork 用户数据。
 *
 * @param options - DSH_HOME、配置路径、日志和可注入时钟。
 * @returns 是否执行迁移以及备份位置。
 * @throws 输入损坏、并发迁移、备份或写入失败时。
 */
export function migrateLegacyForkUserData(options: LegacyForkMigrationOptions): LegacyForkMigrationResult {
  const { configPaths, home, log, now = () => new Date() } = options;
  const userRoot = dirname(configPaths.userFile);
  if (resolve(userRoot) !== resolve(join(home, 'dsh-pet'))) {
    throw new Error('Migration config path does not match DSH_HOME');
  }
  migrateUserConfig(configPaths, (message) => log.info(message));

  const mainPath = effectiveUserFile(configPaths) ?? configPaths.userFile;
  const aiPath = join(userRoot, AI_PATH);
  const mainBefore = readJsoncFile(mainPath);
  const aiBefore = readJsonFile(aiPath);
  const mainLegacy = legacyMainConfig(mainBefore);
  const aiLegacy = legacyAiConfig(aiBefore);
  if (!mainLegacy && !aiLegacy) return { migrated: false, mainMigrated: false, aiMigrated: false };

  return withMigrationLock(userRoot, () => {
    const defaults = readJsoncFile(configPaths.defaultFile);
    if (!defaults) throw new Error('Bundled default config is missing or invalid');
    const currentMainBefore = readJsoncFile(mainPath);
    const currentAiBefore = readJsonFile(aiPath);
    const currentMainLegacy = legacyMainConfig(currentMainBefore);
    const currentAiLegacy = legacyAiConfig(currentAiBefore);
    const currentAiTransfer =
      currentAiBefore !== undefined && currentAiLegacy && needsAiToMainTransfer(currentMainBefore, currentAiBefore);
    if (!currentMainLegacy && !currentAiLegacy) {
      return { migrated: false, mainMigrated: false, aiMigrated: false };
    }

    const writeMain = currentMainLegacy || currentAiTransfer;
    const normalizedMain = writeMain
      ? normalizeMainConfig(defaults, currentMainBefore ?? {}, currentAiLegacy ? currentAiBefore : undefined)
      : undefined;
    if (normalizedMain && saveUserConfig(normalizedMain) === null) {
      throw new Error('Migrated main config failed validation');
    }
    const normalizedAi = currentAiLegacy && currentAiBefore ? normalizeAiConfig(currentAiBefore) : undefined;
    const planned: PlannedFile[] = [];
    if (normalizedMain && canonical(normalizedMain) !== canonical(currentMainBefore ?? {})) {
      const existed = existsSync(mainPath);
      planned.push({
        path: mainPath,
        existed,
        before: existed ? readFileSync(mainPath, 'utf8') : '',
        after: `${JSON.stringify(normalizedMain, null, 2)}\n`,
      });
    }
    if (normalizedAi && canonical(normalizedAi) !== canonical(currentAiBefore)) {
      planned.push({
        path: aiPath,
        existed: true,
        before: readFileSync(aiPath, 'utf8'),
        after: `${JSON.stringify(normalizedAi, null, 2)}\n`,
      });
    }
    if (planned.length === 0) return { migrated: false, mainMigrated: false, aiMigrated: false };

    const backupDir = createBackupDir(userRoot, now());
    for (const file of planned) {
      if (file.existed) backupFile(file.path, join(backupDir, basename(file.path)));
    }
    writeFileSync(
      join(backupDir, 'manifest.json'),
      JSON.stringify(
        {
          migration: 'legacy-fork',
          version: MIGRATION_VERSION,
          createdAt: now().toISOString(),
          files: planned.map((file) => basename(file.path)),
        },
        null,
        2,
      ) + '\n',
      { encoding: 'utf8', mode: 0o600 },
    );

    const completed: PlannedFile[] = [];
    try {
      for (const file of planned) {
        atomicWriteText(file.path, file.after);
        completed.push(file);
      }
      const marker = {
        migration: 'legacy-fork',
        version: MIGRATION_VERSION,
        migratedAt: now().toISOString(),
        backupDir,
        files: planned.map((file) => basename(file.path)),
      };
      atomicWriteText(join(userRoot, '.migrations', MIGRATION_MARKER), `${JSON.stringify(marker, null, 2)}\n`);
    } catch (error) {
      for (const file of completed.reverse()) {
        if (file.existed) atomicWriteText(file.path, file.before);
        else if (existsSync(file.path)) unlinkSync(file.path);
      }
      throw error;
    }
    log.info(`旧 Fork 配置已迁移；备份：${backupDir}`);
    return {
      migrated: true,
      backupDir,
      mainMigrated: planned.some((file) => file.path === mainPath),
      aiMigrated: planned.some((file) => file.path === aiPath),
    };
  });
}
