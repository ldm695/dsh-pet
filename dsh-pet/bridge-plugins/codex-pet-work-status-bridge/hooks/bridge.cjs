const { spawn, spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { readCurrent, atomicWrite, withBridgeLock } = require('./bridge-storage.cjs');
const { join, resolve } = require('node:path');

const {
  ACTIVE_STATES,
  TERMINAL_STATES,
  MAX_ACTIVE_MS,
  TERMINAL_KEEP_MS,
  digest,
  normalizeAgentMap,
  refreshEnvelope,
  normalizeInterruptedSessions,
  expireAgents,
  sessionKeyFor,
  turnKeyFor,
  rootKey,
  subagentKey,
  clearSession,
  clearRootAgents,
  clearOtherRootAgents,
  putAgent,
  stateForRootEvent,
} = require('./status-state.cjs');
const HEARTBEAT_MS = 1000;

function dshHome() {
  const configured = process.env.DSH_HOME?.trim();
  if (configured) return resolve(configured);
  return join(homedir(), '.dsh');
}

function bridgePath() {
  const override = process.env.CODEX_PET_BRIDGE_PATH?.trim();
  return override ? resolve(override) : join(dshHome(), 'dsh-pet', 'codex-work-status-bridge.json');
}

function pluginDataPath() {
  const data = process.env.PLUGIN_DATA?.trim();
  if (data) return resolve(data);
  return join(dshHome(), 'dsh-pet', 'dsh-pet-work-status-bridge-codex');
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
    const details = error ? ` ${error.code || error.name || 'Error'}: ${error.message || String(error)}` : '';
    const line = `${new Date().toISOString()} ${message}${details}\n`;
    writeFileSync(path, (previous + line).slice(-32_000), 'utf8');
  } catch {
    // Diagnostics must never affect Codex hook behavior.
  }
}











function processEvent(input) {
  const eventName = input?.hook_event_name;
  const sessionKey = sessionKeyFor(input);
  const turnKey = turnKeyFor(input);
  const path = bridgePath();
  const now = Date.now();
  let eventState = 'unchanged';

  withBridgeLock(path, () => {
    const previous = readCurrent(path);
    const agents = normalizeAgentMap(previous?.agentMap);
    const interruptedSessions = normalizeInterruptedSessions(previous?.interruptedSessions);
    expireAgents(agents, now);

    if (eventName === 'SessionStart') {
      if (input.source === 'compact' && interruptedSessions[sessionKey]) {
        eventState = 'ignored-after-interrupt';
      } else if (input.source === 'compact') {
        const key = rootKey(sessionKey);
        clearOtherRootAgents(agents, sessionKey, key);
        putAgent(agents, key, sessionKey, turnKey, 'root', 'thinking', now);
        eventState = 'thinking';
      } else {
        clearSession(agents, sessionKey);
        delete interruptedSessions[sessionKey];
        eventState = 'idle';
      }
    } else if (eventName === 'SessionEnd' || eventName === 'Interrupt') {
      clearSession(agents, sessionKey);
      if (eventName === 'Interrupt') interruptedSessions[sessionKey] = now;
      else delete interruptedSessions[sessionKey];
      eventState = 'idle';
    } else if (eventName === 'UserPromptSubmit') {
      // A new explicit prompt is the only event that resumes a session after an interrupt.
      delete interruptedSessions[sessionKey];
      clearRootAgents(agents, sessionKey);
      putAgent(agents, rootKey(sessionKey), sessionKey, turnKey, 'root', 'thinking', now);
      eventState = 'thinking';
    } else if (interruptedSessions[sessionKey]) {
      // Late hooks can carry a missing or different turn_id. Suppress the session until an
      // explicit new prompt arrives, so canceled work cannot recreate any animation state.
      eventState = 'ignored-after-interrupt';
    } else if (eventName === 'SubagentStart') {
      const agentId = typeof input.agent_id === 'string' ? input.agent_id : '';
      if (agentId) {
        const key = subagentKey(sessionKey, agentId);
        delete agents[key];
        putAgent(agents, key, sessionKey, turnKey, 'subagent', 'working', now);
        eventState = 'working';
      }
    } else if (eventName === 'SubagentStop') {
      const agentId = typeof input.agent_id === 'string' ? input.agent_id : '';
      const key = agentId ? subagentKey(sessionKey, agentId) : '';
      if (key && agents[key]) {
        putAgent(agents, key, sessionKey, turnKey, 'subagent', 'success', now);
        eventState = 'success';
      }
    } else {
      const state = stateForRootEvent(eventName);
      if (state !== undefined) {
        if (eventName === 'Stop') {
          // Stop ends the visible Codex turn. Clear any child entries that did not emit
          // SubagentStop, otherwise the host's active-agent-first aggregation can keep
          // the pet in a work animation after the root turn has already completed.
          const activeSubagents = Object.values(agents).filter(
            (agent) => agent.sessionKey === sessionKey && agent.role === 'subagent' && ACTIVE_STATES.has(agent.state),
          ).length;
          clearSession(agents, sessionKey);
          putAgent(agents, rootKey(sessionKey), sessionKey, turnKey, 'root', state, now);
          eventState = activeSubagents > 0 ? `success-cleared-${activeSubagents}-subagents` : 'success';
        } else {
          // Codex exposes agent_id on SubagentStart/Stop. Tool hooks do not consistently identify
          // the originating subagent, so do not let their events overwrite the root while children run.
          const hasActiveSubagent = Object.values(agents).some(
            (agent) => agent.sessionKey === sessionKey && agent.role === 'subagent' && ACTIVE_STATES.has(agent.state),
          );
          if (input.agent_id && eventName !== 'UserPromptSubmit') {
            const agentId = String(input.agent_id);
            putAgent(agents, subagentKey(sessionKey, agentId), sessionKey, turnKey, 'subagent', state, now);
            eventState = state;
          } else if (eventName === 'UserPromptSubmit' || !hasActiveSubagent) {
            const key = rootKey(sessionKey);
            clearOtherRootAgents(agents, sessionKey, key);
            putAgent(agents, key, sessionKey, turnKey, 'root', state, now);
            eventState = state;
          } else {
            eventState = 'root-event-deferred';
          }
        }
      }
    }

    const value = refreshEnvelope(previous, agents, now, now);
    value.agentMap = agents;
    value.interruptedSessions = interruptedSessions;
    atomicWrite(path, value);
  });

  log(`event=${eventName || 'unknown'} state=${eventState} bridge=written`);
  const current = readCurrent(path);
  if (Object.keys(normalizeAgentMap(current?.agentMap)).length > 0) startHeartbeat();
}

function startHeartbeat() {
  const root = pluginDataPath();
  const lockDir = join(root, 'heartbeat.lock');
  mkdirSync(root, { recursive: true });
  if (existsSync(lockDir) && lockIsStale(lockDir)) rmSync(lockDir, { recursive: true, force: true });
  if (existsSync(lockDir)) return;

  const child = spawn(process.execPath, [__filename, '--heartbeat', lockDir], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, CODEX_PET_HEARTBEAT: '1' },
  });
  child.once('error', (error) => log('heartbeat=start-failed', error));
  child.unref();
}

function clearBridge(path) {
  withBridgeLock(path, () => {
    const current = readCurrent(path);
    if (!current) return;
    const now = Date.now();
    const previous = { ...current, revision: Number(current.revision) || 0 };
    const cleared = refreshEnvelope(previous, {}, now, now);
    cleared.agentMap = {};
    atomicWrite(path, cleared);
  });
  log('heartbeat=expired bridge=cleared');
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
  const startedAt = Date.now();
  const timer = setInterval(() => {
    try {
      let agentsRemain = false;
      withBridgeLock(path, () => {
        const current = readCurrent(path);
        if (!current) return;
        const now = Date.now();
        const agents = normalizeAgentMap(current.agentMap);
        const interruptedSessions = normalizeInterruptedSessions(current.interruptedSessions);
        const previousCount = Object.keys(agents).length;
        expireAgents(agents, now);
        agentsRemain = Object.keys(agents).length > 0;
        const next = refreshEnvelope(current, agents, now);
        next.revision = (Number(current.revision) || 0) + (Object.keys(agents).length === previousCount ? 0 : 1);
        next.agentMap = agents;
        next.interruptedSessions = interruptedSessions;
        atomicWrite(path, next);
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
      const eventName = parsed?.hook_event_name || 'unknown';
      log(`event=${eventName} bridge=failed`, error);
    }

    if (parsed?.hook_event_name === 'Stop' || parsed?.hook_event_name === 'SubagentStop') {
      process.stdout.write('{"continue":true}');
    }
  });
}
