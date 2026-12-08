/**
 * 配置读取与合并阶段的去重告警适配。
 * @module dsh-pet/src/host/config/warnings
 */
import { defaultLog } from '../log-file.ts';

/** 创建按 key 在本进程内只记录一次的告警函数。 */
export function createWarnOnce(log: (message: string) => void): (key: string, message: string) => void {
  const warnedKeys = new Set<string>();
  return (key, message) => {
    if (warnedKeys.has(key)) return;
    warnedKeys.add(key);
    log(message);
  };
}

/** 配置警告共享进程级去重集合，避免每次读取同一坏配置都刷日志。 */
export const warnOnce = createWarnOnce((message) => defaultLog('warn', 'dsh-pet: ' + message));
