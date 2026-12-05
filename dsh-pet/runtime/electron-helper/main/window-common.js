'use strict';
/**
 * 桌面宠物窗口基础设施公共层：供 `windows.js`（单宠单窗）与 `stage-windows.js`（每屏舞台窗）共用。
 *
 * 收口碰撞站场节流广播、桌面几何与宠物清单解析、任务栏看门狗、姿态冲刷、
 * 显示层级应用及渲染端公共 URL query，避免两套窗口实现长期漂移。
 * @module dsh-pet/runtime/electron-helper/main/window-common
 */
const { TASKBAR_WATCHDOG_TICK_MS, shouldRunTaskbarWatchdog } = require('../taskbar-watchdog.js');
const { DEFAULT_CONFIG_URL, clampDesktopPetSize } = require('./desktop-config.js');
const { sendToWindow } = require('./window-send.js');

/** 飞行/起落/尺寸变化时的碰撞站场广播节流间隔（ms，60Hz）。 */
const FLIGHT_BROADCAST_MS = 16;
/** 全体非飞行态普通漫游时的站场广播合并间隔（ms，4Hz），避免多宠 O(N²) 60Hz 刷屏。 */
const WANDER_BROADCAST_MS = 250;

/** 桌面几何：逐屏工作区、外接矩形、主屏下标；边界判定必须走 areas 并集而不是 hull。 */
function buildCurrentDeskGeometry(buildDeskGeometry, screen) {
  return buildDeskGeometry(screen.getAllDisplays(), screen.getPrimaryDisplay().id, process.platform);
}

/** 桌面宠物列表（[{id,size(,index)}]）：宿主经 DSH_PET_PETS 透传；空数组表示明确不建窗。 */
function petsFromEnv({ includeIndex = false } = {}) {
  try {
    const arr = JSON.parse(process.env.DSH_PET_PETS || '');
    if (Array.isArray(arr)) {
      return arr.map((pet, index) => {
        const id = String(pet?.id ?? `pet-${index}`);
        return {
          id,
          size: clampDesktopPetSize(pet?.size, id),
        };
      });
    }
  } catch {
    /* fallthrough */
  }
  return [includeIndex ? { id: 'main', size: 462, index: 0 } : { id: 'main', size: 462 }];
}

/** 为一批首次启动的桌宠分配随机但互不相同的出现延迟，整个错峰过程不超过 5 秒。 */
function createStartupStagger(pets, maxDurationMs = 5000) {
  const order = (Array.isArray(pets) ? pets : []).map((pet) => String(pet?.id ?? '')).filter(Boolean);
  for (let index = order.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [order[index], order[swapIndex]] = [order[swapIndex], order[index]];
  }
  const delays = new Map();
  if (order.length === 0) return delays;
  delays.set(order[0], 0);
  if (order.length === 1) return delays;

  const maxGap = Math.min(1500, maxDurationMs / (order.length - 1));
  const minGap = Math.min(400, maxGap);
  let elapsed = 0;
  for (let index = 1; index < order.length; index += 1) {
    elapsed += minGap + Math.random() * (maxGap - minGap);
    delays.set(order[index], Math.round(elapsed));
  }
  return delays;
}

/** 创建跨窗口宠物碰撞站场广播器（按是否处于飞行态在 60Hz / 4Hz 之间自动节流）。 */
function createPetStateBroadcaster({ petStates, getTargetWindows, getWindowCount, skipSingleWindowBroadcast = false }) {
  let timer = null;
  let timerDelay = 0;

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    timerDelay = 0;
  }

  function anyPetFlying() {
    for (const s of petStates.values()) {
      if (s.vx !== 0 || s.vy !== 0) return true;
    }
    return false;
  }

  function broadcastPetStates() {
    clearTimer();
    const targets = [...getTargetWindows()];
    if (skipSingleWindowBroadcast && targets.length < 2) return;
    const states = {};
    for (const [pid, s] of petStates) {
      states[pid] = { x: s.x, y: s.y, vx: s.vx, vy: s.vy, size: s.size, bottomPad: s.bottomPad };
    }
    for (const win of targets) {
      sendToWindow(win, 'pet:flight-states', states);
    }
  }

  function updatePetState(petId, partial) {
    const existed = petStates.has(petId);
    const prev = petStates.get(petId) || { x: 0, y: 0, vx: 0, vy: 0, size: 0, bottomPad: 0 };
    const next = Object.assign({}, prev, partial);
    if (existed && Object.keys(next).every((key) => Object.is(next[key], prev[key]))) return;
    petStates.set(petId, next);
    if (getWindowCount() < 2) return;
    const urgent =
      !existed ||
      next.size !== prev.size ||
      next.bottomPad !== prev.bottomPad ||
      next.vx !== 0 ||
      next.vy !== 0 ||
      prev.vx !== 0 ||
      prev.vy !== 0 ||
      anyPetFlying();
    const delay = urgent ? FLIGHT_BROADCAST_MS : WANDER_BROADCAST_MS;
    if (timer !== null) {
      if (delay >= timerDelay) return;
      clearTimeout(timer);
      timer = null;
    }
    timerDelay = delay;
    timer = setTimeout(broadcastPetStates, delay);
    timer.unref?.();
  }

  return { broadcastPetStates, updatePetState, clearTimer };
}

/** 创建 Windows 任务栏看门狗控制器。 */
function createTaskbarWatchdog({ enabled, getWindows, reassert }) {
  let timer = null;
  return {
    start() {
      if (timer || !shouldRunTaskbarWatchdog(process.platform, enabled)) return;
      timer = setInterval(() => {
        for (const win of getWindows()) reassert(win);
      }, TASKBAR_WATCHDOG_TICK_MS);
      timer.unref?.();
    },
    stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
    },
  };
}

/** 热重载前并发冲刷各宠物窗口尚未送达宿主的姿态记忆（单窗 300ms 超时兜底）。 */
async function flushWindowPoses(windowsIterable) {
  const tasks = [];
  for (const win of windowsIterable) {
    if (!win || win.isDestroyed() || win.webContents.isDestroyed() || win.webContents.isLoading()) continue;
    tasks.push(
      Promise.race([
        win.webContents
          .executeJavaScript('window.__dshPetFlushPose ? window.__dshPetFlushPose() : true')
          .catch(() => false),
        new Promise((resolve) => setTimeout(() => resolve(false), 300)),
      ]),
    );
  }
  await Promise.all(tasks);
}

/** 统一把显示层级同步到一组活动宠物窗口。 */
function applyDisplayPriorityToWindows(windowsIterable, priority, topmostLevel) {
  const alwaysOnTop = priority !== 'normal';
  // Windows 通过原生 Region/整窗隐显处理全屏遮挡；macOS 交由全屏空间开关控制。
  const visibleOnFullScreen =
    process.platform === 'win32' ||
    (priority !== 'hide-on-fullscreen' && priority !== 'hide-on-fullscreen-or-maximized');
  for (const win of windowsIterable) {
    if (!win || win.isDestroyed()) continue;
    win.setAlwaysOnTop(alwaysOnTop, topmostLevel(process.platform));
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen });
  }
}

/** 构造渲染端首帧共用的 URL query 参数（配置地址、桥接开关、缩放与多屏几何）。 */
function buildCommonWindowQuery({ isBridge, openTarget, scale, geo }) {
  const currentOpenTarget = typeof openTarget === 'function' ? openTarget() : openTarget;
  return {
    configUrl: process.env.DSH_PET_CONFIG_URL || DEFAULT_CONFIG_URL,
    bridge: isBridge ? '1' : '0',
    openTarget: currentOpenTarget,
    scale: String(scale),
    workAreaW: String(geo.hull.width),
    workAreaH: String(geo.hull.height),
    workAreaX: String(geo.hull.x),
    workAreaY: String(geo.hull.y),
    areas: JSON.stringify(geo.areas),
    workAreas: JSON.stringify(geo.workAreas),
    topInsetRatio: String(geo.topInsetRatio),
    panels: JSON.stringify(geo.panels),
    primaryIndex: String(geo.primaryIndex),
  };
}

module.exports = {
  applyDisplayPriorityToWindows,
  buildCommonWindowQuery,
  buildCurrentDeskGeometry,
  createPetStateBroadcaster,
  createTaskbarWatchdog,
  createStartupStagger,
  flushWindowPoses,
  petsFromEnv,
};
