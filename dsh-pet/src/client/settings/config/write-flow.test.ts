/**
 * 设置写路径中确认弹窗派发的契约测试。
 *
 * 锁定屏幕与聚集模式的互斥动作只在用户确认后执行；取消由外壳直接关闭弹窗，
 * 不应触碰两个开关的状态。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createWriteFlow, type WriteFlowDeps } from './write-flow.ts';
import type { DialogState } from '../dialog.ts';
import type { SaveFields } from './http.ts';

function deps(pending: DialogState): WriteFlowDeps & { confirmations: string[] } {
  const confirmations: string[] = [];
  return {
    confirmations,
    fields: () => ({}) as SaveFields,
    packWrites: () => [],
    busy: () => false,
    setBusy: () => {},
    setMsg: () => {},
    setDialog: () => {},
    dialog: () => pending,
    applyConfig: () => {},
    userFile: () => '',
    t: (key) => key,
    onRemove: () => {},
    onConfineDisablesGrouping: () => confirmations.push('confine'),
    onGroupingDisablesConfine: () => confirmations.push('grouping'),
  };
}

describe('createWriteFlow —— 确认派发', () => {
  test('确认开启锁屏时派发“关闭聚集并开启锁屏”动作', () => {
    const flowDeps = deps({ kind: 'confineDisablesGrouping' });
    createWriteFlow(flowDeps).confirmDialog();
    assert.deepEqual(flowDeps.confirmations, ['confine']);
  });

  test('确认开启聚集时派发“关闭锁屏并开启聚集”动作', () => {
    const flowDeps = deps({ kind: 'groupingDisablesConfine' });
    createWriteFlow(flowDeps).confirmDialog();
    assert.deepEqual(flowDeps.confirmations, ['grouping']);
  });
});
