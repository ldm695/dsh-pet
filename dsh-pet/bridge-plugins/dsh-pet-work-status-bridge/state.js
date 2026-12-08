/** DSH session event-to-status projection. */
import { createHash } from 'node:crypto';

/** Work states accepted by the bridge protocol. */
export const validStates = new Set(['thinking', 'working', 'result', 'waiting', 'success', 'error']);
/** Terminal states retained briefly for their completion animation. */
export const terminalStates = new Set(['success', 'error']);

function endState(kind) {
  if (kind === 'completed') return 'success';
  if (kind === 'error' || kind === 'max-tokens' || kind === 'timeout') return 'error';
  if (kind === 'blocked') return 'waiting';
  return null;
}

/** Hash a DSH session identifier before writing it to the bridge file. */
export function sessionKey(sessionId) {
  return `dsh:${createHash('sha256').update(sessionId).digest('hex').slice(0, 24)}`;
}

/** Project active session state into the stable bridge agent list and revision fingerprint. */
export function projectSnapshot(states, now) {
  const agents = Array.from(states, ([id, agent]) => ({
    key: sessionKey(id),
    state: agent.state,
    revision: agent.revision,
    startedAt: agent.startedAt,
    eventAt: agent.eventAt,
  })).sort((a, b) => a.startedAt - b.startedAt || a.key.localeCompare(b.key));
  const latest = agents.reduce((best, agent) => (!best || agent.eventAt > best.eventAt ? agent : best), null);
  const fingerprint = JSON.stringify(
    agents.map(({ key, state, revision, startedAt }) => ({ key, state, revision, startedAt })),
  );
  return {
    agents,
    state: latest?.state ?? null,
    eventAt: latest?.eventAt ?? now,
    fingerprint,
  };
}

/** Apply one DSH event to the in-memory per-session status maps. */
export function updateState(states, turns, sessionId, event) {
  const type = event?.type;
  const data = event?.data ?? {};
  const turn = turns.get(sessionId) ?? { goalRound: false, closing: null };
  let next;
  const startsTurn = type === 'turn/start';

  if (type === 'user/message') {
    if (data.source?.kind === 'goal') {
      turn.goalRound = true;
      turns.set(sessionId, turn);
    }
    return;
  }
  if (type === 'turn/start') {
    turns.set(sessionId, { goalRound: false, closing: null });
    next = 'thinking';
  } else if (type === 'tool/call') {
    if (String(data.name ?? '') === 'update_goal') {
      try {
        const action = JSON.parse(String(data.arguments ?? '')).action;
        if (action === 'complete' || action === 'blocked') {
          turn.closing = action;
          turns.set(sessionId, turn);
        }
      } catch {
        // Malformed tool arguments do not change the turn outcome.
      }
    }
    next = String(data.name ?? '') === 'ask_user_question' ? 'waiting' : 'working';
  } else if (type === 'tool/result') {
    next = 'result';
  } else if (type === 'approval/asked') {
    next = 'waiting';
  } else if (type === 'turn/end') {
    next = endState(String(data.reason?.kind ?? ''));
    if (next === 'success' && turn.goalRound) {
      next = turn.closing === 'blocked' ? 'error' : turn.closing === 'complete' ? 'success' : 'result';
    }
    if (!next) {
      const removed = states.delete(sessionId);
      turns.delete(sessionId);
      return removed;
    }
  } else {
    return;
  }

  if (!validStates.has(next)) return;
  const previous = states.get(sessionId);
  const incomingSeq = Number(event?.seq);
  const seq = Number.isSafeInteger(incomingSeq) ? incomingSeq : (previous?.seq ?? 0) + 1;
  const now = Date.now();
  if (!startsTurn && previous?.state === next && previous.seq >= seq) return false;
  const stateChanged = !previous || previous.state !== next || startsTurn;
  states.set(sessionId, {
    state: next,
    seq,
    revision: (previous?.revision ?? 0) + (stateChanged ? 1 : 0),
    startedAt: !previous || startsTurn ? now : previous.startedAt,
    eventAt: now,
  });
  return stateChanged;
}
