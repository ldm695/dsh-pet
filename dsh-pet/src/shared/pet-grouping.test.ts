import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  GROUP_APPROACH_OVERLAP_RATIO,
  GROUP_ARTWORK_OVERLAP_X_LIMIT,
  GROUP_ARTWORK_OVERLAP_Y_LIMIT,
  GROUP_CENTER_INTERVAL_MS,
  DEFAULT_GROUP_CENTER_INTERVAL_SEC,
  MIN_GROUP_CENTER_INTERVAL_SEC,
  chooseBalancedGroupCandidate,
  groupingHeadings,
  groupCenterWithinArea,
  isGroupingMovementAllowed,
  groupArtworkOverlapRatio,
  groupingTopologySignature,
  movingGroupCenter,
  readGroupingCenterRuntime,
  resolveGroupCenter,
  shouldApproachGroupCenter,
  type GroupPoint,
} from './pet-grouping.ts';

const bounds = [{ x: 0, y: 0, width: 1600, height: 900 }];
const peers: GroupPoint[] = [
  { x: 500, y: 300, size: 100 },
  { x: 900, y: 500, size: 120 },
];

test('聚集移动基础限制按 Web 与桌面分别读取固定和横向配置', () => {
  assert.equal(isGroupingMovementAllowed({}, 'web'), true);
  assert.equal(isGroupingMovementAllowed({}, 'desktop'), true);
  assert.equal(isGroupingMovementAllowed({ webFixedEnabled: true }, 'web'), false);
  assert.equal(isGroupingMovementAllowed({ webHorizontalOnly: true }, 'web'), false);
  assert.equal(isGroupingMovementAllowed({ desktopFixedEnabled: true }, 'desktop'), false);
  assert.equal(isGroupingMovementAllowed({ desktopHorizontalOnly: true }, 'desktop'), false);
  assert.equal(isGroupingMovementAllowed({ webFixedEnabled: true }, 'desktop'), true);
  assert.equal(isGroupingMovementAllowed({ desktopFixedEnabled: true }, 'web'), true);
});

describe('movingGroupCenter', () => {
  test('默认一小时时间片保持同一虚拟中心', () => {
    assert.equal(DEFAULT_GROUP_CENTER_INTERVAL_SEC, 3_600);
    assert.equal(GROUP_CENTER_INTERVAL_MS, 3_600_000);
    const first = movingGroupCenter(peers, bounds, 1_000);
    const sameSlot = movingGroupCenter(peers, bounds, 3_599_999);
    const nextSlot = movingGroupCenter(peers, bounds, 3_600_000);
    assert.deepEqual(sameSlot, first);
    assert.notDeepEqual(nextSlot, first);
  });

  test('自定义周期至少 1800 秒', () => {
    assert.equal(MIN_GROUP_CENTER_INTERVAL_SEC, 1_800);
    const first = movingGroupCenter(peers, bounds, 1_000, 120);
    const sameMinimumSlot = movingGroupCenter(peers, bounds, 1_799_999, 120);
    const nextMinimumSlot = movingGroupCenter(peers, bounds, 1_800_000, 120);
    assert.deepEqual(first, sameMinimumSlot);
    assert.notDeepEqual(nextMinimumSlot, first);
  });

  test('桌面候选显示区域覆盖不同屏幕，会按时间片选取其中一个屏幕', () => {
    const multiScreenBounds = [
      { x: 0, y: 0, width: 1000, height: 800 },
      { x: 1000, y: 0, width: 1200, height: 900 },
    ];
    const centers = Array.from({ length: 256 }, (_, index) =>
      movingGroupCenter(peers, multiScreenBounds, 1_800_000 * index),
    );
    assert.ok(centers.some((center) => center !== undefined && center.x < 1000));
    assert.ok(centers.some((center) => center !== undefined && center.x >= 1000));
  });

  test('睡眠宠物不参与虚拟中心平均位置和数量', () => {
    const center = movingGroupCenter(
      [
        { x: 100, y: 200, size: 100 },
        { x: 900, y: 600, size: 300, sleeping: true },
      ],
      [],
      0,
    );
    assert.deepEqual(center, { x: 100, y: 200, size: 100 });
    assert.equal(movingGroupCenter([{ x: 900, y: 600, size: 300, sleeping: true }], [], 0), undefined);
  });

  test('自动虚拟中心优先选择远离睡眠宠物的位置', () => {
    const sleeper = { x: 100, y: 100, size: 100, sleeping: true };
    const center = movingGroupCenter([{ x: 500, y: 500, size: 100 }, sleeper], bounds, 0);
    assert.ok(center);
    assert.ok(
      Math.hypot(center.x - sleeper.x, center.y - sleeper.y) >= 300,
      `中心 ${JSON.stringify(center)} 应尽量远离睡眠宠物`,
    );
  });
});

describe('groupingHeadings', () => {
  test('聚集抽样脱离当前朝向，四个方向象限都进入候选', () => {
    assert.deepEqual(groupingHeadings('right', 'down'), [
      { facing: 'right', facingY: 'down' },
      { facing: 'left', facingY: 'down' },
      { facing: 'right', facingY: 'up' },
      { facing: 'left', facingY: 'up' },
    ]);
  });
});

describe('groupCenterWithinArea', () => {
  test('锁定单屏时拒绝落在其它屏幕的中心点', () => {
    const current = { x: 0, y: 0, width: 1000, height: 800 };
    assert.equal(groupCenterWithinArea({ x: 500, y: 400 }, current), true);
    assert.equal(groupCenterWithinArea({ x: 1200, y: 400 }, current), false);
    assert.equal(groupCenterWithinArea({ x: 1200, y: 400 }, null), true);
  });
});

describe('resolveGroupCenter', () => {
  test('手动覆盖优先，过期后回落到固定点', () => {
    const common = {
      peers,
      bounds,
      wanderArea: bounds[0],
      now: 1_000,
      intervalSec: 1_800,
      size: 100,
    };
    assert.deepEqual(
      resolveGroupCenter({
        ...common,
        override: { x: 100, y: 100, expiresAt: 1_001 },
        fixedCenter: { x: 700, y: 400 },
      }),
      { x: 100, y: 100, size: 100 },
    );
    assert.deepEqual(
      resolveGroupCenter({
        ...common,
        override: { x: 100, y: 100, expiresAt: 999 },
        fixedCenter: { x: 700, y: 400 },
      }),
      { x: 700, y: 400, size: 100 },
    );
  });

  test('无效固定点回落到自动时间片中心', () => {
    const center = resolveGroupCenter({
      peers,
      bounds,
      wanderArea: bounds[0],
      fixedCenter: { x: 2_000, y: 400 },
      now: 0,
      intervalSec: 1_800,
      size: 100,
    });
    assert.deepEqual(center, movingGroupCenter(peers, bounds, 0, 1_800));
  });

  test('持久化自动中心优先于时间片选点', () => {
    const storedCenter = { x: 321, y: 123 };
    const center = resolveGroupCenter({
      storedCenter,
      peers,
      bounds,
      intervalSec: 1_800,
      size: 100,
    });
    assert.deepEqual(center, { ...storedCenter, size: 100 });
  });
});

describe('groupingTopologySignature', () => {
  test('缩放与整体平移不会改变签名，分辨率或相对布局变化会改变', () => {
    const base = groupingTopologySignature([
      { x: 0, y: 0, width: 3840, height: 2160 },
      { x: 3840, y: 0, width: 3200, height: 2000 },
    ]);
    assert.equal(
      base,
      groupingTopologySignature([
        { x: 100, y: 50, width: 7680, height: 4320 },
        { x: 7780, y: 50, width: 6400, height: 4000 },
      ]),
    );
    assert.notEqual(
      base,
      groupingTopologySignature([
        { x: 0, y: 0, width: 3840, height: 2160 },
        { x: 3840, y: 0, width: 1600, height: 1000 },
      ]),
    );
  });
});

describe('readGroupingCenterRuntime', () => {
  test('接受完整的桌面/网页状态，拒绝缺面或非法中心', () => {
    const surface = {
      center: { x: 0.2, y: 0.4 },
      centerCreatedAt: 1,
      remainingMs: 2,
      intervalSec: 1800,
      topology: 'topology',
      generation: 3,
      generationAt: 1,
      updatedAt: 2,
    };
    assert.deepEqual(readGroupingCenterRuntime({ desktop: surface, web: surface }), {
      desktop: surface,
      web: surface,
    });
    assert.equal(readGroupingCenterRuntime({ desktop: surface }), null);
    assert.equal(
      readGroupingCenterRuntime({
        desktop: { ...surface, center: { x: 2, y: 0 } },
        web: surface,
      }),
      null,
    );
  });
});

describe('chooseBalancedGroupCandidate', () => {
  test('远离中心时优先向中心移动，扇区占用只作为次级约束', () => {
    const center = { x: 0, y: 0 };
    const peer: GroupPoint = {
      x: 500,
      y: 0,
      size: 100,
      artRect: { x: 450, y: -50, width: 100, height: 100 },
    };
    const result = chooseBalancedGroupCandidate(
      [
        {
          value: 'toward-center',
          point: {
            x: 200,
            y: 0,
            size: 100,
            artRect: { x: 150, y: -50, width: 100, height: 100 },
          },
        },
        {
          value: 'away-from-center',
          point: {
            x: 0,
            y: 400,
            size: 100,
            artRect: { x: -50, y: 350, width: 100, height: 100 },
          },
        },
      ],
      [peer],
      center,
    );
    assert.equal(result, 'toward-center');
  });

  test('中心靠近睡眠宠物时，把睡眠宠物计入扇区占用以分散三只桌宠', () => {
    const center = { x: 0, y: 0 };
    const sleeper: GroupPoint = {
      x: 100,
      y: 0,
      size: 100,
      eligible: false,
      sleeping: true,
    };
    const result = chooseBalancedGroupCandidate(
      [
        { value: 'sleep-side', point: { x: 100, y: 0, size: 100 } },
        { value: 'opposite-side', point: { x: -100, y: 0, size: 100 } },
      ],
      [sleeper],
      center,
    );
    assert.equal(result, 'opposite-side');
  });

  test('睡眠宠物即使不参与聚集，也参与素材重叠障碍评分', () => {
    const sleeper: GroupPoint = {
      x: 100,
      y: 0,
      size: 100,
      eligible: false,
      sleeping: true,
      artRect: { x: 50, y: -50, width: 100, height: 100 },
    };
    assert.ok(groupArtworkOverlapRatio({ artRect: { x: 50, y: -50, width: 100, height: 100 } }, [sleeper]) > 0);
  });
});

describe('group approach cutoff', () => {
  test('垂直方向接近 18% 重叠上限时撤掉向心偏好', () => {
    const peer: GroupPoint = {
      x: 0,
      y: 50,
      size: 100,
      artRect: { x: -50, y: 0, width: 100, height: 100 },
    };
    const candidate = {
      x: 0,
      y: -35,
      artRect: { x: -50, y: -85, width: 100, height: 100 },
    };
    const overlap = groupArtworkOverlapRatio(candidate, [peer]);
    assert.ok(overlap >= GROUP_APPROACH_OVERLAP_RATIO, `负载 ${overlap} 应已进入切换区`);
    assert.ok(overlap < 1, `负载 ${overlap} 应仍低于硬阈值`);
    assert.equal(shouldApproachGroupCenter(candidate, { x: 0, y: 0 }, [peer], 150), false);
  });

  test('宽素材水平并排在 30% 宽度容限内允许更贴近并在接近上限时切换', () => {
    assert.equal(GROUP_ARTWORK_OVERLAP_X_LIMIT, 0.3);
    assert.equal(GROUP_ARTWORK_OVERLAP_Y_LIMIT, 0.18);
    const peer: GroupPoint = {
      x: 80,
      y: 0,
      size: 120,
      artRect: { x: 0, y: -50, width: 160, height: 100 },
    };
    // 水平重叠 32px（占 160px 宽度的 20%，负载 0.667 < 0.75）：仍允许继续靠近中心
    const closeHorizontal = {
      x: -48,
      y: 0,
      artRect: { x: -128, y: -50, width: 160, height: 100 },
    };
    assert.ok(groupArtworkOverlapRatio(closeHorizontal, [peer]) < GROUP_APPROACH_OVERLAP_RATIO);
    assert.equal(shouldApproachGroupCenter(closeHorizontal, { x: 0, y: 0 }, [peer], 180), true);

    // 水平重叠 40px（占 160px 宽度的 25%，处于 22.5%～30% 缓冲带）：开始撤掉向心偏好
    const transitionHorizontal = {
      x: -40,
      y: 0,
      artRect: { x: -120, y: -50, width: 160, height: 100 },
    };
    const load = groupArtworkOverlapRatio(transitionHorizontal, [peer]);
    assert.ok(load >= GROUP_APPROACH_OVERLAP_RATIO && load < 1);
    assert.equal(shouldApproachGroupCenter(transitionHorizontal, { x: 0, y: 0 }, [peer], 180), false);
  });

  test('纵向轻微叠加超出垂直上限时仍优先选择宽容限内的横向并排落点', () => {
    const center = { x: 0, y: 0 };
    const peer: GroupPoint = {
      x: 0,
      y: 0,
      size: 120,
      artRect: { x: -80, y: -50, width: 160, height: 100 },
    };
    const sideBySide: GroupPoint = {
      x: -115,
      y: 0,
      size: 120,
      // 水平重叠 45px（28.1% <= 30%），y 完全对齐
      artRect: { x: -195, y: -50, width: 160, height: 100 },
    };
    const verticalStacked: GroupPoint = {
      x: 0,
      y: -70,
      size: 120,
      // 垂直重叠 30px（30% > 18% 上限）
      artRect: { x: -80, y: -120, width: 160, height: 100 },
    };
    const result = chooseBalancedGroupCandidate(
      [
        { value: 'vertical', point: verticalStacked },
        { value: 'horizontal', point: sideBySide },
      ],
      [peer],
      center,
    );
    assert.equal(result, 'horizontal');
  });

  test('尚未接近中心时即使素材几何缺失也继续采用向心偏好', () => {
    const far = { x: 400, y: 0 };
    assert.equal(shouldApproachGroupCenter(far, { x: 0, y: 0 }, [], 150), true);
  });
});
