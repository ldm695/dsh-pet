const { spawn } = require('node:child_process');
const { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { join, resolve } = require('node:path');
const { readCurrent, atomicWrite, lockIsStale, withBridgeLock } = require('./bridge-storage.cjs');
const { createTranscriptWatcher } = require('./transcript-watcher.cjs');
const {
  ACTIVE_STATES,
  normalizeAgentMap,
  refreshEnvelope,
  expireAgents,
  sessionKeyFor,
  normalizeInterruptedSessions,
  rootKey,
  agentKey,
  stateForEvent,
  applyHookEvent,
} = require('./status-state.cjs');

const HEARTBEAT_MS = 1000;

function dshHome() {
  const configured = process.env.DSH_HOME?.trim();
  if (configured) return resolve(configured);
  return join(homedir(), '.dsh');
}

function bridgePath() {
  const override = process.env.CLAUDE_CODE_PET_BRIDGE_PATH?.trim();
  return override ? resolve(override) : join(dshHome(), 'dsh-pet', 'claude-code-work-status-bridge.json');
}

function pluginDataPath() {
  const data = process.env.CLAUDE_PLUGIN_DATA?.trim();
  if (data) return resolve(data);
  return join(dshHome(), 'dsh-pet', 'dsh-pet-work-status-bridge-claude-code');
}

function log(message, error) {
  try {
    const root = pluginDataPath();
    mkdirSync(root, { recursive: true });
    const path = join(root, 'bridge.log');
    let previous = '';
    try {
      previous = readFileSync(path, 'utf8');
    } catch {
      // First log entry.
    }
    const details = error ? ` ${error.code || error.name || 'Error'}` : '';
    const line = `${new Date().toISOString()} ${message}${details}\n`;
    writeFileSync(path, (previous + line).slice(-32_000), 'utf8');
  } catch {
    // Diagnostics must never affect Claude Code hook behavior.
  }
}

const transcriptWatcher = createTranscriptWatcher({ bridgePath, pluginDataPath, scriptPath: __filename, log });

function processEvent(input) {
  const eventName = input?.hook_event_name;
  const nextState = stateForEvent(input);
  if (nextState === undefined) return;

  const path = bridgePath();
  const now = Date.now();
  const sessionKey = sessionKeyFor(input);
  const rawAgentId = typeof input.agent_id === 'string' && input.agent_id ? input.agent_id : null;
  const isSubagentEvent = eventName === 'SubagentStart' || eventName === 'SubagentStop';
  const key = rawAgentId ? agentKey(sessionKey, rawAgentId) : rootKey(sessionKey);
  const role = rawAgentId || isSubagentEvent ? 'agent' : 'root';
  let eventState = nextState ?? 'idle';

  withBridgeLock(path, () => {
    const previous = readCurrent(path);
    const agents = normalizeAgentMap(previous?.agentMap);
    const interruptedSessions = normalizeInterruptedSessions(previous?.interruptedSessions, now);
    expireAgents(agents, now);

    applyHookEvent(agents, interruptedSessions, input, {
      eventName,
      sessionKey,
      rawAgentId,
      key,
      role,
      nextState,
      now,
    });

    const value = refreshEnvelope(previous, agents, now, now);
    value.agentMap = agents;
    value.interruptedSessions = interruptedSessions;
    atomicWrite(path, value);
  });

  log(`event=${eventName || 'unknown'} state=${eventState} bridge=written`);
  if (Object.keys(normalizeAgentMap(readCurrent(path)?.agentMap)).length > 0) startHeartbeat();
  if (nextState !== null && ACTIVE_STATES.has(nextState)) {
    transcriptWatcher.start(sessionKey, input.transcript_path);
  }
}

function startHeartbeat() {
  const root = pluginDataPath();
  const lockDir = join(root, 'heartbeat.lock');
  mkdirSync(root, { recursive: true });
  if (existsSync(lockDir) && lockIsStale(lockDir)) rmSync(lockDir, { recursive: true, force: true });
  if (existsSync(lockDir)) return;

  spawnHeartbeat(lockDir);
}

function spawnHeartbeat(lockDir) {
  const child = spawn(process.execPath, [__filename, '--heartbeat', lockDir], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, CLAUDE_CODE_PET_HEARTBEAT: '1' },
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

  const path = bridgePath();
  let shutdownRequested = false;
  const releaseLock = (restartIfActive) => {
    if (!ownsLock) return;
    withBridgeLock(path, () => {
      const current = readCurrent(path);
      const agents = normalizeAgentMap(current?.agentMap);
      expireAgents(agents, Date.now());
      const agentsRemain = Object.keys(agents).length > 0;

      rmSync(lockDir, { recursive: true, force: true });
      ownsLock = false;
      if (restartIfActive && agentsRemain) spawnHeartbeat(lockDir);
    });
  };

  const timer = setInterval(() => {
    if (shutdownRequested) {
      try {
        releaseLock(true);
        stopHeartbeat();
      } catch (error) {
        log('heartbeat=cleanup-failed', error);
      }
      return;
    }

    try {
      let shouldStopHeartbeat = false;
      withBridgeLock(path, () => {
        const current = readCurrent(path);
        if (!current) {
          rmSync(lockDir, { recursive: true, force: true });
          ownsLock = false;
          shouldStopHeartbeat = true;
          return;
        }
        const now = Date.now();
        const agents = normalizeAgentMap(current.agentMap);
        const previousCount = Object.keys(agents).length;
        expireAgents(agents, now);
        const agentsRemain = Object.keys(agents).length > 0;
        const next = refreshEnvelope(current, agents, now);
        next.revision = (Number(current.revision) || 0) + (Object.keys(agents).length === previousCount ? 0 : 1);
        next.agentMap = agents;
        atomicWrite(path, next);
        if (!agentsRemain) {
          // Release the heartbeat lock while holding the bridge lock. A new Hook
          // can then write state and start a replacement heartbeat without racing
          // this process's exit cleanup.
          rmSync(lockDir, { recursive: true, force: true });
          ownsLock = false;
          shouldStopHeartbeat = true;
        }
      });
      if (shouldStopHeartbeat) stopHeartbeat();
    } catch (error) {
      log('heartbeat=write-failed', error);
    }
  }, HEARTBEAT_MS);

  function stopHeartbeat() {
    clearInterval(timer);
    process.removeListener('SIGINT', cleanup);
    process.removeListener('SIGTERM', cleanup);
  }

  function cleanup() {
    try {
      releaseLock(true);
      stopHeartbeat();
    } catch (error) {
      // If bridge locking is temporarily unavailable, keep this heartbeat alive
      // and retry cleanup on the next heartbeat tick instead of leaving active state stale.
      shutdownRequested = true;
      log('heartbeat=cleanup-failed', error);
    }
  }
  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);
  process.once('exit', () => {
    clearInterval(timer);
    try {
      releaseLock(false);
    } catch (error) {
      log('heartbeat=cleanup-failed', error);
    }
  });
  log('heartbeat=started');
}

if (process.argv[2] === '--heartbeat') {
  runHeartbeat(process.argv[3]);
} else if (process.argv[2] === '--watch-transcript') {
  transcriptWatcher.run(process.argv[3], process.argv[4], process.argv[5]);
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
      const eventName = parsed?.hook_event_name || 'unknown';
      log(`event=${eventName} bridge=failed`, error);
    }
  });
}
