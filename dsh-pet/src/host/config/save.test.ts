import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { saveUserConfig } from './save-payload.ts';
import { topFieldValid } from './validate.ts';

const pet = {
  id: 'main',
  name: 'main',
  size: 240,
  balanceEnabled: true,
  whisperEnabled: true,
  workStatusEnabled: true,
  fixedEnabled: false,
  horizontalOnly: false,
  muteVoiceWhenHidden: true,
  display: 'desktop',
  position: { corner: 'bottom-right', marginX: 10, marginY: 10 },
};

describe('groupingCenterIntervalSec', () => {
  test('下限 1800 秒，1800 与 3600 都合法', () => {
    assert.equal(topFieldValid('groupingCenterIntervalSec', 1_799), false);
    assert.equal(topFieldValid('groupingCenterIntervalSec', 1_800), true);
    assert.equal(topFieldValid('groupingCenterIntervalSec', 3_600), true);
  });

  test('保存时拒绝低于下限的值，并原样保存合法整秒', () => {
    assert.equal(saveUserConfig({ pets: [pet], groupingCenterIntervalSec: 1_799 }), null);
    const saved = saveUserConfig({ pets: [pet], groupingCenterIntervalSec: 1800 });
    assert.ok(saved);
    assert.equal(saved.groupingCenterIntervalSec, 1800);
  });

  test('固定聚焦点与归一化坐标通过校验和写入', () => {
    assert.equal(topFieldValid('groupingFixedCenterEnabled', true), true);
    assert.equal(topFieldValid('groupingFixedCenter', { x: 0.2, y: 0.8 }), true);
    assert.equal(topFieldValid('groupingFixedCenter', { x: 1.2, y: 0.5 }), false);
    const saved = saveUserConfig({
      pets: [pet],
      groupingFixedCenterEnabled: true,
      groupingFixedCenter: { x: 0.25, y: 0.75 },
    });
    assert.ok(saved);
    assert.equal(saved.groupingFixedCenterEnabled, true);
    assert.deepEqual(saved.groupingFixedCenter, { x: 0.25, y: 0.75 });
  });
});

describe('pet display visibility', () => {
  test('旧 display 写盘时迁移为两个独立布尔位和派生 display', () => {
    const saved = saveUserConfig({ pets: [{ ...pet, display: 'web' }] });
    assert.ok(saved);
    const stored = saved.pets[0] as Record<string, unknown>;
    assert.equal(stored.desktopVisible, false);
    assert.equal(stored.webVisible, true);
    assert.equal(stored.display, 'web');
  });

  test('显式布尔位优先并重新派生 display', () => {
    const saved = saveUserConfig({
      pets: [{ ...pet, display: 'both', desktopVisible: false, webVisible: true }],
    });
    assert.ok(saved);
    const stored = saved.pets[0] as Record<string, unknown>;
    assert.equal(stored.desktopVisible, false);
    assert.equal(stored.webVisible, true);
    assert.equal(stored.display, 'web');
  });
});
