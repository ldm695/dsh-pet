/**
 * 按会话追踪尚未完成的工具调用，并映射当前任务文案。
 * @module dsh-pet/src/host/plugin/session-tool-ledger
 */

/** 在途调用的键：宿主 `callId`，或缺少标识时生成的临时 `Symbol`。 */
export type ToolCallKey = string | symbol;

/** 每会话在途工具详情：会话标识 →（调用键 → 当前任务文案）。 */
export type ToolCallLedger = Map<string, Map<ToolCallKey, string>>;

/** 工具事件归一化后的记账输入。 */
export interface TrackToolInput {
  /** 事件类型，只有 `tool/call` 与 `tool/result` 会进记账表。 */
  type: string;
  /** 调用标识；缺失时由记账层用临时 Symbol 占位。 */
  callId: ToolCallKey | undefined;
  /** 调用详情；`null` 表示这次调用没有可展示的描述。 */
  detail: string | null;
  /** 该会话最近一条 todo 文案，表清空后回落到它。 */
  lastTodo: string | null;
}

/** 记账之后的任务文案与工作状态。 */
export interface TrackToolOutcome {
  /** `undefined` = 不改文案，`null` = 清空并回落到档位文案。 */
  task?: string | null;
  /** 是否还有带描述的操作在跑。 */
  keepWorking: boolean;
}

/**
 * 从 DSH 工具事件读取调用标识。
 * @param event - 原始 DSH session event。
 * @returns 非空字符串标识；缺失或类型不符时返回 `undefined`。
 */
export function toolCallIdOf(event: unknown): ToolCallKey | undefined {
  const data = (
    event as {
      data?: { callId?: unknown; message?: { source?: { callId?: unknown } } } | null;
    }
  )?.data;
  const raw = data?.message?.source?.callId ?? data?.callId;
  return typeof raw === 'string' && raw !== '' ? raw : undefined;
}

/**
 * 更新一个会话的在途调用表，并决定气泡当前应显示的任务。
 * @param ledger - 每会话在途调用表；本函数原地修改。
 * @param sessionId - 会话标识。
 * @param input - 事件类型、调用标识、详情与回落文案。
 * @returns 没有详情且不是结果事件时返回 `undefined`，表示不改气泡文案。
 */
export function trackToolEvent(
  ledger: ToolCallLedger,
  sessionId: string,
  input: TrackToolInput,
): TrackToolOutcome | undefined {
  if (input.detail !== null) {
    let pending = ledger.get(sessionId);
    if (!pending) ledger.set(sessionId, (pending = new Map()));
    pending.set(input.callId ?? Symbol(), input.detail);
    return { task: input.detail, keepWorking: true };
  }
  if (input.type !== 'tool/result') return undefined;

  const pending = ledger.get(sessionId);
  // 缺标识的结果只释放匿名条目，不猜测并删除某个具名调用。
  const key = input.callId ?? [...(pending?.keys() ?? [])].find((id) => typeof id === 'symbol');
  if (key !== undefined) pending?.delete(key);
  const remaining = [...(pending?.values() ?? [])];
  if (pending?.size === 0) ledger.delete(sessionId);
  const active = remaining.pop();
  if (active !== undefined) return { task: active, keepWorking: true };
  return { task: input.lastTodo, keepWorking: false };
}
