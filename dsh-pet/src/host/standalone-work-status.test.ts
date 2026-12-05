import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PollStateStore } from './state.ts';
import { WorkStatusStore } from './work-status.ts';
import {
  createStandaloneWorkStatusWatcher,
  resolveStandaloneBridgePaths,
  STANDALONE_BRIDGE_FRESH_MS,
  STANDALONE_NOTIFICATION_TTL_MS,
  STANDALONE_WORK_STATUS_DEBOUNCE_MS,
} from './standalone-work-status.ts';
import type { WorkStatusSnapshotWire } from '../shared/work-status.ts';

function writeJson(filePath: string, value: unknown): void {
  writeFileSync(filePath, JSON.stringify(value), 'utf8');
}

describe('standalone-work-status 桥接聚合器', () => {
  test('合并 DSH / Codex / Claude Code 3 份桥接与 api 外部槽，且单客户端并行子 Agent 折叠为 1 槽', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-standalone-ws-'));
    try {
      const now = 100_000;
      const paths = {
        dsh: join(dir, 'dsh.json'),
        codex: join(dir, 'codex.json'),
        claude: join(dir, 'claude.json'),
      };
      writeJson(paths.dsh, {
        version: 2,
        updatedAt: now - 100,
        eventAt: now - 50,
        agents: [{ key: 'root', state: 'working', revision: 2, startedAt: now - 500, eventAt: now - 50 }],
      });
      writeJson(paths.codex, {
        version: 2,
        updatedAt: now - 100,
        eventAt: now - 10,
        agents: [
          { key: 'root', state: 'thinking', revision: 1, startedAt: now - 400, eventAt: now - 80 },
          { key: 'sub1', state: 'success', revision: 3, startedAt: now - 300, eventAt: now - 10 },
          { key: 'sub2', state: 'working', revision: 2, startedAt: now - 250, eventAt: now - 40 },
        ],
      });
      writeJson(paths.claude, {
        version: 2,
        updatedAt: now - 100,
        eventAt: now - 20,
        agents: [{ key: 'root', state: 'waiting', revision: 5, startedAt: now - 200, eventAt: now - 20 }],
      });

      const state = new PollStateStore();
      const workStatus = new WorkStatusStore();
      workStatus.setState('api', 'result', 1);
      workStatus.setTask('api', '外部脚本任务');

      const watcher = createStandaloneWorkStatusWatcher({
        state,
        workStatus,
        externalSessionId: 'api',
        bridgePaths: paths,
        now: () => now,
      });

      watcher.refresh();
      const snap = state.read().sections.workStatus.data as WorkStatusSnapshotWire;
      assert.deepEqual(
        snap.agents.map((a) => [a.key, a.state, a.sourceName]),
        [
          ['dsh:client', 'working', 'DeepSeek Harness'],
          ['codex:client', 'working', 'Codex'],
          ['claude:client', 'waiting', 'Claude Code'],
          ['api:client', 'result', '外部应用'],
        ],
      );
      assert.equal(snap.agents.find((a) => a.key === 'api:client')?.task, '外部脚本任务');
      assert.equal(snap.state, 'result');
      assert.equal(snap.sourceName, '外部应用');
      assert.equal(snap.task, '外部脚本任务');

      // 清理外部槽后，剩余 3 个客户端仍在；且状态切回最新 eventAt（claude）
      workStatus.clear('api');
      watcher.refresh();
      const afterClear = state.read().sections.workStatus.data as WorkStatusSnapshotWire;
      assert.deepEqual(
        afterClear.agents.map((a) => a.key),
        ['dsh:client', 'codex:client', 'claude:client'],
      );
      assert.equal(afterClear.state, 'waiting');
      assert.equal(afterClear.sourceName, 'Claude Code');
      assert.equal(afterClear.task, null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('超过 3500ms 新鲜度窗口自动过期回空闲并唤醒长轮询', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-standalone-ws-'));
    try {
      let now = 200_000;
      const paths = {
        dsh: join(dir, 'dsh.json'),
        codex: join(dir, 'codex.json'),
        claude: join(dir, 'claude.json'),
      };
      writeJson(paths.codex, {
        version: 2,
        updatedAt: now,
        eventAt: now,
        agents: [{ key: 'root', state: 'thinking', revision: 1, startedAt: now, eventAt: now }],
      });

      const state = new PollStateStore();
      const workStatus = new WorkStatusStore();
      const watcher = createStandaloneWorkStatusWatcher({
        state,
        workStatus,
        externalSessionId: 'api',
        bridgePaths: paths,
        now: () => now,
      });

      watcher.refresh();
      const counterActive = state.read().counter;
      assert.equal((state.read().sections.workStatus.data as WorkStatusSnapshotWire).agents.length, 1);

      let woke = false;
      const cancel = state.wait({
        since: counterActive,
        timeoutMs: 5000,
        onWake: () => {
          woke = true;
        },
      });

      now += STANDALONE_BRIDGE_FRESH_MS + 1;
      watcher.refresh();
      cancel();

      assert.equal(woke, true, '桥接过期写回空闲时应立即唤醒长轮询等待者');
      const expired = state.read().sections.workStatus.data as WorkStatusSnapshotWire;
      assert.equal(expired.state, null);
      assert.deepEqual(expired.agents, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('忽略非 version: 2 桥接文件且同原因只告警一次', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-standalone-ws-'));
    try {
      const now = 300_000;
      const paths = {
        dsh: join(dir, 'dsh.json'),
        codex: join(dir, 'codex.json'),
        claude: join(dir, 'claude.json'),
      };
      writeJson(paths.codex, { version: 1, updatedAt: now, state: 'working' });
      const warnings: string[] = [];

      const state = new PollStateStore();
      const watcher = createStandaloneWorkStatusWatcher({
        state,
        workStatus: new WorkStatusStore(),
        externalSessionId: 'api',
        bridgePaths: paths,
        log: { warn: (msg) => warnings.push(msg) },
        now: () => now,
      });

      watcher.refresh();
      watcher.refresh();
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], /codex/);
      assert.equal(state.read().sections.workStatus.counter, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('DSH 桥接通知在 15s 内写入 sections.notify，按 createdAt:revision 去重并校验图标白名单', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-standalone-ws-'));
    try {
      const now = 400_000;
      const paths = {
        dsh: join(dir, 'dsh.json'),
        codex: join(dir, 'codex.json'),
        claude: join(dir, 'claude.json'),
      };
      writeJson(paths.dsh, {
        version: 2,
        updatedAt: now,
        eventAt: now,
        agents: [],
        notification: {
          revision: 1,
          createdAt: now - 1000,
          title: '对话完成',
          body: '搞定啦',
          icon: 'notify-approval',
          sourceForeground: false,
        },
      });

      const state = new PollStateStore();
      const watcher = createStandaloneWorkStatusWatcher({
        state,
        workStatus: new WorkStatusStore(),
        externalSessionId: 'api',
        bridgePaths: paths,
        now: () => now,
      });

      watcher.refresh();
      const firstCounter = state.read().sections.notify.counter;
      assert.ok(firstCounter > 0);
      assert.deepEqual(state.read().sections.notify.data, {
        type: 'standalone',
        source: 'dsh',
        sourceForeground: false,
        title: '对话完成',
        body: '搞定啦',
        icon: 'notify-approval',
      });

      // 相同 revision 不重复写入
      watcher.refresh();
      assert.equal(state.read().sections.notify.counter, firstCounter);

      // 超过 15s 的旧通知忽略
      writeJson(paths.dsh, {
        version: 2,
        updatedAt: now,
        eventAt: now,
        agents: [],
        notification: {
          revision: 2,
          createdAt: now - STANDALONE_NOTIFICATION_TTL_MS - 1,
          title: '过期通知',
          body: '不应发出',
          icon: 'bad-icon',
        },
      });
      watcher.refresh();
      assert.equal(state.read().sections.notify.counter, firstCounter);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('resolveStandaloneBridgePaths 支持默认目录与环境变量覆盖', () => {
    const defaults = resolveStandaloneBridgePaths('/u/dsh-pet', {});
    assert.equal(defaults.dsh, join('/u/dsh-pet', 'work-status-bridge.json'));
    assert.equal(defaults.codex, join('/u/dsh-pet', 'codex-work-status-bridge.json'));
    assert.equal(defaults.claude, join('/u/dsh-pet', 'claude-code-work-status-bridge.json'));
    assert.equal(defaults.antigravity, join('/u/dsh-pet', 'antigravity-work-status-bridge.json'));

    const overridden = resolveStandaloneBridgePaths('/u/dsh-pet', {
      DSH_PET_WORK_STATUS_BRIDGE_DIR: '/custom/dir',
      CODEX_PET_BRIDGE_PATH: '/explicit/codex.json',
      ANTIGRAVITY_PET_BRIDGE_PATH: '/explicit/agy.json',
    });
    assert.equal(overridden.dsh.endsWith(join('custom', 'dir', 'work-status-bridge.json')), true);
    assert.equal(overridden.codex.endsWith(join('explicit', 'codex.json')), true);
    assert.equal(overridden.claude.endsWith(join('custom', 'dir', 'claude-code-work-status-bridge.json')), true);
    assert.equal(overridden.antigravity?.endsWith(join('explicit', 'agy.json')), true);
  });

  test('合并第 4 来源 Antigravity 桥接文件', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-standalone-ws-'));
    try {
      const now = 500_000;
      const paths = {
        dsh: join(dir, 'dsh.json'),
        codex: join(dir, 'codex.json'),
        claude: join(dir, 'claude.json'),
        antigravity: join(dir, 'antigravity.json'),
      };
      writeJson(paths.antigravity, {
        version: 2,
        updatedAt: now - 50,
        eventAt: now - 50,
        source: 'antigravity',
        agents: [{ key: 'root', state: 'working', revision: 3, startedAt: now - 500, eventAt: now - 50 }],
      });
      const state = new PollStateStore();
      const watcher = createStandaloneWorkStatusWatcher({
        state,
        workStatus: new WorkStatusStore(),
        externalSessionId: 'api',
        bridgePaths: paths,
        now: () => now,
      });
      watcher.refresh();
      const snap = state.read().sections.workStatus.data as WorkStatusSnapshotWire;
      assert.equal(snap.state, 'working');
      assert.equal(snap.sourceName, 'Antigravity');
      assert.deepEqual(
        snap.agents.map((a) => [a.key, a.state, a.sourceName]),
        [['antigravity:client', 'working', 'Antigravity']],
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('同档位重复 revision 不递增快照版本，800ms 内瞬时切档被滤除而持续切换稳定确认', () => {
    assert.equal(STANDALONE_WORK_STATUS_DEBOUNCE_MS, 800);
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-standalone-ws-debounce-'));
    try {
      let now = 600_000;
      const paths = {
        dsh: join(dir, 'dsh.json'),
        codex: join(dir, 'codex.json'),
        claude: join(dir, 'claude.json'),
      };
      writeJson(paths.codex, {
        version: 2,
        updatedAt: now,
        eventAt: now,
        agents: [{ key: 'root', state: 'working', revision: 1, startedAt: 599_000, eventAt: now }],
      });
      const state = new PollStateStore();
      const watcher = createStandaloneWorkStatusWatcher({
        state,
        workStatus: new WorkStatusStore(),
        externalSessionId: 'api',
        bridgePaths: paths,
        now: () => now,
      });

      watcher.refresh();
      const initialLeaf = state.read().sections.workStatus;
      assert.equal((initialLeaf.data as WorkStatusSnapshotWire).state, 'working');

      // 同档位工具连续调用只递增桥接 revision，不应递增桌面/网页端工作快照 counter 或 agent.revision
      now += 200;
      writeJson(paths.codex, {
        version: 2,
        updatedAt: now,
        eventAt: now,
        agents: [{ key: 'root', state: 'working', revision: 2, startedAt: 599_000, eventAt: now }],
      });
      watcher.refresh();
      assert.equal(state.read().sections.workStatus.counter, initialLeaf.counter);

      // +300ms 瞬时闪切到 result，不足 800ms 又回到 working：毛刺应被完全过滤
      now += 100;
      writeJson(paths.codex, {
        version: 2,
        updatedAt: now,
        eventAt: now,
        agents: [{ key: 'root', state: 'result', revision: 3, startedAt: 599_000, eventAt: now }],
      });
      watcher.refresh();
      assert.equal(state.read().sections.workStatus.counter, initialLeaf.counter);

      now += 300;
      writeJson(paths.codex, {
        version: 2,
        updatedAt: now,
        eventAt: now,
        agents: [{ key: 'root', state: 'working', revision: 4, startedAt: 599_000, eventAt: now }],
      });
      watcher.refresh();
      assert.equal(state.read().sections.workStatus.counter, initialLeaf.counter);

      // 切换到 thinking 并稳定超过 800ms 后才发布新状态
      const pendingAt = now + 100;
      now = pendingAt;
      writeJson(paths.codex, {
        version: 2,
        updatedAt: now,
        eventAt: now,
        agents: [{ key: 'root', state: 'thinking', revision: 5, startedAt: 599_000, eventAt: now }],
      });
      watcher.refresh();
      assert.equal((state.read().sections.workStatus.data as WorkStatusSnapshotWire).state, 'working');

      now = pendingAt + STANDALONE_WORK_STATUS_DEBOUNCE_MS;
      writeJson(paths.codex, {
        version: 2,
        updatedAt: now,
        eventAt: now,
        agents: [{ key: 'root', state: 'thinking', revision: 5, startedAt: 599_000, eventAt: pendingAt }],
      });
      watcher.refresh();
      assert.equal((state.read().sections.workStatus.data as WorkStatusSnapshotWire).state, 'thinking');

      // 终态 success 或 waiting 应跳过防抖立即发布
      now += 50;
      writeJson(paths.codex, {
        version: 2,
        updatedAt: now,
        eventAt: now,
        agents: [{ key: 'root', state: 'waiting', revision: 6, startedAt: 599_000, eventAt: now }],
      });
      watcher.refresh();
      assert.equal((state.read().sections.workStatus.data as WorkStatusSnapshotWire).state, 'waiting');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('DSH 插件模式合并本地 DSH 会话（保留 task/sessionId）与 Antigravity 外部桥接，且跳过 DSH 桥接文件与重复通知', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-plugin-ws-'));
    try {
      let now = 700_000;
      const paths = {
        dsh: join(dir, 'dsh.json'),
        codex: join(dir, 'codex.json'),
        claude: join(dir, 'claude.json'),
        antigravity: join(dir, 'antigravity.json'),
      };
      // 写一份带通知且含活动的 DSH 桥接文件：插件模式必须完全忽略它，避免重复通知与覆盖本地 sessionId/task
      writeJson(paths.dsh, {
        version: 2,
        updatedAt: now,
        eventAt: now,
        agents: [{ key: 'bridge-root', state: 'error', revision: 9, startedAt: now - 100, eventAt: now }],
        notification: {
          revision: 1,
          createdAt: now - 100,
          title: '不应重复推送',
          body: '插件模式原生监听已发通知',
          icon: 'notify-done',
        },
      });
      writeJson(paths.antigravity, {
        version: 2,
        updatedAt: now - 50,
        eventAt: now - 50,
        agents: [{ key: 'root', state: 'working', revision: 2, startedAt: now - 500, eventAt: now - 50 }],
      });

      const state = new PollStateStore();
      const workStatus = new WorkStatusStore();
      const watcher = createStandaloneWorkStatusWatcher({
        state,
        workStatus,
        externalSessionId: 'api',
        bridgePaths: paths,
        includeDshBridge: false,
        includeLocalDshSessions: true,
        now: () => now,
      });

      // 1) 仅 Antigravity 活跃时：桌面 agents[] 立即联动，而供本 Profile 网页桌宠消费的顶层状态保持空闲且不读取 DSH 桥接与通知
      watcher.refresh();
      const agyOnly = state.read().sections.workStatus.data as WorkStatusSnapshotWire;
      assert.equal(agyOnly.state, null);
      assert.equal(agyOnly.sourceName, null);
      assert.equal(agyOnly.task, null);
      assert.equal(agyOnly.sessionId, undefined);
      assert.deepEqual(
        agyOnly.agents.map((a) => [a.key, a.state, a.sourceName]),
        [['antigravity:client', 'working', 'Antigravity']],
      );
      assert.equal(state.read().sections.notify.counter, 0);

      // 2) 本地 DSH 会话与 api 外部槽同时活跃时：三者并行进入 agents[]，DSH 晚于 api 触发且顶层只反映本 Profile 状态
      now += 100;
      workStatus.setState('api', 'waiting', 1);
      workStatus.setTask('api', '下载动画资源');
      watcher.refresh();

      now += 50;
      workStatus.setState('sess-42', 'working', 2);
      workStatus.setTask('sess-42', '修改 index.ts');
      watcher.refresh();
      const merged = state.read().sections.workStatus.data as WorkStatusSnapshotWire;
      assert.deepEqual(
        merged.agents.map((a) => [a.key, a.state, a.task, a.sessionId ?? null]),
        [
          ['antigravity:client', 'working', null, null],
          ['api:client', 'waiting', '下载动画资源', null],
          ['dsh:client', 'working', '修改 index.ts', 'sess-42'],
        ],
      );
      assert.equal(merged.state, 'working');
      assert.equal(merged.sessionId, 'sess-42');
      assert.equal(merged.task, '修改 index.ts');

      // 3) 同档位仅更新本地 DSH task：立即递增 revision 并更新文案
      now += 100;
      const dshRevBefore = merged.agents.find((a) => a.key === 'dsh:client')!.revision;
      workStatus.setTask('sess-42', '运行单元测试');
      watcher.refresh();
      const updated = state.read().sections.workStatus.data as WorkStatusSnapshotWire;
      const dshAfter = updated.agents.find((a) => a.key === 'dsh:client')!;
      assert.equal(dshAfter.task, '运行单元测试');
      assert.equal(dshAfter.sessionId, 'sess-42');
      assert.equal(dshAfter.revision, dshRevBefore + 1);
      assert.equal(updated.task, '运行单元测试');

      // 4) 本地 DSH 与 api 清空后：网页端顶层状态回到空闲，桌面 agents[] 继续保留活跃的 Antigravity
      now += 100;
      workStatus.clear('sess-42');
      workStatus.clear('api');
      writeJson(paths.antigravity, {
        version: 2,
        updatedAt: now,
        eventAt: now,
        agents: [{ key: 'root', state: 'working', revision: 3, startedAt: 699_500, eventAt: now }],
      });
      watcher.refresh();
      const fallback = state.read().sections.workStatus.data as WorkStatusSnapshotWire;
      assert.equal(fallback.state, null);
      assert.equal(fallback.sourceName, null);
      assert.equal(fallback.task, null);
      assert.equal(fallback.sessionId, undefined);
      assert.deepEqual(
        fallback.agents.map((a) => a.key),
        ['antigravity:client'],
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
