import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { applyPetVisibilityPatch, displayFromVisibility, readPetVisibility } from './pet-display.ts';

describe('pet display visibility', () => {
  test('两个布尔位派生兼容 display', () => {
    assert.equal(displayFromVisibility(true, true), 'both');
    assert.equal(displayFromVisibility(true, false), 'desktop');
    assert.equal(displayFromVisibility(false, true), 'web');
    assert.equal(displayFromVisibility(false, false), 'none');
  });

  test('旧 display 配置可迁移为独立布尔位', () => {
    assert.deepEqual(readPetVisibility({ display: 'both' }), {
      desktopVisible: true,
      webVisible: true,
      display: 'both',
    });
  });

  test('显式布尔位优先于旧 display', () => {
    assert.deepEqual(readPetVisibility({ display: 'both', desktopVisible: false, webVisible: true }), {
      desktopVisible: false,
      webVisible: true,
      display: 'web',
    });
  });

  test('只提供一个布尔位视为不完整配置', () => {
    assert.equal(readPetVisibility({ desktopVisible: true }), undefined);
    assert.equal(readPetVisibility({ webVisible: false }), undefined);
  });

  test('单端补丁只修改目标端并保留另一端', () => {
    assert.deepEqual(applyPetVisibilityPatch({ display: 'both' }, { desktopVisible: false }), {
      desktopVisible: false,
      webVisible: true,
      display: 'web',
    });
    assert.deepEqual(applyPetVisibilityPatch({ display: 'web' }, { desktopVisible: true }), {
      desktopVisible: true,
      webVisible: true,
      display: 'both',
    });
  });

  test('完整 display 补丁仍可原子切换两端', () => {
    assert.deepEqual(applyPetVisibilityPatch({ display: 'both' }, { display: 'desktop' }), {
      desktopVisible: true,
      webVisible: false,
      display: 'desktop',
    });
  });
});
