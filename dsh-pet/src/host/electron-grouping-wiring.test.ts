import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { resolveGroupCenter } from '../shared/pet-grouping.ts';

const readSource = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('Electron 聚集中心坐标接线', () => {
  test('缩放后的副屏固定中心不会被二次 toLocal 缩回主屏', () => {
    const scale = 1.5;
    const view = { x: 0, y: 0, w: 7040 / scale, h: 2160 / scale };
    const areas = [
      { x: 0, y: 0, width: 3840 / scale, height: 2160 / scale },
      { x: 3840 / scale, y: 0, width: 3200 / scale, height: 2000 / scale },
    ];
    const point = { x: 0.7755681818181818, y: 0.4791666666666667 };
    const fixedCenter = { x: point.x * view.w, y: point.y * view.h };
    const center = resolveGroupCenter({
      fixedCenter,
      peers: [{ x: 700, y: 200, size: 480 }],
      bounds: areas,
      wanderArea: null,
      now: 0,
      intervalSec: 1800,
      size: 480,
    });
    assert.deepEqual(center, { ...fixedCenter, size: 480 });
    assert.ok(center.x >= areas[1].x, '固定中心应位于副屏');
  });

  test('playback 直接复用 CSS 坐标 AREAS，禁止再次调用 toLocal', () => {
    // 选点与坐标换算已按职责拆到 sprite/grouping.js（playback.js 只负责调起）。
    const source = readSource('../../runtime/electron-helper/sprite/grouping.js');
    assert.match(
      source,
      /const bounds = \(wanderArea \? \[wanderArea\] : AREAS\)\.map\(\(area\) => \(\{\s*x: area\.x,\s*y: area\.y,\s*width: area\.width,\s*height: area\.height,/,
    );
    assert.doesNotMatch(source, /x: toLocal\(area\.x\) - VIEW\.x/);
  });

  test('桌面端读取持久化中心并把自动选点回报宿主', () => {
    const playback = readSource('../../runtime/electron-helper/sprite/grouping.js');
    const renderer = readSource('../../runtime/electron-helper/renderer.js');
    const events = readSource('../../runtime/electron-helper/events.js');
    assert.match(playback, /storedCenter,/);
    assert.match(playback, /BASE \+ '\/grouping-center\/report'/);
    assert.match(playback, /surface: 'desktop'/);
    assert.match(playback, /S\.groupingTopologySignature\(AREAS\)/);
    assert.match(renderer, /BASE \+ '\/grouping-center'/);
    assert.match(events, /S\.readGroupingCenterRuntime/);
  });

  test('设置页刷新与手动选点会把桌面中心持久化到宿主', () => {
    const picker = readSource('../../runtime/electron-helper/main/group-picker.js');
    const centerController = readSource('../../runtime/electron-helper/main/grouping-center-controller.js');
    const ipc = readSource('../../runtime/electron-helper/main/ipc.js');
    const main = readSource('../../runtime/electron-helper/main.js');
    assert.match(picker, /createGroupingCenterController/);
    assert.match(centerController, /persistGroupingCenter/);
    assert.match(centerController, /groupingTopologySignature/);
    assert.match(ipc, /persistGroupingCenter,/);
    assert.match(main, /PET_ROUTE \+ '\/grouping-center'/);
  });
});
