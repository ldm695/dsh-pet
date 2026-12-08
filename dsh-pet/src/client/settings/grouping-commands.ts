import { ROUTE_PATH } from '../../shared/constants.ts';

/** 虚拟中心坐标。 */
export interface GroupingCenterPoint {
  x: number;
  y: number;
}

/** 聚集中心操作结果。 */
export interface GroupingCenterResult {
  ok: boolean;
  reason?: string;
  point?: GroupingCenterPoint;
  normalized?: GroupingCenterPoint;
}

/** 可选的桌面 Helper 桥接能力。 */
export interface GroupingBridge {
  refresh(
    intervalSec: number,
    theme?: 'system' | 'light' | 'dark',
    confineToScreen?: boolean,
    groupingEnabled?: boolean,
  ): Promise<GroupingCenterResult>;
  pick(
    intervalSec: number,
    theme?: 'system' | 'light' | 'dark',
    confineToScreen?: boolean,
    groupingEnabled?: boolean,
  ): Promise<GroupingCenterResult>;
  showCenter(fixedCenterEnabled: boolean, fixedCenter: GroupingCenterPoint): Promise<GroupingCenterResult>;
  gather?(options?: { oneShot?: boolean }): Promise<GroupingCenterResult>;
}

/** 设置卡片执行的虚拟中心操作。 */
export type GroupingAction =
  | {
      kind: 'show';
      bridge?: GroupingBridge;
      fixedCenterEnabled: boolean;
      fixedCenter: GroupingCenterPoint;
    }
  | {
      kind: 'refresh';
      bridge?: GroupingBridge;
      intervalSec: number;
      theme: 'system' | 'light' | 'dark';
      confineToScreen: boolean;
      groupingEnabled: boolean;
    }
  | {
      kind: 'pick';
      bridge: GroupingBridge;
      intervalSec: number;
      theme: 'system' | 'light' | 'dark';
      confineToScreen: boolean;
      groupingEnabled: boolean;
    }
  | { kind: 'gather'; bridge?: GroupingBridge };

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(ROUTE_PATH + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return (await response.json()) as T;
}

/** 持久化手动选取的固定聚集中心；配置写入失败时抛错供卡片反馈。 */
export async function saveFixedGroupingCenter(point: GroupingCenterPoint): Promise<void> {
  const response = await fetch(ROUTE_PATH + '/config?field=groupingFixedCenter&deferRestart=1', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ groupingFixedCenter: point }),
  });
  const payload = (await response.json().catch(() => null)) as { ok?: unknown } | null;
  if (!response.ok || payload?.ok === false) throw new Error('fixed grouping center save failed');
}

/** 通过桌面桥接或对应 Host 路由执行聚集操作。 */
export function requestGroupingAction(action: GroupingAction): Promise<GroupingCenterResult> {
  switch (action.kind) {
    case 'show':
      return action.bridge
        ? action.bridge.showCenter(action.fixedCenterEnabled, action.fixedCenter)
        : post('/grouping-center/show', {
            fixedCenterEnabled: action.fixedCenterEnabled,
            fixedCenter: action.fixedCenter,
          });
    case 'refresh':
      return action.bridge
        ? action.bridge.refresh(action.intervalSec, action.theme, action.confineToScreen, action.groupingEnabled)
        : post('/grouping-center/refresh', {
            intervalSec: action.intervalSec,
            confineToScreen: action.confineToScreen,
            groupingEnabled: action.groupingEnabled,
          });
    case 'pick':
      return action.bridge.pick(action.intervalSec, action.theme, action.confineToScreen, action.groupingEnabled);
    case 'gather':
      return action.bridge?.gather
        ? action.bridge.gather({ oneShot: true })
        : post('/grouping-center/gather', { oneShot: true });
  }
}
