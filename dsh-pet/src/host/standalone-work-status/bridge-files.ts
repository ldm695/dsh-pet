/** 工作状态桥接文件的路径解析、读取和来源展示信息。 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface StandaloneBridgePaths {
  dsh: string;
  codex: string;
  claude: string;
  antigravity?: string;
}

export interface StandaloneBridgeFile {
  version?: unknown;
  eventAt?: unknown;
  updatedAt?: unknown;
  agents?: unknown;
  notification?: {
    revision?: unknown;
    title?: unknown;
    body?: unknown;
    icon?: unknown;
    createdAt?: unknown;
    sourceForeground?: unknown;
  } | null;
}

/** 默认读取 `<userRoot>` 下的 4 份桥接文件，支持环境变量覆盖。 */
export function resolveStandaloneBridgePaths(
  userRoot: string,
  env: Record<string, string | undefined> = process.env,
): StandaloneBridgePaths {
  const dirOverride = env.DSH_PET_WORK_STATUS_BRIDGE_DIR?.trim();
  const baseDir = dirOverride ? resolve(dirOverride) : userRoot;
  const dshOverride = env.DSH_PET_WORK_STATUS_BRIDGE_PATH?.trim();
  const codexOverride = env.CODEX_PET_BRIDGE_PATH?.trim();
  const claudeOverride = env.CLAUDE_CODE_PET_BRIDGE_PATH?.trim();
  const antigravityOverride = env.ANTIGRAVITY_PET_BRIDGE_PATH?.trim();
  return {
    dsh: dshOverride ? resolve(dshOverride) : join(baseDir, 'work-status-bridge.json'),
    codex: codexOverride ? resolve(codexOverride) : join(baseDir, 'codex-work-status-bridge.json'),
    claude: claudeOverride ? resolve(claudeOverride) : join(baseDir, 'claude-code-work-status-bridge.json'),
    antigravity: antigravityOverride
      ? resolve(antigravityOverride)
      : join(baseDir, 'antigravity-work-status-bridge.json'),
  };
}

export function sourceDisplayName(source: string): string {
  if (source === 'codex') return 'Codex';
  if (source === 'claude') return 'Claude Code';
  if (source === 'antigravity') return 'Antigravity';
  if (source === 'api') return '外部应用';
  return 'DeepSeek Harness';
}

export function readBridgeFile(filePath: string): StandaloneBridgeFile | undefined {
  if (!filePath) return undefined;
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as StandaloneBridgeFile) : undefined;
  } catch {
    return undefined;
  }
}
