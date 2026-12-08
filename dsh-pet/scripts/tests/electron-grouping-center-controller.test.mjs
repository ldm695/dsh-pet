import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { groupingTopologySignature } = require('../../runtime/electron-helper/shared-core.js');
const { createGroupingCenterController } = require('../../runtime/electron-helper/main/grouping-center-controller.js');

const areas = [
  { x: 0, y: 0, width: 1000, height: 800 },
  { x: 1000, y: 0, width: 1000, height: 800 },
];
const geometry = { areas, hull: { x: 0, y: 0, width: 2000, height: 800 }, primaryIndex: 0 };

function createHarness(config = {}) {
  const sent = [];
  const persisted = [];
  const gathered = [];
  const shown = [];
  const window = {
    isDestroyed: () => false,
    webContents: { send: (...args) => sent.push(args) },
  };
  const petWindows = { geometry: () => geometry, uniqueWindows: () => [window] };
  const controller = createGroupingCenterController({
    petWindows,
    screen: { getDisplayMatching: () => ({ bounds: areas[1], workArea: areas[1] }) },
    settingsWindow: { getWindow: () => null },
    getGroupingCenter: async () => null,
    getDesktopPets: () => config,
    persistGroupingCenter: async (value) => persisted.push(value),
    gatherPets: async (value) => gathered.push(value),
    marker: {
      close() {},
      show: (...args) => {
        shown.push(args);
        return { ok: true };
      },
    },
  });
  return { controller, gathered, persisted, sent, shown };
}

test('固定虚拟中心把锁屏目标限定到所在显示器', async () => {
  const { controller } = createHarness({
    confineToScreen: true,
    groupingEnabled: true,
    fixedCenterEnabled: true,
    fixedCenter: { x: 0.75, y: 0.5 },
  });

  assert.deepEqual(await controller.resolveTargetAreas({ confineToScreen: true, groupingEnabled: true }), [areas[1]]);
  assert.deepEqual(
    await controller.resolveTargetAreas({ confineToScreen: true, groupingEnabled: true }, null, true),
    areas,
  );
});

test('提交中心时持久化拓扑坐标、广播覆盖并唤起睡眠桌宠聚集', async () => {
  const { controller, gathered, persisted, sent } = createHarness({ groupingEnabled: true, confineToScreen: true });
  const point = { x: 1500, y: 400 };

  const result = await controller.commitPickedCenter(point, 3600);

  assert.deepEqual(result, { ok: true, point, normalized: { x: 0.75, y: 0.5 } });
  assert.deepEqual(persisted, [
    {
      surface: 'desktop',
      center: { x: 0.75, y: 0.5 },
      topology: groupingTopologySignature(areas),
    },
  ]);
  assert.equal(sent[0][0], 'pet:group-center-override');
  assert.deepEqual(sent[0][1].point, point);
  assert.ok(sent[0][1].expiresAt > Date.now());
  assert.deepEqual(gathered, [{ sleepingOnly: true, normalizedCenter: { x: 0.75, y: 0.5 } }]);
});

test('显示中心时交给标记窗口做拓扑校验', async () => {
  const { controller, shown } = createHarness();
  const center = { x: 0.25, y: 0.5 };
  const topology = groupingTopologySignature(areas);

  assert.deepEqual(await controller.showCenter({ center, topology }), { ok: true });
  assert.deepEqual(shown, [[center, topology]]);
});
