const { spawn } = require('node:child_process');
const {
  existsSync,
  mkdirSync,
  openSync,
  closeSync,
  readSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} = require('node:fs');
const { dirname, join } = require('node:path');
const { readCurrent, atomicWrite, sleepSync, lockIsStale, withBridgeLock } = require('./bridge-storage.cjs');
const {
  ACTIVE_STATES,
  normalizeAgentMap,
  refreshEnvelope,
  normalizeInterruptedSessions,
  clearSession,
} = require('./status-state.cjs');
const {
  transcriptTimestamp,
  isInterruptTranscriptRecord,
  isSubsequentUserPromptRecord,
} = require('./transcript-records.cjs');

/** Claude transcript watcher lifecycle, isolated behind host paths and logging. */
function createTranscriptWatcher({ bridgePath, pluginDataPath, scriptPath, log }) {
  const TRANSCRIPT_POLL_MS = 250;
  const INTERRUPT_CONFIRM_MS = 1200;
  const WATCHER_IDLE_GRACE_MS = 2000;
  const MAX_TRANSCRIPT_READ_BYTES = 1024 * 1024;
  const MAX_TRANSCRIPT_LINE_CHARS = 1024 * 1024;

  function clearInterruptedSession(sessionKey, interruptedAt) {
    const path = bridgePath();
    const now = Date.now();
    let cleared = false;
    withBridgeLock(path, () => {
      const previous = readCurrent(path);
      const agents = normalizeAgentMap(previous?.agentMap);
      const sessionAgents = Object.values(agents).filter((agent) => agent.sessionKey === sessionKey);
      // A prompt submitted after the transcript marker means Claude has already resumed.
      if (sessionAgents.some((agent) => Number(agent.eventAt) > interruptedAt)) return;
      clearSession(agents, sessionKey);
      const interruptedSessions = normalizeInterruptedSessions(previous?.interruptedSessions, now);
      interruptedSessions[sessionKey] = now;
      const value = refreshEnvelope(previous, agents, now, now);
      value.agentMap = agents;
      value.interruptedSessions = interruptedSessions;
      atomicWrite(path, value);
      cleared = true;
    });
    if (cleared) log('event=TranscriptInterrupt state=idle bridge=written');
    return cleared;
  }

  function transcriptWatcherDir(sessionKey) {
    return join(pluginDataPath(), 'transcript-watchers', sessionKey);
  }

  function startTranscriptWatcher(sessionKey, transcriptPath) {
    if (typeof transcriptPath !== 'string' || !transcriptPath.trim()) return;
    const watchDir = transcriptWatcherDir(sessionKey);
    mkdirSync(dirname(watchDir), { recursive: true });
    if (existsSync(watchDir)) {
      if (!lockIsStale(watchDir, 10_000)) return;
      try {
        rmSync(watchDir, { recursive: true, force: true });
      } catch {
        return;
      }
    }
    try {
      mkdirSync(watchDir);
      const child = spawn(process.execPath, [scriptPath, '--watch-transcript', sessionKey, transcriptPath, watchDir], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: { ...process.env, CLAUDE_CODE_PET_TRANSCRIPT_WATCHER: '1' },
      });
      if (!child.pid) throw new Error('Transcript watcher did not start');
      writeFileSync(join(watchDir, 'pid'), String(child.pid), 'utf8');
      child.once('error', (error) => log('transcript-watcher=start-failed', error));
      child.unref();
    } catch (error) {
      try {
        rmSync(watchDir, { recursive: true, force: true });
      } catch {
        // Best-effort lock cleanup.
      }
      log('transcript-watcher=start-failed', error);
    }
  }

  function sessionHasActiveAgent(sessionKey) {
    const current = readCurrent(bridgePath());
    const agents = normalizeAgentMap(current?.agentMap);
    return Object.values(agents).some((agent) => agent.sessionKey === sessionKey && ACTIVE_STATES.has(agent.state));
  }

  function runTranscriptWatcher(sessionKey, transcriptPath, watchDir) {
    let ownsLock = false;
    let descriptor;
    let initialSize = 0;
    try {
      let ownerPid = 0;
      for (let attempt = 0; attempt < 50 && !ownerPid; attempt += 1) {
        try {
          ownerPid = Number(readFileSync(join(watchDir, 'pid'), 'utf8'));
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error;
          sleepSync(20);
        }
      }
      if (ownerPid !== process.pid) return;
      ownsLock = true;
      descriptor = openSync(transcriptPath, 'r');
      initialSize = statSync(transcriptPath).size;
    } catch (error) {
      if (error?.code !== 'ENOENT') log('transcript-watcher=open-failed', error);
      if (ownsLock) {
        try {
          rmSync(watchDir, { recursive: true, force: true });
        } catch {
          /* Best-effort cleanup. */
        }
      }
      return;
    }

    let offset = initialSize;
    let partialLine = '';
    let pendingInterruptAt = 0;
    let pendingInterruptSince = 0;
    let idleSince = 0;
    let skippingOversizedLine = false;
    const buffer = Buffer.alloc(64 * 1024);
    const processLine = (line) => {
      if (!line.trim()) return;
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        return;
      }
      if (isInterruptTranscriptRecord(record)) {
        pendingInterruptAt = transcriptTimestamp(record);
        pendingInterruptSince = Date.now();
        return;
      }
      if (
        pendingInterruptAt &&
        isSubsequentUserPromptRecord(record) &&
        transcriptTimestamp(record) > pendingInterruptAt
      ) {
        pendingInterruptAt = 0;
        pendingInterruptSince = 0;
      }
    };

    const timer = setInterval(() => {
      try {
        if (!sessionHasActiveAgent(sessionKey)) {
          if (!idleSince) idleSince = Date.now();
          else if (Date.now() - idleSince >= WATCHER_IDLE_GRACE_MS) clearInterval(timer);
          return;
        }
        idleSince = 0;
        const size = statSync(transcriptPath).size;
        if (size < offset) {
          offset = size;
          partialLine = '';
          skippingOversizedLine = false;
          pendingInterruptAt = 0;
          pendingInterruptSince = 0;
        }
        let bytesRead = 0;
        while (offset < size && bytesRead < MAX_TRANSCRIPT_READ_BYTES) {
          const length = Math.min(buffer.length, size - offset);
          const count = readSync(descriptor, buffer, 0, length, offset);
          if (!count) break;
          offset += count;
          bytesRead += count;
          partialLine += buffer.toString('utf8', 0, count);
          const lines = partialLine.split(/\r?\n/);
          partialLine = lines.pop() || '';
          for (const line of lines) {
            if (skippingOversizedLine) skippingOversizedLine = false;
            else processLine(line);
          }
          if (partialLine.length > MAX_TRANSCRIPT_LINE_CHARS) {
            partialLine = '';
            skippingOversizedLine = true;
          }
        }
        if (pendingInterruptAt && Date.now() - pendingInterruptSince >= INTERRUPT_CONFIRM_MS) {
          if (clearInterruptedSession(sessionKey, pendingInterruptAt)) {
            clearInterval(timer);
            return;
          }
          pendingInterruptAt = 0;
          pendingInterruptSince = 0;
        }
      } catch (error) {
        if (error?.code === 'ENOENT') clearInterval(timer);
        else log('transcript-watcher=read-failed', error);
      }
    }, TRANSCRIPT_POLL_MS);

    const cleanup = () => {
      clearInterval(timer);
      if (descriptor !== undefined) {
        try {
          closeSync(descriptor);
        } catch {
          /* Best-effort descriptor cleanup. */
        }
      }
      if (ownsLock) {
        try {
          rmSync(watchDir, { recursive: true, force: true });
        } catch {
          /* Best-effort lock cleanup. */
        }
      }
    };
    process.once('SIGINT', cleanup);
    process.once('SIGTERM', cleanup);
    process.once('exit', cleanup);
  }

  return { start: startTranscriptWatcher, run: runTranscriptWatcher };
}

module.exports = { createTranscriptWatcher };
