/** 宠物聊天历史的单文件读写与进程内串行队列。 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChatMemoryMessage } from '../chat.ts';

export type ChatMemoryFile = Record<string, Record<string, { messages: ChatMemoryMessage[] }>>;

/** 创建供聊天编排与孤儿历史清理共用的历史文件存储。 */
export function createChatHistoryStore(deps: { userRoot: string; log: { error(message: string): void } }) {
  const path = join(deps.userRoot, 'memory.json');
  let queue: Promise<void> = Promise.resolve();

  /** 文件缺失时返回空记忆；解析损坏时记录错误但不覆盖源文件。 */
  const read = async (): Promise<ChatMemoryFile> => {
    let raw: string;
    try {
      raw = await readFile(path, 'utf8');
    } catch {
      return {};
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      return parsed as ChatMemoryFile;
    } catch (error) {
      deps.log.error(
        `dsh-pet: 记忆文件无法解析（对话将从头开始）：${path}（${error instanceof Error ? error.message : String(error)}）`,
      );
      return {};
    }
  };

  const write = async (memory: ChatMemoryFile): Promise<void> => {
    await mkdir(deps.userRoot, { recursive: true });
    await writeFile(path, JSON.stringify(memory, null, 2), 'utf8');
  };

  /** 把读改写封进同进程串行队列，避免两端同时对话时交错落盘。 */
  const withLock = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  return { path, read, write, withLock };
}
