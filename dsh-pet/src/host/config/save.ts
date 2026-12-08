/**
 * 配置写入：白名单重建用户层，或把内置默认整份同步给用户。
 *
 * 不负责读取与合并（归 ./read），也不重启桌面 Helper（由调用方决定）。
 * 必须始终成立：只写白名单字段，用户手改的非白名单字段必须原样带回。
 * @module dsh-pet/src/host/config/save
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ConfigPaths } from './constants.ts';
import { topFieldValid } from './validate.ts';
import { readUserConfig, userConfigUnparsable } from './jsonc.ts';
import { invalidateConfigCache } from './read.ts';

/**
 * 同步用户层（POST /config，设置页「同步」）：把内置默认配置原文写入用户主配置文件。
 * 复制原文而不是删除用户层：既等价于恢复默认（合并结果 = 内置默认），又让用户拿到一份含全部
 * 注释、开箱可编辑的完整配置。读取侧统一走 stripJsonc，带注释写入照样能读。
 * 注意：文件一旦生成即成为显式覆盖层，插件升级改了内置默认后，文件里的旧值仍会继续生效。
 * 默认文件缺失 / 目录不可写 → 直接抛，由路由回 200 + 失败实体（`generate-error`），绝不静默留下半个配置文件。
 */
export function syncUserConfigFromDefault(paths: ConfigPaths): void {
  const raw = readFileSync(paths.defaultFile, 'utf8');
  mkdirSync(dirname(paths.userFile), { recursive: true });
  writeFileSync(paths.userFile, raw, 'utf8');
}

/** 固定中心手动选点只改这一字段，避免把设置页其它草稿带入整份配置保存。 */
export function persistGroupingFixedCenter(paths: ConfigPaths, value: unknown): 'invalid' | 'unparsable' | 'saved' {
  if (!topFieldValid('groupingFixedCenter', value)) return 'invalid';
  if (userConfigUnparsable(paths)) return 'unparsable';

  const point = value as { x: number; y: number };
  const existing = readUserConfig(paths) ?? {};
  writeUserConfig(paths.userFile, {
    ...existing,
    groupingFixedCenter: { x: Number(point.x), y: Number(point.y) },
  });
  invalidateConfigCache();
  return 'saved';
}

/** 用户层序列化与目录创建只由配置写入模块负责。 */
function writeUserConfig(path: string, value: Record<string, unknown>): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2), 'utf8');
}
