'use strict';

const { spawn } = require('node:child_process');
const { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { homedir } = require('node:os');
const { dirname, join, resolve } = require('node:path');

const HEARTBEAT_MS = 1000;
const TERMINAL_KEEP_MS = 10_000;
const MAX_ACTIVE_MS = 10 * 60 * 1000;
const ACTIVE_STATES = new Set(['thinking', 'working', 'result', 'waiting']);
const TERMINAL_STATES = new Set(['success', 'error']);
const ALL_STATES = new Set([...ACTIVE_STATES, ...TERMINAL_STATES]);
const WAITING_TOOLS = new Set(['ask_question', 'ask_user_question', 'request_user_input']);
const ERROR_REASONS = new Set([
  'ERROR',
  'MAX_INVOCATIONS',
  'MAX_FORCED_INVOCATIONS',
  'MAX_TOKEN_BUDGET_EXCEEDED',
]);

function dshHome() {
  const configured = process.env.DSH_HOME?.trim();
  if (configured) return resolve(configured);
  return join(homedir(), '.dsh');
}

function bridgePath() {
  const override = process.env.ANTIGRAVITY_PET_BRIDGE_PATH?.trim();
  return override ? resolve(override) : join(dshHome(), 'dsh-pet', 'antigravity-work-status-bridge.json');
}

function pluginDataPath() {
  const data = process.env.PLUGIN_DATA?.trim();
  if (data) return resolve(data);
  return join(dshHome(), 'dsh-pet', 'dsh-pet-work-status-bridge-antigravity');
}

function log(message, error) {
  try {
    const root = pluginDataPath();
    mkdirSync(root, { recursive: true });
    const filePath = join(root, 'bridge.log');
    let previous = '';
    try {
      previous = readFileSync(filePath, 'utf8');
    } catch {
      // First log entry.
    }
    const details = error ? ` ${error.code || error.name || 'Error'}` : '';
    const line = `${new Date().toISOString()} ${message}${details}\n`;
    writeFileSync(filePath, (previous + line).slice(-32_000), 'utf8');
  } catch {
    // Diagnostics must never affect Antigravity hook behavior.
  }
}

function digest(...parts) {
  return createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 24);
}

function readCurrent(filePath) {
  try {
    const value = JSON.parse(readFileSync(filePath, 'utf8'));
    if (!value || typeof value !== 'object') return undefined;
    return value;
  } catch {
    return undefined;
  }
}

function atomicWrite(filePath, value) {
  mkdirSync(dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(value), { encoding: 'utf8', mode: 0o600 });
    renameSync(temporary, filePath);
  } finally {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // Best-effort cleanup.
    }
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function lockIsStale(lockDir, staleAfterMs = 5000) {
  const ownerPath = join(lockDir, 'pid');
  try {
    const pid = Number(readFileSync(ownerPath, 'utf8'));
    if (Number.isInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0);
        return false;
      } catch (error) {
        if (error?.code === 'EPERM') return false;
        if (error?.code !== 'ESRCH') return false;
      }
    }
    return Date.now() - statSync(lockDir).mtimeMs > staleAfterMs;
  } catch {
    return false;
  }
}

function withBridgeLock(filePath, action) {
  const lockDir = `${filePath}.update.lock`;
  const deadline = Date.now() + 4000;
  mkdirSync(dirname(filePath), { recursive: true });
  while (true) {
    try {
      mkdirSync(lockDir);
      writeFileSync(join(lockDir, 'pid'), String(process.pid), 'utf8');
      break;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      if (lockIsStale(lockDir)) {
        try {
          rmSync(lockDir, { recursive: true, force: true });
        } catch {
          // Another writer may have replaced it; retry acquisition.
        }
      } else if (Date.now() >= deadline) {
        throw new Error('Timed out waiting for the bridge update lock');
      } else {
        sleepSync(20);
      }
    }
  }
  try {
    return action();
  } finally {
    try {
      rmSync(lockDir, { recursive: true, force: true });
    } catch {
      // Best-effort lock release.
    }
  }
}

function normalizeAgentMap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const entries = Object.entries(value).filter(([, agent]) => agent && typeof agent === 'object');
  return Object.fromEntries(entries);
}

function expireAgents(agents, now) {
  for (const [key, agent] of Object.entries(agents)) {
    const eventAt = Number(agent.eventAt);
    const maxAge = TERMINAL_STATES.has(agent.state) ? TERMINAL_KEEP_MS : MAX_ACTIVE_MS;
    if (!ALL_STATES.has(agent.state) || !Number.isFinite(eventAt) || now - eventAt >= maxAge) delete agents[key];
  }
}

function pickHeadlineAgent(entries) {
  let best = null;
  for (const agent of entries) {
    if (!best) {
      best = agent;
      continue;
    }
    const agentActive = ACTIVE_STATES.has(agent.state);
    const bestActive = ACTIVE_STATES.has(best.state);
    if (agentActive !== bestActive) {
      if (agentActive) best = agent;
      continue;
    }
    if (Number(agent.eventAt) >= Number(best.eventAt)) best = agent;
  }
  return best;
}

function refreshEnvelope(previous, agents, now, eventAt = Number(previous?.eventAt) || now) {
  const entries = Object.values(agents).filter((agent) => ALL_STATES.has(agent.state));
  entries.sort((a, b) => Number(a.eventAt) - Number(b.eventAt));
  const headline = pickHeadlineAgent(entries);
  return {
    version: 2,
    revision: Number.isSafeInteger(previous?.revision) ? previous.revision + 1 : 1,
    state: headline?.state ?? null,
    updatedAt: now,
    eventAt: headline ? Number(headline.eventAt) : eventAt,
    source: 'antigravity',
    agents: entries.map((agent) => ({
      key: agent.key,
      state: agent.state,
      revision: agent.revision,
      startedAt: agent.startedAt,
      eventAt: agent.eventAt,
    })),
  };
}

function sessionKeyFor(input) {
  const id = typeof input?.conversationId === 'string' && input.conversationId.trim() ? input.conversationId.trim() : 'default';
  return digest('conversation', id);
}

function rootKey(sessionKey) {
  return digest(sessionKey, 'root');
}

function clearSession(agents, sessionKey) {
  for (const [key, agent] of Object.entries(agents)) {
    if (agent.sessionKey === sessionKey) delete agents[key];
  }
}

function putAgent(agents, key, sessionKey, state, now) {
  if (!ALL_STATES.has(state)) return;
  const previous = agents[key];
  agents[key] = {
    key,
    sessionKey,
    role: 'root',
    state,
    revision: Number.isSafeInteger(previous?.revision) ? previous.revision + 1 : 1,
    startedAt: Number(previous?.startedAt) || now,
    eventAt: now,
  };
}

function resolveStopOutcome(input) {
  const reason = typeof input?.terminationReason === 'string' ? input.terminationReason.trim().toUpperCase() : '';
  if (reason === 'USER_CANCELED') return null;
  if (ERROR_REASONS.has(reason)) return 'error';
  if (typeof input?.error === 'string' && input.error.trim().length > 0) return 'error';
  // 子代理或后台任务仍在运行时 fullyIdle 为 false：保持 working，不提前播报“完成”。
  if (input?.fullyIdle === false) return 'working';
  return 'success';
}

function processEvent(input) {
  const eventName = typeof input?.hookEventName === 'string' ? input.hookEventName : '';
  const sessionKey = sessionKeyFor(input);
  const filePath = bridgePath();
  const now = Date.now();
  let eventState = 'unchanged';

  withBridgeLock(filePath, () => {
    const previous = readCurrent(filePath);
    const agents = normalizeAgentMap(previous?.agentMap);
    expireAgents(agents, now);

    if (eventName === 'SessionStart') {
      clearSession(agents, sessionKey);
      eventState = 'idle';
    } else if (eventName === 'PreInvocation') {
      putAgent(agents, rootKey(sessionKey), sessionKey, 'thinking', now);
      eventState = 'thinking';
    } else if (eventName === 'PreToolUse') {
      const toolName = typeof input?.toolCall?.name === 'string' ? input.toolCall.name.trim().toLowerCase() : '';
      const nextState = WAITING_TOOLS.has(toolName) ? 'waiting' : 'working';
      putAgent(agents, rootKey(sessionKey), sessionKey, nextState, now);
      eventState = nextState;
    } else if (eventName === 'PostToolUse') {
      putAgent(agents, rootKey(sessionKey), sessionKey, 'working', now);
      eventState = 'working';
    } else if (eventName === 'PostInvocation') {
      putAgent(agents, rootKey(sessionKey), sessionKey, 'result', now);
      eventState = 'result';
    } else if (eventName === 'Stop') {
      const outcome = resolveStopOutcome(input);
      if (outcome === null) {
        clearSession(agents, sessionKey);
        eventState = 'idle';
      } else {
        putAgent(agents, rootKey(sessionKey), sessionKey, outcome, now);
        eventState = outcome;
      }
    }

    const value = refreshEnvelope(previous, agents, now, now);
    value.agentMap = agents;
    atomicWrite(filePath, value);
  });

  log(`event=${eventName || 'unknown'} state=${eventState} bridge=written`);
  const current = readCurrent(filePath);
  if (Object.keys(normalizeAgentMap(current?.agentMap)).length > 0) startHeartbeat();
}

function startHeartbeat() {
  if (process.env.ANTIGRAVITY_PET_DISABLE_HEARTBEAT === '1') return;
  const root = pluginDataPath();
  const lockDir = join(root, 'heartbeat.lock');
  mkdirSync(root, { recursive: true });
  if (existsSync(lockDir) && lockIsStale(lockDir)) rmSync(lockDir, { recursive: true, force: true });
  if (existsSync(lockDir)) return;

  const child = spawn(process.execPath, [__filename, '--heartbeat', lockDir], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, ANTIGRAVITY_PET_HEARTBEAT: '1' },
  });
  child.once('error', (error) => log('heartbeat=start-failed', error));
  child.unref();
}

function runHeartbeat(lockDir) {
  let ownsLock = false;
  try {
    mkdirSync(lockDir);
    ownsLock = true;
    writeFileSync(join(lockDir, 'pid'), String(process.pid), 'utf8');
  } catch (error) {
    log('heartbeat=lock-unavailable', error);
    return;
  }

  const filePath = bridgePath();
  const startedAt = Date.now();
  const timer = setInterval(() => {
    try {
      let agentsRemain = false;
      withBridgeLock(filePath, () => {
        const current = readCurrent(filePath);
        if (!current) return;
        const now = Date.now();
        const agents = normalizeAgentMap(current.agentMap);
        const previousCount = Object.keys(agents).length;
        expireAgents(agents, now);
        agentsRemain = Object.keys(agents).length > 0;
        const next = refreshEnvelope(current, agents, now);
        next.revision = (Number(current.revision) || 0) + (Object.keys(agents).length === previousCount ? 0 : 1);
        next.agentMap = agents;
        atomicWrite(filePath, next);
      });
      if (!agentsRemain || Date.now() - startedAt > MAX_ACTIVE_MS + TERMINAL_KEEP_MS) clearInterval(timer);
    } catch (error) {
      log('heartbeat=write-failed', error);
    }
  }, HEARTBEAT_MS);

  const cleanup = () => {
    clearInterval(timer);
    if (ownsLock) rmSync(lockDir, { recursive: true, force: true });
  };
  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);
  process.once('exit', cleanup);
  log('heartbeat=started');
}

if (process.argv[2] === '--heartbeat') {
  runHeartbeat(process.argv[3]);
} else {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    input += chunk;
  });
  process.stdin.on('end', () => {
    let parsed;
    try {
      parsed = JSON.parse(input);
      processEvent(parsed);
    } catch (error) {
      const eventName = parsed?.hookEventName || 'unknown';
      log(`event=${eventName} bridge=failed`, error);
    }
    // 始终返回空对象，绝不覆盖工具权限审批或阻断 Stop 流程。
    process.stdout.write('{}');
  });
}
