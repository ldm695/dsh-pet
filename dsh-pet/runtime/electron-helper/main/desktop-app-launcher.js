'use strict';

const { spawn } = require('node:child_process');
const { dirname } = require('node:path');
const {
  isDesktopRunning,
  parseExecutableFromProtocolCommand,
  resolveDesktopExecutable,
} = require('./desktop-app-target.js');

async function spawnDetached(executable, { spawnImpl = spawn, env = process.env } = {}) {
  const childEnv = { ...env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  await new Promise((resolve, reject) => {
    const child = spawnImpl(executable, [], {
      cwd: dirname(executable),
      env: childEnv,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.once('spawn', () => {
      child.unref?.();
      resolve();
    });
    child.once('error', reject);
  });
}

async function openDesktopApp({ shell, platform = process.platform, queryRegistry, spawnImpl, env, exists } = {}) {
  let protocolError = null;
  try {
    await shell.openExternal('dsh://open');
    return { ok: true, method: 'protocol', executable: null };
  } catch (error) {
    protocolError = error;
  }

  if (platform === 'win32') {
    const executable = resolveDesktopExecutable(queryRegistry, exists);
    if (executable) {
      if (typeof shell.openPath === 'function') {
        try {
          const error = await shell.openPath(executable);
          if (!error) return { ok: true, method: 'open-path', executable };
        } catch {
          // Fall through to the process launcher.
        }
      }
      try {
        await spawnDetached(executable, { spawnImpl, env });
        return { ok: true, method: 'executable', executable };
      } catch {
        // Both fallback launch paths failed; report the original protocol error below.
      }
    }
  }

  throw protocolError instanceof Error ? protocolError : new Error('DSH Desktop could not be opened');
}

module.exports = { isDesktopRunning, openDesktopApp, parseExecutableFromProtocolCommand, resolveDesktopExecutable };
