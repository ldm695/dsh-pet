import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pendingHandoffForLoss, runtimeGoneAction } from './runtime-gone.ts';

describe('运行实例消失后的拉起决策', () => {
  it('Web/Desktop 在两种原因下都拉起普通 Helper', () => {
    assert.equal(runtimeGoneAction('web', 'unavailable'), 'start');
    assert.equal(runtimeGoneAction('web', 'lost'), 'start');
    assert.equal(runtimeGoneAction('desktop', 'unavailable'), 'start');
    assert.equal(runtimeGoneAction('desktop', 'lost'), 'start');
  });

  it('Standalone 仅在连接断开后启用外置 fallback', () => {
    assert.equal(runtimeGoneAction('standalone', 'unavailable'), 'none');
    assert.equal(runtimeGoneAction('standalone', 'lost'), 'start-standalone');
  });
});

describe('运行实例丢失时的待发切换', () => {
  it('旧活动端不是自己时记录切换', () => {
    assert.deepEqual(pendingHandoffForLoss('web', 'lost', { surface: 'standalone', epoch: 1 }), {
      from: 'standalone',
      to: 'web',
    });
  });

  it('unavailable、同一端或没有旧活动端时不记录', () => {
    assert.equal(pendingHandoffForLoss('web', 'unavailable', { surface: 'standalone', epoch: 1 }), null);
    assert.equal(pendingHandoffForLoss('web', 'lost', { surface: 'web', epoch: 1 }), null);
    assert.equal(pendingHandoffForLoss('web', 'lost', null), null);
  });
});
