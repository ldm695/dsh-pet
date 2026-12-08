/**
 * 设置写路径中确认弹窗派发的契约测试。
 *
 * 锁定屏幕与聚集模式的组合动作只在用户确认后执行；取消由外壳直接关闭弹窗，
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
    onModeCombination: (target, immediate) => confirmations.push(`${target}:${immediate}`),
  };
}

describe('createWriteFlow —— 确认派发', () => {
  test('确认组合开启时派发启用动作', () => {
    const flowDeps = deps({ kind: 'modeCombination', target: 'confineToScreen' });
    createWriteFlow(flowDeps).confirmDialog();
    assert.deepEqual(flowDeps.confirmations, ['confineToScreen:false']);
  });

  test('立即聚集选项在确认时携带立即执行标记', () => {
    const flowDeps = deps({ kind: 'modeCombination', target: 'groupingEnabled' });
    createWriteFlow(flowDeps).confirmDialog(true);
    assert.deepEqual(flowDeps.confirmations, ['groupingEnabled:true']);
  });
});
