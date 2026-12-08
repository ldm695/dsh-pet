/** 旧 Fork 用户配置的识别与纯字段转换；文件访问、备份和迁移事务留在宿主编排层。 */
import { BALANCE_PROVIDERS, DEFAULT_AI_SETTINGS, validateSettings } from '../../standalone/ai-config.ts';

export type JsonObject = Record<string, unknown>;

export function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function finiteInRange(value: unknown, min: number, max: number, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : fallback;
}

function normalizeVoiceName(value: unknown, fallback: unknown): unknown {
  if (typeof value !== 'string' || value.trim() === '') return fallback;
  return value.includes('/') ? value : `edge/${value}`;
}

export function legacyMainConfig(config: JsonObject | undefined): boolean {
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

export function legacyAiConfig(config: JsonObject | undefined): boolean {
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

export function normalizeMainConfig(defaults: JsonObject, old: JsonObject, oldAi: JsonObject | undefined): JsonObject {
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

export function normalizeAiConfig(old: JsonObject): JsonObject {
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

export function needsAiToMainTransfer(main: JsonObject | undefined, ai: JsonObject): boolean {
  return !main || Object.keys(aiToMainTransfers(main, ai)).length > 0;
}
