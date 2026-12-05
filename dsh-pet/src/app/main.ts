/**
 * dsh-pet 独立应用主进程：同一个 Electron 进程里装本机 HTTP 服务、插件宿主半侧与桌面 Helper。
 * 只做启动装配与日志落盘：不实现路由（见 router.ts），不实现窗口/托盘/物理（复用桌面 Helper）。
 * 依赖宿主半侧的 apply()、standalone 的配置与安全模块，以及 runtime/electron-helper/main.js。
 * 始终成立：端口先于 Helper 就位（它在 ready 前就要用配置地址），令牌只经请求头与环境变量传递。
 * @module dsh-pet/src/app/main
 */

import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { flattenPetList, readAllConfig } from '../host/config.ts';
import { DESKTOP_WINDOW_MODES, PET_DISPLAY_PRIORITIES } from '../shared/config.ts';
import { dshHomeDir } from '../host/helper-process.ts';
import { apply } from '../host/index.ts';
import { migrateLegacyForkUserData } from '../host/legacy-fork-migration.ts';
import { createFileLogger, setDefaultLogger } from '../host/log-file.ts';
import { createStandaloneAi } from '../standalone/ai-provider.ts';
import { safeStorageApiKeyCodec, type SafeStorageApi } from '../standalone/api-key-store.ts';
import { packageVersion } from '../standalone/check.ts';
import { createStandaloneContext, type RegisteredRoute } from '../standalone/context.ts';
import { configPathsFor } from '../standalone/options.ts';
import { createRequestSecurity } from '../standalone/request-security.ts';

import { installDesktopAuth, type DesktopSession } from './desktop-auth.ts';
import { startRouter } from './router.ts';
import { ROUTE_SEGMENT } from '../shared/constants.ts';

/**
 * `electron` 由 Electron 运行时提供，不是本包依赖；只声明实际用到的成员。
 * 静态 `import 'electron'` 会让 `tsc --noEmit` 找不到类型而整仓变红。
 */
interface WebContentsLike {
  on(
    event: 'console-message',
    listener: (event: unknown, level: number, message: string, line: number, sourceId: string) => void,
  ): void;
}
interface ElectronApp {
  getPath(name: 'appData'): string;
  setName(name: string): void;
  setPath(name: 'userData', path: string): void;
  whenReady(): Promise<void>;
  requestSingleInstanceLock(): boolean;
  exit(code?: number): void;
  on(event: 'web-contents-created', listener: (event: unknown, contents: WebContentsLike) => void): void;
  on(
    event: 'render-process-gone',
    listener: (event: unknown, contents: unknown, details: Record<string, unknown>) => void,
  ): void;
  on(event: 'child-process-gone', listener: (event: unknown, details: Record<string, unknown>) => void): void;
  on(event: 'second-instance', listener: () => void): void;
  on(event: 'before-quit', listener: () => void): void;
  on(event: 'will-quit', listener: () => void): void;
}
const { app, session, safeStorage, screen } = createRequire(import.meta.url)('electron') as {
  app: ElectronApp;
  session: { defaultSession: DesktopSession };
  safeStorage: SafeStorageApi;
  screen: unknown;
};

/** 包根目录：与 helper-process.ts 的 packageRoot 同一口径（模块所在目录的上一级） */
const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(here, '..');
const helperMain = join(packageRoot, 'runtime', 'electron-helper', 'main.js');

const log = (message: string): void => console.log(`[dsh-pet-app] ${message}`);

/**
 * 打包应用复用自身 exe 拉起独立托盘宿主：必须在单实例锁和正常 boot 之前分流。
 * 开发态 Electron 直接执行 tray-host.js，不会进入这个分支。
 */
const trayHostEntry =
  process.argv.includes('--dsh-pet-tray-host') &&
  process.argv.slice(1).find((arg) => /(?:^|[\\/])tray-host\.js$/i.test(arg));
if (trayHostEntry) {
  createRequire(import.meta.url)(trayHostEntry);
} else {
  bootstrapDpi();
  /** 单实例：第二次双击直接退出（共用 userData 的 Chromium profile 会互踢） */
  const locked = app.requestSingleInstanceLock();
  if (!locked) {
    app.exit(0);
  } else {
    await boot();
  }
}

/** 在应用异步启动前读取 DPI 并设置 Chromium 坐标系，避免打包入口错过命令行开关时机。 */
function bootstrapDpi(): void {
  process.env.DSH_PET_APP_MODE = '1';
  app.setName('dsh-pet-electron-helper');
  app.setPath('userData', join(app.getPath('appData'), 'dsh-pet'));
  const { createDpi } = createRequire(import.meta.url)(
    join(packageRoot, 'runtime', 'electron-helper', 'main', 'dpi.js'),
  ) as { createDpi: (deps: Record<string, unknown>) => unknown };
  createDpi({
    app,
    screen,
    mainPath: helperMain,
    linuxPointer: null,
    dpiProbe: false,
    dpiMark: 'dsh-pet-primary-scale:',
    forceDsf: process.env.DSH_PET_FORCE_DSF,
  });
}

/**
 * 启动应用。
 *
 * 外层必须 `await`：端口要在 `require(helperMain)` 之前确定（Helper 在 ready 回调里就要用配置地址），
 * 而 Helper 又必须在 ready 之前被 require（内部有 `app.commandLine.appendSwitch`，ready 后再加不生效）。
 */
async function boot(): Promise<void> {
  process.env.DSH_PET_DISPLAY_NAME = 'DSH Pet';
  process.env.DSH_PET_APP_USER_MODEL_ID = 'cloud.pc2005.dsh-pet.ldm';
  process.env.DSH_PET_APP_ICON = join(packageRoot, 'build', 'editions', 'public', 'icon.png');
  process.env.DSH_PET_DEFAULT_AVATAR = '';
  process.env.DSH_PET_CONTENT_ICON = join(packageRoot, 'assets', 'logo.png');

  // 独立应用没有控制台：插件日志、standalone 日志与同进程 Helper/渲染端的 console 全部落盘。
  // 原始 console 方法要先快照——包装后的 console 会转给文件 logger，logger 的 base 必须指向原始方法，
  // 否则 logger → console → logger 无限递归。
  const logFile = join(dshHomeDir(), 'dsh-pet', 'logs.txt');
  const rawConsole = {
    log: console.log.bind(console),
    info: console.info.bind(console),
    warn: console.warn.bind(console),
    error: console.error.bind(console),
    debug: console.debug.bind(console),
  };
  const logger = createFileLogger({
    file: logFile,
    base: rawConsole,
    debugEnabled: process.env.DSH_PET_LOG_DEBUG === '1',
  });
  const toLine = (args: unknown[]): string => args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ');
  for (const level of ['info', 'warn', 'error', 'debug'] as const) {
    console[level] = (...args: unknown[]): void => {
      rawConsole[level](...args);
      logger[level](toLine(args));
    };
  }
  console.log = (...args: unknown[]): void => {
    rawConsole.log(...args);
    logger.info(toLine(args));
  };
  // 纯模块（config/chat/whisper）没有 ctx.logger，靠默认出口落盘
  setDefaultLogger(logger);
  // 捕获未处理异常与 Chromium 子进程异常退出，确保无控制台的打包应用也能留存崩溃现场。
  process.on('uncaughtException', (error: unknown) => {
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
    logger.error(`[dsh-pet-app] uncaughtException: ${detail}`);
    logger.dispose();
    app.exit(1);
  });
  process.on('unhandledRejection', (reason: unknown) => {
    const detail = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
    logger.error(`[dsh-pet-app] unhandledRejection: ${detail}`);
  });
  app.on('render-process-gone', (_event, _contents, details) => {
    logger.error(`[dsh-pet-app] render-process-gone: ${JSON.stringify(details)}`);
  });
  app.on('child-process-gone', (_event, details) => {
    logger.error(`[dsh-pet-app] child-process-gone: ${JSON.stringify(details)}`);
  });

  try {
    migrateLegacyForkUserData({
      home: dshHomeDir(),
      configPaths: configPathsFor(packageRoot, dshHomeDir()),
      log: logger,
    });
  } catch (error) {
    logger.warn(`旧版本配置迁移失败：${error instanceof Error ? error.message : String(error)}`);
  }

  const routes: RegisteredRoute[] = [];
  let port = 0;

  // 与 CLI 同一套安全模型：令牌只经「配置页地址的 #token=」递给浏览器，不进日志
  const security = createRequestSecurity();
  const ai = createStandaloneAi(dshHomeDir(), logger, {
    keyCodec: safeStorageApiKeyCodec(safeStorage),
    // safeStorage 只能在 app ready 后使用；initialize 回调注册在 Helper 之前。
    deferInitialization: true,
  });
  const context = createStandaloneContext({
    port: () => port,
    logger,
    routes,
    ai,
    authenticatedUrl: security.authenticatedUrl,
  });

  const server = await startRouter(routes, { security, ai, log, status, landingPage });
  port = server.port;
  const origin = `http://127.0.0.1:${port}`;
  log(`本机服务 ${origin}`);

  // 先把「我自己就是应用」告诉插件，再 apply：apply 内部据此短路 spawn 与下载
  process.env.DSH_PET_IN_PROCESS = '1';
  process.env.DSH_PET_APP_MODE = '1';
  // 所有独立模式都由桌面 Helper 在 Electron 窗口中打开本机 AI 设置页。
  process.env.DSH_PET_OPEN_TARGET = 'standalone';
  // 不注入宿主 PID：helper 的「宿主没了就退出」只对双进程有意义，同进程里设了会自己杀自己
  delete process.env.DSH_PET_HOST_PID;
  process.env.DSH_PET_CONFIG_URL = `${origin}${ROUTE_SEGMENT}/config`;
  // 右键「打开桌宠设置」用它：带令牌的配置页（与 CLI 行为一致）。裸 origin 在应用里没有页面可看。
  process.env.DSH_PET_SITE_URL = security.authenticatedUrl(origin);
  if (!process.env.DSH_PET_SCALE) process.env.DSH_PET_SCALE = '1';

  apply(context.ctx);
  log(`apply() 完成：routes=${routes.length} 失败=${context.failures.length}`);

  // helper 读它决定建几个窗口；读不到时它会回落到单个默认窗口，首帧再由渲染端自校正
  process.env.DSH_PET_PETS = JSON.stringify(desktopPets());
  process.env.DSH_PET_DISPLAY_PRIORITY = desktopDisplayPriority();
  const externalWindowMode = process.env.DSH_PET_STAGE_MODE || '';
  const externalHwAccel =
    process.env.DSH_PET_SW_RENDER === '1'
      ? 'DSH_PET_SW_RENDER=1'
      : process.env.DSH_PET_HW_ACCEL !== undefined
        ? 'DSH_PET_HW_ACCEL=' + process.env.DSH_PET_HW_ACCEL
        : '';
  if (externalWindowMode || externalHwAccel) {
    process.env.DSH_PET_EXTERNAL_ENV_OVERRIDES = JSON.stringify({
      windowMode: externalWindowMode,
      hwAccel: externalHwAccel,
    });
  }
  if (!process.env.DSH_PET_STAGE_MODE) process.env.DSH_PET_STAGE_MODE = desktopWindowMode();
  if (process.env.DSH_PET_SW_RENDER !== '1' && process.env.DSH_PET_HW_ACCEL === undefined) {
    process.env.DSH_PET_HW_ACCEL = desktopHardwareAcceleration() ? '1' : '0';
  }

  // 同进程跑 Helper：建窗、托盘、IPC、碰撞都在它内部完成（CJS，需要 require）。
  // 渲染端日志必须转出来——打包后的应用没有控制台，渲染端报错只会表现成「窗口透明」。
  app.on('web-contents-created', (_event, contents) => {
    contents.on('console-message', (_e, level, message, line, source) => {
      log(`渲染端[${level}] ${message} (${source}:${line})`);
    });
  });
  // 这个回调必须先于 Helper 注册：safeStorage 只能在 ready 后解密，且 initialize 是同步的，
  // 保证 Helper 的 whenReady 回调开始建窗前密钥已经加载完成。
  void app.whenReady().then(() => {
    let aiInitialized = false;
    try {
      ai.initialize();
      aiInitialized = true;
    } catch (error) {
      logger.error(`无法用 safeStorage 初始化 API Key：${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      installDesktopAuth(
        session.defaultSession,
        origin,
        join(packageRoot, 'runtime/electron-helper/index.html'),
        security.token,
      );
    } catch (error) {
      logger.error(`桌面鉴权初始化失败：${error instanceof Error ? error.message : String(error)}`);
    }
    if (aiInitialized) {
      // 每次启动桌宠时验证已保存的 AI 配置；结果只保留在本次运行内存中。
      void ai.verifySavedSettings();
    }
  });
  process.env.DSH_PET_APP_TOKEN = security.token;
  try {
    createRequire(import.meta.url)(helperMain);
  } finally {
    delete process.env.DSH_PET_APP_TOKEN;
  }

  app.on('second-instance', () => log('已有一个实例在运行，忽略本次启动'));
  app.on('before-quit', () => log('收到退出信号 (before-quit)'));
  app.on('will-quit', () => {
    log('应用即将退出 (will-quit)');
    // 退出前把最后一批日志刷出去（定时器最多 1s，这里显式补一次）
    void logger.flush();
    logger.dispose();
    void ai.dispose();
    void context.dispose().catch(() => undefined);
    void server.close().catch(() => undefined);
  });
}

/**
 * 桌面可见宠物清单（[{id,size}]）。
 * 与 `src/host/index.ts` 的 isDesktopVisible 同口径：display 含 desktop/both 才建窗。
 */
function desktopPets(): Array<{ id: string; size: number }> {
  try {
    const pets = flattenPetList(readAllConfig(configPathsFor(packageRoot, dshHomeDir())));
    const desktop = pets
      .filter((pet) => pet.display === 'desktop' || pet.display === 'both')
      .map((pet) => ({ id: String(pet.id), size: Number(pet.size) }));
    log(`桌面宠物 ${JSON.stringify(desktop)}`);
    return desktop;
  } catch (error) {
    log(`读配置失败（回落单窗）：${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
}

/** 从 main 条目读取桌面窗口层级；非法值或配置读取失败时保持默认置顶。 */
function desktopDisplayPriority(): string {
  try {
    const priority = readAllConfig(configPathsFor(packageRoot, dshHomeDir())).main?.petDisplayPriority;
    return typeof priority === 'string' &&
      PET_DISPLAY_PRIORITIES.includes(priority as (typeof PET_DISPLAY_PRIORITIES)[number])
      ? priority
      : 'always-on-top';
  } catch {
    return 'always-on-top';
  }
}

/** 从 main 条目读取桌面多宠窗口模式；缺失或非法时沿用上游独立窗口行为（per-pet）。 */
function desktopWindowMode(): string {
  try {
    const mode = readAllConfig(configPathsFor(packageRoot, dshHomeDir())).main?.desktopWindowMode;
    return typeof mode === 'string' && DESKTOP_WINDOW_MODES.includes(mode as (typeof DESKTOP_WINDOW_MODES)[number])
      ? mode
      : 'per-pet';
  } catch {
    return 'per-pet';
  }
}

/** 从 main 条目读取 Windows 硬件加速开关；缺失或读失败时默认关闭。 */
function desktopHardwareAcceleration(): boolean {
  try {
    return readAllConfig(configPathsFor(packageRoot, dshHomeDir())).main?.desktopHardwareAcceleration === true;
  } catch {
    return false;
  }
}

/** 状态接口与落地页共用的数据源；配置读不出来时如实显示 0 只，不让页面 500。 */
function status(port: number): Record<string, unknown> {
  const paths = configPathsFor(packageRoot, dshHomeDir());
  let pets: Array<Record<string, unknown>> = [];
  try {
    pets = flattenPetList(readAllConfig(paths));
  } catch {
    /* 落地页/状态接口不该因配置坏掉而 500：下面如实显示 0 只 */
  }
  return {
    name: 'dsh-pet-app',
    version: packageVersion(packageRoot),
    pid: process.pid,
    port,
    pluginRoot: packageRoot,
    configFile: paths.userFile,
    pets: pets.map((pet) => ({ id: pet.id, name: pet.name, display: pet.display })),
  };
}

/** 落地页：配置项只能改文件，可视化配置在 /standalone-ai/（需令牌）。 */
function landingPage(port: number): string {
  const info = status(port);
  const pets = (info.pets as Array<Record<string, unknown>>) ?? [];
  const petLines = pets.length
    ? pets
        .map((pet) => `<li>${escapeHtml(String(pet.name ?? pet.id))}（${escapeHtml(String(pet.display))}）</li>`)
        .join('')
    : '<li>（未读到宠物，检查配置文件）</li>';
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>dsh-pet</title>
<style>
  body{font:14px/1.7 "Segoe UI",system-ui,sans-serif;margin:0;padding:32px;background:#f6f8fa;color:#1f2328}
  main{max-width:720px;margin:0 auto;background:#fff;border:1px solid #d0d7de;border-radius:12px;padding:28px 32px}
  h1{font-size:20px;margin:0 0 4px} .sub{color:#656d76;margin-bottom:20px}
  h2{font-size:14px;margin:22px 0 6px} code{background:#f6f8fa;border:1px solid #d0d7de;border-radius:6px;padding:1px 6px;font-size:12px}
  ul{margin:6px 0;padding-left:20px} a{color:#0969da}
</style></head>
<body><main>
  <h1>dsh-pet 桌宠</h1>
  <div class="sub">版本 ${escapeHtml(String(info.version))} · 端口 ${port}</div>
  <h2>宠物</h2><ul>${petLines}</ul>
  <h2>配置文件</h2>
  <p><code>${escapeHtml(String(info.configFile))}</code></p>
  <p>改完配置后从托盘退出、重新打开应用即可生效（本模式没有「重载配置」菜单）。</p>
  <h2>桌宠设置</h2>
  <p>桌宠配置页需要令牌，请<strong>右键桌宠 →「打开桌宠设置」</strong>，会直接打开已授权的页面。</p>
  <h2>状态</h2>
  <p><a href="/health">/health</a> · <a href="/standalone-ai/">配置页（未授权时读写会返回 403）</a></p>
</main></body></html>`;
}

/** HTML 转义：落地页拼字符串用。 */
function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch,
  );
}
