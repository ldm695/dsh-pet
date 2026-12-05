import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const bridgeScript = fileURLToPath(
  new URL('../../bridge-plugins/antigravity-pet-work-status-bridge/hooks/bridge.cjs', import.meta.url),
);
const pluginRoot = fileURLToPath(new URL('../../bridge-plugins/antigravity-pet-work-status-bridge/', import.meta.url));

function invokeHook(payload, env) {
  const result = spawnSync(process.execPath, [bridgeScript], {
    cwd: pluginRoot,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: {
      ...process.env,
      ANTIGRAVITY_PET_DISABLE_HEARTBEAT: '1',
      ...env,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '{}', 'hook stdout must always be empty {} to avoid altering permissions or Stop flow');
}

describe('antigravity-pet-work-status-bridge hooks/bridge.cjs', () => {
  test('完整生命周期映射：PreInvocation -> PostToolUse -> PostInvocation -> Stop(fullyIdle/success/error/USER_CANCELED)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-agy-bridge-'));
    try {
      const bridgeFile = join(dir, 'antigravity-work-status-bridge.json');
      const env = {
        DSH_HOME: dir,
        ANTIGRAVITY_PET_BRIDGE_PATH: bridgeFile,
        PLUGIN_DATA: join(dir, 'plugin-data'),
      };
      const conv = { conversationId: 'conv-123' };

      invokeHook({ ...conv, hookEventName: 'PreInvocation', invocationNum: 1 }, env);
      let data = JSON.parse(readFileSync(bridgeFile, 'utf8'));
      assert.equal(data.version, 2);
      assert.equal(data.source, 'antigravity');
      assert.equal(data.state, 'thinking');
      assert.equal(data.agents.length, 1);
      assert.equal(data.agents[0].state, 'thinking');

      invokeHook({ ...conv, hookEventName: 'PreToolUse', toolCall: { name: 'run_command' } }, env);
      data = JSON.parse(readFileSync(bridgeFile, 'utf8'));
      assert.equal(data.state, 'working');

      invokeHook({ ...conv, hookEventName: 'PreToolUse', toolCall: { name: 'ask_question' } }, env);
      data = JSON.parse(readFileSync(bridgeFile, 'utf8'));
      assert.equal(data.state, 'waiting');

      invokeHook({ ...conv, hookEventName: 'PostToolUse', toolCall: { name: 'run_command' } }, env);
      data = JSON.parse(readFileSync(bridgeFile, 'utf8'));
      assert.equal(data.state, 'working');

      invokeHook({ ...conv, hookEventName: 'PostInvocation', invocationNum: 1 }, env);
      data = JSON.parse(readFileSync(bridgeFile, 'utf8'));
      assert.equal(data.state, 'result');

      // 子代理或后台任务尚未完成时，Stop(fullyIdle: false) 必须保持 working 而非提前庆祝。
      invokeHook({ ...conv, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', fullyIdle: false }, env);
      data = JSON.parse(readFileSync(bridgeFile, 'utf8'));
      assert.equal(data.state, 'working');

      invokeHook({ ...conv, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', fullyIdle: true }, env);
      data = JSON.parse(readFileSync(bridgeFile, 'utf8'));
      assert.equal(data.state, 'success');

      invokeHook({ ...conv, hookEventName: 'Stop', terminationReason: 'ERROR', error: 'boom', fullyIdle: false }, env);
      data = JSON.parse(readFileSync(bridgeFile, 'utf8'));
      assert.equal(data.state, 'error');

      invokeHook({ ...conv, hookEventName: 'Stop', terminationReason: 'USER_CANCELED', fullyIdle: false }, env);
      data = JSON.parse(readFileSync(bridgeFile, 'utf8'));
      assert.equal(data.state, null);
      assert.deepEqual(data.agents, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('多对话并行时进行中状态优先于已完成终态，不提前切到完成', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-agy-multi-'));
    try {
      const bridgeFile = join(dir, 'antigravity-work-status-bridge.json');
      const env = {
        DSH_HOME: dir,
        ANTIGRAVITY_PET_BRIDGE_PATH: bridgeFile,
        PLUGIN_DATA: join(dir, 'plugin-data'),
      };

      invokeHook({ conversationId: 'conv-a', hookEventName: 'PostToolUse', toolCall: { name: 'run_command' } }, env);
      invokeHook({ conversationId: 'conv-b', hookEventName: 'PreInvocation', invocationNum: 1 }, env);
      invokeHook(
        { conversationId: 'conv-b', hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
        env,
      );

      const data = JSON.parse(readFileSync(bridgeFile, 'utf8'));
      assert.equal(data.agents.length, 2);
      assert.equal(data.state, 'working', 'another active conversation must override a completed sibling');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('hooks.json 与 plugin.json 符合 Antigravity 原生插件规范', () => {
    const pluginJson = JSON.parse(readFileSync(join(pluginRoot, 'plugin.json'), 'utf8'));
    const hooksJson = JSON.parse(readFileSync(join(pluginRoot, 'hooks.json'), 'utf8'));
    assert.equal(pluginJson.name, 'dsh-pet-work-status-bridge');
    assert.equal(pluginJson.logo, 'assets/logo.png');
    const hookSpec = hooksJson['dsh-pet-work-status-bridge'];
    assert.ok(Array.isArray(hookSpec.SessionStart));
    assert.ok(Array.isArray(hookSpec.PreInvocation));
    assert.equal(
      'PreToolUse' in hookSpec,
      false,
      'PreToolUse requires a permission decision and must not be registered',
    );
    assert.ok(Array.isArray(hookSpec.PostToolUse));
    assert.ok(Array.isArray(hookSpec.PostInvocation));
    assert.ok(Array.isArray(hookSpec.Stop));
  });
});
