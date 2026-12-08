import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const {
  createPetStateBroadcaster,
  FLIGHT_BROADCAST_MS,
  WANDER_BROADCAST_MS,
} = require('../../runtime/electron-helper/main/pet-state-broadcaster.js');

function windowRecorder(sent) {
  return {
    isDestroyed: () => false,
    webContents: {
      send: (channel, payload) => sent.push({ channel, payload }),
    },
  };
}

test('飞行状态以紧急间隔广播合并后的宠物站场', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sent = [];
  const windows = [windowRecorder(sent), windowRecorder(sent)];
  const states = new Map();
  const broadcaster = createPetStateBroadcaster({
    petStates: states,
    getTargetWindows: () => windows,
    getWindowCount: () => windows.length,
  });

  broadcaster.updatePetState('pet-a', { x: 10, y: 20, vx: 1, vy: 0, size: 462, bottomPad: 0 });
  broadcaster.updatePetState('pet-a', { x: 30 });
  t.mock.timers.tick(FLIGHT_BROADCAST_MS);

  assert.equal(sent.length, 2);
  assert.equal(sent[0].channel, 'pet:flight-states');
  assert.deepEqual(sent[0].payload['pet-a'], { x: 30, y: 20, vx: 1, vy: 0, size: 462, bottomPad: 0 });
  broadcaster.clearTimer();
});

test('普通漫游使用低频合并间隔，舞台只有一只可见宠物时跳过广播', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sent = [];
  const singleWindow = windowRecorder(sent);
  const states = new Map([['pet-a', { x: 1, y: 2, vx: 0, vy: 0, size: 462, bottomPad: 0 }]]);
  const broadcaster = createPetStateBroadcaster({
    petStates: states,
    getTargetWindows: () => [singleWindow],
    getWindowCount: () => 2,
    skipSingleWindowBroadcast: true,
  });

  broadcaster.updatePetState('pet-a', { x: 2 });
  t.mock.timers.tick(WANDER_BROADCAST_MS);
  assert.equal(sent.length, 0);
  broadcaster.clearTimer();
});
