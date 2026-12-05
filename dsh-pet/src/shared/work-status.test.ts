/**
 * 工作状态叶子解析：`sessionId` 是新增的可选字段，老宿主不写、外部槽写 null。
 *
 * 只测解析边界——聚合与优先级归 host/work-status.test.ts。
 * 跑法：node --experimental-strip-types --test src/shared/work-status.test.ts
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  decideWorkStatusAnimationAction,
  formatWorkStatusText,
  isTerminalWorkStatus,
  isWorkingOverlapProtectedState,
  toWorkStatus,
  WORK_ANIM_MIN_DWELL_MS,
  workStatusSlotIncludes,
  workStatusTopLevelKey,
} from './work-status.ts';

describe('toWorkStatus —— sessionId 解析', () => {
  test('带 sessionId → 原样保留，供点气泡跳会话', () => {
    const snap = toWorkStatus({ state: 'working', task: '改文件', sessionId: 'session-abc' });
    assert.equal(snap?.sessionId, 'session-abc');
  });

  test('缺字段 / null（老宿主或外部槽）→ null，气泡因此不可点', () => {
    assert.equal(toWorkStatus({ state: 'working', task: null })?.sessionId, null);
    assert.equal(toWorkStatus({ state: 'working', task: null, sessionId: null })?.sessionId, null);
  });

  test('空串 / 哨兵 unknown / 非字符串 → null（不让气泡跳到不存在的地方）', () => {
    for (const sessionId of ['', 'unknown', 42, {}, true]) {
      assert.equal(toWorkStatus({ state: 'working', task: null, sessionId })?.sessionId, null);
    }
  });

  test('空闲快照也带 sessionId: null', () => {
    assert.deepEqual(toWorkStatus({ state: null, task: null }), { state: null, task: null, sessionId: null });
  });

  test('解析多来源 agents[] 与 sourceName，并过滤非法项', () => {
    const snap = toWorkStatus({
      state: 'working',
      task: null,
      sourceName: 'Codex',
      agents: [
        { key: 'codex:client', state: 'working', sourceName: 'Codex', task: null, revision: 2, startedAt: 100 },
        { key: '', state: 'working', revision: 1, startedAt: 100 },
        { key: 'bad', state: 'unknown', revision: 1, startedAt: 100 },
        {
          key: 'dsh:s1',
          state: 'thinking',
          sourceName: 'DeepSeek Harness',
          sessionId: 's1',
          revision: 1,
          startedAt: 50,
        },
      ],
    });
    assert.equal(snap?.sourceName, 'Codex');
    assert.deepEqual(snap?.agents, [
      { key: 'codex:client', state: 'working', sourceName: 'Codex', task: null, revision: 2, startedAt: 100 },
      {
        key: 'dsh:s1',
        state: 'thinking',
        sourceName: 'DeepSeek Harness',
        task: null,
        sessionId: 's1',
        revision: 1,
        startedAt: 50,
      },
    ]);
  });
});

describe('decideWorkStatusAnimationAction —— 同槽免重切与最小驻留防抖', () => {
  const workPool: (string | string[])[] = [['think1', 'think2'], 'work1', 'result1', 'wait1', 'success1', 'error1'];

  test('同档位或共享同片段的非终态切换保持连续播放不重切', () => {
    assert.equal(workStatusSlotIncludes(['think1', 'think2'], 'think2'), true);
    assert.deepEqual(
      decideWorkStatusAnimationAction({
        nextState: 'thinking',
        slot: workPool[0],
        workPool,
        currentAnim: 'think2',
        lastSwitchAt: 1_000,
        now: 1_100,
      }),
      { kind: 'keep' },
    );
  });

  test('非紧急进行中档位在 1.5s 最小驻留期内切到另一工作动画时推迟切换', () => {
    assert.equal(WORK_ANIM_MIN_DWELL_MS, 1500);
    assert.deepEqual(
      decideWorkStatusAnimationAction({
        nextState: 'working',
        slot: workPool[1],
        workPool,
        currentAnim: 'think1',
        lastSwitchAt: 10_000,
        now: 10_600,
      }),
      { kind: 'defer', waitMs: 900 },
    );
    assert.deepEqual(
      decideWorkStatusAnimationAction({
        nextState: 'working',
        slot: workPool[1],
        workPool,
        currentAnim: 'think1',
        lastSwitchAt: 10_000,
        now: 11_500,
      }),
      { kind: 'immediate' },
    );
  });

  test('终态与 waiting 状态或从待机切入时立即切换', () => {
    for (const nextState of ['waiting', 'success', 'error'] as const) {
      assert.deepEqual(
        decideWorkStatusAnimationAction({
          nextState,
          slot: workPool[nextState === 'waiting' ? 3 : nextState === 'success' ? 4 : 5],
          workPool,
          currentAnim: 'work1',
          lastSwitchAt: 10_000,
          now: 10_200,
        }),
        { kind: 'immediate' },
      );
    }
    assert.deepEqual(
      decideWorkStatusAnimationAction({
        nextState: 'working',
        slot: workPool[1],
        workPool,
        currentAnim: 'idle1',
        lastSwitchAt: 10_000,
        now: 10_200,
      }),
      { kind: 'immediate' },
    );
    assert.equal(isTerminalWorkStatus('success'), true);
    assert.equal(isTerminalWorkStatus('waiting'), false);
    assert.equal(isWorkingOverlapProtectedState('working'), true);
    assert.equal(isWorkingOverlapProtectedState('waiting'), true);
    assert.equal(isWorkingOverlapProtectedState('success'), false);
    assert.equal(isWorkingOverlapProtectedState(null), false);
  });
});

describe('workStatusTopLevelKey —— 网页端顶层去重键', () => {
  test('仅 agents[] 变动而顶层 state/task/sessionId 不变时键保持一致', () => {
    const idleOnly = toWorkStatus({ state: null, task: null, agents: [] });
    const withAgy = toWorkStatus({
      state: null,
      task: null,
      agents: [{ key: 'antigravity:client', state: 'working', sourceName: 'Antigravity', revision: 1, startedAt: 100 }],
    });
    assert.equal(workStatusTopLevelKey(idleOnly), workStatusTopLevelKey(withAgy));
    assert.equal(workStatusTopLevelKey(null), workStatusTopLevelKey(withAgy));

    const dshWorkingA = toWorkStatus({
      state: 'working',
      task: '改代码',
      sessionId: 's1',
      agents: [{ key: 'dsh:client', state: 'working', sessionId: 's1', revision: 1, startedAt: 100 }],
    });
    const dshWorkingB = toWorkStatus({
      state: 'working',
      task: '改代码',
      sessionId: 's1',
      agents: [
        { key: 'dsh:client', state: 'working', sessionId: 's1', revision: 1, startedAt: 100 },
        { key: 'antigravity:client', state: 'thinking', revision: 2, startedAt: 200 },
      ],
    });
    const dshTaskChanged = toWorkStatus({
      state: 'working',
      task: '跑单测',
      sessionId: 's1',
    });
    assert.equal(workStatusTopLevelKey(dshWorkingA), workStatusTopLevelKey(dshWorkingB));
    assert.notEqual(workStatusTopLevelKey(dshWorkingA), workStatusTopLevelKey(dshTaskChanged));
  });
});

describe('formatWorkStatusText —— {{agent}} 模板替换与任务详情优先级', () => {
  test('success 档位替换 {{agent}} 为 sourceName，缺省回落 Agent；非占位符带来源时补来源完成提示', () => {
    assert.equal(
      formatWorkStatusText('success', '{{agent}} 完成任务啦，可以摸鱼啦~', {
        sourceName: 'DeepSeek Harness',
        task: '改代码',
      }),
      'DeepSeek Harness 完成任务啦，可以摸鱼啦~',
    );
    assert.equal(
      formatWorkStatusText('success', '{{agent}} 完成任务啦，可以摸鱼啦~', { task: null }),
      'Agent 完成任务啦，可以摸鱼啦~',
    );
    assert.equal(
      formatWorkStatusText('success', '搞定啦', { sourceName: 'Antigravity', task: null }),
      'Antigravity 的任务完成啦，真棒！',
    );
    assert.equal(formatWorkStatusText('success', '搞定啦', { task: '改代码' }), '搞定啦');
  });

  test('非 success 档位优先任务详情，缺省时也替换配置文案中的 {{agent}}', () => {
    assert.equal(
      formatWorkStatusText('working', '{{agent}} 干活中', { sourceName: 'DeepSeek Harness', task: '修改 index.ts' }),
      '修改 index.ts',
    );
    assert.equal(
      formatWorkStatusText('thinking', '{{agent}} 思考中', { sourceName: 'Antigravity', task: null }),
      'Antigravity 思考中',
    );
  });
});
