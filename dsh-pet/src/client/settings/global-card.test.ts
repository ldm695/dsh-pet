/**
 * 全局开关卡（src/client/settings/global-card.ts）的契约测试。
 *
 * 两条契约：
 *   1. 通用开关的勾选态来自 `values`，切换回传的是配置字段名；
 *   2. 忙时全部禁用，一次切换只回调一次。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { jsx } from 'react/jsx-runtime';

import { makeGlobalCard, type GlobalFlags } from './global-card.ts';

interface Node {
  tag: string;
  props: Record<string, unknown>;
}

const h = ((tag: unknown, props: Record<string, unknown>) => ({ tag, props })) as unknown as typeof jsx;
const GlobalCard = makeGlobalCard({ h, t: (key: string) => key } as never);

function flatten(node: unknown): Node[] {
  if (node === null || node === undefined || typeof node === 'string') return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  const element = node as Node;
  return [element, ...flatten(element.props?.children)];
}

const allOff: GlobalFlags = {
  notificationsEnabled: false,
  notifyWhenFocused: false,
  clickSoundEnabled: false,
  confineToScreen: false,
  trayEnabled: false,
  desktopHardwareAcceleration: false,
};

/** 通用开关的框，顺序即展示顺序。 */
const boxes = (tree: unknown): Node[] =>
  flatten(tree).filter((node) => node.tag === 'input' && node.props.type === 'checkbox');

const baseProps = {
  busy: false,
  values: { ...allOff },
  onChange: () => {},
  displayPriority: 'always-on-top',
  onDisplayPriorityChange: () => {},
  desktopWindowMode: 'per-display',
  onDesktopWindowModeChange: () => {},
};

describe('GlobalCard —— 通用开关卡', () => {
  test('三个通用开关都在，勾选态来自 values', () => {
    const tree = GlobalCard({
      ...baseProps,
      values: { ...allOff, notificationsEnabled: true, trayEnabled: true, desktopHardwareAcceleration: true },
    } as never);
    const found = boxes(tree);
    assert.equal(found.length, 3);
    assert.deepEqual(
      found.map((box) => box.props.checked),
      [true, false, false],
    );
  });

  test('每个开关回传自己的配置字段名', () => {
    const seen: Array<[string, boolean]> = [];
    const tree = GlobalCard({
      ...baseProps,
      values: allOff,
      onChange: (key: string, value: boolean) => seen.push([key, value]),
    } as never);
    for (const box of boxes(tree)) {
      (box.props.onChange as (e: { target: { checked: boolean } }) => void)({ target: { checked: true } });
    }
    assert.deepEqual(
      seen.map(([key]) => key),
      ['notificationsEnabled', 'notifyWhenFocused', 'clickSoundEnabled'],
    );
    assert.ok(
      seen.every(([, value]) => value === true),
      '回传的必须是布尔值，不是事件对象',
    );
  });

  test('忙时全部禁用', () => {
    const tree = GlobalCard({ ...baseProps, busy: true } as never);
    for (const box of boxes(tree)) assert.equal(box.props.disabled, true);
  });
});
