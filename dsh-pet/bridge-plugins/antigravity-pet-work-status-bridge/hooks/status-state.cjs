/** Harness-specific work-status projection and in-memory state updates. */
'use strict';

const { createHash } = require('node:crypto');
const TERMINAL_KEEP_MS = 10_000;
const MAX_ACTIVE_MS = 10 * 60 * 1000;
const ACTIVE_STATES = new Set(['thinking', 'working', 'result', 'waiting']);
const TERMINAL_STATES = new Set(['success', 'error']);
const ALL_STATES = new Set([...ACTIVE_STATES, ...TERMINAL_STATES]);
const ERROR_REASONS = new Set(['ERROR', 'MAX_INVOCATIONS', 'MAX_FORCED_INVOCATIONS', 'MAX_TOKEN_BUDGET_EXCEEDED']);
const WAITING_TOOLS = new Set(['ask_question', 'ask_user_question', 'request_user_input']);
function digest(...parts) {
  return createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 24);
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
  const id =
    typeof input?.conversationId === 'string' && input.conversationId.trim() ? input.conversationId.trim() : 'default';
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

/** Apply one Antigravity lifecycle event to the in-memory agent map. */
function applyHookEvent(agents, input, eventName, sessionKey, now) {
  let eventState = 'unchanged';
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
  return eventState;
}

module.exports = {
  TERMINAL_KEEP_MS,
  MAX_ACTIVE_MS,
  ACTIVE_STATES,
  TERMINAL_STATES,
  ALL_STATES,
  ERROR_REASONS,
  WAITING_TOOLS,
  digest,
  normalizeAgentMap,
  expireAgents,
  pickHeadlineAgent,
  refreshEnvelope,
  sessionKeyFor,
  rootKey,
  clearSession,
  putAgent,
  resolveStopOutcome,
  applyHookEvent,
};
