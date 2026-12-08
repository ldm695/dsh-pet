/**
 * 将外部工作状态桥接快照中的 Agent 项校验并转换为 Host 候选。
 * @module dsh-pet/src/host/standalone-work-status/bridge-candidates
 */
import { HOST_WORK_STATUS_STATES, type HostWorkStatusState } from '../work-status.ts';
import { sourceDisplayName, type StandaloneBridgeFile } from './bridge-files.ts';

const VALID_STATES = new Set<string>(HOST_WORK_STATUS_STATES);

export type StandaloneBridgeCandidate = {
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

/** Describe why a present bridge snapshot does not satisfy the multi-agent wire contract. */
export function bridgeContractIssue(bridge: StandaloneBridgeFile): string | null {
  if (bridge.version !== 2) return `version=${String(bridge.version ?? 'missing')}`;
  if (!Array.isArray(bridge.agents)) return 'agents array is missing';
  return null;
}

/**
 * 只接受符合桥接契约的 Agent 项；不在此处处理来源新鲜度或状态折叠。
 * @param source - 桥接来源标识。
 * @param bridge - 已通过 version/agents 契约检查的桥接文件。
 * @param now - 无有效事件时间时采用的当前时间。
 * @returns 可参与后续来源分配的候选项。
 */
export function candidatesFromBridge(
  source: string,
  bridge: StandaloneBridgeFile,
  now: number,
): StandaloneBridgeCandidate[] {
  const agents = bridge.agents as unknown[];
  return agents.flatMap((rawAgent): StandaloneBridgeCandidate[] => {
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
        eventAt: Number(agent.eventAt ?? bridge.eventAt ?? bridge.updatedAt) || now,
      },
    ];
  });
}
