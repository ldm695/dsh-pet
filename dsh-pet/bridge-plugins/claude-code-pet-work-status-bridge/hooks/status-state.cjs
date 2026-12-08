/**
 * Claude Code Hook 状态到桥接快照的纯转换与会话 Agent 生命周期规则。
 *
 * @module claude-code-pet-work-status-bridge/status-state
 */
'use strict';

const { createHash } = require('node:crypto');

const TERMINAL_KEEP_MS = 10_000;
const INTERRUPT_TOMBSTONE_TTL_MS = 24 * 60 * 60 * 1000;
// Claude Code does not emit a lifecycle event for every user interruption. idle_prompt is
// the preferred cleanup path; this timeout is a final guard for sessions where it is absent.
const MAX_ACTIVE_MS = 10 * 60 * 1000;
const ACTIVE_STATES = new Set(['thinking', 'working', 'result', 'waiting']);
const TERMINAL_STATES = new Set(['success', 'error']);
const ALL_STATES = new Set([...ACTIVE_STATES, ...TERMINAL_STATES]);

function digest(...parts) {
  return createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 24);
}

function normalizeAgentMap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, agent]) => agent && typeof agent === 'object'));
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
    source: 'claude',
    interruptedSessions: normalizeInterruptedSessions(previous?.interruptedSessions, now),
    agents: entries.map((agent) => ({
      key: agent.key,
      state: agent.state,
      revision: agent.revision,
      startedAt: agent.startedAt,
      eventAt: agent.eventAt,
    })),
  };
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

function normalizeInterruptedSessions(value, now = Date.now()) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, at]) => Number.isFinite(Number(at)) && now - Number(at) < INTERRUPT_TOMBSTONE_TTL_MS,
    ),
  );
}

function rootKey(sessionKey) {
  return digest(sessionKey, 'root');
}

function agentKey(sessionKey, id) {
  return digest(sessionKey, 'agent', id);
}

function clearSession(agents, sessionKey) {
  for (const [key, agent] of Object.entries(agents)) {
    if (agent.sessionKey === sessionKey) delete agents[key];
  }
}

function putAgent(agents, key, sessionKey, role, state, now, resetStartedAt = false) {
  if (!ALL_STATES.has(state)) return;
  const previous = agents[key];
  // Repeated hooks with the same state do not represent a new lifecycle transition.
  // Keep the original timestamp/revision so a repeated Stop cannot replay completion.
  if (
    !resetStartedAt &&
    previous?.sessionKey === sessionKey &&
    previous?.role === role &&
    previous?.state === state
  ) {
    return;
  }
  agents[key] = {
    key,
    sessionKey,
    role,
    state,
    revision: Number.isSafeInteger(previous?.revision) ? previous.revision + 1 : 1,
    startedAt: !resetStartedAt && Number(previous?.startedAt) ? previous.startedAt : now,
    eventAt: now,
  };
}

function stateForEvent(input) {
  switch (input?.hook_event_name) {
    case 'UserPromptSubmit':
      return 'thinking';
    case 'PreToolUse':
    case 'SubagentStart':
      return 'working';
    case 'PostToolUse':
    case 'PermissionDenied':
      return 'result';
    case 'PostToolUseFailure':
      return input.is_interrupt === true ? null : 'result';
    case 'Stop':
      return 'success';
    case 'SubagentStop':
      // A subagent finishing is not the client's task finishing. The root Stop hook
      // owns the client-level completion signal; processEvent removes this subagent.
      return null;
    case 'StopFailure':
      return 'error';
    case 'PreCompact':
      return 'thinking';
    case 'PermissionRequest':
      return 'waiting';
    case 'Notification':
      // PermissionRequest already covers permission_prompt; avoid triggering the same waiting state twice.
      if (['elicitation_dialog', 'elicitation_url_dialog'].includes(input.notification_type)) return 'waiting';
      // Claude Code does not emit Stop after a user interrupt. idle_prompt is emitted only after
      // the session has been idle for a while and no background agent is still running, so use it
      // as a delayed cleanup signal for interrupted root turns.
      return input.notification_type === 'idle_prompt' ? null : undefined;
    case 'SessionStart':
      return input.source === 'compact' ? 'thinking' : null;
    case 'SessionEnd':
      return null;
    default:
      return undefined;
  }
}

/** Apply one Claude Code event to session and Agent state after the bridge lock is acquired. */
function applyHookEvent(agents, interruptedSessions, input, context) {
  const { eventName, sessionKey, rawAgentId, key, role, nextState, now } = context;
  if (eventName === 'SessionStart' && input.source !== 'compact') {
    clearSession(agents, sessionKey);
    delete interruptedSessions[sessionKey];
  } else if (
    eventName === 'SessionEnd' ||
    (eventName === 'Notification' && input.notification_type === 'idle_prompt')
  ) {
    clearSession(agents, sessionKey);
    delete interruptedSessions[sessionKey];
  } else if (eventName === 'PostToolUseFailure' && input.is_interrupt === true) {
    // An interrupt ends the whole visible session turn, not just the tool/agent that
    // happened to report the failure. Suppress late hooks until the user starts a new turn.
    clearSession(agents, sessionKey);
    interruptedSessions[sessionKey] = now;
  } else if (interruptedSessions[sessionKey] && eventName !== 'UserPromptSubmit') {
    // Delayed tool/subagent hooks must not recreate a canceled session's animation.
  } else if (eventName === 'SubagentStop') {
    // Release only the finished subagent. Never publish its stop as a client completion.
    if (rawAgentId) delete agents[key];
  } else {
    if (eventName === 'UserPromptSubmit') {
      // A new explicit prompt starts a fresh lifecycle after an interrupt.
      delete interruptedSessions[sessionKey];
      clearSession(agents, sessionKey);
    }
    if (eventName === 'SubagentStart' && rawAgentId) delete agents[key];
    if (nextState !== null) {
      putAgent(agents, key, sessionKey, role, nextState, now);
    }
  }
}

module.exports = {
  ACTIVE_STATES,
  normalizeAgentMap,
  refreshEnvelope,
  expireAgents,
  sessionKeyFor,
  normalizeInterruptedSessions,
  rootKey,
  agentKey,
  clearSession,
  putAgent,
  stateForEvent,
  applyHookEvent,
};
