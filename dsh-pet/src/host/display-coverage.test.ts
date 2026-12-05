import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DEFAULT_VISUAL_KIND_HOLD_MS, DisplayCoverageTracker, computeDisplayCoverage } =
  require('../../runtime/electron-helper/main/display-coverage.js') as {
    DEFAULT_VISUAL_KIND_HOLD_MS: number;
    DisplayCoverageTracker: new (holdMs?: number) => {
      reset(): void;
      update(kind: 'clear' | 'partial' | 'covered', now?: number): 'clear' | 'partial' | 'covered';
    };
    computeDisplayCoverage(
      bounds: { x: number; y: number; width: number; height: number },
      areas: Array<{ x: number; y: number; width: number; height: number }>,
    ): {
      kind: 'clear' | 'partial' | 'covered';
      visibleShape: Array<{ x: number; y: number; width: number; height: number }>;
      blockedRegions: Array<{ x: number; y: number; width: number; height: number }>;
    } | null;
  };

const screen = { x: 0, y: 0, width: 1920, height: 1080 };

describe('显示层级覆盖状态', () => {
  test('无遮挡、部分遮挡和完全遮挡分别归类', () => {
    assert.equal(computeDisplayCoverage({ x: 100, y: 100, width: 400, height: 300 }, [])?.kind, 'clear');

    const partial = computeDisplayCoverage({ x: 1600, y: 200, width: 600, height: 400 }, [screen]);
    assert.equal(partial?.kind, 'partial');
    assert.deepEqual(partial?.visibleShape, [{ x: 320, y: 0, width: 280, height: 400 }]);
    assert.deepEqual(partial?.blockedRegions, [{ x: 0, y: 0, width: 320, height: 400 }]);

    const covered = computeDisplayCoverage({ x: 1200, y: 300, width: 400, height: 300 }, [screen]);
    assert.equal(covered?.kind, 'covered');
    assert.deepEqual(covered?.visibleShape, []);
    assert.deepEqual(covered?.blockedRegions, [{ x: 0, y: 0, width: 400, height: 300 }]);
  });

  test('多个遮挡区域会切出多个可见矩形', () => {
    const result = computeDisplayCoverage({ x: 0, y: 0, width: 1920, height: 1080 }, [
      { x: 0, y: 0, width: 600, height: 1080 },
      { x: 1320, y: 0, width: 600, height: 1080 },
    ]);
    assert.equal(result?.kind, 'partial');
    assert.deepEqual(result?.visibleShape, [{ x: 600, y: 0, width: 720, height: 1080 }]);
  });

  test('新状态需持续超过滞回时间才提交', () => {
    const tracker = new DisplayCoverageTracker(64);
    assert.equal(DEFAULT_VISUAL_KIND_HOLD_MS, 64);
    assert.equal(tracker.update('clear', 0), 'clear');
    assert.equal(tracker.update('partial', 10), 'clear');
    assert.equal(tracker.update('partial', 73), 'clear');
    assert.equal(tracker.update('partial', 74), 'partial');
  });

  test('状态抖动会在滞回窗口内回到已提交状态', () => {
    const tracker = new DisplayCoverageTracker(64);
    tracker.update('clear', 0);
    assert.equal(tracker.update('partial', 10), 'clear');
    assert.equal(tracker.update('clear', 30), 'clear');
    assert.equal(tracker.update('partial', 50), 'clear');
    assert.equal(tracker.update('partial', 100), 'clear');
    assert.equal(tracker.update('partial', 114), 'partial');
  });
});
