import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hasEligibleDesktopGroupingPets } from './grouping-eligibility.ts';

describe('hasEligibleDesktopGroupingPets', () => {
  it('只在至少两只桌面可见、可移动且未睡眠的宠物所属条目开启聚集时返回 true', () => {
    const merged = {
      main: {
        groupingEnabled: true,
        pets: [
          { id: 'one', display: 'desktop' },
          { id: 'two', display: 'both' },
        ],
      },
    };

    assert.equal(
      hasEligibleDesktopGroupingPets(merged, () => false),
      true,
    );
    assert.equal(
      hasEligibleDesktopGroupingPets(merged, (petId) => petId === 'one'),
      false,
    );
  });

  it('排除聚集关闭、固定中心、隐藏、固定、横向移动与睡眠宠物', () => {
    const merged = {
      disabled: { groupingEnabled: false, pets: [{ id: 'disabled', display: 'desktop' }] },
      fixedCenter: {
        groupingEnabled: true,
        groupingFixedCenterEnabled: true,
        pets: [{ id: 'fixed-center', display: 'desktop' }],
      },
      main: {
        groupingEnabled: true,
        pets: [
          { id: 'hidden', display: 'web' },
          { id: 'fixed', display: 'desktop', desktopFixedEnabled: true },
          { id: 'horizontal', display: 'desktop', desktopHorizontalOnly: true },
          { id: 'sleeping', display: 'desktop' },
        ],
      },
    };

    assert.equal(
      hasEligibleDesktopGroupingPets(merged, (petId) => petId === 'sleeping'),
      false,
    );
  });
});
