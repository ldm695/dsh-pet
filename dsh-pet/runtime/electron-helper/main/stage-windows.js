'use strict';
/**
 * 每块显示器 1 个透明舞台窗口管理器（DSH_PET_STAGE_MODE=per-display）：
 * 无论桌面上有多少只宠物，每块活动显示器只维护 1 个透明置顶 BrowserWindow；
 * `state.windows` 仍保留 `petId -> BrowserWindow` 映射，确保 work-status / notifications / ipc 零侵入兼容。
 *
 * 职责边界：
 * 1. 按显示器创建/同步/销毁舞台窗口，并维护 petId -> displayId 归属；
 * 2. 汇总单窗内全部宠物的命中矩形与控件矩形，驱动统一点击穿透与 60ms 兜底泵；
 * 3. 当某舞台窗处于非穿透/聚焦（打开菜单/聊天/待办）时，仅用 win.setShape 裁出宠物与浮层矩形，
 *    从根源避免 Windows DWM 全屏盖住视频窗导致的黑屏；
 * 4. 整窗级按屏全屏隐藏（单屏被全屏游戏/视频遮挡时整窗淡出 hide，同屏所有宠物自动进无头模式）；
 * 5. 转发多屏间的宠物归属交接（pet:stage-transfer -> pet:stage-adopt）与跨屏拖拽幽灵预览。
 * @module dsh-pet/runtime/electron-helper/main/stage-windows
 */
const path = require('node:path');
const { TOPMOST_WATCHDOG_ENABLED, TOPMOST_WATCHDOG_TICK_MS } = require('../topmost-watchdog.js');
const { FULLSCREEN_FADE_MS, SHOW_SETTLE_MS } = require('./display-visual-controller.js');
const { rectsIntersect } = require('./display-topology-guard.js');
const { TRAY_HIDE_FADE_MS, fadeOutWindow, fadeInWindow } = require('./window-fade.js');
const { isAbortedNavigationError, sendToWindow } = require('./window-send.js');
const {
  applyDisplayPriorityToWindows,
  buildCommonWindowQuery,
  buildCurrentDeskGeometry,
  createPetStateBroadcaster,
  createStartupStagger,
  createTaskbarWatchdog,
  flushWindowPoses,
  petsFromEnv,
} = require('./window-common.js');

const POINTER_POLL_MS = 60;
const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x00000080;
const WS_EX_APPWINDOW = 0x00040000;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOZORDER = 0x0004;
const SWP_NOACTIVATE = 0x0010;
const SWP_FRAMECHANGED = 0x0020;
const STAGE_FALLBACK_OPACITY = 254 / 255;

let win32ToolStyleApi = undefined;

/**
 * 延迟加载 Win32 user32 扩展样式接口：
 * 给全屏透明舞台窗加上 WS_EX_TOOLWINDOW 后，抖音/浏览器等 Chromium 应用的
 * NativeWindowOcclusionTrackerWin 会在遮挡判定里直接跳过本窗，避免拖动或点击时被误判为全屏遮挡而卡死画面。
 */
function getWin32ToolStyleApi() {
  if (win32ToolStyleApi !== undefined) return win32ToolStyleApi;
  if (process.platform !== 'win32') {
    win32ToolStyleApi = null;
    return null;
  }
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    win32ToolStyleApi = {
      getWindowLong: user32.func('int32_t __stdcall GetWindowLongW(uintptr_t hWnd, int32_t nIndex)'),
      setWindowLong: user32.func('int32_t __stdcall SetWindowLongW(uintptr_t hWnd, int32_t nIndex, int32_t dwNewLong)'),
      setWindowPos: user32.func(
        'int32_t __stdcall SetWindowPos(uintptr_t hWnd, uintptr_t hWndInsertAfter, int32_t X, int32_t Y, int32_t cx, int32_t cy, uint32_t uFlags)',
      ),
    };
  } catch (error) {
    console.warn(
      '[dsh-pet stage] win32 WS_EX_TOOLWINDOW init failed, falling back to opacity:',
      String(error?.message || error),
    );
    win32ToolStyleApi = null;
  }
  return win32ToolStyleApi;
}

function ensureStageToolWindowStyle(win) {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return false;
  const api = getWin32ToolStyleApi();
  if (!api) {
    try {
      if (
        typeof win.setOpacity === 'function' &&
        (typeof win.getOpacity !== 'function' || win.getOpacity() > STAGE_FALLBACK_OPACITY)
      ) {
        win.setOpacity(STAGE_FALLBACK_OPACITY);
      }
    } catch {
      /* ignore fallback failure */
    }
    return false;
  }
  const buf = win.getNativeWindowHandle();
  if (!buf || buf.length < 4) return false;
  try {
    const hwnd = buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0));
    if (hwnd === 0n) return false;
    const cur = api.getWindowLong(hwnd, GWL_EXSTYLE) >>> 0;
    const next = ((cur | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW) >>> 0;
    if (next === cur) return true;
    api.setWindowLong(hwnd, GWL_EXSTYLE, next | 0);
    api.setWindowPos(hwnd, 0n, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    return true;
  } catch (error) {
    console.warn('[dsh-pet stage] apply WS_EX_TOOLWINDOW failed:', String(error?.message || error));
    return false;
  }
}

function pointInRects(x, y, rects) {
  if (!Array.isArray(rects) || rects.length === 0) return false;
  for (const r of rects) {
    if (x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height) return true;
  }
  return false;
}

function normalizeRectList(list, maxW, maxH) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (!item) continue;
    const rawX = Number(item.x);
    const rawY = Number(item.y);
    const rawW = Number(item.width);
    const rawH = Number(item.height);
    if (![rawX, rawY, rawW, rawH].every(Number.isFinite) || rawW <= 0 || rawH <= 0) continue;
    const x0 = Math.max(0, Math.floor(rawX));
    const y0 = Math.max(0, Math.floor(rawY));
    const x1 = Number.isFinite(maxW) ? Math.min(Math.round(maxW), Math.ceil(rawX + rawW)) : Math.ceil(rawX + rawW);
    const y1 = Number.isFinite(maxH) ? Math.min(Math.round(maxH), Math.ceil(rawY + rawH)) : Math.ceil(rawY + rawH);
    if (x1 > x0 && y1 > y0) {
      out.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
    }
  }
  return out;
}

function createStageWindows({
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
  onPetClosed = () => {},
  onPetRendererGone = () => {},
}) {
  /** 兼容主进程其它模块的映射表：petId -> 承载它的舞台 BrowserWindow */
  const windows = new Map();
  /** 舞台表：displayId(string) -> BrowserWindow */
  const stageWindows = new Map();
  /** 舞台元信息：win.id -> { displayId, displayIndex, bounds } */
  const stageMeta = new Map();
  /** 窗口穿透镜像：win.id -> boolean */
  const windowIgnore = new Map();
  /** 每块屏舞台的交互区域汇总：win.id -> { dragging, modalOpen, hitRects, controlRects, shapeRects } */
  const stageRegions = new Map();
  /** 每块屏上一次光标是否命中任意宠物/控件 */
  const lastStageHit = new Map();
  /** 每块屏原生 setShape 去重签名：win.id -> string */
  const shapeSignatures = new Map();
  /** 每块屏当前是否被全屏遮挡隐藏：displayId -> boolean */
  const occludedDisplayFlags = new Map();
  /** 每块屏显隐过渡序号：displayId -> number，防止连续切换全屏/恢复时旧定时覆盖新状态 */
  const occlusionSeq = new Map();
  /** 已完成 bootStageMode 并注册 pet:stage-adopt 监听的舞台窗 win.id 集合 */
  const readyStageWindows = new Set();
  /** 尚未就绪的新建/重载舞台窗的待接管宠物队列：win.id -> Map<petId, payload> */
  const pendingStageAdopts = new Map();
  /** 跨屏碰撞站场：petId -> { x, y, vx, vy, size, bottomPad } */
  const petStates = new Map();
  /** 当前配置的宠物列表 */
  let currentPets = [];
  /** 兼容接口的占位表 */
  const windowToPetId = new Map();
  const lastRequestedBounds = new Map();
  const winMargins = new Map();
  const inputBusy = new Map();
  const inputRegions = new Map();

  let currentDisplayPriority = displayPriority;
  let pointerFallbackPaused = false;
  let occludedAreas = [];
  let fullscreenTransitionSeq = 0;
  let pointerFallbackTimer = null;

  function uniqueStageWindows() {
    return [...stageWindows.values()].filter((win) => win && !win.isDestroyed());
  }

  const deskGeometry = () => buildCurrentDeskGeometry(buildDeskGeometry, screen);

  function stageWindowBounds(display) {
    const rawH = Math.max(1, Math.round(display.bounds.height));
    // Windows 上让舞台窗高度比显示器少 1px，避免无边框置顶窗与 rcMonitor 完全重合触发
    // Shell_TrayWnd 全屏/AppBar 重算（导致恢复显示时任务栏弹出一下再缩回），同时让出底部 1px 触发边。
    const height = process.platform === 'win32' && rawH > 1 ? rawH - 1 : rawH;
    return {
      x: Math.round(display.bounds.x),
      y: Math.round(display.bounds.y),
      width: Math.max(1, Math.round(display.bounds.width)),
      height,
    };
  }

  function reassertTaskbar(win) {
    if (!win || win.isDestroyed()) return;
    // 已成功应用 WS_EX_TOOLWINDOW 的舞台窗原生不入任务栏；反复发 ITaskbarList::DeleteTab 会促使
    // explorer.exe 刷新任务栏状态，在自动隐藏任务栏模式下诱发任务栏短暂弹出。
    if (process.platform === 'win32' && ensureStageToolWindowStyle(win)) return;
    win.setSkipTaskbar(true);
  }

  function keepOffTaskbar(win) {
    if (!win || win.isDestroyed()) return;
    if (process.platform === 'win32' && ensureStageToolWindowStyle(win)) return;
    reassertTaskbar(win);
    setTimeout(() => reassertTaskbar(win), 0);
  }

  const taskbarWatchdog = createTaskbarWatchdog({
    enabled: taskbarWatchdogEnabled,
    getWindows: uniqueStageWindows,
    reassert: reassertTaskbar,
  });

  function startTaskbarWatchdog() {
    taskbarWatchdog.start();
  }

  function stopTaskbarWatchdog() {
    stopPointerFallbackLoop();
    taskbarWatchdog.stop();
  }

  /**
   * 防 Windows DWM 视频黑屏：
   * 仅当舞台窗非穿透、非拖拽且存在打开的浮层（菜单/聊天/待办）时，将原生 Region 裁成宠物+控件矩形并集；
   * 拖拽或普通点击聚焦绝不裁切（避免冻住静态矩形导致拖拽中宠物被裁切消失），恢复穿透后还原整屏 Region。
   */
  function syncStageShape(win) {
    if (process.platform !== 'win32' || !win || win.isDestroyed() || typeof win.setShape !== 'function') return;
    const meta = stageMeta.get(win.id);
    if (!meta) return;
    const ignoring = windowIgnore.get(win.id) !== false;
    const region = stageRegions.get(win.id);
    const needClippedShape = !ignoring && region?.modalOpen === true && region?.dragging !== true;
    let rects;
    if (needClippedShape && region?.shapeRects?.length > 0) {
      rects = region.shapeRects;
    } else {
      rects = [
        {
          x: 0,
          y: 0,
          width: Math.max(1, Math.round(meta.bounds.width)),
          height: Math.max(1, Math.round(meta.bounds.height)),
        },
      ];
    }
    const sig = JSON.stringify(rects);
    if (shapeSignatures.get(win.id) === sig) return;
    shapeSignatures.set(win.id, sig);
    try {
      win.setShape(rects);
    } catch (error) {
      console.warn('[dsh-pet stage] setShape failed:', String(error?.message || error));
    }
  }

  function setWindowIgnore(win, ignore) {
    if (!win || win.isDestroyed()) return;
    const next = Boolean(ignore);
    if (windowIgnore.get(win.id) === next) return;
    win.setIgnoreMouseEvents(next, { forward: true });
    windowIgnore.set(win.id, next);
    ensureStageToolWindowStyle(win);
    syncStageShape(win);
  }

  function tickPointerFallback() {
    if (pointerFallbackPaused) return;
    const list = uniqueStageWindows();
    if (list.length === 0) {
      stopPointerFallbackLoop();
      return;
    }
    const point = dpi.currentPointer();
    for (const win of list) {
      if (!win.isVisible()) continue;
      const meta = stageMeta.get(win.id);
      if (!meta) continue;
      const region = stageRegions.get(win.id) || {
        dragging: false,
        modalOpen: false,
        hitRects: [],
        controlRects: [],
        shapeRects: [],
      };
      const ignoring = windowIgnore.get(win.id) !== false;
      if (region.dragging) {
        if (ignoring) setWindowIgnore(win, false);
        continue;
      }
      const lx = point.x - meta.bounds.x;
      const ly = point.y - meta.bounds.y;
      const insideStage = lx >= 0 && lx < meta.bounds.width && ly >= 0 && ly < meta.bounds.height;
      const inHit = insideStage && pointInRects(lx, ly, region.hitRects);
      const inControl = insideStage && pointInRects(lx, ly, region.controlRects);
      const interactive = inHit || inControl;
      const prevHit = lastStageHit.get(win.id) === true;
      lastStageHit.set(win.id, inHit);
      if (prevHit && !inHit && !region.modalOpen) {
        sendToWindow(win, 'pet:pointer-left');
      }
      const nextIgnore = !interactive;
      if (nextIgnore !== ignoring) setWindowIgnore(win, nextIgnore);
      else syncStageShape(win);
    }
  }

  function startPointerFallbackLoop() {
    if (pointerFallbackTimer || stageWindows.size === 0) return;
    pointerFallbackTimer = setInterval(tickPointerFallback, POINTER_POLL_MS);
    pointerFallbackTimer.unref?.();
  }

  function stopPointerFallbackLoop() {
    if (!pointerFallbackTimer) return;
    clearInterval(pointerFallbackTimer);
    pointerFallbackTimer = null;
  }

  function startTopmostWatchdog(win) {
    let lastTopmostAssertMs = Date.now();
    const topmostTimer = setInterval(() => {
      const nowMs = Date.now();
      const due = shouldReassertTopmost(
        {
          nowMs,
          lastAssertMs: lastTopmostAssertMs,
          destroyed: win.isDestroyed(),
          visible: win.isVisible(),
          paused: pointerFallbackPaused,
        },
        TOPMOST_WATCHDOG_ENABLED,
      );
      if (!due || currentDisplayPriority === 'normal') return;
      lastTopmostAssertMs = nowMs;
      win.setAlwaysOnTop(true, topmostLevel(process.platform));
    }, TOPMOST_WATCHDOG_TICK_MS);
    return () => clearInterval(topmostTimer);
  }

  const {
    broadcastPetStates,
    updatePetState,
    clearTimer: clearPetStateTimer,
  } = createPetStateBroadcaster({
    petStates,
    getTargetWindows: uniqueStageWindows,
    getWindowCount: () => stageWindows.size,
    // 单屏时全部宠物已在同一渲染进程内共享内存，无需再跨进程广播碰撞状态。
    skipSingleWindowBroadcast: true,
  });

  function isDisplayOccluded(bounds) {
    if (!bounds || occludedAreas.length === 0) return false;
    return occludedAreas.some((area) => {
      if (!rectsIntersect(bounds, area)) return false;
      const ix = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
      const iy = Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
      return ix * iy >= bounds.width * bounds.height * 0.5;
    });
  }

  async function applyDisplayOcclusion(win, displayId, occluded) {
    if (!win || win.isDestroyed()) return;
    const prev = occludedDisplayFlags.get(displayId) === true;
    if (prev === occluded && ((occluded && !win.isVisible()) || (!occluded && win.isVisible()))) return;
    occludedDisplayFlags.set(displayId, occluded);
    const seq = (occlusionSeq.get(displayId) || 0) + 1;
    occlusionSeq.set(displayId, seq);
    const isCurrent = () =>
      !win.isDestroyed() && occlusionSeq.get(displayId) === seq && occludedDisplayFlags.get(displayId) === occluded;
    if (occluded) {
      sendToWindow(win, 'pet:fullscreen-visibility-transition', {
        id: ++fullscreenTransitionSeq,
        hidden: true,
        transitioning: win.isVisible(),
        durationMs: win.isVisible() ? FULLSCREEN_FADE_MS : 0,
      });
      if (win.isVisible()) {
        await fadeOutWindow(win, { durationMs: FULLSCREEN_FADE_MS, shouldContinue: isCurrent });
        if (isCurrent()) {
          win.hide();
          sendToWindow(win, 'pet:fullscreen-visibility-transition', {
            id: ++fullscreenTransitionSeq,
            hidden: true,
            transitioning: false,
            durationMs: 0,
          });
        }
      }
      return;
    }
    const targetOpacity = ensureStageToolWindowStyle(win) ? 1 : STAGE_FALLBACK_OPACITY;
    if (!win.isVisible()) {
      // 在 showInactive() 前保持原生窗口不透明度为 0，并等待 SHOW_SETTLE_MS 让 Windows 系统自带的
      // ShowWindow 展开过渡动画在不可见状态下播完，再由 fadeInWindow 平滑渐显，彻底屏蔽系统叠加动画。
      if (typeof win.setOpacity === 'function') {
        try {
          win.setOpacity(0);
        } catch {
          /* ignore opacity failure */
        }
      }
      // 在 showInactive() 之前再次确认 WS_EX_TOOLWINDOW，防止 setOpacity(0) 修改扩展样式后在 show 瞬间触发 SWP_FRAMECHANGED。
      ensureStageToolWindowStyle(win);
      win.showInactive();
      keepOffTaskbar(win);
      // 窗口仍为 0 透明期间先通知渲染端退出无头态并预解码首帧，淡入开始即直接出画，避免闪出隐藏前残留帧。
      sendToWindow(win, 'pet:fullscreen-visibility-transition', {
        id: ++fullscreenTransitionSeq,
        hidden: false,
        transitioning: false,
        durationMs: 0,
      });
      await new Promise((resolve) => setTimeout(resolve, SHOW_SETTLE_MS));
      if (!isCurrent()) return;
      await fadeInWindow(win, {
        durationMs: FULLSCREEN_FADE_MS,
        targetOpacity,
        shouldContinue: isCurrent,
      });
      return;
    }
    sendToWindow(win, 'pet:fullscreen-visibility-transition', {
      id: ++fullscreenTransitionSeq,
      hidden: false,
      transitioning: false,
      durationMs: 0,
    });
    if (typeof win.getOpacity === 'function' && win.getOpacity() < targetOpacity) {
      await fadeInWindow(win, {
        durationMs: FULLSCREEN_FADE_MS,
        targetOpacity,
        shouldContinue: isCurrent,
      });
    }
  }

  function getOccludedDisplayIndexes() {
    const indexes = [];
    if (
      currentDisplayPriority !== 'hide-on-fullscreen' &&
      currentDisplayPriority !== 'hide-on-fullscreen-or-maximized'
    ) {
      return indexes;
    }
    for (const win of stageWindows.values()) {
      const meta = stageMeta.get(win.id);
      if (meta && isDisplayOccluded(meta.bounds)) indexes.push(meta.displayIndex);
    }
    return indexes;
  }

  function setOccludedDisplayAreas(areas) {
    occludedAreas = Array.isArray(areas) ? areas.filter((a) => a && a.width > 0 && a.height > 0) : [];
    const occludedIndexes = [];
    const transitions = [];
    for (const [displayId, win] of stageWindows.entries()) {
      const meta = stageMeta.get(win.id);
      if (!meta) continue;
      const occluded =
        (currentDisplayPriority === 'hide-on-fullscreen' ||
          currentDisplayPriority === 'hide-on-fullscreen-or-maximized') &&
        isDisplayOccluded(meta.bounds);
      if (occluded) occludedIndexes.push(meta.displayIndex);
      transitions.push([win, displayId, occluded]);
    }
    // 先把最新遮挡屏列表广播给所有舞台窗，再发起淡出隐藏，确保各屏渲染端决策跨缝移交时状态一致。
    for (const win of uniqueStageWindows()) {
      sendToWindow(win, 'pet:occluded-displays', occludedIndexes);
    }
    for (const [win, displayId, occluded] of transitions) {
      void applyDisplayOcclusion(win, displayId, occluded);
    }
  }

  function stageQuery(display, displayIndex, primaryId, geo, scale, pets, hotAdded = false, startupDelays = null) {
    const bounds = stageWindowBounds(display);
    return {
      ...buildCommonWindowQuery({ isBridge, openTarget, scale, geo }),
      stageMode: '1',
      stageDisplayId: String(display.id),
      stageDisplayIndex: String(displayIndex),
      stagePrimary: display.id === primaryId ? '1' : '0',
      stageHotAdded: hotAdded ? '1' : '0',
      stageStartDelays: JSON.stringify(startupDelays ? Object.fromEntries(startupDelays) : {}),
      stageX: String(bounds.x),
      stageY: String(bounds.y),
      stageW: String(bounds.width),
      stageH: String(bounds.height),
      petIds: JSON.stringify(pets.map((p) => p.id)),
      displayIds: JSON.stringify(geo.displayIds || []),
      isWindowClampedToWorkArea: '0',
    };
  }

  function createStageWindow(
    display,
    displayIndex,
    primaryId,
    geo,
    scale,
    pets,
    { hotAdded = false, startupDelays = null } = {},
  ) {
    const bounds = stageWindowBounds(display);
    const displayId = String(display.id);
    const win = new BrowserWindow({
      ...bounds,
      show: false,
      useContentSize: true,
      enableLargerThanScreen: true,
      transparent: true,
      frame: false,
      alwaysOnTop: currentDisplayPriority !== 'normal',
      skipTaskbar: true,
      icon: process.env.DSH_PET_CONTENT_ICON || path.join(helperDir, '..', '..', 'assets', 'logo.png'),
      resizable: false,
      hasShadow: false,
      focusable: true,
      webPreferences: {
        preload: path.join(helperDir, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        paintWhenInitiallyHidden: false,
        backgroundThrottling: true,
        spellcheck: false,
      },
    });
    stageMeta.set(win.id, { displayId, displayIndex, bounds });
    ensureStageToolWindowStyle(win);
    win.setAlwaysOnTop(currentDisplayPriority !== 'normal', topmostLevel(process.platform));
    win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen:
        process.platform === 'win32' ||
        (currentDisplayPriority !== 'hide-on-fullscreen' &&
          currentDisplayPriority !== 'hide-on-fullscreen-or-maximized'),
    });
    win.webContents.setBackgroundThrottling(false);

    let lastWindowHidden = null;
    const syncWindowVisibility = () => {
      if (win.isDestroyed()) return;
      const hidden = !win.isVisible() || win.isMinimized();
      if (hidden !== lastWindowHidden) {
        lastWindowHidden = hidden;
        win.webContents.setBackgroundThrottling(hidden);
        sendToWindow(win, 'pet:window-visibility', { hidden });
      }
    };
    for (const eventName of ['show', 'hide', 'minimize', 'restore']) win.on(eventName, syncWindowVisibility);
    const windowVisibilityTimer = setInterval(syncWindowVisibility, 1000);
    windowVisibilityTimer.unref?.();

    win.webContents.once('destroyed', () => {
      for (const [petId, owner] of [...windows.entries()]) {
        if (owner === win) onPetRendererGone(petId);
      }
    });
    win.webContents.on('context-menu', (event) => event.preventDefault());
    win.webContents.on('did-finish-load', () => {
      win.webContents.setZoomFactor(scale);
      win.setContentBounds(bounds, false);
      syncWindowVisibility();
      sendToWindow(win, 'pet:occluded-displays', getOccludedDisplayIndexes());
    });
    setWindowIgnore(win, true);
    win.on('show', () => {
      ensureStageToolWindowStyle(win);
      keepOffTaskbar(win);
    });
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      win.setContentBounds(bounds, false);
      ensureStageToolWindowStyle(win);
      keepOffTaskbar(win);
      if (isDisplayOccluded(bounds)) {
        occludedDisplayFlags.set(displayId, true);
        sendToWindow(win, 'pet:fullscreen-visibility-transition', {
          id: ++fullscreenTransitionSeq,
          hidden: true,
          transitioning: false,
          durationMs: 0,
        });
      } else {
        win.showInactive();
      }
    });
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        if (!win.isDestroyed() && !win.isVisible() && !isDisplayOccluded(bounds)) {
          win.setContentBounds(bounds, false);
          ensureStageToolWindowStyle(win);
          win.showInactive();
          keepOffTaskbar(win);
        }
      }, 600);
    });

    const stopTopmostWatchdog = startTopmostWatchdog(win);
    win.on('closed', () => {
      if (stageWindows.get(displayId) === win) stageWindows.delete(displayId);
      for (const [petId, owner] of [...windows.entries()]) {
        if (owner === win) {
          windows.delete(petId);
          petStates.delete(petId);
          onPetClosed(petId);
        }
      }
      stageMeta.delete(win.id);
      windowIgnore.delete(win.id);
      stageRegions.delete(win.id);
      lastStageHit.delete(win.id);
      shapeSignatures.delete(win.id);
      occludedDisplayFlags.delete(displayId);
      readyStageWindows.delete(win.id);
      pendingStageAdopts.delete(win.id);
      stopTopmostWatchdog();
      clearInterval(windowVisibilityTimer);
      if (stageWindows.size === 0) stopPointerFallbackLoop();
    });

    win
      .loadFile(path.join(helperDir, 'index.html'), {
        query: stageQuery(display, displayIndex, primaryId, geo, scale, pets, hotAdded, startupDelays),
      })
      .catch((error) => {
        if (isAbortedNavigationError(error)) return;
        console.error(`[dsh-pet-desktop-helper] stage load failed (display=${displayId}):`, error);
        win.destroy();
      });
    return win;
  }

  function createPetWindows() {
    currentPets = petsFromEnv();
    if (currentPets.length === 0) return;
    const displays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    const geo = deskGeometry();
    const scale = dpi.petScale();
    const startupDelays = createStartupStagger(currentPets);
    let primaryWin = null;
    displays.forEach((display, index) => {
      const win = createStageWindow(display, index, primary.id, geo, scale, currentPets, { startupDelays });
      stageWindows.set(String(display.id), win);
      if (display.id === primary.id || primaryWin === null) primaryWin = win;
    });
    if (primaryWin) {
      for (const pet of currentPets) windows.set(pet.id, primaryWin);
    }
    startPointerFallbackLoop();
    startTaskbarWatchdog();
  }

  function closeAllPetWindows() {
    stopPointerFallbackLoop();
    for (const win of uniqueStageWindows()) {
      try {
        win.destroy();
      } catch (e) {
        console.error('[dsh-pet-desktop-helper] stage destroy failed:', String(e && e.message ? e.message : e));
      }
    }
    stageWindows.clear();
    stageMeta.clear();
    windows.clear();
    petStates.clear();
    stageRegions.clear();
    shapeSignatures.clear();
    occludedDisplayFlags.clear();
    readyStageWindows.clear();
    pendingStageAdopts.clear();
    clearPetStateTimer();
  }

  /** 按当前显示器列表清理离线舞台窗、补建新屏窗口，并对存量窗口执行调用方同步动作。 */
  function syncStageWindowsForDisplays({
    geo = deskGeometry(),
    pets = currentPets,
    hotAddNew = false,
    onRemovedWindow,
    onExistingWindow,
  }) {
    const displays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    const scale = dpi.petScale();
    const activeIds = new Set(displays.map((d) => String(d.id)));

    for (const [displayId, win] of [...stageWindows.entries()]) {
      if (!activeIds.has(displayId)) {
        onRemovedWindow?.(win, displayId);
        stageWindows.delete(displayId);
        if (!win.isDestroyed()) win.destroy();
      }
    }

    let primaryWin = null;
    const hasExistingStage = stageWindows.size > 0;
    displays.forEach((display, index) => {
      const displayId = String(display.id);
      let win = stageWindows.get(displayId);
      const nextBounds = stageWindowBounds(display);
      if (!win || win.isDestroyed()) {
        win = createStageWindow(display, index, primary.id, geo, scale, pets, {
          hotAdded: hotAddNew && hasExistingStage,
        });
        stageWindows.set(displayId, win);
      } else {
        stageMeta.set(win.id, { displayId, displayIndex: index, bounds: nextBounds });
        win.setContentBounds(nextBounds, false);
        win.webContents.setZoomFactor(scale);
        onExistingWindow?.({ win, display, displayId, index, primaryId: primary.id, geo, scale });
      }
      if (display.id === primary.id || primaryWin === null) primaryWin = win;
    });
    return primaryWin;
  }

  function reconcilePetWindows(pets = petsFromEnv(), { reloadUnchanged = true } = {}) {
    const prevIds = new Set(currentPets.map((p) => p.id));
    currentPets = pets;
    if (pets.length === 0) {
      closeAllPetWindows();
      return { reloaded: [], replaced: [], removed: [...prevIds] };
    }
    const petsMembershipChanged =
      pets.some((p) => !prevIds.has(p.id)) || [...prevIds].some((id) => !pets.some((p) => p.id === id));
    const primaryWin = syncStageWindowsForDisplays({
      pets,
      onExistingWindow: ({ win, display, displayId, index, primaryId, geo, scale }) => {
        if (reloadUnchanged) {
          readyStageWindows.delete(win.id);
          pendingStageAdopts.delete(win.id);
          win
            .loadFile(path.join(helperDir, 'index.html'), {
              query: stageQuery(display, index, primaryId, geo, scale, pets),
            })
            .catch((error) => {
              if (isAbortedNavigationError(error)) return;
              console.error(`[dsh-pet-desktop-helper] stage reload failed (display=${displayId}):`, error);
            });
        } else if (petsMembershipChanged) {
          sendToWindow(win, 'pet:stage-sync-pets', {
            petIds: pets.map((p) => p.id),
            adoptOrphanIds: [],
          });
        }
      },
    });

    const nextIds = new Set(pets.map((p) => p.id));
    const removed = [...prevIds].filter((id) => !nextIds.has(id));
    for (const id of removed) {
      windows.delete(id);
      petStates.delete(id);
      for (const win of uniqueStageWindows()) sendToWindow(win, 'pet:stage-drag-ghost', { petId: id, clear: true });
      onPetClosed(id);
    }
    if (primaryWin) {
      for (const pet of pets) {
        const cur = windows.get(pet.id);
        if (!cur || cur.isDestroyed()) windows.set(pet.id, primaryWin);
      }
    }
    startPointerFallbackLoop();
    startTaskbarWatchdog();
    return {
      reloaded: pets.map((p) => p.id),
      replaced: [],
      removed,
    };
  }

  function claimStagePets(win, petIds) {
    if (!win || win.isDestroyed() || !Array.isArray(petIds)) return;
    const meta = stageMeta.get(win.id);
    if (!meta) return;
    const allowed = new Set(currentPets.map((p) => p.id));
    const claimed = new Set(petIds.filter((id) => typeof id === 'string' && allowed.has(id)));
    const pendingForWin = pendingStageAdopts.get(win.id);
    for (const [petId, owner] of [...windows.entries()]) {
      if (owner === win && !claimed.has(petId) && !pendingForWin?.has(petId)) windows.delete(petId);
    }
    for (const petId of claimed) {
      windows.set(petId, win);
    }
    readyStageWindows.add(win.id);
    if (pendingForWin && pendingForWin.size > 0) {
      pendingStageAdopts.delete(win.id);
      for (const payload of pendingForWin.values()) {
        sendToWindow(win, 'pet:stage-adopt', payload);
      }
    }
  }

  function updateStageRegions(win, payload) {
    if (!win || win.isDestroyed() || !payload || typeof payload !== 'object') return;
    const meta = stageMeta.get(win.id);
    const maxW = meta?.bounds?.width;
    const maxH = meta?.bounds?.height;
    const prev = stageRegions.get(win.id);
    const next = {
      dragging: payload.dragging === true,
      modalOpen: payload.modalOpen === true,
      hitRects: normalizeRectList(payload.hitRects, maxW, maxH),
      controlRects: normalizeRectList(payload.controlRects, maxW, maxH),
      shapeRects: normalizeRectList(payload.shapeRects, maxW, maxH),
    };
    stageRegions.set(win.id, next);
    if (next.dragging) {
      setWindowIgnore(win, false);
      if (prev?.dragging !== true || prev?.modalOpen === true) syncStageShape(win);
    } else if (prev?.dragging === true || prev?.modalOpen !== next.modalOpen || next.modalOpen) {
      syncStageShape(win);
    }
  }

  function stageWinByDisplayIndex(targetDisplayIndex) {
    for (const win of uniqueStageWindows()) {
      const meta = stageMeta.get(win.id);
      if (meta && meta.displayIndex === targetDisplayIndex) return win;
    }
    return null;
  }

  function transferPet(sourceWin, payload) {
    if (!payload || typeof payload !== 'object') return false;
    const petId = typeof payload.petId === 'string' ? payload.petId : '';
    const targetIdx = Number(payload.targetDisplayIndex);
    if (!petId || !Number.isInteger(targetIdx)) return false;
    // 单归属鉴权：只有当前持有该宠物的舞台窗才允许发起交接，防止旧屏残留异步回调在其他屏克隆出第二只。
    if (windows.get(petId) !== sourceWin) return false;
    const targetWin = stageWinByDisplayIndex(targetIdx);
    if (!targetWin || targetWin === sourceWin) return false;
    windows.set(petId, targetWin);
    if (readyStageWindows.has(targetWin.id)) {
      sendToWindow(targetWin, 'pet:stage-adopt', payload);
    } else {
      let queue = pendingStageAdopts.get(targetWin.id);
      if (!queue) {
        queue = new Map();
        pendingStageAdopts.set(targetWin.id, queue);
      }
      queue.set(petId, payload);
    }
    return true;
  }

  function relayDragGhost(sourceWin, payload) {
    if (!payload || typeof payload !== 'object') return;
    const petId = typeof payload.petId === 'string' ? payload.petId : '';
    if (!petId || windows.get(petId) !== sourceWin) return;
    if (payload.clear === true) {
      for (const win of uniqueStageWindows()) {
        if (win !== sourceWin) sendToWindow(win, 'pet:stage-drag-ghost', payload);
      }
      return;
    }
    const rawIndexes = Array.isArray(payload.targetDisplayIndexes)
      ? payload.targetDisplayIndexes
      : [payload.targetDisplayIndex];
    const targetWins = new Set();
    for (const raw of rawIndexes) {
      const idx = Number(raw);
      const targetWin = Number.isInteger(idx) ? stageWinByDisplayIndex(idx) : null;
      if (targetWin && targetWin !== sourceWin) targetWins.add(targetWin);
    }
    for (const win of uniqueStageWindows()) {
      if (win === sourceWin) continue;
      if (targetWins.has(win)) sendToWindow(win, 'pet:stage-drag-ghost', payload);
      else sendToWindow(win, 'pet:stage-drag-ghost', { petId, clear: true });
    }
  }

  function relayGhostInput(sourceWin, payload) {
    if (!payload || typeof payload !== 'object') return;
    const petId = typeof payload.petId === 'string' ? payload.petId : '';
    if (!petId) return;
    const ownerWin = windows.get(petId);
    if (!ownerWin || ownerWin.isDestroyed() || ownerWin === sourceWin) return;
    sendToWindow(ownerWin, 'pet:stage-ghost-input', payload);
  }

  async function fadeOutPets(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return;
    const byWin = new Map();
    for (const id of ids) {
      const win = windows.get(id);
      if (!win || win.isDestroyed()) continue;
      if (!byWin.has(win)) byWin.set(win, []);
      byWin.get(win).push(id);
    }
    for (const [win, petIds] of byWin.entries()) {
      sendToWindow(win, 'pet:stage-fade-pets', { ids: petIds, fadeOut: true });
    }
    await new Promise((resolve) => setTimeout(resolve, TRAY_HIDE_FADE_MS));
  }

  function restorePetOpacity(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return;
    for (const win of uniqueStageWindows()) {
      sendToWindow(win, 'pet:stage-fade-pets', { ids, fadeOut: false });
    }
  }

  function flushPoses() {
    return flushWindowPoses(uniqueStageWindows());
  }

  function setDisplayPriority(priority) {
    currentDisplayPriority = priority;
    applyDisplayPriorityToWindows(uniqueStageWindows(), priority, topmostLevel);
    if (priority === 'always-on-top' || priority === 'normal') {
      setOccludedDisplayAreas([]);
    }
  }

  function syncStageDisplays(geoOverride = null) {
    if (currentPets.length === 0) return;
    const orphanedPetIds = [];
    const orphanStates = {};
    const primaryWin = syncStageWindowsForDisplays({
      geo: geoOverride || deskGeometry(),
      hotAddNew: true,
      onRemovedWindow: (win) => {
        const queued = pendingStageAdopts.get(win.id);
        pendingStageAdopts.delete(win.id);
        readyStageWindows.delete(win.id);
        for (const [petId, owner] of [...windows.entries()]) {
          if (owner === win) {
            orphanedPetIds.push(petId);
            const st = petStates.get(petId);
            if (st) orphanStates[petId] = { ...st };
          }
        }
        if (queued) {
          for (const [petId, payload] of queued.entries()) {
            if (!orphanedPetIds.includes(petId)) orphanedPetIds.push(petId);
            if (!orphanStates[petId] && payload?.pos) {
              const st = petStates.get(petId);
              if (st) orphanStates[petId] = { ...st };
            }
          }
        }
      },
      onExistingWindow: ({ win, geo }) => {
        keepOffTaskbar(win);
        sendToWindow(win, 'pet:displays', geo);
      },
    });

    if (orphanedPetIds.length > 0) {
      for (const win of uniqueStageWindows()) {
        for (const petId of orphanedPetIds) sendToWindow(win, 'pet:stage-drag-ghost', { petId, clear: true });
      }
    }
    if (primaryWin && orphanedPetIds.length > 0) {
      for (const petId of orphanedPetIds) windows.set(petId, primaryWin);
      sendToWindow(primaryWin, 'pet:stage-sync-pets', {
        petIds: currentPets.map((p) => p.id),
        adoptOrphanIds: orphanedPetIds,
        orphanStates,
      });
    }
    startPointerFallbackLoop();
    startTaskbarWatchdog();
  }

  function verifyWindowHealth() {
    const repaired = [];
    const scale = dpi.petScale();
    for (const win of uniqueStageWindows()) {
      const meta = stageMeta.get(win.id);
      if (!meta || !meta.bounds) continue;
      const actual = win.getContentBounds();
      const zoom = win.webContents.getZoomFactor();
      const boundsDrift =
        Math.abs(actual.x - meta.bounds.x) > 2 ||
        Math.abs(actual.y - meta.bounds.y) > 2 ||
        Math.abs(actual.width - meta.bounds.width) > 2 ||
        Math.abs(actual.height - meta.bounds.height) > 2;
      const zoomDrift = Number.isFinite(zoom) && Math.abs(zoom - scale) > 0.01;
      if (boundsDrift || zoomDrift) {
        if (boundsDrift) win.setContentBounds(meta.bounds, false);
        if (zoomDrift) win.webContents.setZoomFactor(scale);
        ensureStageToolWindowStyle(win);
        keepOffTaskbar(win);
        repaired.push(meta.displayId);
      }
    }
    return repaired;
  }

  return {
    isStageMode: true,
    state: {
      windows,
      windowToPetId,
      lastRequestedBounds,
      winMargins,
      windowIgnore,
      inputBusy,
      inputRegions,
      petStates,
    },
    uniqueWindows: uniqueStageWindows,
    create: createPetWindows,
    reconcile: reconcilePetWindows,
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
    updateWindowDisplayShape: () => false,
    markProgrammaticBounds: () => {},
    verifyWindowHealth,
    flushPoses,
    claimStagePets,
    updateStageRegions,
    transferPet,
    relayDragGhost,
    relayGhostInput,
    syncStageDisplays,
    setExternalMoveSuppressor: () => {},
    setMenuExpandedChecker: () => {},
    setPointerFallbackPaused: (paused) => {
      pointerFallbackPaused = paused;
    },
  };
}

module.exports = { createStageWindows };
