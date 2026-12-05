import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { MoveTargets, pointBodyOverlapsProtected } from '../shared/move-targets.ts';

describe('睡眠宠物移动边界', () => {
  test('手动拖动睡眠宠物形成重叠后，清醒宠物在当前动作结束后进入让位队列', () => {
    const targets = new MoveTargets();
    targets.update('sleeper', { x: 100, y: 100, size: 100, groupEligible: true });
    targets.update('mobile', { x: 400, y: 100, size: 100, groupEligible: true });
    targets.update('fixed', { x: 400, y: 100, size: 100, fixed: true, groupEligible: false });
    targets.setSleeping('sleeper', true);

    targets.place('sleeper', { x: 400, y: 100, size: 100, groupEligible: true });
    const snapshot = targets.snapshot();
    const sleeper = snapshot.find((entry) => entry.petId === 'sleeper');
    const mobile = snapshot.find((entry) => entry.petId === 'mobile');
    const fixed = snapshot.find((entry) => entry.petId === 'fixed');

    assert.equal(sleeper?.needsMove, false);
    assert.equal(sleeper?.needsMoveImmediately, false);
    assert.equal(mobile?.yielding, true);
    assert.equal(mobile?.needsMove, true);
    assert.equal(mobile?.needsMoveImmediately, false, '不应抢占清醒宠物正在执行的动作');
    assert.equal(fixed?.needsMove, false, '固定宠物仍不参与 Fork 让位');
  });

  test('睡眠宠物重复上报相同落点时仍刷新障碍让位', () => {
    const targets = new MoveTargets();
    targets.update('sleeper', { x: 400, y: 100, size: 100, groupEligible: true });
    targets.update('mobile', { x: 400, y: 100, size: 100, groupEligible: true });
    targets.setSleeping('sleeper', true);

    // 人为清掉让位标记，模拟快照在清醒宠物动画结束前被覆盖/消费。
    const active = targets as unknown as { targets: Map<string, { yielding: boolean }> };
    const mobile = active.targets.get('mobile');
    assert.ok(mobile);
    mobile.yielding = false;

    targets.update('sleeper', { x: 400, y: 100, size: 100, groupEligible: true }, true);
    assert.equal(targets.snapshot().find((entry) => entry.petId === 'mobile')?.needsMove, true);
  });
});

describe('工作宠物防打扰移动边界', () => {
  test('宠物进入工作状态后，与其重叠的空闲宠物会进入立即挪开队列', () => {
    const targets = new MoveTargets();
    targets.update('worker', { x: 400, y: 100, size: 100, groupEligible: true });
    targets.update('mobile', { x: 410, y: 100, size: 100, groupEligible: true });
    targets.update('fixed', { x: 400, y: 100, size: 100, fixed: true, groupEligible: false });

    assert.equal(targets.setWorking('worker', true), true);
    const snapshot = targets.snapshot();
    const worker = snapshot.find((entry) => entry.petId === 'worker');
    const mobile = snapshot.find((entry) => entry.petId === 'mobile');
    const fixed = snapshot.find((entry) => entry.petId === 'fixed');

    assert.equal(worker?.working, true);
    assert.equal(worker?.needsMove, false);
    assert.equal(worker?.needsMoveImmediately, false);
    assert.equal(mobile?.yielding, true);
    assert.equal(mobile?.needsMove, true);
    assert.equal(mobile?.needsMoveImmediately, true, '工作宠旁的重叠空闲宠物应立即挪开');
    assert.equal(fixed?.needsMove, false);
  });

  test('空闲宠物移动到正在工作的宠物身上后，由空闲宠物立即挪开而不挤压工作宠物', () => {
    const targets = new MoveTargets();
    targets.update('worker', { x: 400, y: 100, size: 100, groupEligible: true });
    targets.update('mobile', { x: 100, y: 100, size: 100, groupEligible: true });
    targets.setWorking('worker', true);

    assert.equal(pointBodyOverlapsProtected({ x: 405, y: 100, size: 100 }, targets.snapshot(), 'mobile'), true);
    assert.equal(pointBodyOverlapsProtected({ x: 700, y: 100, size: 100 }, targets.snapshot(), 'mobile'), false);

    targets.begin('mobile', 'm1', { x: 405, y: 100, size: 100 }, false, false);
    targets.end('mobile', 'm1', { x: 405, y: 100, size: 100 });

    const snapshot = targets.snapshot();
    const worker = snapshot.find((entry) => entry.petId === 'worker');
    const mobile = snapshot.find((entry) => entry.petId === 'mobile');
    assert.equal(worker?.needsMove, false);
    assert.equal(mobile?.needsMove, true);
    assert.equal(mobile?.needsMoveImmediately, true);

    // 退出工作态后恢复普通协调：清除立即逃离标记，若不再重叠也取消让位。
    targets.place('mobile', { x: 700, y: 100, size: 100, groupEligible: true });
    targets.setWorking('worker', false);
    const cleared = targets.snapshot().find((entry) => entry.petId === 'mobile');
    assert.equal(cleared?.needsMove, false);
    assert.equal(cleared?.needsMoveImmediately, false);
  });

  test('手动拖放工作宠物压到空闲宠物身上时，只让空闲宠物常规让位且不抢占当前动作', () => {
    const targets = new MoveTargets();
    targets.update('worker', { x: 100, y: 100, size: 100, groupEligible: true });
    targets.update('mobile', { x: 400, y: 100, size: 100, groupEligible: true });
    targets.setWorking('worker', true);

    targets.place('worker', { x: 400, y: 100, size: 100, groupEligible: true });
    const snapshot = targets.snapshot();
    const worker = snapshot.find((entry) => entry.petId === 'worker');
    const mobile = snapshot.find((entry) => entry.petId === 'mobile');

    assert.equal(worker?.needsMove, false);
    assert.equal(mobile?.needsMove, true);
    assert.equal(mobile?.needsMoveImmediately, false);
  });
});
