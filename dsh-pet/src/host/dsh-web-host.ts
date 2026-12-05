/**
 * 注册当前 DSH Web 宿主的本机地址，供桌面宠物复用正在运行的 Web 服务。
 *
 * 共享记录只包含 PID、站点 origin 与更新时间，不写入鉴权令牌。
 * @module dsh-pet/src/host/dsh-web-host
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface WebServerLike {
  port?: number;
  getOrigin?: () => string;
}

interface DshWebHostContext {
  webServer?: WebServerLike;
  effect: (setup: () => (() => void) | void, label: string) => void;
}

/**
 * 在 DSH_HOME 下发布当前 Web 宿主地址，并在插件卸载或进程退出时撤销。
 *
 * Web 服务端口尚未就绪时短暂轮询；独立版与桌面版调用时不应注册。
 * @param ctx - 插件宿主上下文。
 * @param userRoot - dsh-pet 用户数据目录。
 */
export function registerDshWebHost(ctx: DshWebHostContext, userRoot: string): void {
  ctx.effect(() => {
    let disposed = false;
    let retryTimer: NodeJS.Timeout | undefined;
    const pid = process.pid;
    const registryDir = join(userRoot, 'dsh-web-hosts');
    const registryFile = join(registryDir, `${pid}.json`);
    const temporaryFile = `${registryFile}.${pid}.tmp`;

    const publish = (): void => {
      if (disposed) return;
      const server = ctx.webServer;
      if (!server || !(typeof server.port === 'number' && server.port > 0)) {
        retryTimer = setTimeout(publish, 500);
        retryTimer.unref?.();
        return;
      }

      try {
        const origin = new URL(server.getOrigin?.() || '').origin;
        if (!/^https?:\/\//.test(origin)) return;
        mkdirSync(registryDir, { recursive: true });
        writeFileSync(temporaryFile, JSON.stringify({ pid, url: origin, updatedAt: new Date().toISOString() }), {
          encoding: 'utf8',
          mode: 0o600,
        });
        renameSync(temporaryFile, registryFile);
      } catch {
        retryTimer = setTimeout(publish, 500);
        retryTimer.unref?.();
      }
    };

    const cleanup = (): void => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      process.removeListener('exit', cleanup);
      try {
        rmSync(registryFile, { force: true });
        rmSync(temporaryFile, { force: true });
      } catch {
        // 运行时登记清理失败不影响宿主退出。
      }
    };

    process.once('exit', cleanup);
    publish();
    return cleanup;
  }, 'dsh-pet: DSH Web host registration');
}
