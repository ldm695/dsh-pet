'use strict';
/**
 * 主进程单一 /state 长轮询通道：所有桌面宠物窗口共享这一条连接，变更后经 IPC 广播。
 *
 * 避免每只宠物窗口各自挂一条 HTTP/1.1 长轮询占满 Chromium 同源 6 连接池。
 * 依赖调用方传入的 hostRequest 与窗口列表 getter；不负责渲染端状态消费。
 * @module dsh-pet/runtime/electron-helper/main/state-poller
 */
const { sendToWindow } = require('./window-send.js');

const CHANNEL_SNAPSHOT = 'pet:state-snapshot';
const CHANNEL_GET_SNAPSHOT = 'pet:get-state-snapshot';

/**
 * 创建主进程 /state 轮询与广播器。
 *
 * @param deps.ipcMain - Electron ipcMain。
 * @param deps.hostRequest - 主进程到宿主的请求函数（bridge 管道或本地 HTTP）。
 * @param deps.petRoute - 路由前缀（如 `/dsh-pet-7340`）。
 * @param deps.getWindows - 返回当前所有宠物窗口的可迭代对象。
 * @param deps.waitMs - 长轮询单次挂起上限（ms）。
 */
function createStatePoller({ ipcMain, hostRequest, petRoute, getWindows, waitMs = 1000 }) {
  const statePath = petRoute + '/state';
  let started = false;
  let stopped = false;
  let generation = 0;
  let timer = null;
  let longPoll = true;
  let since;
  let latestSnapshot = null;
  let initialPromise = null;

  function broadcast(snapshot) {
    for (const win of getWindows()) {
      sendToWindow(win, CHANNEL_SNAPSHOT, snapshot);
    }
  }

  async function pollOnce(gen = generation) {
    if (stopped || gen !== generation) return false;
    const query =
      longPoll && since !== undefined
        ? `?since=${encodeURIComponent(String(since))}&timeout=${encodeURIComponent(String(waitMs))}`
        : '';
    const response = await hostRequest('GET', statePath + query);
    if (stopped || gen !== generation || !response || response.status >= 400) return false;
    let snapshot;
    try {
      snapshot = JSON.parse(response.body || 'null');
    } catch {
      return false;
    }
    if (stopped || gen !== generation || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      return false;
    }
    longPoll = typeof snapshot.counter === 'number';
    const changed = latestSnapshot === null || !longPoll || snapshot.counter !== since;
    if (longPoll) since = snapshot.counter;
    latestSnapshot = snapshot;
    if (changed) broadcast(snapshot);
    return true;
  }

  function scheduleNext(hit, gen = generation) {
    if (stopped || gen !== generation) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(
      () => {
        timer = null;
        void runLoop(gen);
      },
      hit && longPoll ? 0 : 1000,
    );
    timer.unref?.();
  }

  async function runLoop(gen = generation) {
    if (stopped || gen !== generation) return;
    let hit = false;
    try {
      hit = await pollOnce(gen);
    } catch {
      hit = false;
    }
    if (gen === generation) scheduleNext(hit, gen);
  }

  async function getSnapshot() {
    if (latestSnapshot !== null) return latestSnapshot;
    if (initialPromise) {
      await initialPromise.catch(() => {});
    }
    return latestSnapshot;
  }

  if (ipcMain && typeof ipcMain.handle === 'function') {
    ipcMain.handle(CHANNEL_GET_SNAPSHOT, () => getSnapshot());
  }

  function start() {
    if (started || stopped) return;
    started = true;
    const gen = generation;
    const first = pollOnce(gen).catch(() => false);
    initialPromise = first;
    void first.then((hit) => {
      if (initialPromise === first) initialPromise = null;
      if (gen === generation) scheduleNext(hit, gen);
    });
  }

  /** 控制权切换到另一宿主时作废旧宿主的 since 与在途长轮询，立即全量同步新宿主状态。 */
  function reset() {
    if (stopped) return;
    generation += 1;
    since = undefined;
    latestSnapshot = null;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (!started) return;
    const gen = generation;
    const next = pollOnce(gen).catch(() => false);
    initialPromise = next;
    void next.then((hit) => {
      if (initialPromise === next) initialPromise = null;
      if (gen === generation) scheduleNext(hit, gen);
    });
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    generation += 1;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (ipcMain && typeof ipcMain.removeHandler === 'function') {
      ipcMain.removeHandler(CHANNEL_GET_SNAPSHOT);
    }
  }

  return {
    start,
    reset,
    stop,
  };
}

module.exports = { createStatePoller };
