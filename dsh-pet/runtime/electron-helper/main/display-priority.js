'use strict';

const { FullscreenDisplayStabilizer } = require('../fullscreen-state.js');
const { DESKTOP_SHELL_CLASSES, createFullscreenWindowProbe } = require('../win32-fullscreen.js');
const { uniquePetWindows } = require('./window-send.js');

const POLL_MS = 500;
const DISPLAY_CHANGE_DEBOUNCE_MS = 1000;

function normalizePriority(value) {
  return ['hide-on-fullscreen', 'hide-on-fullscreen-or-maximized', 'normal'].includes(value) ? value : 'always-on-top';
}

function createDisplayPriority({ screen, petWindows, priority, platform = process.platform }) {
  let mode = normalizePriority(priority);
  let probe = null;
  let timer = null;
  let displayChangeTimer = null;
  let hiddenDisplayIds = new Set();
  let lastOccludedSignature = null;
  let stabilizer = new FullscreenDisplayStabilizer(2);
  let fullscreenDisplayIds = new Set();
  let fullscreenStabilizer = new FullscreenDisplayStabilizer(2);
  let displayCoordinateWarningShown = false;
  let detectionWarningShown = false;

  function updateOccludedDisplayAreas() {
    const areas = screen
      .getAllDisplays()
      .filter((display) => hiddenDisplayIds.has(String(display.id)))
      .map((display) => ({ ...display.bounds }));
    const signature = JSON.stringify(areas);
    if (lastOccludedSignature === signature) return;
    lastOccludedSignature = signature;
    petWindows.setOccludedDisplayAreas(areas);
  }

  function getPetWindowHandles() {
    const handles = new Set();
    for (const win of uniquePetWindows(petWindows)) {
      if (win.isDestroyed()) continue;
      try {
        const nativeHandle = win.getNativeWindowHandle();
        handles.add(nativeHandle.length >= 8 ? nativeHandle.readBigUInt64LE(0) : BigInt(nativeHandle.readUInt32LE(0)));
      } catch {
        // A pet window can close while the current detection sample is being collected.
      }
    }
    return handles;
  }

  function poll() {
    try {
      const displays = screen.getAllDisplays();
      const displayBounds = displays.map((display) => display.bounds);
      const petWindowHandles = getPetWindowHandles();
      const sample = probe.readForegroundWindow(displayBounds, petWindowHandles);
      const next = new Set();
      const fullscreenNext = new Set();
      if (sample && !DESKTOP_SHELL_CLASSES.has(sample.className)) {
        for (const index of sample.fullscreenDisplayIndexes) {
          const display = displays[index];
          if (display) {
            const id = String(display.id);
            fullscreenNext.add(id);
            next.add(id);
          }
        }
        if (mode === 'hide-on-fullscreen-or-maximized' && sample.isMaximized) {
          for (const index of sample.maximizedDisplayIndexes) {
            const display = displays[index];
            if (display) next.add(String(display.id));
          }
        }
      }
      const scanned = probe.enumerateOccludingWindows(displayBounds, petWindowHandles, {
        includeMaximized: mode === 'hide-on-fullscreen-or-maximized',
        includeLosslessScaling: true,
      });
      for (const item of scanned.fullscreen) {
        for (const index of item.displayIndexes) if (displays[index]) fullscreenNext.add(String(displays[index].id));
      }
      for (const item of scanned.maximized) {
        for (const index of item.displayIndexes) if (displays[index]) next.add(String(displays[index].id));
      }
      for (const item of scanned.losslessScaling) {
        for (const index of item.displayIndexes) if (displays[index]) next.add(String(displays[index].id));
      }
      fullscreenDisplayIds = fullscreenStabilizer.update(fullscreenNext);
      for (const id of fullscreenDisplayIds) next.add(id);
      hiddenDisplayIds = stabilizer.update(next);
      updateOccludedDisplayAreas();
    } catch (error) {
      if (error?.code === 'DSH_DISPLAY_COORDINATE_CONVERSION_FAILED') {
        if (!displayCoordinateWarningShown) {
          displayCoordinateWarningShown = true;
          console.warn(
            '[dsh-pet desktop helper] display-priority sample skipped because display coordinates were unavailable:',
            String(error?.message || error),
          );
        }
        return;
      }
      if (!detectionWarningShown) {
        detectionWarningShown = true;
        console.warn(
          '[dsh-pet desktop helper] display-priority sample skipped; the previous visibility state is retained:',
          String(error?.message || error),
        );
      }
    }
  }

  function scheduleDisplayPoll() {
    if (displayChangeTimer) clearTimeout(displayChangeTimer);
    displayChangeTimer = setTimeout(() => {
      displayChangeTimer = null;
      if (probe) poll();
    }, DISPLAY_CHANGE_DEBOUNCE_MS);
    displayChangeTimer.unref?.();
  }

  function stopWatcher() {
    if (timer) clearInterval(timer);
    timer = null;
    if (displayChangeTimer) clearTimeout(displayChangeTimer);
    displayChangeTimer = null;
    lastOccludedSignature = null;
    screen.removeListener('display-metrics-changed', scheduleDisplayPoll);
    screen.removeListener('display-added', scheduleDisplayPoll);
    screen.removeListener('display-removed', scheduleDisplayPoll);
    probe = null;
  }

  function stop() {
    stopWatcher();
  }

  function startWatcher() {
    if (platform !== 'win32' || (mode !== 'hide-on-fullscreen' && mode !== 'hide-on-fullscreen-or-maximized')) return;
    try {
      probe = createFullscreenWindowProbe({ screen });
      screen.on('display-metrics-changed', scheduleDisplayPoll);
      screen.on('display-added', scheduleDisplayPoll);
      screen.on('display-removed', scheduleDisplayPoll);
      poll();
      if (!timer) {
        timer = setInterval(poll, POLL_MS);
        timer.unref?.();
      }
    } catch (error) {
      hiddenDisplayIds.clear();
      fullscreenDisplayIds.clear();
      petWindows.setOccludedDisplayAreas([]);
      console.warn('[dsh-pet desktop helper] display-priority detection unavailable:', String(error?.message || error));
    }
  }

  function setPriority(value) {
    const nextMode = normalizePriority(value);
    if (nextMode === mode) return;
    mode = nextMode;
    stopWatcher();
    hiddenDisplayIds.clear();
    stabilizer = new FullscreenDisplayStabilizer(2);
    fullscreenStabilizer = new FullscreenDisplayStabilizer(2);
    fullscreenDisplayIds.clear();
    petWindows.setDisplayPriority(mode);
    if (mode === 'always-on-top' || mode === 'normal' || platform !== 'win32') {
      petWindows.setOccludedDisplayAreas([]);
      return;
    }
    startWatcher();
  }

  function start() {
    startWatcher();
  }

  return { start, stop, setPriority };
}

module.exports = { createDisplayPriority };
