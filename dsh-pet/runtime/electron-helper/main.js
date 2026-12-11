/**
 * dsh-pet 桌面 Helper 主进程：每只桌面宠物一个透明置顶小窗，窗口跟随渲染端上报的包围盒移动，进程内
 * 还负责托盘、bridge 数据转发与宿主存活判定；不负责渲染与命中判定（renderer.js / sprite.js）。
 * 必须保持局部小窗：Windows DWM 视频黑屏需四项同时成立——透明置顶、非点击穿透、可聚焦且已聚焦、
 * 完整盖住视频窗；本进程恰好凑齐前三项，小窗则几乎不可能满足第四项，且默认整窗点击穿透。
 * 依赖宿主注入的环境变量与同目录的纯判定模块。
 * @module dsh-pet/runtime/electron-helper/main
 */
// 通知身份 fallback 的冷启动入口：只用于让 Windows 识别通知归属，不启动桌宠界面。
// 必须与 notification-identity.js 的 NOTIFICATION_ONLY_FLAG、src/app/main.ts 保持一致（有源码守卫测试）。
if (process.argv.includes('--dsh-pet-notification-only')) process.exit(0);

let electronApi;
// 被以「纯 Node 模式」拉起（宿主透传 ELECTRON_RUN_AS_NODE）时内置 electron 模块不会注册：
// 报一句能定位原因的话再退出，别只留 MODULE_NOT_FOUND。
try {
  electronApi = require('electron');
} catch (error) {
  process.stderr.write(
    '[dsh-pet helper] 启动失败：本进程被以「纯 Node 模式」拉起（ELECTRON_RUN_AS_NODE=' +
      JSON.stringify(process.env.ELECTRON_RUN_AS_NODE ?? null) +
      '）。该变量必须在 spawn 前删除（见 src/host/helper-process.ts 的 helperSpawnEnv），' +
      '运行期再删无效，设成空串会让 Electron 直接 abort。原始错误：' +
      (error instanceof Error ? error.message.split('\n')[0] : String(error)) +
      '\n',
  );
  process.exit(3);
}
const { app, BrowserWindow, ipcMain, dialog, screen, shell, protocol, powerMonitor, Notification } = electronApi;
const path = require('node:path');
// 点击穿透兜底通道的纯判定（不依赖 Electron 的 forward 鼠标钩子；见文件头）
// Linux 专用：X11 指针实时查询。穿透窗收不到鼠标事件，Chromium 的 screen.getCursorScreenPoint()
// 在 X11 上会冻结在旧坐标，兜底轮询必须直接问 X server（见 x11-pointer.js）。
const { createLinuxPointer } = require('./x11-pointer.js');
// 置顶看门狗：WS_EX_TOPMOST 只是样式位，不等于窗口真的在置顶带（见 topmost-watchdog.js 头部）
const { shouldReassertTopmost, topmostLevel } = require('./topmost-watchdog.js');
// 任务栏看门狗：Windows 上 skipTaskbar 只是一次性 DeleteTab，shell 重建任务栏后按钮复现（见 taskbar-watchdog.js）
const { taskbarWatchdogEnabledFromEnv } = require('./taskbar-watchdog.js');
// 宿主存活判定：宿主退出 → 管道断开 → 自己退，绝不弹框、绝不留僵尸
const { registerHostLiveness } = require('./host-liveness.js');
// 全局 DPI 线性化的纯判定与换算（平台例外见该文件头）
// 托盘的平台差异（模板图 / 左键是否自动弹菜单 / Dock）：规则住在模块里，main.js 只接线
const { trayPlatform } = require('./tray-platform.js');
const { buildDeskGeometry } = require('./desktop-geometry.js');
const { runSmokeCheck } = require('./main/smoke.js');
const { createDpi } = require('./main/dpi.js');
const { createBridge } = require('./main/bridge.js');
const { createControlHub } = require('./main/control-hub.js');
const { createTray } = require('./main/tray.js');
const { createTrayHostClient } = require('./main/tray-host-client.js');
const { createWindows } = require('./main/windows.js');
const { createStageWindows } = require('./main/stage-windows.js');
const { createDisplayPriority } = require('./main/display-priority.js');
const { registerIpc } = require('./main/ipc.js');
const { createDisplaySync } = require('./main/displays.js');
const { createTopologyGuard } = require('./main/display-topology-guard.js');
const { createConfineAutoDisabler } = require('./main/confine-auto-disabler.js');
const { dshHomeDir, resolveUserDataDir } = require('./main/user-data.js');
const { MoveTargets } = require('./shared-core.js');
const { registerMoveCoordinator } = require('./main/move-coordinator.js');
const { createWorkStatusAssignments } = require('./main/work-status.js');
const { registerDshNotificationIpc } = require('./main/notifications.js');
const { createControlHandoffNotifier } = require('./main/control-handoff-notification.js');
const { authorityStatePathFor } = require('./main/control-authority-state.js');
const { createActiveExitPresentation } = require('./main/active-exit-presentation.js');
const {
  installWindowsNotificationIdentity,
  resolveNotificationIconSource,
  resolveProductName,
} = require('./main/notification-identity.js');
const { createStatePoller } = require('./main/state-poller.js');
const {
  DEFAULT_CONFIG_URL,
  desktopPetSpecsFromConfig,
  displayPriorityFromConfig,
  desktopGroupingConfigFromConfig,
} = require('./main/desktop-config.js');
const { createAutoStartController } = require('./main/auto-start.js');

const moveTargets = new MoveTargets();

/** Linux 指针提供者：仅在 Linux 创建；查询失败时 get() 返回 null（调用方回退 Electron 原生 API） */
const linuxPointer = process.platform === 'linux' ? createLinuxPointer() : null;

// 允许无用户手势直接播放（余额动画等）
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// 显式定名：Helper 被 `electron.exe <main.js>` 直接拉起时取不到 app 名，会回落成 "Electron"，
// userData 便落到 %APPDATA%\Electron 这个公共目录，DPI 缓存与 Chromium profile 会和别人混在一起。
// 必须赶在任何 getPath('userData') 之前设；名字必须与 src/host/storage-paths.ts 的 DESKTOP_APP_NAME
// 逐字一致（测试直接读本文件比对，改名不同步就红）。
// 应用模式（本文件被 src/app/main.ts 同进程 require）：双击启动的用户没有终端，托盘必须有「退出」；
// 手动 start-desktop 流同理，BRIDGE 模式则由宿主决定能否退（见 startTray 的 quitApp）。
const APP_MODE = process.env.DSH_PET_APP_MODE === '1';
const APP_DISPLAY_NAME = process.env.DSH_PET_DISPLAY_NAME || 'DSH Pet';
// 通知身份使用发行版产品名，不随 Web/Desktop/Standalone 的 surface 名称变化。
// 公开源码只保留默认值；独立程序按自身 EXE 名推导，插件模式由私有构建注入（见 notification-identity.js）。
const PACKAGE_METADATA = require(path.join(__dirname, '..', '..', 'package.json'));
const APP_PRODUCT_NAME = resolveProductName({
  appMode: APP_MODE,
  execPath: process.execPath,
  packageMetadata: PACKAGE_METADATA,
});
const APP_USER_MODEL_ID =
  process.env.DSH_PET_APP_USER_MODEL_ID ||
  (APP_MODE ? 'cloud.pc2005.dsh-pet.ldm' : 'cloud.pc2005.dsh-pet.desktop-helper');
// 只供同进程应用自己的请求使用，绝不出现在渲染端地址或日志里。
const APP_TOKEN = APP_MODE ? process.env.DSH_PET_APP_TOKEN : undefined;
app.setName('dsh-pet-electron-helper');
// Windows 任务栏分组：不设 AppUserModelID 时窗口归到 electron.exe 名下，任务栏按钮意外出现就显示
// Electron 默认图标。必须在 ready 之前调用。
if (process.platform === 'win32') {
  app.setAppUserModelId(APP_USER_MODEL_ID);
}
// 应用模式只改数据目录、不改应用名：共用同一个 userData 时两个 Chromium 进程会抢同一份 profile 互踢。
if (APP_MODE) {
  app.setPath('userData', path.join(app.getPath('appData'), 'dsh-pet'));
}

/** DPI 探测子进程模式：不建窗口，只把主屏 scaleFactor 打到 stdout 就退出（见 probePrimaryScale） */
const DPI_PROBE = process.env.DSH_PET_DPI_PROBE === '1';
/** 探测进程的输出标记（父进程按它抓值） */
const DPI_MARK = 'dsh-pet-primary-scale:';
// 管道守卫必须先于后续探测日志安装；轮询与管道故障由同一生命周期控制器收敛。
const hostLiveness = registerHostLiveness({
  app,
  hostPid: process.env.DSH_PET_HOST_PID,
  dpiProbe: process.env.DSH_PET_DPI_PROBE === '1',
});
// 受限令牌下原 userData 可能不可写：Chromium 的 profile 初始化会卡住，whenReady 永不 resolve，
// 宿主只看到约 6 秒后的一次 0xC0000005，没有任何可读错误。探测放在管道守卫之后，
// 保证这里的日志写入不会踩上宿主已死时的 EPIPE。
const userDataDecision = resolveUserDataDir({
  currentDir: app.getPath('userData'),
  dshHome: dshHomeDir(),
  appMode: APP_MODE,
});
if (userDataDecision.fallback) {
  app.setPath('userData', userDataDecision.dir);
  console.error('[dsh-pet-desktop-helper] userData 不可写，回退到', userDataDecision.dir);
} else if (userDataDecision.error) {
  console.error(
    '[dsh-pet-desktop-helper] userData 回退失败:',
    String(userDataDecision.error.message || userDataDecision.error),
  );
}

// ② 宿主探测：DSH_PET_HOST_PID 由宿主 spawn 时注入；未注入或非法 → 0 → 不探测（不误退）。
// DPI 探测实例是一次性短命进程（父进程是 helper 而不是宿主），不参与这套机制。
/** 每屏一窗舞台模式仅在 DSH_PET_STAGE_MODE=per-display 时启用；缺省沿用每只宠物独立窗口。 */
const STAGE_MODE = process.env.DSH_PET_STAGE_MODE === 'per-display';

// Windows 硬件加速仅在配置或环境变量明确启用时使用；缺省沿用软件合成。
const USE_WIN_HW_ACCEL = process.env.DSH_PET_SW_RENDER !== '1' && process.env.DSH_PET_HW_ACCEL === '1';
if (process.platform === 'win32') {
  if (!USE_WIN_HW_ACCEL) app.disableHardwareAcceleration();
  // 装了虚拟显示器（ToDesk / 远程桌面 IDD 之类）时，无论硬件加速还是软件合成，
  // GPU 进程沙箱都可能在初始化阶段以 STATUS_BREAKPOINT 反复崩掉，浏览器进程随即以 0x80000003 退出，
  // helper 每起必崩而宿主只看到一行无信息量的退出码。关掉 GPU 沙箱即可恢复（单测过：
  // --disable-gpu 与 --use-angle 无效，--disable-gpu-sandbox 有效）。本进程只渲染本地素材、
  // 不加载不可信内容；需要保留沙箱的环境设 DSH_PET_GPU_SANDBOX=1。
  if (process.env.DSH_PET_GPU_SANDBOX !== '1') {
    app.commandLine.appendSwitch('disable-gpu-sandbox');
  }
}

// 全局 DPI 线性化：所有显示器强制同一 scale factor——逐屏仿射变换会在拖过屏缝时反复翻转
// （「分身闪烁」）。取值必须锁死 1，不能用主屏 scaleFactor（实测 forced=1.5 会让 bounds 与
// workArea 自相矛盾）；代价是尺寸单位变成物理像素，靠探测到的 scaleFactor 乘进 CONFIG.scale 抵掉，
// 探测失败就不启用。平台规则见 dpi-linearization.js，本文件只接线。

/** DPI/指针能力：缩放探测、强制缩放开关、petScale 与光标位置。 */
const dpi = createDpi({
  app,
  screen,
  mainPath: __filename,
  linuxPointer,
  dpiProbe: DPI_PROBE,
  dpiMark: DPI_MARK,
  forceDsf: process.env.DSH_PET_FORCE_DSF,
});

/** bridge 模式：DSH_PET_BRIDGE=1（宿主注入）。开启时注册 dsh-pet-bridge scheme + 管道转发 */
const BRIDGE = process.env.DSH_PET_BRIDGE === '1';

/** 菜单首项的去向（宿主按自身形态注入）：
 *  'desktop'    = DSH 桌面应用 → 唤起应用主窗口；
 *  'standalone' = 独立模式 → 在桌面 Helper 内打开本机 AI 设置窗口；
 *  'web'        = dsh web / 手写 start-desktop（无该变量）→ 默认浏览器打开站点。 */
const OPEN_TARGET_RAW = process.env.DSH_PET_OPEN_TARGET;
const OPEN_TARGET = OPEN_TARGET_RAW === 'desktop' || OPEN_TARGET_RAW === 'standalone' ? OPEN_TARGET_RAW : 'web';
/** 协议行前缀（与 helper-process.ts 的 BRIDGE_PREFIX 一致） */
const BRIDGE_PREFIX = 'dsh-pet-bridge:';

if (BRIDGE) {
  // 自定义 scheme：standard（可解析 URL）+ secure（按 https 对待）+ supportFetchAPI（fetch 可用）
  // + stream（视频流）+ corsEnabled（让 CORS 规则生效，配合响应里的 ACAO 头放行 file:// 源页面）
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'dsh-pet-bridge',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        bypassCSP: true,
        corsEnabled: true,
      },
    },
  ]);
}

// bridge 协议：渲染端的每个 fetch 落到 dsh-pet-bridge://，protocol.handle 把请求以一行 JSON 写
// stdout 转发宿主。宿主应答不走近 0 号管道（Electron 主进程在 Windows 上收不到 piped stdin），
// 所以本进程开一个 127.0.0.1 随机端口 HTTP 回调，按 id 唤醒等待中的请求；素材只回绝对路径，
// 由本进程自行读盘应答（二进制不过管道）。协议行统一前缀 BRIDGE_PREFIX，宿主据此区分协议与日志。

// 系统托盘：桌面端的显示开关。
// 托盘放在本进程，是因为它是桌面模式唯一不进浏览器的入口：某只宠物的 display 改成 web/none 后
// 桌面窗口与它自己的右键菜单一起消失，只有托盘还能在桌面侧把它切回来。
// 它不是非有不可：main 条目的 trayEnabled 为 false 时不建托盘，宿主也就不再为本进程常驻。
// 数据不新增通道：读写都走渲染端在用的同一条 bridge。菜单是静态的——每次切换 display 宿主都会重启
// 本进程（syncDesktop），新进程按新配置重建菜单，所以不需要「重建菜单刷新勾选」的逻辑。

const PET_ROUTE = '/dsh-pet-7340';
const ORIGIN = new URL(process.env.DSH_PET_CONFIG_URL || DEFAULT_CONFIG_URL).origin;
const TRAY_PLATFORM = trayPlatform(process.platform);
let restartAppForConfigChange = () => app.quit();
/** 通知身份：注册表单条 + 默认 Electron.lnk 清理的生命周期归本模块。 */
let notificationIdentity = { cleanupShortcutSoon() {}, dispose() {} };
/** 活动端退出时的桌宠反馈；petWindows 装配后替换为真实实例。 */
let activeExitPresentation = { notifyActiveGone() {}, dispose() {} };
/** 控制权转交通知：跨 Helper 进程持久化，连续切换只提示最终接管者。 */
const controlHandoff = createControlHandoffNotifier({
  Notification,
  statePath: authorityStatePathFor(dshHomeDir()),
  iconPath: path.join(__dirname, '..', '..', 'assets', 'pic', 'notify-done.png'),
  onShown: () => notificationIdentity.cleanupShortcutSoon(),
  logger: console,
});

/** 单一桌宠运行实例：宿主请求经本机 IPC 转发到当前最高优先级控制端。 */
const controlHub = createControlHub({
  home: dshHomeDir(),
  onActiveClientGone: ({ authority }) => {
    // 中枢仍有接管者时才播放；没有接管者时 Helper 通常也会随宿主退出。
    if (authority?.surface) activeExitPresentation.notifyActiveGone();
  },
  onAuthorityChange: (authority) => {
    controlHandoff.observe(authority);
    if (tray) void tray.refresh();
    if (traySettings) traySettings.setAuthority(controlHub.getAuthority());
    for (const win of petWindows?.uniqueWindows?.() ?? []) {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send('pet:control-authority', {
          surface: authority?.surface,
          openTarget: authority?.openTarget,
          epoch: authority?.epoch,
        });
      }
    }
    // 不同宿主各自维护独立的 /state 计数器与外部工作状态来源，切换后必须释放旧分配并重新拉全量。
    workStatusAssignments?.reset?.();
    statePoller?.reset?.();
    if (app.isReady?.())
      void applyDesktopConfig({ reloadUnchanged: false }).catch((error) => {
        console.error('[dsh-pet-desktop-helper] active controller config refresh failed:', String(error));
      });
  },
  onRuntimeCommand: async (name, payload) => {
    if (name === 'show-grouping-center') {
      return traySettings?.showGroupingCenter
        ? traySettings.showGroupingCenter(payload)
        : { ok: false, reason: 'runtime-unavailable' };
    }
    if (name === 'refresh-grouping-center') {
      return traySettings?.refreshGroupingCenter
        ? traySettings.refreshGroupingCenter(payload)
        : { ok: false, reason: 'runtime-unavailable' };
    }
    if (name === 'gather-grouping-pets') {
      return traySettings?.gatherGroupingPets
        ? traySettings.gatherGroupingPets(payload)
        : { ok: false, reason: 'runtime-unavailable' };
    }
    if (name === 'rebuild' || name === 'rebuild-config') {
      const result = await applySavedDesktopConfig();
      if (result.needsRestart) {
        restartAppForConfigChange();
        return { ...result, restarting: true };
      }
      return result;
    }
    return { ok: false, reason: 'unsupported-runtime-command' };
  },
});
app.on('will-quit', () => controlHub.close());
/** 与当前控制宿主通信；无控制端的启动窗口期沿用原始通道。 */
const bridge = createBridge({ isBridge: BRIDGE, prefix: BRIDGE_PREFIX, origin: ORIGIN, token: APP_TOKEN, controlHub });
const currentOpenTarget = () => controlHub.getAuthority()?.openTarget || OPEN_TARGET;

/** 窗口能力：按开关选择「每屏一窗舞台」或「每宠一窗」实现。 */
const windowFactory = STAGE_MODE ? createStageWindows : createWindows;
const petWindows = windowFactory({
  BrowserWindow,
  screen,
  buildDeskGeometry,
  dpi,
  helperDir: __dirname,
  isBridge: BRIDGE,
  openTarget: currentOpenTarget,
  shouldReassertTopmost,
  topmostLevel,
  taskbarWatchdogEnabled: taskbarWatchdogEnabledFromEnv(process.env.DSH_PET_TASKBAR_WATCHDOG),
  displayPriority: process.env.DSH_PET_DISPLAY_PRIORITY || 'always-on-top',
  ipcMain,
  onPetClosed: (petId) => {
    moveCoordinator?.remove(petId);
    workStatusAssignments?.removePet(petId);
  },
  onPetRendererGone: (petId) => {
    moveCoordinator?.remove(petId);
    workStatusAssignments?.removePet(petId);
  },
});
/** 活动端退出反馈：全部渐隐 → 短暂停留 → 错峰渐显。 */
activeExitPresentation = createActiveExitPresentation({ petWindows, logger: console });
let moveCoordinator = null;
let workStatusAssignments = null;
let dshNotifications = null;
let statePoller = null;
const displayPriority = createDisplayPriority({
  screen,
  petWindows,
  priority: process.env.DSH_PET_DISPLAY_PRIORITY,
  platform: process.platform,
});
let settingsFromTray = () => {};
let traySettings = null;
let activeGroupingConfig = { pets: [], groupingEnabled: false, confineToScreen: false };
const trayHost = createTrayHostClient({
  electronPath: process.execPath,
  helperDir: __dirname,
  env: { ...process.env, DSH_PET_DISPLAY_NAME: APP_DISPLAY_NAME },
  onAction: (action, petId) => tray.handleAction(action, petId),
});

/** 托盘：设置、日志、显示开关与退出入口。 */
const tray = createTray({
  app,
  hostRequest: bridge.hostRequest,
  callbackUrl: bridge.callbackUrl,
  isBridge: BRIDGE,
  appMode: APP_MODE,
  petRoute: PET_ROUTE,
  trayHost,
  appDisplayName: APP_DISPLAY_NAME,
  getAuthority: () => controlHub.getAuthority(),
  controlCommand: (name, payload) => controlHub.command(name, payload),
  openSettings: () => settingsFromTray(),
  fadeOutPets: (ids) => petWindows.fadeOutPets(ids),
  restorePetOpacity: (ids) => petWindows.restorePetOpacity(ids),
  applyDisplayVisibility: () => applyDesktopConfig({ reloadUnchanged: false }),
  openLog: () => {
    const file = path.join(dshHomeDir(), 'dsh-pet', 'logs.txt');
    shell.openPath(file).then((error) => {
      if (error) shell.showItemInFolder(file);
    });
  },
});

let applyDesktopConfigQueue = Promise.resolve();

async function runApplyDesktopConfig({ reloadUnchanged = true } = {}) {
  const response = await bridge.hostRequest('GET', PET_ROUTE + '/config');
  if (!response || response.status >= 400) {
    throw new Error(`读取保存后的配置失败（HTTP ${String(response?.status ?? 'unknown')}）`);
  }
  const merged = JSON.parse(response.body || '{}');
  if (merged?.ok === false) throw new Error('保存后的配置暂不可读取');
  const pets = desktopPetSpecsFromConfig(merged);
  const wasCombined = activeGroupingConfig.groupingEnabled === true && activeGroupingConfig.confineToScreen === true;
  activeGroupingConfig = desktopGroupingConfigFromConfig(merged, pets);
  const priority = displayPriorityFromConfig(merged);
  const nextStageMode = merged?.main?.desktopWindowMode === 'per-display';
  const nextHwAccel = merged?.main?.desktopHardwareAcceleration === true;
  const needsRestart =
    nextStageMode !== STAGE_MODE || (process.platform === 'win32' && nextHwAccel !== USE_WIN_HW_ACCEL);
  process.env.DSH_PET_PETS = JSON.stringify(pets);
  process.env.DSH_PET_DISPLAY_PRIORITY = priority;
  displayPriority.setPriority(priority);
  if (reloadUnchanged) await petWindows.flushPoses();
  const applied = await petWindows.reconcile(pets, { reloadUnchanged });
  await petWindows.waitForRendererReady?.();
  if (!wasCombined && activeGroupingConfig.groupingEnabled === true && activeGroupingConfig.confineToScreen === true) {
    const center = await traySettings?.ensureGroupingCenter?.({
      intervalSec: activeGroupingConfig.centerIntervalSec,
      confineToScreen: true,
      groupingEnabled: true,
    });
    if (center?.ok && center.unchanged) traySettings?.migrateSleepingPets?.();
  }
  await tray.refresh();
  return { ok: true, pets: pets.length, needsRestart, ...applied };
}

function applyDesktopConfig(options = {}) {
  const run = applyDesktopConfigQueue.then(
    () => runApplyDesktopConfig(options),
    () => runApplyDesktopConfig(options),
  );
  applyDesktopConfigQueue = run.catch(() => {});
  return run;
}

async function applySavedDesktopConfig() {
  return applyDesktopConfig({ reloadUnchanged: true });
}

/**
 * 应用模式的重建钩子：同进程里没有「重启 helper 进程」这条路，宿主改完显示位置会调它——
 * 按新的 DSH_PET_PETS 增量协调窗口 → 刷新托盘勾选。
 * 双进程模式不注册：那边重启进程本身就是重建，注册了反而多一条没人走的路径。
 */
if (process.env.DSH_PET_IN_PROCESS === '1') {
  globalThis.__dshPetSetDisplayPriority = (priority) => displayPriority.setPriority(priority);
  globalThis.__dshPetRebuildUi = async () => {
    await petWindows.reconcile();
    await tray.refresh();
  };
}

app.whenReady().then(async () => {
  // 一次性 DPI 探测子进程不能短暂占用桌宠运行实例的 IPC 名称。
  if (DPI_PROBE) {
    process.stdout.write(DPI_MARK + screen.getPrimaryDisplay().scaleFactor + '\n');
    setTimeout(() => app.exit(0), 0);
    return;
  }
  try {
    await controlHub.listen();
  } catch (error) {
    console.error('[dsh-pet-desktop-helper] control hub already owned or unavailable:', String(error));
    controlHub.close();
    if (APP_MODE) return; // Standalone 保留本机服务并作为控制端加入现有运行实例。
    process.stdout.write('dsh-pet-runtime-owned:1\n');
    app.exit(0);
    return;
  }
  try {
    notificationIdentity = installWindowsNotificationIdentity({
      app,
      aumid: APP_USER_MODEL_ID,
      displayName: APP_PRODUCT_NAME,
      iconSource: resolveNotificationIconSource({ helperDir: __dirname }),
      home: dshHomeDir(),
      execPath: process.execPath,
      helperMain: __filename,
      shell,
      logger: console,
    });
  } catch (error) {
    console.warn('[dsh-pet-desktop-helper] Windows notification identity setup failed:', String(error));
  }
  console.error(
    '[dsh-pet-desktop-helper] displays: ' +
      JSON.stringify(petWindows.geometry()) +
      ' forcedScaleFactor=' +
      (dpi.forcedScale || 'off') +
      ' primaryScale=' +
      (dpi.primaryScale || 'unknown') +
      ' petScale=' +
      dpi.petScale(),
  );

  if (BRIDGE) {
    // 自定义 scheme 接住渲染端全部请求（配置/余额/碎碎念/广播/素材）
    protocol.handle('dsh-pet-bridge', (request) =>
      bridge.handle(request).catch((e) => {
        console.error('[dsh-pet-desktop-helper] bridge handler error:', String(e && e.message ? e.message : e));
        return new Response('dsh-pet: bridge error', {
          status: 502,
          headers: { 'access-control-allow-origin': '*' },
        });
      }),
    );
    bridge.startCallback(); // 宿主应答回调服务器（stdin 在 Electron 主进程不可用，改走本地 HTTP）
  }

  // macOS：桌面宠物不该占 Dock。不跟 trayEnabled 联动——宠物本体的右键菜单仍在，桌面侧还能操作。
  if (TRAY_PLATFORM.hideDock && app.dock) app.dock.hide();

  linuxPointer?.start();
  dshNotifications = registerDshNotificationIpc({
    ipcMain,
    BrowserWindow,
    Notification,
    petWindows,
    helperDir: __dirname,
  });
  workStatusAssignments = createWorkStatusAssignments({ app, BrowserWindow, ipcMain, petWindows });
  const allPetWindows = () => petWindows.uniqueWindows();
  statePoller = createStatePoller({
    ipcMain,
    hostRequest: bridge.hostRequest,
    petRoute: PET_ROUTE,
    getWindows: allPetWindows,
  });
  statePoller.start();
  petWindows.create();
  moveCoordinator = registerMoveCoordinator({
    ipcMain,
    BrowserWindow,
    windows: petWindows.state.windows,
    getWindows: allPetWindows,
    coordinator: moveTargets,
  });
  displayPriority.start();

  // 合盖/唤醒是任务栏按钮重建最集中的时刻：resume / unlock-screen 后把每只宠物重新摘一次。
  // powerMonitor 只能在 ready 之后使用，所以挂在这里而不是模块顶层。
  const reassertTaskbar = () => {
    for (const win of allPetWindows()) petWindows.keepOffTaskbar(win);
  };
  powerMonitor.on('resume', reassertTaskbar);
  powerMonitor.on('unlock-screen', reassertTaskbar);

  let notifySettingsConfineAutoDisabled = () => {};
  const disableConfineToScreenSilently = createConfineAutoDisabler({
    hostRequest: (method, url, body) => bridge.hostRequest(method, url, body),
    petRoute: PET_ROUTE,
    onDisabled: () => {
      for (const win of allPetWindows()) {
        if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.send('pet:confine-to-screen-changed', false);
        }
      }
      notifySettingsConfineAutoDisabled();
      console.error('[dsh-pet-desktop-helper] confineToScreen auto-disabled after display topology eviction');
    },
    onError: (error) => {
      console.error(
        '[dsh-pet-desktop-helper] confineToScreen silent disable failed:',
        String(error && error.message ? error.message : error),
      );
    },
  });

  const topologyGuard = createTopologyGuard({ initialGeo: petWindows.geometry() });
  const autoStart = createAutoStartController({
    platform: process.platform,
    appMode: APP_MODE,
    displayName: APP_DISPLAY_NAME,
    isPackaged: app.isPackaged === true,
    execPath: process.execPath,
  });
  function restartApp() {
    if (!APP_MODE) return { ok: false, message: '仅独立桌面应用支持自动重启，请手动重启应用。' };
    let externalOverrides = {};
    try {
      externalOverrides = JSON.parse(process.env.DSH_PET_EXTERNAL_ENV_OVERRIDES || '{}') || {};
    } catch {
      externalOverrides = {};
    }
    // 清理本次启动由宿主内部注入的渲染模式环境变量，确保新进程按刚保存的配置文件重新初始化。
    if (!externalOverrides.windowMode) delete process.env.DSH_PET_STAGE_MODE;
    if (!externalOverrides.hwAccel) delete process.env.DSH_PET_HW_ACCEL;
    delete process.env.DSH_PET_EXTERNAL_ENV_OVERRIDES;
    app.releaseSingleInstanceLock?.();
    app.relaunch();
    setTimeout(() => app.quit(), 0);
    return { ok: true };
  }
  restartAppForConfigChange = restartApp;

  traySettings = registerIpc({
    app,
    ipcMain,
    dialog,
    petDir: path.join(dshHomeDir(), 'dsh-pet', 'pet'),
    petWindows,
    screen,
    topologyGuard,
    settingsDpiScale: dpi.primaryScale,
    shell,
    openTarget: currentOpenTarget(),
    getAuthority: () => controlHub.getAuthority(),
    workStatusAssignments,
    reloadHost: () => bridge.hostRequest('POST', PET_ROUTE + '/reload'),
    persistGroupingCenter: (payload) =>
      bridge.hostRequest('POST', PET_ROUTE + '/grouping-center', JSON.stringify(payload)),
    getGroupingCenter: () => bridge.hostRequest('GET', PET_ROUTE + '/grouping-center'),
    getDesktopPets: () => activeGroupingConfig,
    getMoveTargets: () => moveCoordinator?.snapshot?.() ?? [],
    applySavedConfig: applySavedDesktopConfig,
    restartApp,
    autoStart,
    canQuit: () => tray.canQuit(),
    quitApp: () => tray.quit(),
  });
  settingsFromTray = traySettings.openSettings;
  notifySettingsConfineAutoDisabled = traySettings.notifyConfineAutoDisabled;
  // 托盘放在 IPC/设置窗口控制器装配之后，确保左键和菜单“设置”已有目标。
  void tray.start();
  createDisplaySync({
    screen,
    petWindows,
    dpi,
    topologyGuard,
    onTopologyChanged: () => {
      traySettings.handleTopologyChanged();
      if (activeGroupingConfig.groupingEnabled && activeGroupingConfig.confineToScreen) {
        return traySettings.refreshGroupingCenter({
          intervalSec: activeGroupingConfig.centerIntervalSec,
          confineToScreen: true,
          groupingEnabled: true,
        });
      }
      return disableConfineToScreenSilently();
    },
  });

  void applyDesktopConfig({ reloadUnchanged: false }).catch((error) => {
    console.error('[dsh-pet-desktop-helper] initial desktop config refresh failed:', String(error));
  });

  // 冒烟自检（默认关闭）：DSH_PET_SMOKE=1 时延时截图到 DSH_PET_SMOKE_OUT 后退出，
  // 用于验证窗口/渲染/动画链路。
  if (process.env.DSH_PET_SMOKE === '1') {
    runSmokeCheck({
      app,
      windows: petWindows.state.windows,
      windowIgnore: petWindows.state.windowIgnore,
      setPointerFallbackPaused: petWindows.setPointerFallbackPaused,
    });
  }
});

// 退出时销毁托盘图标：不销毁会在 Windows 通知区留下「幽灵图标」（鼠标划过才消失）。
// 宿主改 display 时是 SIGTERM/SIGKILL 硬杀，Windows 上拦不到，所以这条只覆盖优雅退出。
app.on('before-quit', () => {
  controlHandoff.dispose();
  activeExitPresentation.dispose();
  notificationIdentity.dispose();
  hostLiveness.dispose();
  statePoller?.stop();
  workStatusAssignments?.dispose();
  dshNotifications?.dispose();
  petWindows.stopTaskbarWatchdog();
  displayPriority.stop();
  if (!tray.exists()) return;
  try {
    tray.destroy();
  } catch (e) {
    console.error('[dsh-pet-desktop-helper] tray destroy failed:', String(e && e.message ? e.message : e));
  }
});

app.on('window-all-closed', () => {
  // 主屏缩放自查是「先关窗、再建窗」，两个动作之间窗口数会短暂为 0；新窗口已建好就不算真的全关
  if (petWindows.state.windows.size > 0) return;
  // 托盘常驻：桌面上没有宠物也要留着，否则「全关掉」就再也切不回来
  if (tray.exists()) return;
  // 应用模式：窗口是被重建钩子关掉的，不是用户要退出——留着进程等下一次重建
  if (process.env.DSH_PET_IN_PROCESS === '1') return;
  app.quit();
});
