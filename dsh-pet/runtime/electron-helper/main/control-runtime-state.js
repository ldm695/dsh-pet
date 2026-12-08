'use strict';

/** 桌面 Helper 单实例的磁盘锁、运行状态路径和陈旧端点恢复。 */

const { createHash, randomBytes } = require('node:crypto');
const { connect } = require('node:net');
const { openSync, closeSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { isPidAlive } = require('./process-liveness.js');

const LOOPBACK_HOST = '127.0.0.1';

/** 按 DSH 用户目录生成本机控制端点。 */
function endpointFor(home, platform = process.platform) {
  const id = createHash('sha256').update(home.toLowerCase()).digest('hex').slice(0, 20);
  return platform === 'win32' ? `\\\\.\\pipe\\dsh-pet-${id}` : join(tmpdir(), `dsh-pet-${id}.sock`);
}

/** 从运行状态解析探测连接目标。 */
function resolveProbeTarget(state, fallbackEndpoint) {
  if (state && Number.isInteger(state.port) && state.port > 0 && state.port <= 65535) {
    if (state.host !== undefined && state.host !== LOOPBACK_HOST) return null;
    return { host: LOOPBACK_HOST, port: state.port };
  }
  if (typeof state?.endpoint === 'string' && state.endpoint && !state.endpoint.startsWith('tcp://')) {
    return state.endpoint;
  }
  return fallbackEndpoint || null;
}

/** 返回桌面运行实例状态文件路径。 */
function statePathFor(home) {
  return join(home, 'dsh-pet', 'control-runtime.json');
}

/** 返回桌面运行实例启动锁路径。 */
function startupLockPathFor(home) {
  return `${statePathFor(home)}.starting`;
}

/** 确保运行状态文件的父目录存在。 */
function ensureRuntimeStateDirectory(statePath) {
  mkdirSync(dirname(statePath), { recursive: true });
}

/** 以排他创建方式发布当前运行实例状态。 */
function writeRuntimeState(statePath, state) {
  const fd = openSync(statePath, 'wx', 0o600);
  try {
    writeFileSync(fd, JSON.stringify(state), 'utf8');
  } finally {
    closeSync(fd);
  }
}

/** 仅删除 PID 与令牌均匹配当前实例的状态文件。 */
function removeOwnedRuntimeState(statePath, pid, token) {
  try {
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    if (state.pid === pid && state.token === token) rmSync(statePath, { force: true });
  } catch {}
}

/** 原子占用启动锁；仍存活的实例或近期启动者存在时抛错。 */
function acquireStartupLock(startupLockPath) {
  const lockToken = randomBytes(16).toString('hex');
  const content = JSON.stringify({ pid: process.pid, token: lockToken, createdAt: Date.now() });
  try {
    const fd = openSync(startupLockPath, 'wx', 0o600);
    writeFileSync(fd, content, 'utf8');
    closeSync(fd);
    return lockToken;
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
  }

  let existing;
  try {
    existing = JSON.parse(readFileSync(startupLockPath, 'utf8'));
  } catch {
    existing = null;
  }
  let startupLockAge = 0;
  try {
    startupLockAge = Date.now() - statSync(startupLockPath).mtimeMs;
  } catch {}
  if (startupLockAge < 30000 && (!existing?.pid || isPidAlive(existing.pid))) {
    throw new Error('desktop runtime startup already in progress');
  }

  rmSync(startupLockPath, { force: true });
  const fd = openSync(startupLockPath, 'wx', 0o600);
  writeFileSync(fd, content, 'utf8');
  closeSync(fd);
  return lockToken;
}

/** 仅由当前进程持有的启动锁凭证可释放锁文件。 */
function releaseStartupLock(startupLockPath, lockToken) {
  try {
    const lock = JSON.parse(readFileSync(startupLockPath, 'utf8'));
    if (lock.pid === process.pid && lock.token === lockToken) rmSync(startupLockPath, { force: true });
  } catch {}
}

/** 探测控制端点是否已被已有实例占用。 */
function endpointIsActive(target) {
  if (!target) return Promise.resolve(false);
  return new Promise((resolve) => {
    const socket = connect(target);
    let settled = false;
    const finish = (active) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(active);
    };
    const timer = setTimeout(() => finish(false), 500);
    timer.unref?.();
    socket.once('connect', () => finish(true));
    socket.once('error', (error) => {
      // 历史高权限命名管道在低权限侧探测会报 EPERM/EACCES，说明端点确实处于占用态。
      finish(error?.code === 'EPERM' || error?.code === 'EACCES');
    });
  });
}

/** 清除陈旧状态前确认旧 PID 与端点均已退出。 */
async function removeStaleRuntimeState(statePath, endpoint, platform = process.platform) {
  let state;
  try {
    state = JSON.parse(readFileSync(statePath, 'utf8'));
  } catch {
    state = null;
  }
  const probeTarget = resolveProbeTarget(state, endpoint);
  if (await endpointIsActive(probeTarget)) throw new Error('desktop runtime already owns the control endpoint');
  if (state?.pid && isPidAlive(state.pid)) {
    throw new Error('desktop runtime process is active but its control endpoint is unavailable');
  }
  rmSync(statePath, { force: true });
  if (platform !== 'win32') rmSync(endpoint, { force: true });
}

module.exports = {
  acquireStartupLock,
  endpointFor,
  ensureRuntimeStateDirectory,
  releaseStartupLock,
  removeOwnedRuntimeState,
  removeStaleRuntimeState,
  startupLockPathFor,
  statePathFor,
  writeRuntimeState,
};
