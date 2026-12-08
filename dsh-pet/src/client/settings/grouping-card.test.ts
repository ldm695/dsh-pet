import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { jsx } from 'react/jsx-runtime';

import { makeGroupingCard } from './grouping-card.ts';

interface Node {
  tag: string;
  props: Record<string, unknown>;
}

const h = ((tag: unknown, props: Record<string, unknown>) => ({ tag, props })) as unknown as typeof jsx;
const GroupingCard = makeGroupingCard({
  h,
  t: (key: string) => key,
  useState: <T>(initial: T) => [initial, () => {}] as [T, (value: T) => void],
} as never);

function flatten(node: unknown): Node[] {
  if (node === null || node === undefined || typeof node === 'string') return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  const element = node as Node;
  return [element, ...flatten(element.props?.children)];
}

const baseProps = {
  busy: false,
  enabled: true,
  available: true,
  centerIntervalSec: 3600,
  uiTheme: 'system',
  confineToScreen: false,
  fixedCenterEnabled: false,
  fixedCenter: { x: 0.5, y: 0.5 },
  onEnabledChange: () => {},
  onCenterIntervalChange: () => {},
  onFixedCenterEnabledChange: () => {},
  onFixedCenterChange: () => {},
};

describe('GroupingCard —— 独立聚集模式卡', () => {
  test('聚集卡显示设置项和全部桌面操作按钮', () => {
    const previous = (globalThis as { dshPetGrouping?: unknown }).dshPetGrouping;
    (globalThis as { dshPetGrouping?: unknown }).dshPetGrouping = {
      refresh: async () => ({ ok: false }),
      pick: async () => ({ ok: false, reason: 'cancelled' }),
      showCenter: async () => ({ ok: true }),
    };
    try {
      const tree = GroupingCard(baseProps as never);
      const all = flatten(tree);
      const checkboxes = all.filter((node) => node.tag === 'input' && node.props.type === 'checkbox');
      const number = all.find((node) => node.tag === 'input' && node.props.type === 'number');
      const labels = all.filter((node) => node.tag === 'button').map((node) => node.props.children);
      assert.equal(checkboxes.length, 2);
      assert.ok(number);
      assert.deepEqual(labels, ['groupingShowCenter', 'groupingRefresh', 'groupingPick', 'groupingGatherNow']);
    } finally {
      (globalThis as { dshPetGrouping?: unknown }).dshPetGrouping = previous;
    }
  });

  test('固定聚焦点开启后禁用周期与刷新，但保留手动选点', () => {
    const previous = (globalThis as { dshPetGrouping?: unknown }).dshPetGrouping;
    (globalThis as { dshPetGrouping?: unknown }).dshPetGrouping = {
      refresh: async () => ({ ok: false }),
      pick: async () => ({ ok: false, reason: 'cancelled' }),
    };
    try {
      const tree = GroupingCard({ ...baseProps, fixedCenterEnabled: true } as never);
      const number = flatten(tree).find((node) => node.tag === 'input' && node.props.type === 'number');
      const refresh = flatten(tree).find((node) => node.tag === 'button' && node.props.children === 'groupingRefresh');
      const pick = flatten(tree).find((node) => node.tag === 'button' && node.props.children === 'groupingPick');
      assert.equal(number?.props.disabled, true);
      assert.equal(refresh?.props.disabled, true);
      assert.equal(pick?.props.disabled, false);
    } finally {
      (globalThis as { dshPetGrouping?: unknown }).dshPetGrouping = previous;
    }
  });

  test('桌面可见宠物不足两只时开关禁用', () => {
    const tree = GroupingCard({ ...baseProps, available: false } as never);
    const checkbox = flatten(tree).find((node) => node.tag === 'input' && node.props.type === 'checkbox');
    assert.equal(checkbox?.props.disabled, true);
  });

  test('刷新周期以分钟显示，回传整秒并限制最低 30 分钟', () => {
    const seen: number[] = [];
    const tree = GroupingCard({
      ...baseProps,
      onCenterIntervalChange: (value: number) => seen.push(value),
    } as never);
    const number = flatten(tree).find((node) => node.tag === 'input' && node.props.type === 'number');
    assert.ok(number);
    assert.equal(number.props.defaultValue, '60');
    assert.equal(number.props.min, '30');
    (number.props.onBlur as (event: { target: { value: string } }) => void)({ target: { value: '20' } });
    (number.props.onBlur as (event: { target: { value: string } }) => void)({ target: { value: '40' } });
    assert.deepEqual(seen, [1_800, 2_400]);
  });

  test('刷新按钮通过受限桥提交当前周期', async () => {
    const calls: unknown[][] = [];
    const previous = (globalThis as { dshPetGrouping?: unknown }).dshPetGrouping;
    (globalThis as { dshPetGrouping?: unknown }).dshPetGrouping = {
      refresh: async (interval: number, theme: string, confineToScreen: boolean) => {
        calls.push([interval, theme, confineToScreen]);
        return { ok: true, point: { x: 10, y: 20 } };
      },
      pick: async () => ({ ok: false, reason: 'cancelled' }),
    };
    try {
      const tree = GroupingCard(baseProps as never);
      const refresh = flatten(tree).find((node) => node.tag === 'button' && node.props.children === 'groupingRefresh');
      assert.ok(refresh);
      (refresh.props.onClick as () => void)();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(calls, [[3600, 'system', false]]);
    } finally {
      (globalThis as { dshPetGrouping?: unknown }).dshPetGrouping = previous;
    }
  });

  test('手动选点把归一化坐标回传给固定聚焦点状态，临时刷新不覆写固定坐标', async () => {
    const seen: Array<{ x: number; y: number }> = [];
    const previous = (globalThis as { dshPetGrouping?: unknown }).dshPetGrouping;
    (globalThis as { dshPetGrouping?: unknown }).dshPetGrouping = {
      refresh: async () => ({ ok: true, point: { x: 300, y: 200 }, normalized: { x: 0.1, y: 0.2 } }),
      pick: async () => ({ ok: true, point: { x: 700, y: 500 }, normalized: { x: 0.25, y: 0.75 } }),
    };
    try {
      const refreshTree = GroupingCard({
        ...baseProps,
        fixedCenterEnabled: false,
        onFixedCenterChange: (point: { x: number; y: number }) => seen.push(point),
      } as never);
      const refresh = flatten(refreshTree).find(
        (node) => node.tag === 'button' && node.props.children === 'groupingRefresh',
      );
      assert.ok(refresh);
      (refresh.props.onClick as () => void)();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(seen.length, 0, '临时刷新不能覆写固定聚焦点坐标');

      const tree = GroupingCard({
        ...baseProps,
        fixedCenterEnabled: true,
        onFixedCenterChange: (point: { x: number; y: number }) => seen.push(point),
      } as never);
      const pick = flatten(tree).find((node) => node.tag === 'button' && node.props.children === 'groupingPick');
      assert.ok(pick);
      (pick.props.onClick as () => void)();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(seen, [{ x: 0.25, y: 0.75 }]);
    } finally {
      (globalThis as { dshPetGrouping?: unknown }).dshPetGrouping = previous;
    }
  });
});
