/** Codex bridge-file reading, locking, and atomic replacement. */
'use strict';

const { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');

function readCurrent(path) {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'));
    if (!value || typeof value !== 'object') return undefined;
    return value;
  } catch {
    return undefined;
  }
}

function atomicWrite(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(value), { encoding: 'utf8', mode: 0o600 });
    renameSync(temporary, path);
  } finally {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // Best-effort cleanup.
    }
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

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

function withBridgeLock(path, action) {
  const lockDir = `${path}.update.lock`;
  const deadline = Date.now() + 5000;
  mkdirSync(dirname(path), { recursive: true });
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

module.exports = { readCurrent, atomicWrite, withBridgeLock };
