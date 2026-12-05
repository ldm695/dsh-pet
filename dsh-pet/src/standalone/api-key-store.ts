/**
 * 独立模式 API Key 的 safeStorage 加解密适配。
 *
 * safeStorage 只负责平台密钥保护；文件权限、原子写入与迁移由 ai-storage / ai-config 负责。
 * 非 Electron 或 Linux 无安全密钥环时必须显式失败，不能静默写明文。
 * @module dsh-pet/src/standalone/api-key-store
 */
import { deletePrivateFile, readEncryptedKey, writeEncryptedKey } from './ai-storage.ts';

export interface SafeStorageApi {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend?(): string;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

/** 测试可注入、生产由 Electron safeStorage 实现的同步密钥编解码器。 */
export interface ApiKeyCodec {
  /** 不可用时抛出固定错误，调用方不得回退明文。 */
  assertAvailable(): void;
  /** 返回可直接落盘的平台密文。 */
  encrypt(value: string): Buffer;
  /** 解密平台密文。 */
  decrypt(value: Buffer): string;
  /** 当前平台后端名称，仅用于诊断，不包含密钥。 */
  backend(): string;
}

const UNAVAILABLE = 'API Key encryption is unavailable. Use the desktop app with a secure system key store.';

/** 安全存储不可用的稳定错误类型；路由会返回可操作提示，而不是普通校验错误。 */
export class ApiKeyStorageUnavailableError extends Error {
  constructor() {
    super(UNAVAILABLE);
    this.name = 'ApiKeyStorageUnavailableError';
  }
}

/** 纯 Node 或 safeStorage 不可用的环境：不提供任何明文回退。 */
export function unavailableApiKeyCodec(): ApiKeyCodec {
  return {
    assertAvailable() {
      throw new ApiKeyStorageUnavailableError();
    },
    encrypt() {
      throw new ApiKeyStorageUnavailableError();
    },
    decrypt() {
      throw new ApiKeyStorageUnavailableError();
    },
    backend() {
      return 'unavailable';
    },
  };
}

/**
 * 把 Electron safeStorage 包装成项目内同步密钥编解码器。
 *
 * Linux 的 `basic_text` 只是可逆混淆而非安全密钥保护，因此明确拒绝。
 */
export function safeStorageApiKeyCodec(safeStorage: SafeStorageApi): ApiKeyCodec {
  const backend = (): string => {
    try {
      return safeStorage.getSelectedStorageBackend?.() || 'default';
    } catch {
      return 'unknown';
    }
  };
  const assertAvailable = (): void => {
    if (!safeStorage.isEncryptionAvailable()) throw new ApiKeyStorageUnavailableError();
    const selected = backend();
    if (selected === 'basic_text' || selected === 'unknown') throw new ApiKeyStorageUnavailableError();
  };
  return {
    assertAvailable,
    encrypt(value) {
      assertAvailable();
      return safeStorage.encryptString(value);
    },
    decrypt(value) {
      assertAvailable();
      return safeStorage.decryptString(value);
    },
    backend,
  };
}

/** 读取并解密一把独立模式密钥；文件不存在时返回空串。 */
export function loadProtectedApiKey(path: string, codec: ApiKeyCodec): string {
  const encrypted = readEncryptedKey(path);
  if (!encrypted || encrypted.byteLength === 0) return '';
  return codec.decrypt(encrypted).trim();
}

/** 写入一把独立模式密钥；空值删除对应密文文件。 */
export function saveProtectedApiKey(path: string, value: string, codec: ApiKeyCodec): void {
  const key = value.trim();
  if (!key) {
    deletePrivateFile(path);
    return;
  }
  writeEncryptedKey(path, codec.encrypt(key));
}
