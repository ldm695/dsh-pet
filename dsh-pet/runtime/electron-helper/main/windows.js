'use strict';
/**
 * 桌面宠物窗口：建窗、整窗穿透镜像、宠物状态广播、任务栏保持、两条实时泵。
 *
 * 窗口表与按窗口索引的几张表都由本模块独占（`state` 只给同进程的装配根与 ipc 用，不是对外接口）。
 * 两条泵的生命周期跟着窗口：建窗起跑，`closed` 时停止并清句柄——泵自己不清，因为同一窗口上还有别的清理。
 * @module dsh-pet/runtime/electron-helper/main/windows
 */
const path = require('node:path');
const { pointerZone, decideWindowIgnore, leavesBody } = require('../pointer-target.js');
const { createDisplayVisualController } = require('./display-visual-controller.js');
const { planWindowReconcile } = require('./window-reconcile.js');
const { fadeOutWindow, fadeInWindow } = require('./window-fade.js');
const { isAbortedNavigationError, sendToWindow } = require('./window-send.js');
const {
  buildCommonWindowQuery,
  buildCurrentDeskGeometry,
  petsFromEnv: readPetsFromEnv,
} = require('./window-launch-context.js');
const { createPetStateBroadcaster, POINTER_POLL_MS } = require('./pet-state-broadcaster.js');
const { applyDisplayPriorityToWindows } = require('./window-display-policy.js');
const { flushWindowPoses } = require('./window-pose-flush.js');
const { createStartupStagger } = require('./startup-stagger.js');
const { createExternalMoveTracker, attachExternalMoveWatcher, formatBoundsKey } = require('./external-move-sync.js');
const { createWindowHealthChecker } = require('./window-health.js');
const { clampDesktopPetSize, clampWindowDimensions } = require('./desktop-config.js');
const {
  createTaskbarWatchdog,
  createWindowVisibilityMonitor,
  startTopmostWatchdog,
} = require('./window-runtime-watchers.js');

/**
 * 造窗口能力。
 *
 * @param deps.BrowserWindow - Electron BrowserWindow 构造器。
 * @param deps.screen - Electron screen（逐屏几何）。
 * @param deps.buildDeskGeometry - desktop-geometry.js 的纯函数（屏幕列表 → 几何）。
 * @param deps.dpi - DPI/指针能力（petScale 与 currentPointer）。
 * @param deps.helperDir - runtime/electron-helper 的绝对目录（index.html、preload.js、图标都在里面）。
 * @param deps.isBridge - 是否 bridge 模式（渲染端据此切换协议地址）。
 * @param deps.openTarget - 菜单首项的去向（desktop 唤起应用 / standalone 本机设置页 / web 站点）。
 * @param deps.shouldReassertTopmost - 看门狗的纯判定。
 * @param deps.topmostLevel - 平台对应的置顶层级。
 * @param deps.taskbarWatchdogEnabled - 任务栏看门狗总开关（main.js 按 DSH_PET_TASKBAR_WATCHDOG 传入）。
 */
function createWindows({
  BrowserWindow,
  screen,
  buildDeskGeometry,
  dpi,
  helperDir,
  isBridge,
  openTarget,
  shouldReassertTopmost,
  topmostLevel,
  taskbarWatchdogEnabled,
  displayPriority = 'always-on-top',
  ipcMain,
  onPetClosed = () => {},
  onPetRendererGone = () => {},
}) {
  /** 窗口表：petId -> BrowserWindow */
  const windows = new Map();
  /** 每个桌宠窗口当前导航的完成信号，供配置重载后的 IPC 操作等待。 */
  const rendererLoads = new Map();
  /** 窗口反查表：win.id -> petId，避免每帧 pet:set-bounds 线性遍历窗口表。 */
  const windowToPetId = new Map();
  /** 窗口表对应宠物尺寸：petId -> size，用于保存后增量判断是否必须换窗。 */
  const petWindowSizes = new Map();
  /** win.id -> 上一次请求的内容区矩形（"x,y,w,h"）：pet:set-bounds 的去重基准 */
  const lastRequestedBounds = new Map();
  const externalMoveTracker = createExternalMoveTracker();
  const windowHealthChecker = createWindowHealthChecker();
  let externalMoveSuppressPredicate = () => false;
  let menuExpandedPredicate = () => false;
  const markProgrammaticBounds = (win, rect) => {
    if (win && !win.isDestroyed()) externalMoveTracker.markProgrammatic(win.id, rect);
  };
  /** win.id -> 渲染端上报的窗口余量 `{ l, t }`：上边距按气泡加高后余量不再四边相等，命中区不能按宽反推 */
  const winMargins = new Map();
  /** 每窗口当前穿透状态的镜像（Electron 没有取值 API）：所有翻转都经 setWindowIgnore */
  const windowIgnore = new Map();
  /** 每窗口「渲染端正拿着鼠标输入」标记，由渲染端经 pet:input-busy 上报 */
  const inputBusy = new Map();
  /** 新渲染端把菜单/聊天框局部矩形单独上报，避免忙碌态下整窗透明余量吞点击 */
  const inputRegions = new Map();
  /** 每窗口「光标停在余量区且非 busy」的连续时长（ms）：到点由兜底通道强制恢复穿透 */
  const offBodyMs = new Map();
  /** 每窗口上一拍的光标分区：识别「刚离开身体」，据此向渲染端补发收起悬浮提示的通知 */
  const lastPointerZone = new Map();
  /** 宠物间碰撞 broker 状态：petId -> { x, y, vx, vy, size, bottomPad } */
  const petStates = new Map();
  /** 冒烟期间暂停兜底泵：它按真实光标翻转，会干扰冒烟对渲染端通道的断言 */
  let pointerFallbackPaused = false;
  let currentDisplayPriority = displayPriority;
  const reportedBounds = new Map();
  const displayClipZoomFactors = new WeakMap();
  const displayVisual = createDisplayVisualController({
    ipcMain,
    platform: process.platform,
    initialPriority: currentDisplayPriority,
    getWindows: () => [...windows.values()].filter((win) => lastRequestedBounds.has(win.id)),
    getDisplayAreas: () =>
      typeof screen?.getAllDisplays === 'function' ? screen.getAllDisplays().map((display) => display.bounds) : null,
    getZoomFactor: (win) => displayClipZoomFactors.get(win),
  });

  /** 碰撞站场节流定时器：飞行态 16ms，全体非飞行普通漫游态 250ms；位置仍由 IPC 立即落窗。 */
  const {
    broadcastPetStates,
    updatePetState,
    clearTimer: clearPetStateTimer,
  } = createPetStateBroadcaster({
    petStates,
    getTargetWindows: () => windows.values(),
    getWindowCount: () => windows.size,
  });

  /** 翻转整窗穿透的唯一出口：状态与镜像永远一起更新（穿透期间保留 forward）。 */
  function setWindowIgnore(win, ignore) {
    win.setIgnoreMouseEvents(ignore, { forward: true });
    windowIgnore.set(win.id, ignore);
  }

  function updateWindowDisplayShape(win, bounds) {
    const rect = bounds || reportedBounds.get(win.id) || win.getContentBounds();
    if (!win || win.isDestroyed() || !rect) return false;
    reportedBounds.set(win.id, rect);
    return displayVisual.syncWindow(win, rect)?.hidden === true;
  }

  function setOccludedDisplayAreas(areas) {
    displayVisual.setOccludedDisplayAreas(areas, true);
  }

  /** 托盘隐藏前先淡出现有桌面窗口；销毁仍由随后的配置重载完成。 */
  async function fadeOutPets(ids) {
    const windowsToFade = ids
      .map((id) => windows.get(id))
      .filter((win) => win && !win.isDestroyed() && win.isVisible());
    await Promise.all(windowsToFade.map((win) => fadeOutWindow(win)));
  }

  /** 配置写回失败时撤销淡出，避免桌宠停留在透明但仍存在的状态。 */
  function restorePetOpacity(ids) {
    const delays = createStartupStagger(ids.map((id) => ({ id })));
    for (const id of ids) {
      const win = windows.get(id);
      if (win) void fadeInWindow(win, { delayMs: delays.get(id) || 0 });
    }
  }

  function showPetWindow(win) {
    if (win.isDestroyed()) return;
    displayVisual.syncWindow(win, win.getContentBounds());
  }

  const deskGeometry = () => buildCurrentDeskGeometry(buildDeskGeometry, screen);
  const petsFromEnv = () => readPetsFromEnv({ includeIndex: true });

  /** 窗口初始尺寸 = 宠物包围盒 + 四周外扩余量；渲染端首帧会按真实配置精确覆盖。 */
  function petWindowSize(size) {
    const safeSize = clampDesktopPetSize(size);
    const height = (safeSize * 9) / 16;
    const bottomPad = (safeSize * (9 / 16) * (360 - 330)) / 360;
    const m = Math.round(safeSize * 0.5);
    return clampWindowDimensions(Math.round(safeSize) + m * 2, Math.round(height + bottomPad) + m * 2);
  }

  /** 单次重申（幂等）：show 的异步重建路径与看门狗共用。 */
  function reassertTaskbar(win) {
    if (!win || win.isDestroyed()) return;
    win.setSkipTaskbar(true);
  }

  /** 把窗口从任务栏摘掉：show 后 Shell 会异步重建按钮，紧跟一次 0ms 的第二次调用才算数。 */
  function keepOffTaskbar(win) {
    reassertTaskbar(win);
    setTimeout(() => reassertTaskbar(win), 0);
  }

  const taskbarWatchdog = createTaskbarWatchdog({
    enabled: taskbarWatchdogEnabled,
    getWindows: () => windows.values(),
    reassert: reassertTaskbar,
  });

  function startTaskbarWatchdog() {
    taskbarWatchdog.start();
  }

  /** 停止看门狗：进程退出前调用，避免定时器拖住退出。 */
  function stopTaskbarWatchdog() {
    stopPointerFallbackLoop();
    taskbarWatchdog.stop();
  }

  /** 全局穿透兜底定时器：所有宠物窗口共享一条 60ms 泵，每拍只查一次系统光标坐标。 */
  let pointerFallbackTimer = null;

  function tickPointerFallback() {
    if (pointerFallbackPaused) return;
    if (windows.size === 0) {
      stopPointerFallbackLoop();
      return;
    }
    const point = dpi.currentPointer();
    for (const win of windows.values()) {
      if (!win || win.isDestroyed()) continue;
      const bounds = win.getBounds();
      if (bounds.width < 8 || bounds.height < 8) continue; // 尺寸还没落定（首帧上报前）
      const ignoring = windowIgnore.get(win.id) !== false;
      const busy = inputBusy.get(win.id) === true;
      const margin = winMargins.get(win.id);
      const zone = pointerZone(bounds, point, margin);
      // 提示只在渲染端的 mousemove 里收起；宠物自己走开或窗口被别的窗口接走时没有 mousemove，
      // 由这一拍补发通知。busy（拖拽/菜单/弹窗）期间提示本就不该显示，不发，免得松手瞬间误收。
      const prevZone = lastPointerZone.get(win.id);
      lastPointerZone.set(win.id, zone);
      if (!busy && leavesBody(prevZone, zone)) sendToWindow(win, 'pet:pointer-left');
      const nextMs = !busy && zone === 'margin' ? (offBodyMs.get(win.id) ?? 0) + POINTER_POLL_MS : 0;
      offBodyMs.set(win.id, nextMs);
      const next = decideWindowIgnore(bounds, point, ignoring, busy, nextMs, inputRegions.get(win.id), margin);
      if (next !== ignoring) setWindowIgnore(win, next);
    }
  }

  function startPointerFallbackLoop() {
    if (pointerFallbackTimer || windows.size === 0) return;
    pointerFallbackTimer = setInterval(tickPointerFallback, POINTER_POLL_MS);
    pointerFallbackTimer.unref?.();
  }

  function stopPointerFallbackLoop() {
    if (!pointerFallbackTimer) return;
    clearInterval(pointerFallbackTimer);
    pointerFallbackTimer = null;
  }

  /** 建窗口时的固定参数（与渲染端约定的透明置顶小窗）。 */
  function windowOptions(size, area) {
    return {
      ...size,
      x: area.x, // 初始左上角；renderer 首帧按配置角落/位置校正
      y: area.y,
      show: false,
      useContentSize: true,
      // macOS 默认会把已显示窗口的 y 钳到菜单栏下沿；局部画布的透明余量必须允许伸出屏幕
      enableLargerThanScreen: true,
      transparent: true,
      frame: false,
      alwaysOnTop: currentDisplayPriority !== 'normal',
      skipTaskbar: true,
      // 任务栏按钮万一还是冒出来（唤醒后重建），至少显示宠物图标而不是 Electron 默认原子图
      icon: process.env.DSH_PET_CONTENT_ICON || path.join(helperDir, '..', '..', 'assets', 'logo.png'),
      resizable: false,
      hasShadow: false,
      // 可聚焦：对话输入框/菜单需要焦点才能打字；显示用 showInactive()，不打断其它应用
      focusable: true,
      webPreferences: {
        preload: path.join(helperDir, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        paintWhenInitiallyHidden: false,
        // 初始可见时关闭节流；窗口 hide/minimize 后由 syncWindowVisibility 动态开启。
        backgroundThrottling: true,
        spellcheck: false,
      },
    };
  }

  /** 一只宠物一个窗口；返回窗口，泵与清理都在这里装好。 */
  function createPetWindow(pet, geo, scale, startupDelayMs = 0) {
    const win = new BrowserWindow(windowOptions(petWindowSize(pet.size * scale), geo.hull));
    windowToPetId.set(win.id, pet.id);
    displayClipZoomFactors.set(win, scale);
    win.setAlwaysOnTop(currentDisplayPriority !== 'normal', topmostLevel(process.platform));
    win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen:
        process.platform === 'win32' ||
        (currentDisplayPriority !== 'hide-on-fullscreen' &&
          currentDisplayPriority !== 'hide-on-fullscreen-or-maximized'),
    });
    const windowVisibility = createWindowVisibilityMonitor(win, sendToWindow);
    win.webContents.once('destroyed', () => onPetRendererGone(pet.id));
    // 屏蔽 Electron 默认右键菜单：右键菜单由渲染端统一自绘，绝无双菜单
    win.webContents.on('context-menu', (event) => event.preventDefault());
    // 页面级缩放与渲染端 CONFIG.scale 同源；show:false 的窗口 zoomFactor 不生效，须加载后设置
    win.webContents.on('did-finish-load', () => {
      win.webContents.setZoomFactor(scale);
      windowVisibility.sync();
    });
    setWindowIgnore(win, true);
    win.on('show', () => keepOffTaskbar(win));
    win.once('ready-to-show', () => {
      keepOffTaskbar(win);
      if (lastRequestedBounds.has(win.id)) showPetWindow(win);
    });
    // 兜底显示：paintWhenInitiallyHidden:false 时可能不产出首帧，ready-to-show 永不触发；
    // 若首条 pet:set-bounds 超时未到也在此兜底放行，避免窗口永久隐藏。
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        if (!win.isDestroyed() && !win.isVisible()) {
          if (!lastRequestedBounds.has(win.id)) {
            const b = win.getContentBounds();
            lastRequestedBounds.set(win.id, formatBoundsKey(b));
          }
          showPetWindow(win);
        }
      }, 1500);
    });
    const stopTopmostWatchdog = startTopmostWatchdog({
      win,
      shouldReassertTopmost,
      topmostLevel,
      isPaused: () => pointerFallbackPaused,
      getDisplayPriority: () => currentDisplayPriority,
    });
    const stopExternalMoveWatcher = attachExternalMoveWatcher({
      win,
      tracker: externalMoveTracker,
      isReady: () => lastRequestedBounds.has(win.id),
      isSuppressed: () => Boolean(inputBusy.get(win.id)) || externalMoveSuppressPredicate(win),
      onExternalMove: (bounds) => {
        lastRequestedBounds.set(win.id, formatBoundsKey(bounds));
        updateWindowDisplayShape(win, bounds);
        sendToWindow(win, 'pet:external-move', bounds);
      },
    });
    win.on('closed', () => {
      windowToPetId.delete(win.id);
      rendererLoads.delete(win.id);
      if (windows.get(pet.id) === win) {
        onPetClosed(pet.id);
        windows.delete(pet.id);
        petWindowSizes.delete(pet.id);
        petStates.delete(pet.id);
        broadcastPetStates();
      }
      if (windows.size === 0) stopPointerFallbackLoop();
      stopTopmostWatchdog();
      stopExternalMoveWatcher();
      windowVisibility.stop();
      lastRequestedBounds.delete(win.id);
      winMargins.delete(win.id);
      windowIgnore.delete(win.id);
      inputBusy.delete(win.id);
      inputRegions.delete(win.id);
      offBodyMs.delete(win.id);
      lastPointerZone.delete(win.id);
      reportedBounds.delete(win.id);
      displayVisual.removeWindow(win);
    });
    const rendererLoad = win.loadFile(path.join(helperDir, 'index.html'), {
      query: windowQuery(pet, geo, scale, startupDelayMs),
    });
    rendererLoads.set(win.id, rendererLoad);
    rendererLoad.catch((error) => {
      if (isAbortedNavigationError(error) || win.isDestroyed()) return;
      console.error(`[dsh-pet-desktop-helper] page load failed (${pet.id}):`, error);
      win.destroy();
    });
    return win;
  }

  /** 渲染端首帧需要的全部参数：几何逐屏注入，运行期变化再经 pet:displays 推送。 */
  function windowQuery(pet, geo, scale, startupDelayMs = 0) {
    return {
      ...buildCommonWindowQuery({ isBridge, openTarget, scale, geo }),
      petId: String(pet.id),
      startupDelayMs: String(startupDelayMs),
      // X11 的窗口管理器把普通窗口钳在工作区内，窗口探不出屏幕；Windows / macOS 没这个限制。
      // 渲染端据此决定要不要把钳掉的量转成本体在窗口内的偏移（见 fitWindow）。
      isWindowClampedToWorkArea: process.platform === 'linux' ? '1' : '0',
    };
  }

  /** 仅重建单只异常宠物窗口：先登记新窗再销毁旧窗，避免旧窗 closed 清理误删新窗表项。 */
  function rebuildPetWindow(petId, reason = 'health-check') {
    const size = petWindowSizes.get(petId);
    if (!(Number.isFinite(size) && size > 0)) return false;
    const prevWin = windows.get(petId);
    const nextWin = createPetWindow({ id: petId, size }, deskGeometry(), dpi.petScale());
    windows.set(petId, nextWin);
    if (prevWin && !prevWin.isDestroyed()) {
      try {
        prevWin.destroy();
      } catch (e) {
        console.error(
          '[dsh-pet-desktop-helper] unhealthy window destroy failed:',
          String(e && e.message ? e.message : e),
        );
      }
    }
    broadcastPetStates();
    startPointerFallbackLoop();
    startTaskbarWatchdog();
    console.error(`[dsh-pet-desktop-helper] rebuilt unhealthy pet window pet=${petId} reason=${reason}`);
    return true;
  }

  /** 拓扑稳定后逐窗核对最小化、尺寸/DPI 畸变、缩放漂移与离屏状态，优先软恢复，失败则单窗重建。 */
  function verifyWindowHealth() {
    const displays = typeof screen.getAllDisplays === 'function' ? screen.getAllDisplays() : [];
    const scale = dpi.petScale();
    const actions = [];
    for (const [petId, win] of [...windows.entries()]) {
      if (!win || win.isDestroyed() || !lastRequestedBounds.has(win.id)) continue;
      const size = petWindowSizes.get(petId);
      const expectedSize = Number.isFinite(size) && size > 0 ? petWindowSize(size * scale) : null;
      const result = windowHealthChecker.checkAndHeal({
        petId,
        win,
        expectedBounds: reportedBounds.get(win.id) || null,
        expectedSize,
        displays,
        expectedScale: scale,
        menuExpanded: Boolean(menuExpandedPredicate(win)),
        markProgrammaticBounds,
        onRebuild: rebuildPetWindow,
      });
      if (result.status !== 'ok') {
        actions.push({ petId, status: result.status, reason: result.reason });
        if (result.status === 'healed') {
          const bounds = win.getContentBounds();
          lastRequestedBounds.set(win.id, formatBoundsKey(bounds));
          updateWindowDisplayShape(win, bounds);
          console.error(`[dsh-pet-desktop-helper] healed pet window pet=${petId} reason=${result.reason}`);
        }
      }
    }
    return actions;
  }

  /** 热重载前先让各窗口把尚未发出的姿态记忆冲刷到宿主，防止重载后退回旧位置。 */
  function flushPoses() {
    return flushWindowPoses(windows.values());
  }

  /** 按 DSH_PET_PETS 建齐所有窗口。 */
  function createPetWindows() {
    const geo = deskGeometry();
    const scale = dpi.petScale();
    const pets = petsFromEnv();
    const startupDelays = createStartupStagger(pets);
    for (const pet of pets) {
      windows.set(pet.id, createPetWindow(pet, geo, scale, startupDelays.get(pet.id) || 0));
      petWindowSizes.set(pet.id, pet.size);
    }
    startPointerFallbackLoop();
    startTaskbarWatchdog();
  }

  /**
   * 保存配置后的增量应用：
   * - 配置型改动：刷新现有渲染端；
   * - 新增宠物：只创建新窗口；
   * - 删除或尺寸变化：只替换受影响窗口。
   */
  async function reconcilePetWindows(pets = petsFromEnv(), { reloadUnchanged = true } = {}) {
    const geo = deskGeometry();
    const scale = dpi.petScale();
    const plan = planWindowReconcile(pets, petWindowSizes, { reloadUnchanged });
    const appearanceDelays = createStartupStagger([...plan.reload, ...plan.replace]);
    const previous = new Map(windows);
    const next = new Map(previous);

    for (const id of plan.remove) next.delete(id);
    for (const pet of plan.reload) {
      const win = previous.get(pet.id);
      if (win && !win.isDestroyed()) {
        // 用当前最新桌面几何与缩放重新 loadFile，避免 win.webContents.reload() 复用建窗时的旧 URL query
        lastRequestedBounds.delete(win.id);
        reportedBounds.delete(win.id);
        const rendererLoad = win.loadFile(path.join(helperDir, 'index.html'), {
          query: windowQuery(pet, geo, scale, appearanceDelays.get(pet.id) || 0),
        });
        rendererLoads.set(win.id, rendererLoad);
        rendererLoad.catch((error) => {
          if (isAbortedNavigationError(error) || win.isDestroyed()) return;
          console.error(`[dsh-pet-desktop-helper] page reload failed (${pet.id}):`, error);
        });
      }
    }
    for (const pet of plan.replace) {
      next.set(pet.id, createPetWindow(pet, geo, scale, appearanceDelays.get(pet.id) || 0));
    }

    await Promise.all(
      plan.remove.map((id) => {
        const win = previous.get(id);
        return win && !win.isDestroyed() ? fadeOutWindow(win) : Promise.resolve(false);
      }),
    );

    windows.clear();
    petWindowSizes.clear();
    for (const pet of pets) {
      const win = next.get(pet.id);
      if (!win) continue;
      windows.set(pet.id, win);
      petWindowSizes.set(pet.id, pet.size);
    }

    for (const id of plan.remove) {
      const win = previous.get(id);
      if (!win) continue;
      onPetClosed(id);
      petStates.delete(id);
      try {
        win.destroy();
      } catch (e) {
        console.error(
          '[dsh-pet-desktop-helper] replaced window destroy failed:',
          String(e && e.message ? e.message : e),
        );
      }
    }
    broadcastPetStates();
    if (windows.size > 0) startPointerFallbackLoop();
    else stopPointerFallbackLoop();
    startTaskbarWatchdog();
    return {
      reloaded: plan.reload.map((pet) => pet.id),
      replaced: plan.replace.map((pet) => pet.id),
      removed: plan.remove,
    };
  }

  /** 等待当前桌宠窗口完成导航，确保配置重载后的渲染端已重新注册 IPC 监听。 */
  function waitForRendererReady() {
    const currentWindows = [...new Set(windows.values())].filter((win) => win && !win.isDestroyed());
    return Promise.all(
      currentWindows.map((win) => {
        const rendererLoad = rendererLoads.get(win.id);
        if (!rendererLoad) return Promise.resolve();
        let timeout;
        return Promise.race([
          rendererLoad,
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error('等待桌宠窗口重新加载超时')), 15_000);
          }),
        ]).finally(() => clearTimeout(timeout));
      }),
    );
  }

  /**
   * 关掉当前全部宠物窗口。
   *
   * 不先关掉的话旧窗口会留在桌面上（Map 里被覆盖的只是引用）。两种模式都调它：应用模式改显示
   * 位置时重建一次，主屏缩放自查发现缓存过期时也重建一次。
   */
  function closeAllPetWindows() {
    for (const win of windows.values()) {
      try {
        win.destroy();
      } catch (e) {
        console.error('[dsh-pet-desktop-helper] window destroy failed:', String(e && e.message ? e.message : e));
      }
    }
    stopPointerFallbackLoop();
    windows.clear();
    rendererLoads.clear();
    windowToPetId.clear();
    petWindowSizes.clear();
    petStates.clear();
    clearPetStateTimer();
  }

  /** 更新窗口层级；全屏窗口隐藏交给 main/display-priority.js 按显示器判定。 */
  function setDisplayPriority(priority) {
    currentDisplayPriority = priority;
    applyDisplayPriorityToWindows(windows.values(), priority, topmostLevel);
    displayVisual.setDisplayPriority(priority);
  }

  return {
    state: {
      windows,
      windowToPetId,
      lastRequestedBounds,
      winMargins,
      windowIgnore,
      inputBusy,
      inputRegions,
      offBodyMs,
      petStates,
    },
    uniqueWindows: () => [...windows.values()].filter((win) => win && !win.isDestroyed()),
    create: createPetWindows,
    reconcile: reconcilePetWindows,
    waitForRendererReady,
    closeAll: closeAllPetWindows,
    geometry: deskGeometry,
    setWindowIgnore,
    updatePetState,
    broadcastPetStates,
    keepOffTaskbar,
    stopTaskbarWatchdog,
    setDisplayPriority,
    setOccludedDisplayAreas,
    fadeOutPets,
    restorePetOpacity,
    updateWindowDisplayShape,
    markProgrammaticBounds,
    rebuildPetWindow,
    verifyWindowHealth,
    flushPoses,
    setExternalMoveSuppressor: (fn) => {
      externalMoveSuppressPredicate = typeof fn === 'function' ? fn : () => false;
    },
    setMenuExpandedChecker: (fn) => {
      menuExpandedPredicate = typeof fn === 'function' ? fn : () => false;
    },
    setPointerFallbackPaused: (paused) => {
      pointerFallbackPaused = paused;
    },
  };
}

module.exports = { createWindows };
