/** 工作状态协议的公共档位词表；Host 与消费端共用同一顺序和联合类型。 */
/** 工作状态档位，数组顺序对应动画配置的索引。 */
export const WORK_STATUS_STATES = ['thinking', 'working', 'result', 'waiting', 'success', 'error'] as const;
export type WorkStatusState = (typeof WORK_STATUS_STATES)[number];

/** 是否为工作状态终态（播完即止，不参与进行中常驻或避让保护）。 */
export function isTerminalWorkStatus(state: WorkStatusState | null | undefined): boolean {
  return state === 'success' || state === 'error';
}
