/**
 * 设置页保存成功反馈的行为测试：保存后的草稿变化应撤下成功提示，不能清除较新的反馈。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Dispatch, SetStateAction } from 'react';
import type * as ReactNS from 'react';

import type { Feedback } from './actions.ts';
import { useSaveFeedbackInvalidation } from './use-save-feedback-invalidation.ts';

/** 模拟 Hook 渲染与提交阶段，只保留被测 Hook 使用的 ref/effect 行为。 */
function harness() {
  const ref = { current: null as unknown };
  let initialized = false;
  let state: Feedback = { kind: '', text: '' };
  const runtime = {
    useRef: <T>(initial: T): ReactNS.MutableRefObject<T> => {
      if (!initialized) {
        ref.current = initial;
        initialized = true;
      }
      return ref as ReactNS.MutableRefObject<T>;
    },
    useEffect: (effect: ReactNS.EffectCallback): void => {
      const cleanup = effect();
      cleanup?.();
    },
  };
  const setState: Dispatch<SetStateAction<Feedback>> = (next) => {
    state = typeof next === 'function' ? next(state) : next;
  };
  const useRender = (
    message: Feedback,
    fingerprint: string | null,
    setMessage: Dispatch<SetStateAction<Feedback>> = setState,
  ): void => useSaveFeedbackInvalidation(runtime, message, fingerprint, setMessage);
  return { useRender, state: () => state, setState };
}

describe('useSaveFeedbackInvalidation', () => {
  test('草稿指纹变化时清除对应的保存成功提示', () => {
    const h = harness();
    const saved: Feedback = { kind: 'ok', text: '已保存并立即生效', source: 'config-save' };

    h.setState(saved);
    h.useRender(saved, 'saved-draft');
    assert.equal(h.state(), saved);

    h.useRender(saved, 'edited-draft');

    assert.deepEqual(h.state(), { kind: '', text: '' });
  });

  test('草稿变化时保留期间产生的新反馈', () => {
    const h = harness();
    const saved: Feedback = { kind: 'ok', text: '已保存并立即生效', source: 'config-save' };
    const later: Feedback = { kind: 'err', text: '新操作失败' };

    h.setState(saved);
    h.useRender(saved, 'saved-draft');
    let queued: SetStateAction<Feedback> | undefined;
    const queueUpdate: Dispatch<SetStateAction<Feedback>> = (next) => {
      queued = next;
    };
    h.useRender(saved, 'edited-draft', queueUpdate);
    h.setState(later);
    assert.ok(queued);
    h.setState(typeof queued === 'function' ? queued(h.state()) : queued);

    assert.equal(h.state(), later);
  });

  test('普通状态反馈不受草稿指纹变化影响', () => {
    const h = harness();
    const error: Feedback = { kind: 'err', text: '保存失败' };

    h.setState(error);
    h.useRender(error, null);
    h.useRender(error, null);

    assert.equal(h.state(), error);
  });
});
