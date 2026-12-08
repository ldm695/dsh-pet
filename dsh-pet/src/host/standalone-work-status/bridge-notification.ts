/**
 * 校验并归一化 DSH 工作状态桥接文件中的临时通知。
 * @module dsh-pet/src/host/standalone-work-status/bridge-notification
 */
import type { StandaloneBridgeFile } from './bridge-files.ts';

const VALID_NOTIFY_ICONS = new Set<string>([
  'notify-done',
  'notify-error',
  'notify-truncated',
  'notify-approval',
  'notify-question',
]);

export interface StandaloneBridgeNotification {
  type: 'standalone';
  source: 'dsh';
  sourceForeground: boolean;
  title: string;
  body: string;
  icon: string;
}

export interface ResolvedStandaloneBridgeNotification {
  revisionKey: string;
  payload: StandaloneBridgeNotification;
}

/**
 * 只接受当前新鲜、未处理且未过期的桥接通知，并统一缺省图标和前台标志。
 * @param notification - DSH 桥接快照的通知字段。
 * @param now - 当前时间戳。
 * @param isFresh - 所属 DSH 桥接快照是否新鲜。
 * @param lastRevision - 已写入状态的通知版本键。
 * @param ttlMs - 通知可接受的最大年龄。
 * @returns 可写入状态的通知及其去重键；无效或重复时返回 null。
 */
export function resolveStandaloneBridgeNotification(
  notification: StandaloneBridgeFile['notification'],
  now: number,
  isFresh: boolean,
  lastRevision: string | undefined,
  ttlMs: number,
): ResolvedStandaloneBridgeNotification | null {
  if (!notification) return null;
  const createdAt = Number(notification.createdAt);
  const revisionKey =
    notification.createdAt !== undefined || notification.revision !== undefined
      ? `${String(notification.createdAt ?? '')}:${String(notification.revision ?? '')}`
      : '';
  if (
    !isFresh ||
    revisionKey.length === 0 ||
    revisionKey === lastRevision ||
    !Number.isFinite(createdAt) ||
    now < createdAt ||
    now - createdAt > ttlMs ||
    typeof notification.title !== 'string' ||
    typeof notification.body !== 'string'
  ) {
    return null;
  }
  return {
    revisionKey,
    payload: {
      type: 'standalone',
      source: 'dsh',
      sourceForeground: notification.sourceForeground === true,
      title: notification.title,
      body: notification.body,
      icon:
        typeof notification.icon === 'string' && VALID_NOTIFY_ICONS.has(notification.icon)
          ? notification.icon
          : 'notify-done',
    },
  };
}
