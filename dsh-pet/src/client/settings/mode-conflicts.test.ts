/**
 * 锁定屏幕与聚集模式双向互斥判断的契约测试。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { getModeConflictDialog } from './mode-conflicts.ts';

describe('getModeConflictDialog', () => {
  const bothOn = { confineToScreen: true, groupingEnabled: true };

  test('开启锁屏且聚集已开时，确认关闭聚集', () => {
    assert.equal(
      getModeConflictDialog('confineToScreen', true, { confineToScreen: false, groupingEnabled: true }),
      'confineDisablesGrouping',
    );
  });

  test('开启聚集且锁屏已开时，确认关闭锁屏', () => {
    assert.equal(
      getModeConflictDialog('groupingEnabled', true, { confineToScreen: true, groupingEnabled: false }),
      'groupingDisablesConfine',
    );
  });

  test('关闭开关或对方未开启时不弹确认', () => {
    assert.equal(getModeConflictDialog('confineToScreen', false, bothOn), null);
    assert.equal(getModeConflictDialog('groupingEnabled', false, bothOn), null);
    assert.equal(getModeConflictDialog('confineToScreen', true, { ...bothOn, groupingEnabled: false }), null);
    assert.equal(getModeConflictDialog('groupingEnabled', true, { ...bothOn, confineToScreen: false }), null);
    assert.equal(getModeConflictDialog('trayEnabled', true, bothOn), null);
  });
});
