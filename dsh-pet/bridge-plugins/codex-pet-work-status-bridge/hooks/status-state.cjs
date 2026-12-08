/** Harness-specific work-status projection and in-memory state updates. */
'use strict';

const { createHash } = require('node:crypto');
const TERMINAL_KEEP_MS = 10_000;
const MAX_ACTIVE_MS = 10 * 60 * 1000;
const ACTIVE_STATES = new Set(['thinking', 'working', 'result', 'waiting']);
const TERMINAL_STATES = new Set(['success', 'error']);
const ALL_STATES = new Set([...ACTIVE_STATES, ...TERMINAL_STATES]);
function digest(...parts) {
  return createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 24);
}

function normalizeAgentMap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const entries = Object.entries(value).filter(([, agent]) => agent && typeof agent === 'object');
  return Object.fromEntries(entries);
}

function refreshEnvelope(previous, agents, now, eventAt = Number(previous?.eventAt) || now) {
  const entries = Object.values(agents).filter((agent) => ALL_STATES.has(agent.state));
  entries.sort((a, b) => Number(a.eventAt) - Number(b.eventAt));
  const latest = entries.at(-1);
  return {
    version: 2,
    revision: Number.isSafeInteger(previous?.revision) ? previous.revision + 1 : 1,
    state: latest?.state ?? null,
    updatedAt: now,
    eventAt: latest ? Number(latest.eventAt) : eventAt,
    source: 'codex',
    interruptedSessions:
      previous?.interruptedSessions && typeof previous.interruptedSessions === 'object'
        ? previous.interruptedSessions
        : {},
    agents: entries.map((agent) => ({
      key: agent.key,
      state: agent.state,
      revision: agent.revision,
      startedAt: agent.startedAt,
      eventAt: agent.eventAt,
    })),
  };
}

function normalizeInterruptedSessions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, at]) => Number.isFinite(Number(at))));
}

function expireAgents(agents, now) {
  for (const [key, agent] of Object.entries(agents)) {
    const eventAt = Number(agent.eventAt);
    const maxAge = TERMINAL_STATES.has(agent.state) ? TERMINAL_KEEP_MS : MAX_ACTIVE_MS;
    if (!ALL_STATES.has(agent.state) || !Number.isFinite(eventAt) || now - eventAt >= maxAge) delete agents[key];
  }
}

function sessionKeyFor(input) {
  return digest('session', typeof input?.session_id === 'string' ? input.session_id : 'unknown-session');
}

function turnKeyFor(input) {
  return digest('turn', typeof input?.turn_id === 'string' ? input.turn_id : 'current-turn');
}

function rootKey(sessionKey) {
  // Codex may report a different turn_id on tool hooks within one visible turn.
  // A root session can only have one active turn, so key it by session to avoid
  // leaving old turn records alive and assigning more pets as hooks arrive.
  return digest(sessionKey, 'root');
}

function subagentKey(sessionKey, agentId) {
  return digest(sessionKey, 'subagent', agentId);
}

function clearSession(agents, sessionKey) {
  for (const [key, agent] of Object.entries(agents)) {
    if (agent.sessionKey === sessionKey) delete agents[key];
  }
}

function clearRootAgents(agents, sessionKey) {
  for (const [key, agent] of Object.entries(agents)) {
    if (agent.sessionKey === sessionKey && agent.role === 'root') delete agents[key];
  }
}

function clearOtherRootAgents(agents, sessionKey, keepKey) {
  for (const [key, agent] of Object.entries(agents)) {
    if (key !== keepKey && agent.sessionKey === sessionKey && agent.role === 'root') delete agents[key];
  }
}

function putAgent(agents, key, sessionKey, turnKey, role, state, now) {
  if (!ALL_STATES.has(state)) return;
  const previous = agents[key];
  agents[key] = {
    key,
    sessionKey,
    turnKey,
    role,
    state,
    revision: Number.isSafeInteger(previous?.revision) ? previous.revision + 1 : 1,
    startedAt: Number(previous?.startedAt) || now,
    eventAt: now,
  };
}

function stateForRootEvent(eventName) {
  switch (eventName) {
    case 'UserPromptSubmit':
      return 'thinking';
    case 'PreToolUse':
      return 'working';
    case 'PostToolUse':
      return 'result';
    case 'PermissionRequest':
      return 'waiting';
    case 'Stop':
      return 'success';
    default:
      return undefined;
  }
}

module.exports = {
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
};
