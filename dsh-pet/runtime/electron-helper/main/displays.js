'use strict';
const { sendToWindow } = require('./window-send.js');
const { DISPLAY_SYNC_DEBOUNCE_MS, createTopologyGuard } = require('./display-topology-guard.js');
const { WINDOW_HEALTH_CHECK_DELAY_MS } = require('./window-health.js');
/**
 * 显示器热更新与主屏缩放校对：分辨率、缩放、插拔与旋转都会让桌面几何失效，这里重算并推给所有窗口。
 *
 * 事件会连发，去抖后只重算一次。线性化生效时 screen API 只报被强制的值，真实主屏缩放得另起子
 * 进程问；缓存里是旧值时窗口会按错误倍数建出来，所以建窗后自查一次，不一致就纠正并重建窗口。
 * @module dsh-pet/runtime/electron-helper/main/displays
 */

/** 建窗后多久自查主屏缩放（毫秒）：留出首帧与动画起步，异步探测本身还要 0.3–0.6 秒 */
const SCALE_VERIFY_DELAY_MS = 1500;
/** 显示器事件后多久自查（毫秒）：一次改动能来好几条事件，等拓扑稳定再问 */
const SCALE_VERIFY_EVENT_DELAY_MS = 1000;

/**
 * 订阅显示器变化并推送。
 *
 * @param deps.screen - Electron screen。
 * @param deps.petWindows - 窗口能力（几何、窗口表、任务栏）。
 * @param deps.dpi - DPI 能力（forcedScale / primaryScale / probePrimaryScaleAsync / setPrimaryScale）。
 * @returns 立即重算一次、去抖重算与缩放自查三个入口。
 */
function createDisplaySync({ screen, petWindows, dpi, topologyGuard = null, onTopologyChanged = null }) {
  /** 自查是否正在跑：探测期间又来一条事件时不再叠一条子进程 */
  let scaleVerifyInFlight = false;
  let scaleVerifyTimer = null;
  let healthCheckTimer = null;
  const guard = topologyGuard || createTopologyGuard({ initialGeo: petWindows.geometry() });

  const allPetWindows = () =>
    typeof petWindows.uniqueWindows === 'function'
      ? petWindows.uniqueWindows()
      : [...new Set(petWindows.state.windows.values())];

  const broadcastTopologyPending = (pending) => {
    for (const win of allPetWindows()) {
      if (win.isDestroyed()) continue;
      sendToWindow(win, 'pet:topology-pending', Boolean(pending));
    }
  };

  const scheduleScaleVerify = (delayMs) => {
    if (scaleVerifyTimer) clearTimeout(scaleVerifyTimer);
    scaleVerifyTimer = setTimeout(() => {
      scaleVerifyTimer = null;
      verifyPrimaryScale();
    }, delayMs);
    scaleVerifyTimer.unref?.();
  };

  const scheduleHealthCheck = (delayMs = WINDOW_HEALTH_CHECK_DELAY_MS) => {
    if (typeof petWindows.verifyWindowHealth !== 'function') return;
    if (healthCheckTimer) clearTimeout(healthCheckTimer);
    healthCheckTimer = setTimeout(() => {
      healthCheckTimer = null;
      if (guard.isPending()) return;
      petWindows.verifyWindowHealth();
    }, delayMs);
    healthCheckTimer.unref?.();
  };

  /**
   * 校对主屏缩放：与内存里的值不一致就回写缓存、更新倍数并重建窗口。
   *
   * 缓存写失败也照常重建——这次会话的尺寸应当是对的，只是下次冷启动仍会读回旧值。
   */
  const verifyPrimaryScale = () => {
    if (scaleVerifyInFlight || !(dpi.forcedScale > 0)) return;
    scaleVerifyInFlight = true;
    void dpi.probePrimaryScaleAsync().then((real) => {
      scaleVerifyInFlight = false;
      if (!(real > 0) || Math.abs(real - dpi.primaryScale) <= 1e-6) return;
      const previous = dpi.primaryScale;
      const written = dpi.writeCachedPrimaryScale(real);
      dpi.setPrimaryScale(real);
      petWindows.closeAll();
      petWindows.create();
      console.error(
        '[dsh-pet-desktop-helper] primary scaleFactor ' +
          previous +
          ' -> ' +
          real +
          '; rebuilt windows' +
          (written ? '' : '（写缓存失败，下次启动会再自查）'),
      );
    });
  };

  // 显示器热更新：分辨率/缩放变化、插拔屏、旋转都会让桌面几何失效（原先只在建窗时经 query 注入
  // 一次，运行期永不更新）。这里重算并推给所有窗口，渲染端就地重挂。
  let displaysTimer = null;
  const pushDisplays = (geoOverride = null) => {
    const geo = geoOverride || petWindows.geometry();
    if (petWindows.isStageMode && typeof petWindows.syncStageDisplays === 'function') {
      petWindows.syncStageDisplays(geo);
    } else {
      petWindows.state.lastRequestedBounds.clear(); // 坐标系变了，去重缓存作废，下一帧必须真的重设一次
      for (const win of allPetWindows()) {
        if (win.isDestroyed()) continue;
        // 显示器拓扑变化同样是任务栏按钮重建的时机
        petWindows.keepOffTaskbar(win);
        sendToWindow(win, 'pet:displays', geo);
      }
    }
    console.error('[dsh-pet-desktop-helper] displays changed: ' + JSON.stringify(geo));
    if (typeof onTopologyChanged === 'function') {
      void Promise.resolve(onTopologyChanged(geo)).catch((error) => {
        console.error(
          '[dsh-pet-desktop-helper] onTopologyChanged handler failed:',
          String(error && error.message ? error.message : error),
        );
      });
    }
    // 拓扑结算后等待渲染端完成 relayout，再核对各单窗是否被系统改坏尺寸/缩放或遗留离屏
    scheduleHealthCheck(WINDOW_HEALTH_CHECK_DELAY_MS);
    // 主屏缩放可能一起变了：交给同一套自查，不一致就重建窗口
    scheduleScaleVerify(SCALE_VERIFY_EVENT_DELAY_MS);
  };
  /** 显示器事件会连发（一次改动能来好几条），去抖后只重算一次；若拓扑恢复原样则跳过广播 */
  const scheduleDisplays = () => {
    if (displaysTimer) clearTimeout(displaysTimer);
    if (scaleVerifyTimer) {
      clearTimeout(scaleVerifyTimer);
      scaleVerifyTimer = null;
    }
    if (healthCheckTimer) {
      clearTimeout(healthCheckTimer);
      healthCheckTimer = null;
    }
    if (guard.beginTransition()) broadcastTopologyPending(true);
    displaysTimer = setTimeout(() => {
      displaysTimer = null;
      const geo = petWindows.geometry();
      if (!guard.settle(geo)) {
        broadcastTopologyPending(false);
        const displays = typeof screen.getAllDisplays === 'function' ? screen.getAllDisplays() : [];
        const byId = new Map();
        for (const win of allPetWindows()) {
          if (!win.isDestroyed()) byId.set(win.id, win);
        }
        for (const [winId, rect] of guard.takeDeferredBounds()) {
          const win = byId.get(winId);
          if (!win || win.isDestroyed()) continue;
          if (displays.length > 0 && !guard.canApplyBounds(rect, displays)) continue;
          const key = rect.x + ',' + rect.y + ',' + rect.width + ',' + rect.height;
          if (petWindows.state.lastRequestedBounds.get(win.id) !== key) {
            petWindows.state.lastRequestedBounds.set(win.id, key);
            petWindows.markProgrammaticBounds?.(win, rect);
            win.setContentBounds(rect, false);
          }
          petWindows.updateWindowDisplayShape?.(win, rect);
        }
        scheduleHealthCheck(WINDOW_HEALTH_CHECK_DELAY_MS);
        return;
      }
      pushDisplays(geo);
    }, DISPLAY_SYNC_DEBOUNCE_MS);
  };
  screen.on('display-metrics-changed', scheduleDisplays);
  screen.on('display-added', scheduleDisplays);
  screen.on('display-removed', scheduleDisplays);

  // 缓存可能是上一次探测留下的旧值（串流 / 远程桌面改过缩放），不纠正就一直按错误倍数建窗
  scheduleScaleVerify(SCALE_VERIFY_DELAY_MS);

  return {
    push: pushDisplays,
    schedule: scheduleDisplays,
    verifyPrimaryScale,
    topologyGuard: guard,
  };
}

module.exports = { createDisplaySync };
