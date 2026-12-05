/**
 * 独立模式的本机配置文件读写：只处理权限、原子替换与大小上限。
 *
 * 不负责设置语义与校验（见 ai-config），也不决定文件该放在哪个目录。
 * 必须始终成立：写入先在空临时文件上收紧权限再原子替换；
 * 读取拒绝符号链接、超限文件与过宽的 ACL。
 * @module dsh-pet/src/standalone/ai-storage
 */
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  constants,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

/** 配置文件的字节上限。 */
const MAX_CONFIG_BYTES = 32_768;
/** safeStorage 密文的字节上限：两把长度上限 4096 的密钥经平台封装后仍有充足余量。 */
const MAX_KEY_FILE_BYTES = 16_384;

/** 只把权限授给当前用户；绝不把 shell 命令、账户名或未校验的 SID 交给 icacls。 */
function restrictFile(path: string): void {
  if (process.platform !== 'win32') {
    chmodSync(path, 0o600);
    return;
  }
  const identity = execFileSync(
    join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'whoami.exe'),
    ['/user', '/fo', 'csv', '/nh'],
    { encoding: 'utf8', windowsHide: true },
  );
  const sid = identity.match(/\bS-1-\d+(?:-\d+)+\b/)?.[0];
  if (!sid) throw new Error('Cannot identify file owner');
  execFileSync(
    join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe'),
    [path, '/inheritance:r', '/grant:r', `*${sid}:F`],
    { stdio: 'pipe', windowsHide: true },
  );
}

/** 解析并准备配置目录，拒绝符号链接。 */
function configDirectory(home: string): string {
  const directory = join(home, 'dsh-pet');
  if (!existsSync(directory)) mkdirSync(directory, { recursive: true, mode: 0o700 });
  const info = lstatSync(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Unsafe settings directory');
  return directory;
}

export function aiConfigPath(home: string): string {
  return join(configDirectory(home), 'standalone-ai.json');
}

export function aiApiKeyPath(home: string): string {
  return join(configDirectory(home), 'standalone-ai-key.safe');
}

export function aiDeepseekKeyPath(home: string): string {
  return join(configDirectory(home), 'standalone-ai-deepseek-key.safe');
}

/**
 * 读取本机 AI 配置。
 * @param home - DSH_HOME。
 * @returns 解析后的未知值；文件不存在时返回 undefined。
 * @throws 路径、大小或权限不安全时抛出。
 */
export function readAiSettings(home: string): unknown | undefined {
  const path = aiConfigPath(home);
  if (!existsSync(path)) return undefined;
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_CONFIG_BYTES) throw new Error('Unsafe settings file');
  // 显式宽权限比读不到更危险：先拒绝，再由 restrictFile 收紧到当前 SID。
  // 这里创建的文件除当前 SID 外不应有任何显式授权。
  if (process.platform === 'win32') {
    const acl = execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe'), [path], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (/\b(?:Everyone|BUILTIN\\Users|Authenticated Users)\s*:/i.test(acl))
      throw new Error('Unsafe settings permissions');
  }
  restrictFile(path);
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (fstatSync(fd).size > MAX_CONFIG_BYTES) throw new Error('Settings file too large');
    return JSON.parse(readFileSync(fd, 'utf8')) as unknown;
  } finally {
    closeSync(fd);
  }
}

/**
 * 原子写入 AI 配置。
 * @param home - DSH_HOME。
 * @param settings - 待持久化的成品配置。
 * @throws 目录或权限不安全时抛出。
 */
export function writeAiSettings(home: string, settings: unknown): void {
  const value = settings && typeof settings === 'object' ? { ...(settings as Record<string, unknown>) } : {};
  // 明文密钥绝不进入普通配置；两把密钥分别写 safeStorage 密文文件。
  delete value.apiKey;
  delete value.deepseekApiKey;
  writePrivateJson(aiConfigPath(home), value);
}

/**
 * 读取受信任目录中的私有二进制文件。
 *
 * @param path - 文件路径。
 * @param maxBytes - 允许的最大字节数。
 * @param label - 错误信息里的文件类别，不包含敏感路径。
 * @returns 文件内容；不存在时返回 undefined。
 */
export function readPrivateFile(path: string, maxBytes: number, label: string): Buffer | undefined {
  if (!existsSync(path)) return undefined;
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1 || stat.size > maxBytes) {
    throw new Error(`Unsafe ${label}`);
  }
  if (process.platform === 'win32') {
    const acl = execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe'), [path], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (/\b(?:Everyone|BUILTIN\\Users|Authenticated Users)\s*:/i.test(acl)) {
      throw new Error(`Unsafe ${label} permissions`);
    }
  }
  restrictFile(path);
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (fstatSync(fd).size > maxBytes) throw new Error(`${label} too large`);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** 原子写入私有二进制文件。 */
export function writePrivateFile(path: string, contents: Uint8Array): void {
  const directory = lstatSync(dirname(path));
  if (!directory.isDirectory() || directory.isSymbolicLink()) throw new Error('Unsafe private file directory');
  if (existsSync(path)) {
    const existing = lstatSync(path);
    if (!existing.isFile() || existing.isSymbolicLink() || existing.nlink > 1) {
      throw new Error('Unsafe private file');
    }
  }
  const temporary = `${path}.${randomUUID()}.tmp`;
  const fd = openSync(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
  try {
    restrictFile(temporary);
    writeFileSync(fd, contents);
    fsyncSync(fd);
    closeSync(fd);
  } catch (error) {
    closeSync(fd);
    unlinkSync(temporary);
    throw error;
  }
  try {
    renameSync(temporary, path);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
}

/** 删除私有文件；不存在时保持幂等。 */
export function deletePrivateFile(path: string): void {
  if (!existsSync(path)) return;
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink > 1) throw new Error('Unsafe private file');
  unlinkSync(path);
}

/** 读取 safeStorage 密文文件。 */
export function readEncryptedKey(path: string): Buffer | undefined {
  return readPrivateFile(path, MAX_KEY_FILE_BYTES, 'key file');
}

/** 原子写入 safeStorage 密文文件。 */
export function writeEncryptedKey(path: string, encrypted: Uint8Array): void {
  if (encrypted.byteLength > MAX_KEY_FILE_BYTES) throw new Error('Encrypted key too large');
  writePrivateFile(path, encrypted);
}

/**
 * 把 JSON 原子写入受信任目录。
 * @param path - 目标文件。
 * @param settings - 待写入的 JSON 值。
 * @throws 目录是符号链接或写入失败时抛出。
 */
export function writePrivateJson(path: string, settings: unknown): void {
  // 先确认目录是普通目录，避免被符号链接带到别处。
  const directory = lstatSync(dirname(path));
  if (!directory.isDirectory() || directory.isSymbolicLink()) throw new Error('Unsafe private file directory');
  if (existsSync(path) && (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink()))
    throw new Error('Unsafe settings file');
  writePrivateFile(path, Buffer.from(JSON.stringify(settings), 'utf8'));
}
