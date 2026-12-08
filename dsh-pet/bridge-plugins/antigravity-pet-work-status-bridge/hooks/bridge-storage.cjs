/** Synchronous file persistence and inter-process locking for the Antigravity bridge snapshot. */
'use strict';

const { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');

/** Read a JSON snapshot; invalid or missing content is treated as absent. */
function readCurrent(filePath) {
  try {
    const value = JSON.parse(readFileSync(filePath, 'utf8'));
    if (!value || typeof value !== 'object') return undefined;
    return value;
  } catch {
    return undefined;
  }
}

/** Replace a snapshot atomically and remove a leftover temporary file on failure. */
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

/** Block the current worker briefly while another synchronous task completes. */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Determine whether a lock owner is gone and its lock directory has aged out. */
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

/** Run a bridge snapshot update while holding its inter-process lock. */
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

module.exports = { readCurrent, atomicWrite, sleepSync, lockIsStale, withBridgeLock };
