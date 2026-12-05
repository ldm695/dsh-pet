'use strict';

const { execFile, execFileSync, spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { dirname } = require('node:path');

const PROTOCOL_KEYS = [
  String.raw`HKCU\Software\Classes\dsh\shell\open\command`,
  String.raw`HKLM\Software\Classes\dsh\shell\open\command`,
];

function parseExecutableFromProtocolCommand(value) {
  const text = String(value || '').trim();
  const quoted = /^"([^"]+\.exe)"(?:\s|$)/i.exec(text);
  if (quoted) return quoted[1];
  const unquoted = /^(\S+?\.exe)(?:\s|$)/i.exec(text);
  return unquoted?.[1] || null;
}

function queryProtocolExecutable(key) {
  try {
    const output = execFileSync('reg.exe', ['query', key, '/ve'], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const valueLine = output.split(/\r?\n/).find((line) => /\bREG_\w+\b/.test(line) && /\.exe/i.test(line));
    if (!valueLine) return null;
    return parseExecutableFromProtocolCommand(valueLine.replace(/^.*?\bREG_\w+\s+/, ''));
  } catch {
    return null;
  }
}

function resolveDesktopExecutable(queryRegistry = queryProtocolExecutable, exists = existsSync) {
  for (const key of PROTOCOL_KEYS) {
    const executable = queryRegistry(key);
    if (executable && exists(executable)) return executable;
  }
  return null;
}

/** 避免 Web 宿主的协议调用把未运行的 DSH Desktop 重新启动。 */
async function isDesktopRunning({
  platform = process.platform,
  queryRegistry,
  exists,
  queryProcesses = execFile,
} = {}) {
  if (platform !== 'win32') return false;
  const executable = resolveDesktopExecutable(queryRegistry, exists);
  if (!executable) return false;
  try {
    const escapedPath = executable.replace(/'/g, "''");
    const script = [
      `$target = '${escapedPath}'`,
      '$running = Get-CimInstance Win32_Process | Where-Object {',
      '  $_.ExecutablePath -ieq $target -and',
      '  $_.CommandLine -and',
      "  $_.CommandLine -notmatch '(?i)(?:^|\\s)web(?:\\s|$)|--profile(?:=|\\s+)web|--type(?:=|\\s+)'",
      '}',
      "if ($running) { 'running' }",
    ].join('\n');
    return await new Promise((resolve) => {
      queryProcesses(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        {
          encoding: 'utf8',
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 2000,
        },
        (error, stdout) => resolve(!error && String(stdout).trim() === 'running'),
      );
    });
  } catch {
    return false;
  }
}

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

module.exports = {
  isDesktopRunning,
  openDesktopApp,
  parseExecutableFromProtocolCommand,
  resolveDesktopExecutable,
};
