'use strict';

const { DisplayCoverageTracker, computeDisplayCoverage, normalizeAreas } = require('./display-coverage.js');
const { canSendToWindow, sendToWindow } = require('./window-send.js');

const FULLSCREEN_FADE_MS = 220;
const SHOW_SETTLE_MS = 260;
const DISPLAY_CLIP_FADE_MS = 220;
const ACK_FALLBACK_GRACE_MS = 140;

function createTransitionWaiter() {
  const waiters = new Map();
  return {
    wait(win, id, durationMs) {
      return new Promise((resolve) => {
        const timer = setTimeout(
          () => {
            waiters.delete(id);
            resolve();
          },
          Math.max(350, durationMs + ACK_FALLBACK_GRACE_MS),
        );
        waiters.set(id, { rendererId: win.webContents.id, timer, resolve });
      });
    },
    resolveById(id) {
      const waiter = waiters.get(id);
      if (!waiter) return;
      clearTimeout(waiter.timer);
      waiters.delete(id);
      waiter.resolve();
    },
    onComplete(event, id) {
      const waiter = waiters.get(id);
      if (!waiter || waiter.rendererId !== event.sender.id) return;
      clearTimeout(waiter.timer);
      waiters.delete(id);
      waiter.resolve();
    },
  };
}

function createDisplayVisualController({
  ipcMain,
  platform = process.platform,
  initialPriority = 'always-on-top',
  getWindows = () => [],
  getDisplayAreas = () => null,
  getZoomFactor = (win) => win.webContents.getZoomFactor?.(),
  now = () => Date.now(),
}) {
  let detectionReady = platform !== 'win32' || initialPriority === 'always-on-top' || initialPriority === 'normal';
  let occludedAreas = [];
  let bodyTransitionSequence = 0;
  let clipTransitionSequence = 0;
  const windowStates = new Map();
  const bodyWaiter = createTransitionWaiter();
  const clipWaiter = createTransitionWaiter();
  const reducedMotionByRenderer = new Map();

  function findWindowForSender(sender) {
    for (const win of getWindows()) {
      if (!win.isDestroyed() && win.webContents.id === sender.id) return win;
    }
    return null;
  }

  function createWindowState(win) {
    return {
      rendererId: win.webContents.id,
      tracker: new DisplayCoverageTracker(),
      kind: 'full',
      shapeSignature: null,
      maskSignature: null,
      regions: [],
      clipTransition: null,
      bodyTarget: null,
      bodySequence: 0,
      reducedMotion: false,
      pendingTimer: null,
      lastBounds: null,
    };
  }

  function clearPendingTimer(state) {
    if (!state.pendingTimer) return;
    clearTimeout(state.pendingTimer);
    state.pendingTimer = null;
  }

  function stateFor(win) {
    let state = windowStates.get(win.id);
    if (!state) {
      state = createWindowState(win);
      state.reducedMotion = reducedMotionByRenderer.get(win.webContents.id) === true;
      windowStates.set(win.id, state);
    }
    return state;
  }

  function applyDisplayShape(win, state, shape) {
    if (platform !== 'win32' || typeof win.setShape !== 'function') return;
    const signature = JSON.stringify(shape);
    if (state.shapeSignature === signature) return;
    state.shapeSignature = signature;
    try {
      win.setShape(shape);
    } catch (error) {
      console.warn('[dsh-pet desktop helper] pet window display clipping failed:', String(error?.message || error));
    }
  }

  function sendDisplayClipMask(win, state, regions, opacity, durationMs, transitionId = null) {
    if (!canSendToWindow(win)) return;
    const zoomFactor = Number(getZoomFactor(win)) || 1;
    const rendererRegions =
      zoomFactor === 1
        ? regions
        : regions.map((region) => ({
            x: region.x / zoomFactor,
            y: region.y / zoomFactor,
            width: region.width / zoomFactor,
            height: region.height / zoomFactor,
          }));
    const signature = transitionId === null ? JSON.stringify({ regions: rendererRegions, opacity, durationMs }) : null;
    if (signature !== null && state.maskSignature === signature) return;
    state.maskSignature = signature;
    sendToWindow(win, 'pet:display-clip-mask', {
      regions: rendererRegions,
      opacity,
      durationMs,
      transitionId,
    });
  }

  function sendBodyTransition(win, hidden, transitioning, durationMs) {
    if (!canSendToWindow(win)) return Promise.resolve();
    const id = ++bodyTransitionSequence;
    const waited = bodyWaiter.wait(win, id, durationMs);
    if (!sendToWindow(win, 'pet:fullscreen-visibility-transition', { id, hidden, transitioning, durationMs })) {
      bodyWaiter.resolveById(id);
    }
    return waited;
  }

  function isCurrentBodyTransition(win, state, id, hidden) {
    return !win.isDestroyed() && state.bodySequence === id && state.bodyTarget === hidden;
  }

  async function transitionBody(win, state, hidden) {
    const id = ++state.bodySequence;
    const duration = state.reducedMotion ? 0 : FULLSCREEN_FADE_MS;
    if (hidden) {
      if (!win.isVisible()) return;
      await sendBodyTransition(win, true, true, duration);
      if (!isCurrentBodyTransition(win, state, id, true)) return;
      win.hide();
      await sendBodyTransition(win, true, false, 0);
      return;
    }
    if (!win.isVisible()) {
      await sendBodyTransition(win, true, true, 0);
      if (!isCurrentBodyTransition(win, state, id, false)) return;
      win.showInactive();
      if (!state.reducedMotion) await new Promise((resolve) => setTimeout(resolve, SHOW_SETTLE_MS));
      if (!isCurrentBodyTransition(win, state, id, false)) return;
    }
    await sendBodyTransition(win, false, true, duration);
    if (!isCurrentBodyTransition(win, state, id, false)) return;
    await sendBodyTransition(win, false, false, 0);
  }

  function syncBodyVisibility(win, state, hidden) {
    if (state.bodyTarget === hidden) {
      if (!hidden && !win.isVisible()) void transitionBody(win, state, false);
      return;
    }
    state.bodyTarget = hidden;
    void transitionBody(win, state, hidden);
  }

  function cancelClipTransition(state) {
    if (!state.clipTransition) return;
    state.clipTransition = null;
  }

  function finishClipTransition(win, state, transition) {
    if (state.clipTransition !== transition || win.isDestroyed()) return;
    if (transition.target === 'partial') {
      applyDisplayShape(win, state, transition.pendingShape);
      state.regions = transition.pendingRegions;
      sendDisplayClipMask(win, state, state.regions, 1, 0);
      state.kind = 'partial';
    } else {
      applyDisplayShape(win, state, transition.pendingShape);
      state.regions = [];
      sendDisplayClipMask(win, state, [], 0, 0);
      state.kind = 'full';
    }
    state.clipTransition = null;
  }

  function beginClipTransition(win, state, target, shape, regions, previousRegions) {
    cancelClipTransition(state);
    const duration = state.reducedMotion ? 0 : DISPLAY_CLIP_FADE_MS;
    const transition = {
      id: ++clipTransitionSequence,
      target,
      pendingShape: shape,
      pendingRegions: regions,
    };
    state.clipTransition = transition;
    if (target === 'partial') {
      sendDisplayClipMask(win, state, regions, 1, duration, transition.id);
    } else {
      applyDisplayShape(win, state, shape);
      sendDisplayClipMask(win, state, previousRegions, 0, duration, transition.id);
    }
    if (duration <= 0) {
      finishClipTransition(win, state, transition);
      return;
    }
    void clipWaiter.wait(win, transition.id, duration).then(() => {
      finishClipTransition(win, state, transition);
    });
  }

  function updateDisplayClipping(win, state, coverage, stableKind) {
    if (platform !== 'win32' || typeof win.setShape !== 'function') return;
    if (stableKind === 'covered') return;
    // Keep the last committed visual geometry while a raw seam crossing is still inside the hysteresis window.
    if (stableKind !== coverage.kind) return;

    const target = stableKind === 'partial' ? 'partial' : 'full';
    const shape = coverage.visibleShape;
    const regions = coverage.blockedRegions;
    const previous = state.clipTransition;
    if (!win.isVisible()) {
      cancelClipTransition(state);
      applyDisplayShape(win, state, shape);
      state.regions = regions;
      sendDisplayClipMask(win, state, regions, target === 'partial' ? 1 : 0, 0);
      state.kind = target;
      return;
    }

    if (previous) {
      if (previous.target === target) {
        previous.pendingShape = shape;
        previous.pendingRegions = regions;
        if (target === 'partial') sendDisplayClipMask(win, state, regions, 1, null);
        return;
      }
      cancelClipTransition(state);
      beginClipTransition(win, state, target, shape, regions, state.regions);
      return;
    }

    if (state.kind !== target) {
      beginClipTransition(win, state, target, shape, regions, state.regions);
      return;
    }

    state.regions = regions;
    applyDisplayShape(win, state, shape);
    sendDisplayClipMask(win, state, regions, target === 'partial' ? 1 : 0, 0);
  }

  function resetWindow(win) {
    const state = stateFor(win);
    clearPendingTimer(state);
    cancelClipTransition(state);
    state.tracker.reset();
    state.kind = 'full';
    state.regions = [];
    state.shapeSignature = null;
    state.maskSignature = null;
    applyDisplayShape(win, state, [{ x: 0, y: 0, width: win.getBounds().width, height: win.getBounds().height }]);
    sendDisplayClipMask(win, state, [], 0, 0);
  }

  function syncWindow(win, bounds = win.getContentBounds()) {
    if (!win || win.isDestroyed()) return null;
    const coverage = computeDisplayCoverage(bounds, occludedAreas, getDisplayAreas());
    if (!coverage) return null;
    const state = stateFor(win);
    state.lastBounds = bounds;
    clearPendingTimer(state);
    const currentNow = now();
    const stableKind = state.tracker.update(coverage.kind, currentNow);
    // 滞回窗口内若没有后续移动帧或遮挡事件（宠物静止、移回停止或遮挡签名未再变化），
    // 必须安排一次到期补同步，否则窗口会永久卡在旧的 committed 状态。
    if (state.tracker.pending !== null) {
      const remainingMs = Math.max(1, state.tracker.holdMs - (currentNow - state.tracker.pendingSince));
      const timer = setTimeout(() => {
        state.pendingTimer = null;
        if (win.isDestroyed()) return;
        syncWindow(win, state.lastBounds || win.getContentBounds());
      }, remainingMs);
      timer.unref?.();
      state.pendingTimer = timer;
    }

    updateDisplayClipping(win, state, coverage, stableKind);
    const hidden = !detectionReady || stableKind === 'covered';
    syncBodyVisibility(win, state, hidden);
    return { hidden, coverage, stableKind, state };
  }

  function setOccludedDisplayAreas(areas, ready = true) {
    occludedAreas = normalizeAreas(areas);
    detectionReady = ready;
    for (const win of getWindows()) syncWindow(win, win.getContentBounds());
  }

  function setDisplayPriority(priority) {
    detectionReady = platform !== 'win32' || priority === 'always-on-top' || priority === 'normal';
    occludedAreas = [];
    for (const win of getWindows()) {
      resetWindow(win);
      syncWindow(win, win.getContentBounds());
    }
  }

  function onMotionPreference(event, reducedMotion) {
    if (typeof reducedMotion !== 'boolean') return;
    const previous = reducedMotionByRenderer.get(event.sender.id);
    reducedMotionByRenderer.set(event.sender.id, reducedMotion);
    const win = findWindowForSender(event.sender);
    if (!win) return;
    const state = stateFor(win);
    state.reducedMotion = reducedMotion;
    if (previous !== reducedMotion && state.bodyTarget !== null) {
      void transitionBody(win, state, state.bodyTarget);
    }
  }

  function removeWindow(win) {
    const state = windowStates.get(win.id);
    if (state) {
      clearPendingTimer(state);
      cancelClipTransition(state);
    }
    windowStates.delete(win.id);
    // `closed` 触发时 BrowserWindow 已销毁；此时读取 win.webContents 的 getter 会直接抛错。
    // renderer id 在首次建状态时缓存，清理阶段绝不能再触碰已销毁窗口。
    if (state?.rendererId !== undefined) reducedMotionByRenderer.delete(state.rendererId);
  }

  if (ipcMain && typeof ipcMain.on === 'function') {
    ipcMain.on('pet:fullscreen-transition-complete', (event, id) => bodyWaiter.onComplete(event, id));
    ipcMain.on('pet:display-clip-transition-complete', (event, id) => clipWaiter.onComplete(event, id));
    ipcMain.on('pet:motion-preference', onMotionPreference);
  }

  return {
    syncWindow,
    setOccludedDisplayAreas,
    setDisplayPriority,
    removeWindow,
    getWindowState: (win) => windowStates.get(win.id) || null,
  };
}

module.exports = {
  DISPLAY_CLIP_FADE_MS,
  FULLSCREEN_FADE_MS,
  SHOW_SETTLE_MS,
  createDisplayVisualController,
};
