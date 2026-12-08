'use strict';

const { sendToWindow } = require('./window-send.js');
const { liveSenderWindow } = require('./ipc-sender-window.js');

const CHANNELS = {
  update: 'pet:move-target-update',
  begin: 'pet:move-target-begin',
  end: 'pet:move-target-end',
  suspend: 'pet:move-target-suspend',
  snapshot: 'pet:move-target-snapshot',
};

function registerMoveCoordinator({ ipcMain, BrowserWindow, windows, coordinator, getWindows = null }) {
  const broadcast = () => {
    const snapshot = coordinator.snapshot();
    const targets = typeof getWindows === 'function' ? getWindows() : new Set(windows.values());
    for (const win of targets) {
      sendToWindow(win, CHANNELS.snapshot, snapshot);
    }
  };
  const winToPetCache = new WeakMap();
  const petFor = (event, explicitPetId) => {
    const win = liveSenderWindow(BrowserWindow, event);
    if (!win) return null;
    if (typeof explicitPetId === 'string' && explicitPetId) {
      return windows.get(explicitPetId) === win ? explicitPetId : null;
    }
    const cached = winToPetCache.get(win);
    if (cached && windows.get(cached) === win) return cached;
    for (const [petId, candidate] of windows) {
      if (candidate === win) {
        winToPetCache.set(win, petId);
        return petId;
      }
    }
    return null;
  };
  ipcMain.on(CHANNELS.update, (event, point) => {
    const petId = petFor(event, point?.petId);
    if (!petId || !point) return;
    const { claim, petId: _ignoredPetId, ...position } = point;
    if (coordinator.update(petId, position, claim !== false)) broadcast();
  });
  ipcMain.on(CHANNELS.begin, (event, payload) => {
    const petId = petFor(event, payload?.petId);
    if (
      petId &&
      coordinator.begin(
        petId,
        payload?.moveId,
        payload?.point,
        payload?.yielding === true,
        payload?.sleepEscape === true,
      )
    )
      broadcast();
  });
  ipcMain.on(CHANNELS.end, (event, payload) => {
    const petId = petFor(event, payload?.petId);
    if (petId && coordinator.end(petId, payload?.moveId, payload?.point)) broadcast();
  });
  ipcMain.on(CHANNELS.suspend, (event, payload) => {
    const petId = petFor(event, typeof payload === 'string' ? payload : payload?.petId);
    if (petId) {
      coordinator.suspend(petId);
      broadcast();
    }
  });
  ipcMain.on('pet:move-target-sleeping', (event, payload) => {
    const isObj = payload && typeof payload === 'object';
    const petId = petFor(event, isObj ? payload.petId : undefined);
    const sleeping = isObj ? payload.sleeping === true : payload === true;
    if (petId && coordinator.setSleeping(petId, sleeping)) broadcast();
  });
  ipcMain.on('pet:move-target-working', (event, payload) => {
    const isObj = payload && typeof payload === 'object';
    const petId = petFor(event, isObj ? payload.petId : undefined);
    const working = isObj ? payload.working === true : payload === true;
    if (petId && coordinator.setWorking(petId, working)) broadcast();
  });
  ipcMain.on('pet:move-target-request', (event) => {
    try {
      event.sender.send(CHANNELS.snapshot, coordinator.snapshot());
    } catch {
      /* 请求方正在销毁。 */
    }
  });
  return {
    broadcast,
    snapshot: () => coordinator.snapshot(),
    remove: (petId) => {
      coordinator.remove(petId);
      broadcast();
    },
  };
}

module.exports = { CHANNELS, registerMoveCoordinator };
