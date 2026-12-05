import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { planWindowReconcile } = require('../../runtime/electron-helper/main/window-reconcile.js') as {
  planWindowReconcile(
    desired: { id: string; size: number }[],
    current: Map<string, number>,
    options?: { reloadUnchanged?: boolean },
  ): { reload: { id: string }[]; replace: { id: string }[]; remove: string[] };
};

describe('宠物窗口增量协调', () => {
  test('区分刷新、替换、移除', () => {
    const plan = planWindowReconcile(
      [
        { id: 'same', size: 480 },
        { id: 'resized', size: 640 },
        { id: 'new', size: 320 },
      ],
      new Map([
        ['same', 480],
        ['resized', 320],
        ['removed', 200],
      ]),
    );
    assert.deepEqual(
      plan.reload.map((pet) => pet.id),
      ['same'],
    );
    assert.deepEqual(
      plan.replace.map((pet) => pet.id),
      ['resized', 'new'],
    );
    assert.deepEqual(plan.remove, ['resized', 'removed']);
  });

  test('显示开关可保留窗口且不刷新无关宠物', () => {
    const plan = planWindowReconcile(
      [
        { id: 'kept', size: 480 },
        { id: 'new', size: 320 },
      ],
      new Map([['kept', 480]]),
      { reloadUnchanged: false },
    );
    assert.deepEqual(plan.reload, []);
    assert.deepEqual(
      plan.replace.map((pet) => pet.id),
      ['new'],
    );
  });
});
