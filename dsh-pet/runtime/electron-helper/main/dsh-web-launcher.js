'use strict';

const { execFile, execFileSync, spawn } = require('node:child_process');
const { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { dirname, join } = require('node:path');
const { validHttpUrl } = require('./dsh-web-target.js');

const DEFAULT_START_TIMEOUT_MS = 20_000;
const DEFAULT_IDLE_STOP_MS = 10 * 60_000;
const DEFAULT_IDLE_POLL_MS = 30_000;
const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const PET_RUNTIME_ENV_KEYS = [
  'DSH_PET_APP_MODE',
  'DSH_PET_IN_PROCESS',
  'DSH_PET_SITE_URL',
  'DSH_WEB_URL',
  'DSH_PET_OPEN_TARGET',
  'DSH_PET_HOST_PID',
  'DSH_PET_CONFIG_URL',
  'DSH_PET_BRIDGE',
  'DSH_PET_PETS',
  'DSH_PET_DISPLAY_PRIORITY',
  'DSH_PET_APP_TOKEN',
];

function cleanOutput(value) {
  return String(value || '')
    .replace(ANSI_RE, '')
    .replace(/\r/g, '');
}

function redactTokens(value) {
  return String(value || '').replace(/([?&#]token=)[^\s&"'<>]+/gi, '$1[redacted]');
}

function trimUrl(value) {
  return String(value || '').replace(/[),.;\]}'"]+$/g, '');
}

function extractDshWebUrl(text) {
  const clean = cleanOutput(text);
  const patterns = [/\bDSH_WEB_URL\s*=\s*(https?:\/\/[^\s"'<>]+)/i, /\bdsh web:\s*(https?:\/\/[^\s"'<>]+)/i];
  for (const pattern of patterns) {
    const match = pattern.exec(clean);
    if (!match) continue;
    const url = trimUrl(match[1]);
    if (validHttpUrl(url)) return url;
  }
  return null;
}

function childEnv(env) {
  const result = { ...env };
  for (const key of PET_RUNTIME_ENV_KEYS) delete result[key];
  return result;
}

function defaultStateFile(env) {
  const dshHome = env.DSH_HOME || join(homedir(), '.dsh');
  return join(dshHome, 'dsh-pet', 'dsh-web-runtime.json');
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function readState(stateFile) {
  if (!stateFile) return null;
  try {
    const value = JSON.parse(readFileSync(stateFile, 'utf8'));
    const pid = Number(value?.pid);
    const url = new URL(String(value?.url || '')).origin;
    if (!Number.isInteger(pid) || pid <= 0 || !validHttpUrl(url)) return null;
    return { pid, url };
  } catch {
    return null;
  }
}

function writeState(stateFile, value) {
  if (!stateFile) return;
  try {
    mkdirSync(dirname(stateFile), { recursive: true });
    const temporary = `${stateFile}.${process.pid}.tmp`;
    const safeValue = { ...value, url: new URL(String(value?.url || '')).origin };
    writeFileSync(temporary, JSON.stringify(safeValue), { encoding: 'utf8', mode: 0o600 });
    renameSync(temporary, stateFile);
  } catch {
    // 运行状态只是去重加速；写入失败不应阻断本次启动。
  }
}

function removeState(stateFile) {
  if (!stateFile) return;
  try {
    rmSync(stateFile, { force: true });
  } catch {
    /* 状态文件清理失败不影响退出。 */
  }
}

function parseEstablishedConnections(output, port) {
  const suffix = `:${port}`;
  return String(output || '')
    .split(/\r?\n/)
    .filter((line) => {
      const fields = line.trim().split(/\s+/);
      if (fields.length < 4) return false;
      const local = fields[1];
      const state = fields[3];
      const remote = fields[2];
      return (
        local.endsWith(suffix) &&
        remote !== '*:*' &&
        !remote.endsWith(':0') &&
        /^(ESTABLISHED|CLOSE_WAIT|SYN_SENT|SYN_RECEIVED)$/i.test(state)
      );
    }).length;
}

function execFileText(command, args) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { encoding: 'utf8', windowsHide: true }, (error, stdout) => {
      if (error) {
        error.stdout = stdout;
        reject(error);
      } else {
        resolve(stdout);
      }
    });
  });
}

async function probeEstablishedConnections(port, platform = process.platform) {
  if (!Number.isInteger(port) || port <= 0) return false;
  if (platform === 'win32') {
    const output = await execFileText('netstat.exe', ['-ano', '-p', 'TCP']);
    return parseEstablishedConnections(output, port) > 0;
  }

  if (platform === 'darwin') {
    const output = await execFileText('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:ESTABLISHED']);
    return output.trim().split(/\r?\n/).length > 1;
  }

  const output = await execFileText('ss', ['-Htn', 'state', 'established', `sport = :${port}`]);
  return output.trim().length > 0;
}

function isChildRunning(child) {
  return Boolean(child && child.exitCode === null && child.signalCode === null && child.killed !== true);
}

function killProcessTree(child, platform) {
  if (!child?.pid) return;
  if (platform === 'win32') {
    try {
      execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      return;
    } catch {
      // 进程可能已自行退出；回退到 Node 的直接终止。
    }
  }
  try {
    child.kill();
  } catch {
    /* 退出清理失败不影响宠物进程自身退出。 */
  }
}

/**
 * 创建 DSH Web 进程启动器。
 *
 * 点击时优先打开宿主、调用方或共享登记提供的 URL；没有 URL 时启动
 * `dsh web --port 0 --no-open`，从标准输出捕获实际地址。按需启动的 Web 不拉起桌面 Helper。
 */
function createDshWebLauncher({
  shell,
  env = process.env,
  platform = process.platform,
  spawnImpl = spawn,
  treeKillImpl = killProcessTree,
  pidAlive = isPidAlive,
  stateFile = defaultStateFile(env),
  connectionProbe = probeEstablishedConnections,
  idleStopMs = DEFAULT_IDLE_STOP_MS,
  idlePollMs = DEFAULT_IDLE_POLL_MS,
  now = Date.now,
  setIntervalImpl = setInterval,
  clearIntervalImpl = clearInterval,
  timeoutMs = DEFAULT_START_TIMEOUT_MS,
  logger = console,
} = {}) {
  let child = null;
  let currentUrl = null;
  let currentPid = null;
  let starting = null;
  let lastActivityAt = 0;
  let idleTimer = null;

  function managedPort() {
    try {
      const url = new URL(currentUrl);
      if (url.port) return Number(url.port);
      return url.protocol === 'https:' ? 443 : 80;
    } catch {
      return 0;
    }
  }

  function stopIdleTimer() {
    if (idleTimer !== null) {
      clearIntervalImpl(idleTimer);
      idleTimer = null;
    }
  }

  function markActivity() {
    lastActivityAt = now();
    if (
      idleTimer !== null ||
      idleStopMs <= 0 ||
      idlePollMs <= 0 ||
      typeof connectionProbe !== 'function' ||
      !currentUrl ||
      !currentPid
    ) {
      return;
    }
    idleTimer = setIntervalImpl(() => {
      void runIdleCheck();
    }, idlePollMs);
    idleTimer?.unref?.();
  }

  async function runIdleCheck() {
    if (!currentUrl || !currentPid || (!isChildRunning(child) && !pidAlive(currentPid))) {
      stopIdleTimer();
      return false;
    }
    let active;
    try {
      active = await connectionProbe(managedPort(), platform);
    } catch {
      // 探测失败时保守地视为仍活跃，绝不能因一次系统查询失败误杀服务。
      active = true;
    }
    if (active) {
      lastActivityAt = now();
      return false;
    }
    if (now() - lastActivityAt < idleStopMs) return false;
    logger?.info?.('[dsh-web] no active browser connection for 10 minutes; stopping managed instance');
    stop();
    return true;
  }

  function launch() {
    if ((isChildRunning(child) || (currentPid && pidAlive(currentPid))) && validHttpUrl(currentUrl)) {
      return Promise.resolve({ url: currentUrl, started: false });
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let buffered = '';
      const args = ['web', '--port', '0', '--no-open'];
      const proc = spawnImpl('dsh', args, {
        env: { ...childEnv(env), DSH_PET_DISABLE_DESKTOP_HELPER: '1' },
        shell: platform === 'win32',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child = proc;
      currentUrl = null;
      currentPid = Number.isInteger(proc.pid) ? proc.pid : null;

      const timer = setTimeout(() => {
        finishError(new Error(`DSH Web 启动超时（${timeoutMs}ms）`));
      }, timeoutMs);
      timer.unref?.();

      function cleanupStartupListeners() {
        clearTimeout(timer);
        proc.removeListener('error', onError);
        proc.removeListener('exit', onEarlyExit);
      }

      function finishError(error) {
        if (settled) return;
        settled = true;
        cleanupStartupListeners();
        if (child === proc) {
          child = null;
          currentUrl = null;
          currentPid = null;
        }
        removeState(stateFile);
        treeKillImpl(proc, platform);
        reject(error);
      }

      function consume(value) {
        const text = cleanOutput(value);
        if (text) logger?.info?.(`[dsh-web] ${redactTokens(text).trimEnd()}`);
        buffered += text;
        const lines = buffered.split('\n');
        buffered = lines.pop() || '';
        for (const line of lines) {
          const url = extractDshWebUrl(line);
          if (!url || settled) continue;
          settled = true;
          currentUrl = url;
          currentPid = Number.isInteger(proc.pid) ? proc.pid : null;
          if (currentPid) {
            writeState(stateFile, { pid: currentPid, url, startedAt: new Date().toISOString() });
          }
          cleanupStartupListeners();
          // URL 已出现后继续静默消费，避免管道被后续日志填满。
          proc.stdout?.removeListener('data', consume);
          proc.stderr?.removeListener('data', consume);
          proc.stdout?.resume?.();
          proc.stderr?.resume?.();
          markActivity();
          resolve({ url, started: true });
          return;
        }
      }

      function onError(error) {
        finishError(error);
      }

      function onEarlyExit(code, signal) {
        finishError(new Error(`DSH Web 在输出地址前退出（code=${String(code)}, signal=${String(signal)}）`));
      }

      proc.stdout?.on('data', consume);
      proc.stderr?.on('data', consume);
      proc.once('error', onError);
      proc.once('exit', onEarlyExit);
      proc.once('exit', () => {
        if (child === proc) {
          child = null;
          currentUrl = null;
          currentPid = null;
          removeState(stateFile);
        }
      });
    });
  }

  async function open(existingUrl) {
    if (validHttpUrl(existingUrl)) {
      await shell.openExternal(existingUrl);
      return { ok: true, url: existingUrl, started: false, reused: true };
    }

    if (!currentUrl) {
      const saved = readState(stateFile);
      if (saved && pidAlive(saved.pid)) {
        currentUrl = saved.url;
        currentPid = saved.pid;
      } else if (saved) {
        removeState(stateFile);
      }
    }

    if (!starting) {
      starting = launch().finally(() => {
        starting = null;
      });
    }
    const result = await starting;
    if (!lastActivityAt) markActivity();
    await shell.openExternal(result.url);
    markActivity();
    return { ok: true, url: result.url, started: result.started, reused: !result.started };
  }

  function stop() {
    stopIdleTimer();
    const target = isChildRunning(child)
      ? child
      : currentPid && pidAlive(currentPid)
        ? {
            pid: currentPid,
            kill: () => process.kill(currentPid),
          }
        : null;
    if (target) treeKillImpl(target, platform);
    removeState(stateFile);
    child = null;
    currentUrl = null;
    currentPid = null;
  }

  return { open, stop, runIdleCheck };
}

module.exports = {
  createDshWebLauncher,
  extractDshWebUrl,
  parseEstablishedConnections,
};
