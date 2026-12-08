/**
 * 工作状态联动：客户端快照解析与动画策略。
 * Host 的会话事件聚合由独立模块维护；档位词表归 `work-status-types.ts`，双方共享。
 * 气泡文案不在代码里：浏览器半侧直接读配置的 events.workStatusTexts。纯函数无副作用，不依赖 React / DOM。
 * @module dsh-pet/src/shared/work-status
 */
import { isTerminalWorkStatus, WORK_STATUS_STATES, type WorkStatusState } from './work-status-types.ts';
export { isTerminalWorkStatus, WORK_STATUS_STATES, type WorkStatusState } from './work-status-types.ts';
export {
  decideWorkStatusAnimationAction,
  WORK_ANIM_MIN_DWELL_MS,
  workStatusSlotIncludes,
  type WorkStatusAnimDecision,
  type WorkStatusAnimDecisionInput,
} from './work-status-animation.ts';

/** 当前档位是否需要为桌宠保留工作区避让（非空闲且非终态，含 waiting）。 */
export function isWorkingOverlapProtectedState(state: WorkStatusState | null | undefined): boolean {
  return Boolean(state && !isTerminalWorkStatus(state));
}

/** 单个活跃来源/会话的工作状态快照，供桌面多宠 1v1 分配器消费。 */
export interface WorkStatusAgentSnapshot {
  key: string;
  state: WorkStatusState;
  sourceName?: string;
  task?: string | null;
  sessionId?: string | null;
  revision: number;
  startedAt: number;
}

/** 档位 → workStatus 数组索引（与 events.workStatus 的顺序严格一致）。 */
export const WORK_STATUS_INDEX: Record<WorkStatusState, number> = {
  thinking: 0, // turn/start → 思考
  working: 1, // tool/call → 工作
  result: 2, // tool/result → 整理
  waiting: 3, // approval/asked → 等待
  success: 4, // turn/end completed → 完成
  error: 5, // turn/end error/max-tokens → 出错
};

/** 工作状态快照（= /state 里 sections.workStatus 的 data，与宿主半侧的同构）。
 *  没有 ts：「变了没有」由叶子的 counter 承担；text 不在此——气泡文案由客户端读配置，宿主不生成。 */
export interface WorkStatusSnapshot {
  state: WorkStatusState | null; // null = 空闲
  task: string | null; // 当前任务详情（todo/write 提供，可 null）
  /** 当前展示条目所属会话；空闲 / 外部槽 / 老版本宿主缺该字段时都不出现，气泡因此不可点。 */
  sessionId?: string | null;
  /** 独立模式桥接来源显示名（如 Codex / Claude Code / DeepSeek Harness / 外部应用）。 */
  sourceName?: string | null;
  /** 多来源 / 多会话并行工作快照，用于桌面端按 1v1 粘性策略分配给空闲桌宠。 */
  agents?: WorkStatusAgentSnapshot[];
}

/** 宿主写进 `sections.workStatus.data` 的序列化契约。 */
export interface WorkStatusSnapshotWire {
  state: WorkStatusState | null;
  task: string | null;
  sessionId?: string | null;
  sourceName?: string | null;
  agents: WorkStatusAgentSnapshot[];
}

/** 快照解析：档位不认识 → 归一成 null（空闲）；形状非法 → null；同时兼容带 `agents[]` 与传统单状态格式。 */
export function toWorkStatus(raw: unknown): WorkStatusSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { state?: unknown; task?: unknown; sessionId?: unknown; sourceName?: unknown; agents?: unknown };
  const state: WorkStatusState | null =
    r.state === null || (typeof r.state === 'string' && (WORK_STATUS_STATES as readonly string[]).includes(r.state))
      ? (r.state as WorkStatusState | null)
      : null;
  const sessionId =
    typeof r.sessionId === 'string' && r.sessionId !== '' && r.sessionId !== 'unknown' ? r.sessionId : null;
  const out: WorkStatusSnapshot = { state, task: typeof r.task === 'string' ? r.task : null, sessionId };
  if (typeof r.sourceName === 'string' && r.sourceName !== '') out.sourceName = r.sourceName;
  if (Array.isArray(r.agents)) {
    out.agents = r.agents.flatMap((rawAgent): WorkStatusAgentSnapshot[] => {
      if (!rawAgent || typeof rawAgent !== 'object') return [];
      const agent = rawAgent as Record<string, unknown>;
      if (
        typeof agent.key !== 'string' ||
        !agent.key ||
        typeof agent.state !== 'string' ||
        !(WORK_STATUS_STATES as readonly string[]).includes(agent.state) ||
        !Number.isSafeInteger(agent.revision) ||
        typeof agent.startedAt !== 'number' ||
        !Number.isFinite(agent.startedAt)
      ) {
        return [];
      }
      const item: WorkStatusAgentSnapshot = {
        key: agent.key,
        state: agent.state as WorkStatusState,
        task: typeof agent.task === 'string' ? agent.task : null,
        revision: agent.revision as number,
        startedAt: agent.startedAt,
      };
      if (typeof agent.sourceName === 'string' && agent.sourceName !== '') item.sourceName = agent.sourceName;
      if (typeof agent.sessionId === 'string' && agent.sessionId !== '' && agent.sessionId !== 'unknown') {
        item.sessionId = agent.sessionId;
      }
      return [item];
    });
  }
  return out;
}

/**
 * 格式化工作状态展示/播报文案：
 * 1. 若配置文案包含 `{{agent}}`，统一替换为 `snapshot.sourceName || 'Agent'`；
 * 2. `success` 档位：含 `{{agent}}` 时取替换结果；否则带 `sourceName` 时提示 `<sourceName> 的任务完成啦，真棒！`，缺省回落配置文案或任务详情；
 * 3. 其他档位：任务详情 `snapshot.task` 优先，否则回落配置文案。
 */
export function formatWorkStatusText(
  state: WorkStatusState,
  configuredText: string | undefined,
  snapshot?: Pick<WorkStatusSnapshot, 'sourceName' | 'task'> | null,
): string | null {
  const sourceName =
    snapshot && typeof snapshot.sourceName === 'string' && snapshot.sourceName ? snapshot.sourceName : '';
  const hasPlaceholder = Boolean(configuredText && configuredText.includes('{{agent}}'));
  const resolvedConfigured = hasPlaceholder
    ? configuredText!.split('{{agent}}').join(sourceName || 'Agent')
    : configuredText;
  if (state === 'success') {
    if (hasPlaceholder) return resolvedConfigured ?? null;
    if (sourceName) return `${sourceName} 的任务完成啦，真棒！`;
    return resolvedConfigured || snapshot?.task || null;
  }
  return snapshot?.task || resolvedConfigured || null;
}

/**
 * 网页端消费顶层工作状态的去重键（仅比较 `state`、`task`、`sessionId`）。
 * 忽略 `agents[]` 变动，使外部桥接（Antigravity / Codex / Claude Code）只更新桌面多宠分配时，
 * 网页桌宠不会收到多余 tick、重抽气泡文案或误触发语音播报。
 */
export function workStatusTopLevelKey(snap: Pick<WorkStatusSnapshot, 'state' | 'task' | 'sessionId'> | null): string {
  if (!snap) return '\u0000\u0000';
  return `${snap.state ?? ''}\u0000${snap.task ?? ''}\u0000${snap.sessionId ?? ''}`;
}
