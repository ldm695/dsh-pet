import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { createGroupingGatherer } = require('../../runtime/electron-helper/main/grouping-gather.js');

const geometry = {
  hull: { x: 0, y: 0, width: 1920, height: 1080 },
  areas: [{ x: 0, y: 0, width: 1920, height: 1080 }],
};

function createHarness(config, moveTargets = []) {
  const sent = [];
  const window = {
    isDestroyed: () => false,
    webContents: { send: (...args) => sent.push(args) },
  };
  const petWindows = {
    geometry: () => geometry,
    state: { petStates: new Map() },
    uniqueWindows: () => [window],
  };
  return {
    sent,
    gatherPets: createGroupingGatherer({
      petWindows,
      getGroupingCenter: async () => null,
      getDesktopPets: () => config,
      getMoveTargets: () => moveTargets,
    }),
  };
}

test('聚集关闭时拒绝周期执行，但允许一次性立即聚集', async () => {
  const harness = createHarness({
    groupingEnabled: false,
    fixedCenterEnabled: true,
    fixedCenter: { x: 0.5, y: 0.5 },
    pets: [{ id: 'pet-a', size: 100 }],
  });

  assert.deepEqual(await harness.gatherPets(), { ok: false, reason: 'grouping-disabled' });
  assert.deepEqual(await harness.gatherPets({ oneShot: true }), { ok: true, moved: 1 });
  assert.equal(harness.sent.length, 1);
  assert.equal(harness.sent[0][0], 'pet:grouping-gather');
  assert.equal(harness.sent[0][1].durationMs, 260);
});

test('仅移动睡眠桌宠，并为固定桌宠保留碰撞空间', async () => {
  const harness = createHarness(
    {
      groupingEnabled: true,
      fixedCenterEnabled: true,
      fixedCenter: { x: 0.5, y: 0.5 },
      pets: [
        { id: 'sleeping', size: 100 },
        { id: 'awake', size: 100 },
        { id: 'fixed', size: 100, desktopFixedEnabled: true },
      ],
    },
    [{ petId: 'sleeping', sleeping: true }],
  );

  const result = await harness.gatherPets({ sleepingOnly: true });

  assert.deepEqual(result, { ok: true, moved: 1 });
  const payload = harness.sent[0][1];
  assert.deepEqual(
    payload.points.map((point) => point.id),
    ['sleeping'],
  );
  assert.equal(payload.durationMs, 260);
});

test('拒绝缺失的有效中心', async () => {
  const harness = createHarness({ groupingEnabled: true, pets: [{ id: 'pet-a', size: 100 }] });

  assert.deepEqual(await harness.gatherPets(), { ok: false, reason: 'center-unavailable' });
  assert.equal(harness.sent.length, 0);
});
