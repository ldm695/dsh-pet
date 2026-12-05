/**
 * 旧 Fork 用户数据的一次性启动迁移。
 *
 * 旧版主配置与独立 AI 配置仍落在 `$DSH_HOME/dsh-pet`。新版启动时先完成字段转换、
 * 校验、备份和原子替换，再允许任何配置读取或 AI 初始化。迁移失败不写完成标记，
 * 下次启动可以安全重试。
 * @module dsh-pet/src/host/legacy-fork-migration
 */
import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { BALANCE_PROVIDERS, DEFAULT_AI_SETTINGS, validateSettings } from '../standalone/ai-config.ts';
import { effectiveUserFile, migrateUserConfig, readJsonc, saveUserConfig, type ConfigPaths } from './config.ts';

type JsonObject = Record<string, unknown>;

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
const MIGRATION_LOCK = 'legacy-fork-migration.lock';
const AI_PATH = 'standalone-ai.json';

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function canonical(value: unknown): string {
  return JSON.stringify(value);
}

function finiteInRange(value: unknown, min: number, max: number, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : fallback;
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

function normalizeVoiceName(value: unknown, fallback: unknown): unknown {
  if (typeof value !== 'string' || value.trim() === '') return fallback;
  return value.includes('/') ? value : `edge/${value}`;
}

function legacyMainConfig(config: JsonObject | undefined): boolean {
  if (!config) return false;
  const pets = Array.isArray(config.pets) ? config.pets.filter(isObject) : [];
  const hasLegacyDisplay = pets.some(
    (pet) =>
      typeof pet.display === 'string' &&
      (typeof pet.desktopVisible !== 'boolean' || typeof pet.webVisible !== 'boolean'),
  );
  const hasLegacyVoice =
    typeof config.voiceName === 'string' && config.voiceName.trim() !== '' && !config.voiceName.includes('/');
  return hasLegacyDisplay || hasLegacyVoice;
}

function legacyAiConfig(config: JsonObject | undefined): boolean {
  if (!config) return false;
  if (config.protocol === 'deepseek-official') return true;
  const supported = new Set(Object.keys(DEFAULT_AI_SETTINGS));
  return Object.keys(config).some((key) => !supported.has(key));
}

function displayVisibility(
  pet: JsonObject,
): { desktopVisible: boolean; webVisible: boolean; display: 'desktop' | 'web' | 'both' | 'none' } | undefined {
  if (typeof pet.desktopVisible === 'boolean' && typeof pet.webVisible === 'boolean') {
    const desktopVisible = pet.desktopVisible;
    const webVisible = pet.webVisible;
    return {
      desktopVisible,
      webVisible,
      display: desktopVisible ? (webVisible ? 'both' : 'desktop') : webVisible ? 'web' : 'none',
    };
  }
  switch (pet.display) {
    case 'desktop':
      return { desktopVisible: true, webVisible: false, display: 'desktop' };
    case 'web':
      return { desktopVisible: false, webVisible: true, display: 'web' };
    case 'both':
      return { desktopVisible: true, webVisible: true, display: 'both' };
    case 'none':
      return { desktopVisible: false, webVisible: false, display: 'none' };
    default:
      return undefined;
  }
}

function aiToMainTransfers(
  main: JsonObject | undefined,
  ai: JsonObject,
  defaultWhisperSec = 300,
): {
  whisper?: number;
  whisperValleyOnly?: boolean;
  chatMemoryRounds?: number;
  chatImageLimit?: number;
} {
  const events = isObject(main?.eventsRefreshSec) ? main.eventsRefreshSec : {};
  const patch: {
    whisper?: number;
    whisperValleyOnly?: boolean;
    chatMemoryRounds?: number;
    chatImageLimit?: number;
  } = {};
  if (events.whisper === undefined && Number.isFinite(Number(ai.whisperIntervalSec))) {
    patch.whisper = finiteInRange(ai.whisperIntervalSec, 60, 86_400, defaultWhisperSec);
  }
  if (typeof ai.whispersOnlyOffPeak === 'boolean' && main?.whisperValleyOnly === undefined) {
    patch.whisperValleyOnly = ai.whispersOnlyOffPeak;
  }
  if (main?.chatMemoryRounds === undefined && Number.isFinite(Number(ai.chatMemoryRounds))) {
    patch.chatMemoryRounds = Number(ai.chatMemoryRounds);
  }
  if (main?.chatImageLimit === undefined && Number.isFinite(Number(ai.chatImageLimit))) {
    patch.chatImageLimit = Number(ai.chatImageLimit);
  }
  return patch;
}

function normalizeMainConfig(defaults: JsonObject, old: JsonObject, oldAi: JsonObject | undefined): JsonObject {
  const clonedDefaults = clone(defaults);
  const clonedOld = clone(old);
  const next: JsonObject = { ...clonedDefaults, ...clonedOld };
  const defaultPhysics = isObject(clonedDefaults.physics) ? clonedDefaults.physics : {};
  const defaultFont = isObject(clonedDefaults.font) ? clonedDefaults.font : {};
  const defaultEvents = isObject(clonedDefaults.eventsRefreshSec) ? clonedDefaults.eventsRefreshSec : {};
  next.physics = { ...defaultPhysics, ...(isObject(clonedOld.physics) ? clonedOld.physics : {}) };
  next.font = {
    ...defaultFont,
    ...(isObject(clonedOld.font) ? clonedOld.font : {}),
    applyToSettingsPage: isObject(old.font) && old.font.applyToSettingsPage === true,
    applyToContextMenu: !isObject(old.font) || old.font.applyToContextMenu !== false,
  };
  next.eventsRefreshSec = {
    ...defaultEvents,
    ...(isObject(clonedOld.eventsRefreshSec) ? clonedOld.eventsRefreshSec : {}),
  };
  next.voiceName = normalizeVoiceName(old.voiceName, defaults.voiceName);
  if (typeof old.speechProvider !== 'string' || old.speechProvider.trim() === '') {
    next.speechProvider = defaults.speechProvider;
  }

  if (oldAi) {
    const transfers = aiToMainTransfers(old, oldAi, Number(defaultEvents.whisper) || 300);
    if (transfers.whisper !== undefined) (next.eventsRefreshSec as JsonObject).whisper = transfers.whisper;
    if (transfers.whisperValleyOnly !== undefined) next.whisperValleyOnly = transfers.whisperValleyOnly;
    if (transfers.chatMemoryRounds !== undefined) next.chatMemoryRounds = transfers.chatMemoryRounds;
    if (transfers.chatImageLimit !== undefined) next.chatImageLimit = transfers.chatImageLimit;
  }

  const defaultPets = Array.isArray(defaults.pets) ? defaults.pets.filter(isObject) : [];
  const basePet = defaultPets[0] ?? {};
  const oldPets = Array.isArray(old.pets) ? old.pets.filter(isObject) : defaultPets;
  next.pets = oldPets.map((pet) => {
    const visibility = displayVisibility(pet) ??
      displayVisibility(basePet) ?? {
        desktopVisible: true,
        webVisible: true,
        display: 'both' as const,
      };
    const nextPet: JsonObject = {
      ...clone(basePet),
      ...clone(pet),
      desktopVisible: visibility.desktopVisible,
      webVisible: visibility.webVisible,
      display: visibility.display,
      webFixedEnabled:
        typeof pet.webFixedEnabled === 'boolean'
          ? pet.webFixedEnabled
          : typeof pet.fixedEnabled === 'boolean'
            ? pet.fixedEnabled
            : basePet.webFixedEnabled === true,
      desktopFixedEnabled:
        typeof pet.desktopFixedEnabled === 'boolean'
          ? pet.desktopFixedEnabled
          : typeof pet.fixedEnabled === 'boolean'
            ? pet.fixedEnabled
            : basePet.desktopFixedEnabled === true,
      muteVoiceWhenHidden:
        typeof pet.muteVoiceWhenHidden === 'boolean' ? pet.muteVoiceWhenHidden : basePet.muteVoiceWhenHidden !== false,
    };
    delete nextPet.fixedEnabled;
    return nextPet;
  });
  return next;
}

function normalizeAiConfig(old: JsonObject): JsonObject {
  const legacyProtocol = old.protocol === 'deepseek-official';
  const protocol =
    old.protocol === 'anthropic' || old.protocol === 'openai-compatible' ? old.protocol : DEFAULT_AI_SETTINGS.protocol;
  let balanceProvider = DEFAULT_AI_SETTINGS.balanceProvider;
  if ((BALANCE_PROVIDERS as readonly unknown[]).includes(old.balanceProvider)) {
    balanceProvider = old.balanceProvider as (typeof BALANCE_PROVIDERS)[number];
  } else if (legacyProtocol || String(old.baseUrl ?? '').includes('api.deepseek.com')) {
    balanceProvider = 'deepseek-official';
  }
  const next: JsonObject = {
    protocol,
    baseUrl: typeof old.baseUrl === 'string' ? old.baseUrl : DEFAULT_AI_SETTINGS.baseUrl,
    model: typeof old.model === 'string' ? old.model : DEFAULT_AI_SETTINGS.model,
    balanceProvider,
    enabled: true,
    automaticWhispers: false,
    whisperIntervalSec: finiteInRange(old.whisperIntervalSec, 60, 86_400, DEFAULT_AI_SETTINGS.whisperIntervalSec),
    maxTokens: finiteInRange(old.maxTokens, 128, 4096, DEFAULT_AI_SETTINGS.maxTokens),
    timeoutMs: finiteInRange(old.timeoutMs, 1000, 60_000, DEFAULT_AI_SETTINGS.timeoutMs),
    apiKey: typeof old.apiKey === 'string' ? old.apiKey : '',
    deepseekApiKey: typeof old.deepseekApiKey === 'string' ? old.deepseekApiKey : '',
  };
  validateSettings(next, DEFAULT_AI_SETTINGS);
  return next;
}

function timestamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:TZ.]/g, '')
    .slice(0, 14);
}

function createBackupDir(userRoot: string, date: Date): string {
  const backups = join(userRoot, 'backups');
  mkdirSync(backups, { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 100; attempt++) {
    const suffix = attempt === 0 ? '' : `-${attempt}`;
    const path = join(backups, `legacy-fork-${timestamp(date)}${suffix}`);
    try {
      mkdirSync(path, { mode: 0o700 });
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new Error('Cannot allocate migration backup directory');
}

function backupFile(source: string, destination: string): void {
  copyFileSync(source, destination);
  chmodSync(destination, 0o600);
}

function atomicWriteText(path: string, value: string): void {
  const temporary = `${path}.${process.pid}.${randomUUID()}.migration.tmp`;
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    writeFileSync(fd, value, 'utf8');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(temporary, path);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
}

function withMigrationLock(userRoot: string, run: () => LegacyForkMigrationResult): LegacyForkMigrationResult {
  mkdirSync(userRoot, { recursive: true, mode: 0o700 });
  const directory = join(userRoot, '.migrations');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const lock = join(directory, MIGRATION_LOCK);
  let fd: number;
  try {
    fd = openSync(lock, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const ageMs = Date.now() - lstatSync(lock).mtimeMs;
    if (ageMs <= 60_000) {
      throw new Error('Another process is migrating DSH Pet data', { cause: error });
    }
    unlinkSync(lock);
    fd = openSync(lock, 'wx', 0o600);
  }
  try {
    writeFileSync(fd, String(process.pid), 'utf8');
    fsyncSync(fd);
    return run();
  } finally {
    closeSync(fd);
    unlinkSync(lock);
  }
}

function needsAiToMainTransfer(main: JsonObject | undefined, ai: JsonObject): boolean {
  return !main || Object.keys(aiToMainTransfers(main, ai)).length > 0;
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
