'use strict';

const { execFile, execFileSync } = require('node:child_process');
const { existsSync } = require('node:fs');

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

module.exports = { isDesktopRunning, parseExecutableFromProtocolCommand, resolveDesktopExecutable };
