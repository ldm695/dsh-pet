'use strict';

const { sendToWindow } = require('./window-send.js');

/** 单宠单窗与舞台模式共享的系统指针兜底采样间隔（ms）。 */
const POINTER_POLL_MS = 60;
/** 飞行/起落/尺寸变化时的碰撞站场广播节流间隔（ms，60Hz）。 */
const FLIGHT_BROADCAST_MS = 16;
/** 普通漫游时合并站场广播的间隔（ms，4Hz）。 */
const WANDER_BROADCAST_MS = 250;

/** 创建跨窗口碰撞站场广播器，并按飞行状态调整广播频率。 */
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
    for (const state of petStates.values()) {
      if (state.vx !== 0 || state.vy !== 0) return true;
    }
    return false;
  }

  function broadcastPetStates() {
    clearTimer();
    const targets = [...getTargetWindows()];
    if (skipSingleWindowBroadcast && targets.length < 2) return;
    const states = {};
    for (const [petId, state] of petStates) {
      states[petId] = {
        x: state.x,
        y: state.y,
        vx: state.vx,
        vy: state.vy,
        size: state.size,
        bottomPad: state.bottomPad,
      };
    }
    for (const win of targets) sendToWindow(win, 'pet:flight-states', states);
  }

  function updatePetState(petId, partial) {
    const existed = petStates.has(petId);
    const previous = petStates.get(petId) || { x: 0, y: 0, vx: 0, vy: 0, size: 0, bottomPad: 0 };
    const next = Object.assign({}, previous, partial);
    if (existed && Object.keys(next).every((key) => Object.is(next[key], previous[key]))) return;
    petStates.set(petId, next);
    if (getWindowCount() < 2) return;

    const urgent =
      !existed ||
      next.size !== previous.size ||
      next.bottomPad !== previous.bottomPad ||
      next.vx !== 0 ||
      next.vy !== 0 ||
      previous.vx !== 0 ||
      previous.vy !== 0 ||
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

module.exports = { createPetStateBroadcaster, FLIGHT_BROADCAST_MS, POINTER_POLL_MS, WANDER_BROADCAST_MS };
