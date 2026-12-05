/**
 * 多来源工作状态桥接聚合器（DSH / Codex / Claude Code / Antigravity + 外部 /work-status 槽）。
 *
 * 以宿主进程内单一 500ms 定时器巡检外部桥接 JSON（保留 `/state` 长轮询，避免 N 窗口重复读盘），
 * 并按以下规则收敛写入 `PollStateStore`：
 * 1. 仅接受 `version === 2` 且带 `agents[]` 的桥接文件（不兼容版本按来源去重告警一次）；
 * 2. 新鲜度窗口 `3500ms`（各桥接插件每秒心跳刷新 `updatedAt`）；
 * 3. 每个客户端来源（`dsh` / `codex` / `claude` / `antigravity` / `api`）最多折叠为 1 条 `<source>:client`
 *    条目（进行中档位优先于终态，同组取最新 `eventAt`），防止单个工具的并行子 Agent 占满多只桌宠；
 * 4. 独立模式读取 `work-status-bridge.json` 并提取 15s 内的新鲜 DSH 通知写入 `sections.notify`；
 *    DSH 插件模式直接读取本地 `WorkStatusStore` 会话（保留 `task` 与 `sessionId`），跳过 DSH 桥接文件以避免重复。
 * @module dsh-pet/src/host/standalone-work-status
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { WorkStatusAgentSnapshot, WorkStatusSnapshotWire } from '../shared/work-status.ts';
import type { PollStateStore } from './state.ts';
import {
  HOST_WORK_STATUS_STATES,
  type HostWorkStatusState,
  type SessionWorkEntry,
  type WorkStatusStore,
} from './work-status.ts';

export const STANDALONE_BRIDGE_POLL_MS = 500;
export const STANDALONE_BRIDGE_FRESH_MS = 3500;
export const STANDALONE_NOTIFICATION_TTL_MS = 15_000;
/** 进行中常规档位（thinking / working / result）间切换防抖窗口，滤除瞬时毛刺。 */
export const STANDALONE_WORK_STATUS_DEBOUNCE_MS = 800;

export interface StandaloneBridgePaths {
  dsh: string;
  codex: string;
  claude: string;
  antigravity?: string;
}

interface StandaloneBridgeFile {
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

export interface StandaloneWorkStatusWatcherDeps {
  state: Pick<PollStateStore, 'writeSection'>;
  workStatus: Pick<WorkStatusStore, 'stateOf' | 'taskOf'> & {
    bestExcluding?: (excludedSessionId: string) => SessionWorkEntry | undefined;
  };
  externalSessionId: string;
  bridgePaths: StandaloneBridgePaths;
  /** 是否读取 `work-status-bridge.json` 及其中转发的 DSH 通知；默认 true（独立模式），DSH 插件模式应关闭避免重复。 */
  includeDshBridge?: boolean;
  /** 是否直接从本地 `workStatus` 读取 DSH 会话（排除 `externalSessionId`）并保留 `task`/`sessionId`；默认 false，DSH 插件模式开启。 */
  includeLocalDshSessions?: boolean;
  log?: { warn?(message: string): void };
  now?: () => number;
  pollIntervalMs?: number;
  /** 进行中常规档位切换防抖窗口（毫秒），默认 800ms。 */
  debounceMs?: number;
}

export interface StandaloneWorkStatusWatcher {
  refresh(): void;
  start(): void;
  stop(): void;
}

const VALID_STATES = new Set<string>(HOST_WORK_STATUS_STATES);
const IN_PROGRESS_STATES = new Set<string>(['thinking', 'working', 'result', 'waiting']);
const SMOOTHABLE_STATES = new Set<HostWorkStatusState>(['thinking', 'working', 'result']);
const VALID_NOTIFY_ICONS = new Set<string>([
  'notify-done',
  'notify-error',
  'notify-truncated',
  'notify-approval',
  'notify-question',
]);

/** 解析 4 份桥接文件路径；默认位于 `<userRoot>/`，支持环境变量覆盖便于测试或自定义目录。 */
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

function sourceDisplayName(source: string): string {
  if (source === 'codex') return 'Codex';
  if (source === 'claude') return 'Claude Code';
  if (source === 'antigravity') return 'Antigravity';
  if (source === 'api') return '外部应用';
  return 'DeepSeek Harness';
}

function readBridgeFile(filePath: string): StandaloneBridgeFile | undefined {
  if (!filePath) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as StandaloneBridgeFile) : undefined;
  } catch {
    return undefined;
  }
}

const EMPTY_FINGERPRINT = JSON.stringify({
  workState: null,
  sourceName: null,
  task: null,
  sessionId: null,
  bridgeAgents: [],
});

export function createStandaloneWorkStatusWatcher(deps: StandaloneWorkStatusWatcherDeps): StandaloneWorkStatusWatcher {
  const nowFn = deps.now ?? Date.now;
  const pollIntervalMs = Math.max(100, deps.pollIntervalMs ?? STANDALONE_BRIDGE_POLL_MS);
  const debounceMs = Math.max(0, deps.debounceMs ?? STANDALONE_WORK_STATUS_DEBOUNCE_MS);
  const includeDshBridge = deps.includeDshBridge !== false;
  const includeLocalDshSessions = deps.includeLocalDshSessions === true;

  // 初始化为空指纹：启动时若无任何活跃桥接，不空推 sections.workStatus，保持初始 counter=0。
  let lastFingerprint = EMPTY_FINGERPRINT;
  const standaloneAgentRevisions = new Map<string, { signature: string; revision: number }>();
  const lastNotificationRevisions = new Map<string, string>();
  const warnedContracts = new Map<string, string>();
  let localDshSignature = '';
  let localDshRevision = 0;
  let localDshStartedAt = 0;
  let localDshUpdatedAt = 0;
  let externalSignature = '';
  let externalRevision = 0;
  let externalStartedAt = 0;
  let externalUpdatedAt = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  const warn = (message: string): void => {
    if (typeof deps.log?.warn === 'function') deps.log.warn(message);
    else console.warn(message);
  };

  const supportsContract = (source: string, bridge: StandaloneBridgeFile | undefined): boolean => {
    if (!bridge) return false;
    const reason =
      bridge.version !== 2
        ? `version=${String(bridge.version ?? 'missing')}`
        : !Array.isArray(bridge.agents)
          ? 'agents array is missing'
          : '';
    if (!reason) {
      warnedContracts.delete(source);
      return true;
    }
    if (warnedContracts.get(source) !== reason) {
      warnedContracts.set(source, reason);
      warn(
        `[dsh-pet] 忽略 ${source} 工作状态桥接文件（${reason}）；请更新对应桥接插件到支持 version: 2 和 agents[] 的版本。`,
      );
    }
    return false;
  };

  const isFresh = (bridge: StandaloneBridgeFile | undefined, now: number): boolean => {
    const updatedAt = Number(bridge?.updatedAt);
    return Number.isFinite(updatedAt) && now - updatedAt < STANDALONE_BRIDGE_FRESH_MS && now >= updatedAt;
  };

  type RawCandidate = {
    key: string;
    source: string;
    sourceName: string;
    state: HostWorkStatusState;
    task: string | null;
    sessionId?: string | null;
    preserveTask?: boolean;
    revision: number;
    startedAt: number;
    eventAt: number;
  };

  const latestByEventAt = <T extends { eventAt: number }>(items: readonly T[]): T | null =>
    items.reduce<T | null>((best, item) => (!best || item.eventAt > best.eventAt ? item : best), null);

  const publishedBySource = new Map<string, RawCandidate>();
  const pendingBySource = new Map<string, { candidate: RawCandidate; firstSeenAt: number }>();

  const clearDebounceTimer = (): void => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  };

  const refresh = (): void => {
    clearDebounceTimer();
    const now = nowFn();
    const dshBridge = includeDshBridge ? readBridgeFile(deps.bridgePaths.dsh) : undefined;
    const codexBridge = readBridgeFile(deps.bridgePaths.codex);
    const claudeBridge = readBridgeFile(deps.bridgePaths.claude);
    const antigravityBridge = readBridgeFile(deps.bridgePaths.antigravity ?? '');
    const sources: Array<{
      source: 'dsh' | 'codex' | 'claude' | 'antigravity';
      bridge: StandaloneBridgeFile | undefined;
    }> = [
      ...(includeDshBridge ? [{ source: 'dsh' as const, bridge: dshBridge }] : []),
      { source: 'codex', bridge: codexBridge },
      { source: 'claude', bridge: claudeBridge },
      { source: 'antigravity', bridge: antigravityBridge },
    ];

    const compatibleSources = new Set(
      sources.filter(({ source, bridge }) => supportsContract(source, bridge)).map(({ source }) => source),
    );
    const freshBridges = sources.filter(({ source, bridge }) => compatibleSources.has(source) && isFresh(bridge, now));

    const allCandidates: RawCandidate[] = freshBridges.flatMap(({ source, bridge }) => {
      const list = bridge?.agents as unknown[];
      return list.flatMap((rawAgent): RawCandidate[] => {
        if (!rawAgent || typeof rawAgent !== 'object') return [];
        const agent = rawAgent as Record<string, unknown>;
        if (
          typeof agent.key !== 'string' ||
          agent.key.length === 0 ||
          typeof agent.state !== 'string' ||
          !VALID_STATES.has(agent.state) ||
          !Number.isSafeInteger(agent.revision) ||
          typeof agent.startedAt !== 'number' ||
          !Number.isFinite(agent.startedAt)
        ) {
          return [];
        }
        return [
          {
            key: `${source}:${agent.key}`,
            source,
            sourceName: sourceDisplayName(source),
            state: agent.state as HostWorkStatusState,
            task: typeof agent.task === 'string' ? agent.task : null,
            revision: agent.revision as number,
            startedAt: agent.startedAt,
            eventAt: Number(agent.eventAt ?? bridge?.eventAt ?? bridge?.updatedAt) || now,
          },
        ];
      });
    });

    const localDsh = includeLocalDshSessions ? deps.workStatus.bestExcluding?.(deps.externalSessionId) : undefined;
    if (localDsh) {
      const localSessionId = localDsh.sessionId && localDsh.sessionId !== 'unknown' ? localDsh.sessionId : null;
      const nextLocalSig = JSON.stringify([localDsh.sessionId, localDsh.state, localDsh.task]);
      if (nextLocalSig !== localDshSignature) {
        if (!localDshSignature) localDshStartedAt = now;
        localDshSignature = nextLocalSig;
        localDshRevision += 1;
        localDshUpdatedAt = now;
      }
      allCandidates.push({
        key: `dsh:${localDsh.sessionId}`,
        source: 'dsh',
        sourceName: sourceDisplayName('dsh'),
        state: localDsh.state,
        task: localDsh.task,
        sessionId: localSessionId,
        preserveTask: true,
        revision: localDshRevision,
        startedAt: localDshStartedAt || now,
        eventAt: localDshUpdatedAt || now,
      });
    } else if (localDshSignature) {
      localDshSignature = '';
      localDshStartedAt = 0;
      localDshUpdatedAt = 0;
    }

    const extState = deps.workStatus.stateOf(deps.externalSessionId);
    const extTask = deps.workStatus.taskOf(deps.externalSessionId);
    if (extState) {
      const nextExtSig = JSON.stringify([extState, extTask]);
      if (nextExtSig !== externalSignature) {
        if (!externalSignature) externalStartedAt = now;
        externalSignature = nextExtSig;
        externalRevision += 1;
        externalUpdatedAt = now;
      }
      allCandidates.push({
        key: 'api',
        source: 'api',
        sourceName: sourceDisplayName('api'),
        state: extState,
        task: extTask,
        preserveTask: true,
        revision: externalRevision,
        startedAt: externalStartedAt || now,
        eventAt: externalUpdatedAt || now,
      });
    } else if (externalSignature) {
      externalSignature = '';
      externalStartedAt = 0;
      externalUpdatedAt = 0;
    }

    // 每个客户端最多占用 1 只桌宠：进行中优先于终态，同组按最新 eventAt 折叠为 <source>:client。
    const bySource = new Map<string, RawCandidate[]>();
    for (const candidate of allCandidates) {
      const list = bySource.get(candidate.source) ?? [];
      list.push(candidate);
      bySource.set(candidate.source, list);
    }

    type CollapsedAgent = {
      agent: WorkStatusAgentSnapshot;
      source: string;
      eventAt: number;
    };

    let nextFlushMs = Infinity;
    const allSources = new Set([...publishedBySource.keys(), ...bySource.keys()]);
    const collapsed: CollapsedAgent[] = [];
    for (const source of allSources) {
      const list = bySource.get(source);
      const inProgress = list ? list.filter((item) => IN_PROGRESS_STATES.has(item.state)) : [];
      const pool = inProgress.length > 0 ? inProgress : (list ?? []);
      const rawLatest = latestByEventAt(pool);
      if (!rawLatest) {
        publishedBySource.delete(source);
        pendingBySource.delete(source);
        continue;
      }
      const prevPublished = publishedBySource.get(source);
      let effective: RawCandidate;
      if (
        prevPublished &&
        SMOOTHABLE_STATES.has(prevPublished.state) &&
        SMOOTHABLE_STATES.has(rawLatest.state) &&
        rawLatest.state !== prevPublished.state &&
        debounceMs > 0
      ) {
        // 进行中常规档位（thinking / working / result）间切换需稳定满防抖窗口才生效，过滤瞬时毛刺。
        let pending = pendingBySource.get(source);
        if (!pending || pending.candidate.state !== rawLatest.state) {
          pending = { candidate: rawLatest, firstSeenAt: now };
          pendingBySource.set(source, pending);
        } else {
          pending.candidate = rawLatest;
        }
        const remaining = debounceMs - (now - pending.firstSeenAt);
        if (remaining <= 0) {
          pendingBySource.delete(source);
          publishedBySource.set(source, pending.candidate);
          effective = pending.candidate;
        } else {
          nextFlushMs = Math.min(nextFlushMs, remaining);
          effective = prevPublished;
        }
      } else {
        pendingBySource.delete(source);
        publishedBySource.set(source, rawLatest);
        effective = rawLatest;
      }
      const agentTask = effective.preserveTask ? effective.task : null;
      const agentSessionId = effective.sessionId ?? null;
      // 不把非终态的 rawLatest.revision 编入签名：同一状态连续调用工具时避免多余 revision 递增与动画重切。
      const signature = JSON.stringify([
        effective.key,
        effective.state,
        effective.startedAt,
        agentTask,
        agentSessionId,
      ]);
      const previous = standaloneAgentRevisions.get(source);
      const revision = previous?.signature === signature ? previous.revision : (previous?.revision ?? 0) + 1;
      standaloneAgentRevisions.set(source, { signature, revision });
      collapsed.push({
        source,
        eventAt: effective.eventAt,
        agent: {
          key: `${source}:client`,
          state: effective.state,
          sourceName: effective.sourceName,
          task: agentTask,
          ...(agentSessionId ? { sessionId: agentSessionId } : {}),
          revision,
          startedAt: effective.startedAt,
        },
      });
    }
    if (timer !== null && Number.isFinite(nextFlushMs)) {
      debounceTimer = setTimeout(
        () => {
          debounceTimer = null;
          refresh();
        },
        Math.max(10, nextFlushMs),
      );
      debounceTimer.unref?.();
    }

    collapsed.sort((a, b) => a.agent.startedAt - b.agent.startedAt || a.agent.key.localeCompare(b.agent.key));
    // DSH 插件模式下，顶层快照专供本 Profile 网页桌宠消费，只绑定本 Profile 的 DSH 会话与 api 槽；
    // 桌面端继续消费包含全来源（含 Antigravity / Codex / Claude Code）的 agents[] 执行随机 1v1 分配。
    // 独立模式没有本 Profile 网页端，仍取全来源中的最新条目。
    const topLevelPool = includeLocalDshSessions
      ? collapsed.filter((item) => item.source === 'dsh' || item.source === 'api')
      : collapsed;
    const latestEntry = latestByEventAt(topLevelPool);
    const bridgeAgents = collapsed.map((item) => item.agent);
    const workState = latestEntry?.agent.state ?? null;
    const sourceName = latestEntry?.agent.sourceName ?? null;
    const task = latestEntry?.agent.task ?? null;
    const sessionId = latestEntry?.agent.sessionId ?? null;
    const fingerprint = JSON.stringify({ workState, sourceName, task, sessionId, bridgeAgents });
    if (fingerprint !== lastFingerprint) {
      lastFingerprint = fingerprint;
      const payload: WorkStatusSnapshotWire = {
        state: workState,
        task,
        ...(sessionId ? { sessionId } : {}),
        sourceName,
        agents: bridgeAgents,
      };
      deps.state.writeSection('workStatus', payload);
    }

    // DSH 桥接系统通知：仅在新鲜且 15s 内按 createdAt:revision 去重写入 sections.notify。
    const dshNotification = dshBridge?.notification;
    const createdAt = Number(dshNotification?.createdAt);
    const revisionKey =
      dshNotification && (dshNotification.createdAt !== undefined || dshNotification.revision !== undefined)
        ? `${String(dshNotification.createdAt ?? '')}:${String(dshNotification.revision ?? '')}`
        : '';
    if (
      freshBridges.some(({ source }) => source === 'dsh') &&
      revisionKey.length > 0 &&
      revisionKey !== lastNotificationRevisions.get('dsh') &&
      Number.isFinite(createdAt) &&
      now >= createdAt &&
      now - createdAt <= STANDALONE_NOTIFICATION_TTL_MS &&
      typeof dshNotification?.title === 'string' &&
      typeof dshNotification?.body === 'string'
    ) {
      lastNotificationRevisions.set('dsh', revisionKey);
      const icon =
        typeof dshNotification.icon === 'string' && VALID_NOTIFY_ICONS.has(dshNotification.icon)
          ? dshNotification.icon
          : 'notify-done';
      deps.state.writeSection('notify', {
        type: 'standalone',
        source: 'dsh',
        sourceForeground: dshNotification.sourceForeground === true,
        title: dshNotification.title,
        body: dshNotification.body,
        icon,
      });
    }
  };

  return {
    refresh,
    start() {
      if (timer !== null) return;
      refresh();
      timer = setInterval(refresh, pollIntervalMs);
      timer.unref?.();
    },
    stop() {
      clearDebounceTimer();
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}
