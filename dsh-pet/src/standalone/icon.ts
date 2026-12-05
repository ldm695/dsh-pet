/**
 * 设置页侧栏与标签图标：应用模式优先使用当前发行版图标；其它宿主回退到插件 `assets/logo.png`。
 *
 * 两个本机服务（独立模式监听器与应用模式路由）共用本模块；读取结果按进程缓存，
 * 文件缺失时回 undefined，由调用方回 404。
 * @module dsh-pet/src/standalone/icon
 */
import { readFileSync } from 'node:fs';
import { packageIconFiles } from '../host/paths.ts';

let cached: Buffer | undefined;

/**
 * 读取标签图标字节。
 *
 * @returns PNG 字节；文件不存在或不可读时为 undefined。
 */
export function readSettingsIcon(): Buffer | undefined {
  if (cached) return cached;
  const files = [process.env.DSH_PET_APP_ICON, ...packageIconFiles()].filter(
    (file): file is string => typeof file === 'string' && file !== '',
  );
  for (const file of files) {
    try {
      cached = readFileSync(file);
      return cached;
    } catch {
      /* 尝试下一候选。 */
    }
  }
  return undefined;
}
