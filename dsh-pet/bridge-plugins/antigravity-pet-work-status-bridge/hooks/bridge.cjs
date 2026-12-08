'use strict';

const {
  TERMINAL_KEEP_MS,
  MAX_ACTIVE_MS,
  ACTIVE_STATES,
  TERMINAL_STATES,
  ALL_STATES,
  ERROR_REASONS,
  digest,
  normalizeAgentMap,
  expireAgents,
  refreshEnvelope,
  sessionKeyFor,
  applyHookEvent,
} = require('./status-state.cjs');
const { spawn } = require('node:child_process');
const { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { readCurrent, atomicWrite, sleepSync, lockIsStale, withBridgeLock } = require('./bridge-storage.cjs');

const HEARTBEAT_MS = 1000;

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

    eventState = applyHookEvent(agents, input, eventName, sessionKey, now);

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
