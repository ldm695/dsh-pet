import { join } from 'node:path';
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths';
import { createBridgeWriter } from './bridge-writer.js';
import { agentErrorNotification, notificationFromEvent, shouldNotifyForSessionEvent } from './notifications.js';
import {
  projectSnapshot,
  terminalStates,
  updateState,
  validStates,
} from './state.js';

export const name = 'dsh-pet-work-status-bridge';
export const inject = ['webServer'];

const routePrefix = '/dsh-pet-work-status-bridge-v1';
const terminalKeepMs = 60_000;
const activeMaxAgeMs = 2 * 60 * 60 * 1000;
const selectionTtlMs = 5_000;
const notificationTtlMs = 15_000;
const userRoot = join(resolveDshHome(), 'dsh-pet');
const bridgePath = join(userRoot, 'work-status-bridge.json');

export function apply(ctx) {
  let selectedSessionId = null;
  let selectionUpdatedAt = 0;
  let dshFocused = false;
  let lastSelectionRevision = -1;
  let revision = 0;
  let lastFingerprint = '';
  let stateUpdatedAt = Date.now();
  let notificationRevision = 0;
  let notification = null;
  const writeBridge = createBridgeWriter({ userRoot, bridgePath, pluginName: name, logger: ctx.logger });
  const states = new Map();
  const turns = new Map();
  const terminalTimers = new Map();

  const publish = () => {
    const now = Date.now();
    for (const [sessionId, agent] of states) {
      const maxAge = terminalStates.has(agent.state) ? terminalKeepMs : activeMaxAgeMs;
      if (now - agent.eventAt < maxAge) continue;
      states.delete(sessionId);
      turns.delete(sessionId);
      const timer = terminalTimers.get(sessionId);
      if (timer) clearTimeout(timer);
      terminalTimers.delete(sessionId);
    }
    const snapshot = projectSnapshot(states, now);
    if (notification && Date.now() - notification.createdAt > notificationTtlMs) notification = null;
    if (snapshot.fingerprint !== lastFingerprint) {
      lastFingerprint = snapshot.fingerprint;
      revision += 1;
      stateUpdatedAt = snapshot.eventAt;
    }
    const body = JSON.stringify({
      version: 2,
      revision,
      state: snapshot.state,
      eventAt: snapshot.eventAt || stateUpdatedAt,
      updatedAt: now,
      agents: snapshot.agents,
      notification,
    });
    writeBridge(body);
  };

  const disposeRoute = ctx.webServer.register({
    kind: 'prefix',
    path: routePrefix,
    handler: async (req, res) => {
      if (req.method !== 'POST' || req.url?.split('?')[0] !== `${routePrefix}/selection`) {
        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
        res.end('{"error":"not found"}');
        return;
      }
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const incomingRevision = Number(payload?.revision);
        const sessionId = payload?.sessionId === null ? null : payload?.sessionId;
        if (
          !Number.isSafeInteger(incomingRevision) ||
          incomingRevision <= lastSelectionRevision ||
          (sessionId !== null && (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > 256))
        ) {
          res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
          res.end('{"error":"invalid or stale selection"}');
          return;
        }
        lastSelectionRevision = incomingRevision;
        selectedSessionId = sessionId;
        // Older bridge clients do not report focus; treat it as focused to avoid unsolicited toasts.
        dshFocused = payload.focused !== false;
        selectionUpdatedAt = Date.now();
        publish();
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end('{"ok":true}');
      } catch {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
        res.end('{"error":"invalid JSON body"}');
      }
    },
  });

  const disposeEvents = ctx.on('session/event', (session, event) => {
    if (!event?.type) return;
    const sessionId = String(session?.header?.id ?? session?.id ?? '');
    if (!sessionId) return;
    if (
      shouldNotifyForSessionEvent(session, sessionId, {
        selectedSessionId,
        dshFocused,
        selectionUpdatedAt,
        selectionTtlMs,
      })
    ) {
      const toast = notificationFromEvent(event);
      if (toast) notification = { ...toast, revision: ++notificationRevision, createdAt: Date.now() };
    }
    const stateChanged = updateState(states, turns, sessionId, event);
    if (event.type === 'turn/end') {
      const oldTimer = terminalTimers.get(sessionId);
      if (oldTimer) clearTimeout(oldTimer);
      if (terminalStates.has(states.get(sessionId)?.state)) {
        const timer = setTimeout(() => {
          terminalTimers.delete(sessionId);
          if (terminalStates.has(states.get(sessionId)?.state)) {
            states.delete(sessionId);
            turns.delete(sessionId);
            publish();
          }
        }, terminalKeepMs);
        timer.unref?.();
        terminalTimers.set(sessionId, timer);
      }
    } else if (states.has(sessionId)) {
      const timer = terminalTimers.get(sessionId);
      if (timer) clearTimeout(timer);
      terminalTimers.delete(sessionId);
    }
    if (stateChanged || selectedSessionId === sessionId) publish();
  });

  const disposeAgentError = ctx.on('agent/error', (payload) => {
    if (!selectedSessionId || dshFocused || Date.now() - selectionUpdatedAt > selectionTtlMs) return;
    notification = {
      ...agentErrorNotification(payload?.error),
      revision: ++notificationRevision,
      createdAt: Date.now(),
    };
    publish();
  });

  const heartbeat = setInterval(publish, 1000);
  heartbeat.unref?.();
  publish();
  ctx.effect(
    () => () => {
      disposeRoute();
      disposeEvents();
      disposeAgentError();
      clearInterval(heartbeat);
      for (const timer of terminalTimers.values()) clearTimeout(timer);
      terminalTimers.clear();
    },
    `${name}: multi-session and Agent status bridge`,
  );
}
