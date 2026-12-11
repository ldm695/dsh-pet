/**
 * Helper 进程的拉起与停止：定位 Electron、注入环境、退避重试与熔断。
 *
 * 不算宠物列表（归 ./pets），不决定何时重启（归 ./sync 的调用方）。
 * 依赖显式传入（见输入类型），模块内只读少量进程级宿主环境事实。
 * @module dsh-pet/src/host/plugin/desktop/spawn
 */
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { ROUTE_SEGMENT } from '../../../shared/constants.ts';
import { PACKAGE_ROOT } from '../../paths.ts';
import type { DesktopHelperDeps } from './types.ts';
import type { DesktopPets } from './pets.ts';
import { toBridgeResponse } from './bridge-response.ts';
import { resolveDesktopSiteUrl } from './site-url.ts';
import { createHelperEnvironment } from './helper-environment.ts';
import { pendingHandoffForLoss, runtimeGoneAction } from './runtime-gone.ts';
import { ControlClient, type ControlSurface } from '../../helper/control-client.ts';
import {
  HelperProcess,
  ensureElectronDownload,
  hasGraphicalDisplay,
  resolveElectronPath,
} from '../../helper-process.ts';

/** DesktopSpawn的输入。 */
export type DesktopSpawnInput = Pick<
  DesktopHelperDeps,
  'ctx' | 'getHandlePetRoute' | 'log' | 'onConfigChanged' | 'reportDownload' | 'thumbUserRoot'
> &
  Pick<
    DesktopPets,
    | 'getHasDesktopPet'
    | 'desktopPetList'
    | 'getTrayOn'
    | 'getDisplayPriority'
    | 'getDesktopWindowMode'
    | 'getDesktopHardwareAcceleration'
  >;

/** 宿主是不是 DSH 桌面应用（Electron 宿主）。 */
const isDesktopHost = (): boolean =>
  Boolean(process.versions.electron) && !process.argv.slice(1).some((arg) => arg.toLowerCase() === 'web');

/** 菜单首项去向：desktop 唤起桌面应用，standalone 打开本机 AI 设置页，web 打开 DSH 站点。 */
export type OpenTarget = 'desktop' | 'standalone' | 'web';

/**
 * 由宿主形态与已鉴权地址判定菜单首项去向。
 *
 * 独立模式与 Web 宿主靠地址形状区分：独立模式的已鉴权地址固定落在本机设置页，Web 宿主指向站点根。
 * DSH Web CLI 可能也由 Electron 可执行文件承载，因此调用方还需用命令参数排除 Web 宿主。
 * @param siteUrl - 交给浏览器的已鉴权地址（独立模式含本机设置页路径）。
 * @param desktopHost - 宿主是否为 DSH 桌面应用。
 * @returns 注入给 Helper 的形态值。
 */
export function resolveOpenTarget(siteUrl: string, desktopHost: boolean): OpenTarget {
  if (desktopHost) return 'desktop';
  return siteUrl.includes('/standalone-ai/') ? 'standalone' : 'web';
}

/**
 * 创建 Helper 进程的拉起与停止句柄：进程内宿主直接跳过，其余按需下载 Electron 后 spawn 并退避重试。
 */
export function createDesktopSpawn(deps: DesktopSpawnInput) {
  const {
    ctx,
    getHandlePetRoute,
    log,
    onConfigChanged,
    reportDownload,
    thumbUserRoot,
    getHasDesktopPet,
    desktopPetList,
    getTrayOn,
    getDisplayPriority,
    getDesktopWindowMode,
    getDesktopHardwareAcceleration,
  } = deps;

  let desktopModeEverActive = false;

  let helper: HelperProcess | undefined;

  let startRetryTimer: NodeJS.Timeout | undefined;

  let electronEnsure: Promise<void> | undefined;

  let disposed = false;

  let displayWarned = false;

  let noDesktopSkipped = false;

  let portWaitAttempts = 0;
  let controlClient: ControlClient | undefined;
  let resolvedElectronPath: string | undefined;
  let standaloneFallback = false;
  let existingRuntimeBackoffUntil = 0;
  /** 丢失运行实例时旧活动端的 surface；随下一次 Helper 启动注入，由 runtime 负责落盘与通知。 */
  let pendingHandoffFrom: ControlSurface | null = null;

  const inProcessHost = process.env.DSH_PET_IN_PROCESS === '1';
  const desktopHelperDisabled = process.env.DSH_PET_DISABLE_DESKTOP_HELPER === '1';
  const packageMetadata = (() => {
    try {
      return JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')) as {
        icon?: unknown;
      };
    } catch {
      return {};
    }
  })();
  const packageIcon =
    process.env.DSH_PET_APP_ICON ||
    (typeof packageMetadata.icon === 'string' ? join(PACKAGE_ROOT, packageMetadata.icon) : '');
  const startExternalRuntime = (standalone = false): void => {
    if (helper || electronEnsure || disposed || desktopHelperDisabled) return;
    if (!standalone && Date.now() < existingRuntimeBackoffUntil) return;
    if (standalone) standaloneFallback = true;
    const found = resolvedElectronPath || resolveElectronPath();
    if (found) {
      resolvedElectronPath = found;
      launchHelper(found);
      return;
    }
    electronEnsure = ensureElectronDownload({
      onLog: ({ text, level, done }) =>
        reportDownload(text, level === 'warn' ? 'error' : done ? 'success' : 'working', done),
      logger: log,
    })
      .then((electronPath) => {
        if (!electronPath || disposed || helper) return;
        resolvedElectronPath = electronPath;
        launchHelper(electronPath);
      })
      .finally(() => {
        electronEnsure = undefined;
      });
  };

  const surface: ControlSurface = inProcessHost ? 'standalone' : isDesktopHost() ? 'desktop' : 'web';
  const displayName = process.env.DSH_PET_DISPLAY_NAME || (surface === 'standalone' ? 'DSH Pet' : `DSH ${surface}`);

  const ensureControlClient = (siteUrl: string): void => {
    if (controlClient || disposed) return;
    controlClient = new ControlClient({
      surface,
      displayName,
      openTarget: surface,
      appMode: surface === 'standalone',
      settingsUrl: siteUrl,
      trayIconPath: packageIcon,
      bridgeHandler: async (req) => {
        const result = await getHandlePetRoute()(
          req.url ?? '/',
          req.method ?? 'GET',
          req.body,
          undefined,
          () => controlClient?.allowsWrites() ?? true,
        );
        return toBridgeResponse(req.id, result);
      },
      onCommand: async (name) => {
        if (name === 'quit' && surface === 'standalone') {
          createRequire(import.meta.url)('electron').app.quit();
          return { ok: true };
        }
        return { ok: false, reason: 'unsupported-command' };
      },
      onAuthorityChange: (authority) => {
        // Helper 已发布当前活动端：本次启动携带的 pending 已完成使命，避免下次重启重复补发。
        if (authority?.surface) pendingHandoffFrom = null;
      },
      onRuntimeGone: ({ reason, authority }) => {
        const pending = pendingHandoffForLoss(surface, reason, authority);
        if (pending) pendingHandoffFrom = pending.from;
        // lost 表示已登记连接断开：立即尝试接管（Web/Desktop 拉起普通 Helper，Standalone 用外置 fallback）；
        // unavailable 表示从未连上，Web/Desktop 仍按原路径拉起，Standalone 自身就是实例，不重复拉起。
        if (reason === 'lost') existingRuntimeBackoffUntil = 0;
        const action = runtimeGoneAction(surface, reason);
        if (action === 'start') startExternalRuntime();
        else if (action === 'start-standalone') startExternalRuntime(true);
      },
      ...(onConfigChanged ? { onConfigChanged } : {}),
      logger: { warn: (message) => log.warn(message) },
    });
    controlClient.start();
  };

  const launchHelper = (electronPath: string | undefined): void => {
    if ((inProcessHost && !standaloneFallback) || desktopHelperDisabled) return; // 内嵌应用正常运行；运行实例退出后可拉起子 Helper 接管
    if (helper || disposed) return;
    // 无桌面宠物时：只有「桌面模式曾启用过且托盘还开着」才值得为托盘常驻，否则不启动
    if (!getHasDesktopPet() && !(desktopModeEverActive && getTrayOn())) return;
    const port = typeof ctx.webServer?.port === 'number' ? ctx.webServer.port : 0;
    if (!port || port <= 0) {
      // webServer 可能尚未完成监听（OS 分配端口时 port 短暂为 0）：延迟重试。
      // 诊断日志（issue #168）：这条重试以前完全静默——端口长期不就绪时，桌面宠物
      // 「连尝试都没有」且没有任何线索。这里只加可见性，重试节奏与次数保持原样。
      portWaitAttempts += 1;
      if (portWaitAttempts === 1) {
        log.info(`[dsh-pet] webServer 端口尚未就绪（port=${String(port)}），每 500ms 重试拉起桌面 Helper`);
      } else if (portWaitAttempts % 20 === 0) {
        log.warn(
          `[dsh-pet] 已等待 webServer 端口 ${(portWaitAttempts * 500) / 1000}s 仍未就绪` +
            `（port=${String(port)}），桌面 Helper 尚未拉起`,
        );
      }
      if (!startRetryTimer) {
        startRetryTimer = setTimeout(() => {
          startRetryTimer = undefined;
          launchHelper(electronPath);
        }, 500);
        startRetryTimer.unref?.();
      }
      return;
    }
    portWaitAttempts = 0;
    // 用宿主自报的监听地址，不写死 loopback：DSH 拒绝通配地址，host 永远是某块具体网卡——只绑 LAN IP
    // 时 127.0.0.1 并不监听，写死会让「打开工作台」打开一个连不上的页面。getOrigin() 在绑定地址
    // 无法表达成 URL（带 zone 的 IPv6）时抛，此时退回 loopback：菜单打不开，但不拖垮 Helper 拉起。
    let origin = `http://127.0.0.1:${port}`;
    try {
      origin = ctx.webServer.getOrigin();
    } catch {
      /* 见上：保留 loopback 兜底 */
    }
    // 「打开工作台」交出去的是裸 origin：DSH 只在 `GET /` 接受本进程的启动令牌，换发绑定该 authority
    // 的签名 Cookie，其余请求一律 401，故传 origin 而不是另拼地址。令牌等价登录态：只经子进程环境变量
    // 递到 helper 内存，不落盘、不进日志。
    const siteUrl = resolveDesktopSiteUrl(ctx, origin);
    ensureControlClient(siteUrl);
    // 桌面渲染端也从同一份 handlePetRoute 拿成品配置（每只宠物一个局部小窗口；经管道，不走 HTTP——
    // DSH Desktop 2.0.3+ 会拦插件自拉进程的裸 HTTP 请求，浏览器访问闸门只放行带令牌的请求）
    const configUrl = `${origin}${ROUTE_SEGMENT}/config`;
    const helperEnv = createHelperEnvironment({
      configUrl,
      siteUrl,
      openTarget: surface === 'standalone' ? 'standalone' : resolveOpenTarget(siteUrl, isDesktopHost()),
      displayName,
      appIcon: packageIcon,
      pendingHandoffFrom,
      standaloneFallback,
      pets: desktopPetList(),
      displayPriority: getDisplayPriority(),
      stageMode: process.env.DSH_PET_STAGE_MODE || getDesktopWindowMode(),
      hardwareAcceleration:
        process.env.DSH_PET_SW_RENDER === '1'
          ? '0'
          : process.env.DSH_PET_HW_ACCEL !== undefined
            ? process.env.DSH_PET_HW_ACCEL
            : getDesktopHardwareAcceleration()
              ? '1'
              : '0',
    });
    helper = new HelperProcess(
      {
        electronPath,
        onExistingRuntime: () => {
          helper = undefined;
          existingRuntimeBackoffUntil = Date.now() + 3000;
        },
        env: helperEnv,
        // bridge 协议处理器 = HTTP 路由同一份 handlePetRoute（业务逻辑唯一，两端天然一致）；
        // 形状转换在 ./bridge-response，本模块只管把请求转进去。
        bridgeHandler: async (req) => {
          const result = await getHandlePetRoute()(
            req.url ?? '/',
            req.method ?? 'GET',
            req.body,
            undefined,
            () => controlClient?.allowsWrites() ?? true,
          );
          return toBridgeResponse(req.id, result);
        },
      },
      log,
    );
    try {
      helper.start();
      desktopModeEverActive = true; // 此后即使桌面宠物清零也保留 Helper：托盘常驻，可随时切回来
      log.info(`dsh-pet desktop helper started (config: ${configUrl})`);
    } catch (e) {
      log.warn(`dsh-pet desktop helper start failed: ${e instanceof Error ? e.message : String(e)}`);
      helper = undefined;
    }
  };

  const startHelper = (): void => {
    if (disposed) return;
    if (inProcessHost) {
      const port = typeof ctx.webServer?.port === 'number' ? ctx.webServer.port : 0;
      if (port > 0 || process.env.DSH_PET_SITE_URL) {
        let origin = `http://127.0.0.1:${port}`;
        try {
          origin = ctx.webServer.getOrigin();
        } catch {
          // 独立模式未提供可解析的监听地址时沿用 loopback。
        }
        ensureControlClient(process.env.DSH_PET_SITE_URL || resolveDesktopSiteUrl(ctx, origin));
      }
      return;
    }
    if (desktopHelperDisabled) return; // 嵌套 Web 不登记桌面控制权，也不启动 Helper
    if (helper || electronEnsure || disposed) return;
    if (!getHasDesktopPet() && !(desktopModeEverActive && getTrayOn())) {
      // 诊断日志（issue #168）：这条短路不打日志，就是「桌面模式凭空消失：无进程、无目录、无提示」
      // 的直接成因。用 info 而非 warn——纯网页用户这是正常状态；只打一次避免刷屏。
      // 托盘关掉后这里也会命中：没人需要那个图标，空常驻没有意义。
      if (!noDesktopSkipped) {
        noDesktopSkipped = true;
        log.info(
          `[dsh-pet] 无桌面宠物（display 均为 web/none）且无需保留托盘（tray=${getTrayOn()}），已跳过桌面 Helper 启动`,
        );
      }
      return;
    }
    // 无图形显示环境（Linux 服务器 / 容器）：直接放弃，不探测、不下载、不拉起。
    // 否则 Electron 会「拉起即崩」，被守护循环反复重启并刷满 core dump。
    if (!hasGraphicalDisplay()) {
      if (!displayWarned) {
        displayWarned = true;
        log.warn(
          '[dsh-pet] 未检测到图形显示环境（DISPLAY/WAYLAND_DISPLAY 均为空），已跳过桌面宠物。' +
            '浏览器内宠物不受影响；如需在服务器上启用桌面模式，请配置 Xvfb 后设置 DSH_PET_DESKTOP_FORCE=1。',
        );
      }
      return;
    }
    const port = typeof ctx.webServer?.port === 'number' ? ctx.webServer.port : 0;
    let origin = `http://127.0.0.1:${port}`;
    try {
      origin = ctx.webServer.getOrigin();
    } catch {
      // 独立模式未提供可解析的监听地址时沿用 loopback。
    }
    const siteUrl = resolveDesktopSiteUrl(ctx, origin);
    ensureControlClient(siteUrl);
    void controlClient?.connect().then((connected) => {
      if (connected || controlClient?.isRuntimeBlocked() || disposed || helper || electronEnsure) return;
      startExternalRuntime();
    });
  };

  const stopHelper = (reason = 'settings-change'): void => {
    if (startRetryTimer) {
      clearTimeout(startRetryTimer);
      startRetryTimer = undefined;
    }
    helper?.stop(reason);
    helper = undefined;
  };

  const stopHelperAndWait = async (reason: string): Promise<void> => {
    if (startRetryTimer) {
      clearTimeout(startRetryTimer);
      startRetryTimer = undefined;
    }
    const old = helper;
    helper = undefined;
    await old?.stopAndWait(reason);
  };

  const animSubdirFor = (ext: string): string => (ext === '.mov' ? 'mov' : 'webm');

  const assetRootFor = (ext: string): string => join(PACKAGE_ROOT, 'assets', animSubdirFor(ext));

  const userRootFor = (ext: string): string => join(thumbUserRoot, animSubdirFor(ext));

  const markDisposed = (): void => {
    disposed = true;
    controlClient?.stop();
    controlClient = undefined;
  };

  const requestGroupingCommand = async (
    name: string,
    payload?: unknown,
  ): Promise<{
    ok: boolean;
    reason?: string;
    point?: { x: number; y: number };
    normalized?: { x: number; y: number };
  }> => {
    if (!controlClient?.isRuntimeConnected()) return { ok: false, reason: 'runtime-unavailable' };
    const response = await controlClient.requestRuntimeCommand(name, payload);
    return response && typeof response === 'object' && 'ok' in response
      ? (response as {
          ok: boolean;
          reason?: string;
          point?: { x: number; y: number };
          normalized?: { x: number; y: number };
        })
      : { ok: true };
  };

  return {
    startHelper,
    stopHelper,
    stopHelperAndWait,
    markDisposed,
    assetRootFor,
    userRootFor,
    isActiveController: () => controlClient?.allowsWrites() ?? true,
    forwardConfigRequest: (method: string, url: string, body?: string) =>
      controlClient?.forwardConfigRequest(method, url, body) ?? Promise.resolve(null),
    requestRuntimeReconcile: async (): Promise<boolean> => {
      if (!controlClient?.isRuntimeConnected()) return false;
      const response = await controlClient.requestRuntimeCommand('rebuild-config');
      if (response && typeof response === 'object' && 'ok' in response && response.ok === false) {
        throw new Error('桌宠运行实例拒绝应用配置变更');
      }
      return true;
    },
    requestGroupingCenterMarker: async (payload: { center: { x: number; y: number }; topology: string | null }) => {
      return requestGroupingCommand('show-grouping-center', payload);
    },
    requestGroupingCenterRefresh: async (payload: {
      intervalSec: number;
      confineToScreen: boolean;
      groupingEnabled?: boolean;
    }) => {
      return requestGroupingCommand('refresh-grouping-center', payload);
    },
    requestGroupingGather: async (options: { oneShot?: boolean } | undefined) => {
      return requestGroupingCommand('gather-grouping-pets', options);
    },
  };
}

/** DesktopSpawn的产出。 */
export type DesktopSpawn = ReturnType<typeof createDesktopSpawn>;
