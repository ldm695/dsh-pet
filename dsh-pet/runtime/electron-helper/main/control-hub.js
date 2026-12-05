'use strict';

/**
 * 桌宠单实例中枢：维护控制端优先级，并把运行时请求转发给当前宿主。
 * @module dsh-pet/runtime/electron-helper/main/control-hub
 */

const { createHash, randomBytes } = require('node:crypto');
const { connect, createServer } = require('node:net');
const { closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { tmpdir } = require('node:os');
const { StringDecoder } = require('node:string_decoder');

const PRIORITY = Object.freeze({ web: 1, desktop: 2, standalone: 3 });
// HTTP 正文上限为 10 MiB；JSON 字符串转义在控制字符上最多扩展到 6 倍。
const MAX_FRAME_BYTES = 64 * 1024 * 1024;
const DEFAULT_REGISTER_TIMEOUT_MS = 3000;
const LOOPBACK_HOST = '127.0.0.1';

/** 按 DSH 用户目录生成本机控制端点（Unix 套接字或 Windows 历史命名管道）。 */
function endpointFor(home, platform = process.platform) {
  const id = createHash('sha256').update(home.toLowerCase()).digest('hex').slice(0, 20);
  return platform === 'win32' ? `\\\\.\\pipe\\dsh-pet-${id}` : join(tmpdir(), `dsh-pet-${id}.sock`);
}

/** 从运行时状态解析探测连接目标：优先 127.0.0.1 TCP 端口，其次套接字/历史命名管道路径。 */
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

function validSurface(value) {
  return Object.hasOwn(PRIORITY, value);
}

function isConfigRequest(method, rawUrl) {
  if (typeof method !== 'string' || typeof rawUrl !== 'string') return false;
  let url;
  try {
    url = new URL(rawUrl, 'http://localhost');
  } catch {
    return false;
  }
  const prefix = '/dsh-pet-7340/';
  if (!url.pathname.startsWith(prefix)) return false;
  let route;
  try {
    route = decodeURIComponent(url.pathname.slice(prefix.length));
  } catch {
    return false;
  }
  return (
    (route === 'config' && ['GET', 'PUT', 'POST', 'PATCH'].includes(method)) ||
    ([
      'pet-display',
      'pet-display/bulk',
      'pet-config',
      'grouping-center',
      'grouping-center/report',
      'grouping-center/show',
      'grouping-center/refresh',
    ].includes(route) &&
      method === 'POST') ||
    (route === 'grouping-center' && method === 'GET')
  );
}

/** 创建桌面运行实例控制中枢。 */
function createControlHub({
  home,
  onAuthorityChange = () => {},
  onRuntimeCommand = async () => ({ ok: false }),
  registerTimeoutMs = DEFAULT_REGISTER_TIMEOUT_MS,
}) {
  if (!home) throw new TypeError('control hub requires a DSH_HOME path');

  const useLoopbackTcp = process.platform === 'win32';
  const endpoint = endpointFor(home);
  const statePath = statePathFor(home);
  const startupLockPath = startupLockPathFor(home);
  const token = randomBytes(32).toString('hex');
  const clients = new Map();
  const sockets = new Set();
  const pendingRequests = new Map();
  const pendingCommands = new Map();
  let sequence = 0;
  let activeClient = null;
  let closed = false;
  let ownsEndpoint = false;

  function snapshot(client) {
    return {
      clientId: client.id,
      surface: client.surface,
      displayName: client.displayName,
      openTarget: client.openTarget,
      appMode: client.appMode,
      settingsUrl: client.settingsUrl,
      trayIconPath: client.trayIconPath,
      epoch: client.epoch,
    };
  }

  function send(client, message) {
    if (!client?.socket || client.socket.destroyed) return false;
    try {
      const frame = `${JSON.stringify(message)}\n`;
      if (Buffer.byteLength(frame) > MAX_FRAME_BYTES) {
        client.socket.destroy();
        return false;
      }
      client.socket.write(frame);
      return true;
    } catch {
      return false;
    }
  }

  function publishAuthority({ notifyRuntime = true } = {}) {
    const next =
      [...clients.values()]
        .filter((client) => client.ready && !client.socket.destroyed)
        .sort((a, b) => PRIORITY[b.surface] - PRIORITY[a.surface] || a.connectedAt - b.connectedAt)[0] ?? null;
    if (next === activeClient) return null;
    activeClient = next;
    sequence += 1;
    if (activeClient) activeClient.epoch = sequence;
    const authority = activeClient ? snapshot(activeClient) : { surface: null, epoch: sequence };
    for (const client of clients.values()) send(client, { type: 'authority', authority });
    if (notifyRuntime) onAuthorityChange(authority);
    return authority;
  }

  function rejectPending(client, reason) {
    for (const [id, pending] of pendingRequests) {
      if (pending.client !== client) continue;
      clearTimeout(pending.timer);
      pendingRequests.delete(id);
      pending.reject(new Error(reason));
    }
    for (const [id, pending] of pendingCommands) {
      if (pending.client !== client) continue;
      clearTimeout(pending.timer);
      pendingCommands.delete(id);
      pending.reject(new Error(reason));
    }
  }

  function handleMessage(client, message) {
    if (!message || typeof message !== 'object') return;
    if (!client.ready) {
      if (message.type !== 'register' || message.token !== token || !validSurface(message.surface)) {
        client.socket.destroy();
        return;
      }
      if (client.authTimer) {
        clearTimeout(client.authTimer);
        client.authTimer = null;
      }
      client.ready = true;
      client.surface = message.surface;
      client.displayName = String(message.displayName || message.surface).slice(0, 80);
      client.openTarget = ['web', 'desktop', 'standalone'].includes(message.openTarget)
        ? message.openTarget
        : message.surface;
      client.appMode = message.appMode === true;
      client.settingsUrl = typeof message.settingsUrl === 'string' ? message.settingsUrl : '';
      client.trayIconPath = typeof message.trayIconPath === 'string' ? message.trayIconPath.slice(0, 2048) : '';
      clients.set(client.id, client);
      const authorityChange = publishAuthority({ notifyRuntime: false });
      send(client, {
        type: 'registered',
        clientId: client.id,
        authority: activeClient ? snapshot(activeClient) : null,
      });
      // 先送出注册应答，确保新活动端已完成登记后，运行端才通过它重读配置。
      if (authorityChange) onAuthorityChange(authorityChange);
      return;
    }

    if (message.type === 'heartbeat') {
      client.lastHeartbeat = Date.now();
      if (typeof message.settingsUrl === 'string' && message.settingsUrl !== client.settingsUrl) {
        client.settingsUrl = message.settingsUrl;
        if (activeClient === client) {
          const authority = snapshot(client);
          for (const candidate of clients.values()) send(candidate, { type: 'authority', authority });
          onAuthorityChange(authority);
        }
      }
      return;
    }
    if (message.type === 'host-response' && typeof message.requestId === 'number') {
      const pending = pendingRequests.get(message.requestId);
      if (!pending || pending.client !== client) return;
      clearTimeout(pending.timer);
      pendingRequests.delete(message.requestId);
      pending.resolve(message.response);
      return;
    }
    if (message.type === 'command-response' && typeof message.requestId === 'number') {
      const pending = pendingCommands.get(message.requestId);
      if (!pending || pending.client !== client) return;
      clearTimeout(pending.timer);
      pendingCommands.delete(message.requestId);
      pending.resolve(message.response);
      return;
    }
    if (message.type === 'config-request' && typeof message.requestId === 'number') {
      if (!isConfigRequest(message.method, message.url)) {
        send(client, {
          type: 'config-response',
          requestId: message.requestId,
          response: {
            status: 400,
            contentType: 'application/json; charset=utf-8',
            body: '{"ok":false,"reason":"invalid-config-request"}',
          },
        });
        return;
      }
      Promise.resolve(
        requestConfigHost(message.method, message.url, typeof message.body === 'string' ? message.body : undefined),
      )
        .then((response) => {
          const status = typeof response?.status === 'number' ? response.status : 502;
          send(client, {
            type: 'config-response',
            requestId: message.requestId,
            response: {
              status,
              ...(typeof response?.contentType === 'string' ? { contentType: response.contentType } : {}),
              ...(typeof response?.body === 'string' ? { body: response.body } : {}),
            },
          });
          // 写配置成功后广播给其它宿主，让非活动端的网页浮层也能及时重拉配置。
          if (message.method !== 'GET' && status >= 200 && status < 300) {
            for (const peer of clients.values()) {
              if (peer !== activeClient && peer.ready) send(peer, { type: 'config-changed' });
            }
          }
        })
        .catch((error) => {
          send(client, {
            type: 'config-response',
            requestId: message.requestId,
            response: {
              status: 503,
              contentType: 'application/json; charset=utf-8',
              body: JSON.stringify({ ok: false, reason: error instanceof Error ? error.message : String(error) }),
            },
          });
        });
      return;
    }
    if (message.type === 'runtime-command' && typeof message.requestId === 'number') {
      const configRebuild = message.name === 'rebuild-config';
      if (
        (!configRebuild && client !== activeClient) ||
        (!configRebuild && message.epoch !== undefined && message.epoch !== client.epoch)
      ) {
        send(client, {
          type: 'runtime-command-response',
          requestId: message.requestId,
          response: { ok: false, reason: 'stale-controller' },
        });
        return;
      }
      Promise.resolve(onRuntimeCommand(String(message.name || ''), message.payload))
        .then((response) => {
          send(client, {
            type: 'runtime-command-response',
            requestId: message.requestId,
            response: response ?? { ok: true },
          });
          if (configRebuild && response?.ok !== false) {
            for (const peer of clients.values()) {
              if (peer !== client && peer.ready) send(peer, { type: 'config-changed' });
            }
          }
        })
        .catch((error) => {
          send(client, {
            type: 'runtime-command-response',
            requestId: message.requestId,
            response: { ok: false, message: error instanceof Error ? error.message : String(error) },
          });
        });
    }
  }

  const server = createServer((socket) => {
    const client = {
      id: randomBytes(12).toString('hex'),
      socket,
      decoder: new StringDecoder('utf8'),
      buffer: '',
      ready: false,
      connectedAt: Date.now(),
      lastHeartbeat: Date.now(),
      epoch: 0,
      authTimer: null,
    };
    sockets.add(socket);
    // 本机回环 TCP 对同机进程可见，未在短时间内完成 token 注册的连接立即断开。
    client.authTimer = setTimeout(() => {
      if (!client.ready) socket.destroy();
    }, registerTimeoutMs);
    client.authTimer.unref?.();
    socket.setNoDelay(true);
    socket.on('data', (chunk) => {
      client.buffer += client.decoder.write(chunk);
      let end;
      while ((end = client.buffer.indexOf('\n')) >= 0) {
        const line = client.buffer.slice(0, end);
        client.buffer = client.buffer.slice(end + 1);
        if (!line) continue;
        if (Buffer.byteLength(line) > MAX_FRAME_BYTES) {
          socket.destroy();
          return;
        }
        try {
          handleMessage(client, JSON.parse(line));
        } catch {
          socket.destroy();
          return;
        }
      }
      if (Buffer.byteLength(client.buffer) > MAX_FRAME_BYTES) socket.destroy();
    });
    socket.on('close', () => {
      sockets.delete(socket);
      if (client.authTimer) {
        clearTimeout(client.authTimer);
        client.authTimer = null;
      }
      if (client.ready) {
        clients.delete(client.id);
        rejectPending(client, 'control client disconnected');
        publishAuthority();
      }
    });
    socket.on('error', () => {});
  });

  function processExists(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error?.code === 'EPERM';
    }
  }

  function acquireStartupLock() {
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
    if (startupLockAge < 30000 && (!existing?.pid || processExists(existing.pid))) {
      throw new Error('desktop runtime startup already in progress');
    }

    rmSync(startupLockPath, { force: true });
    const fd = openSync(startupLockPath, 'wx', 0o600);
    writeFileSync(fd, content, 'utf8');
    closeSync(fd);
    return lockToken;
  }

  function releaseStartupLock(lockToken) {
    try {
      const lock = JSON.parse(readFileSync(startupLockPath, 'utf8'));
      if (lock.pid === process.pid && lock.token === lockToken) rmSync(startupLockPath, { force: true });
    } catch {}
  }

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

  async function removeStaleRuntimeState() {
    let state;
    try {
      state = JSON.parse(readFileSync(statePath, 'utf8'));
    } catch {
      state = null;
    }
    const probeTarget = resolveProbeTarget(state, endpoint);
    if (await endpointIsActive(probeTarget)) throw new Error('desktop runtime already owns the control endpoint');
    if (state?.pid && processExists(state.pid)) {
      throw new Error('desktop runtime process is active but its control endpoint is unavailable');
    }
    rmSync(statePath, { force: true });
    if (process.platform !== 'win32') rmSync(endpoint, { force: true });
  }

  async function listen() {
    if (closed) throw new Error('control hub is closed');
    if (server.listening) return true;
    mkdirSync(dirname(statePath), { recursive: true });
    const lockToken = acquireStartupLock();
    try {
      await removeStaleRuntimeState();
      if (closed) throw new Error('control hub is closed');
      await new Promise((resolve, reject) => {
        const onError = (error) => {
          server.removeListener('listening', onListening);
          reject(error);
        };
        const onListening = () => {
          server.removeListener('error', onError);
          if (closed) {
            server.close();
            reject(new Error('control hub is closed'));
            return;
          }
          try {
            let statePayload;
            if (useLoopbackTcp) {
              const address = server.address();
              const port = typeof address === 'object' && address ? address.port : 0;
              if (!Number.isInteger(port) || port <= 0) {
                throw new Error('control hub failed to bind local TCP port');
              }
              statePayload = {
                endpoint: `tcp://${LOOPBACK_HOST}:${port}`,
                host: LOOPBACK_HOST,
                port,
                token,
                pid: process.pid,
                protocol: 1,
              };
            } else {
              statePayload = { endpoint, token, pid: process.pid, protocol: 1 };
            }
            const fd = openSync(statePath, 'wx', 0o600);
            try {
              writeFileSync(fd, JSON.stringify(statePayload), 'utf8');
            } finally {
              closeSync(fd);
            }
            ownsEndpoint = true;
            resolve(true);
          } catch (error) {
            try {
              const state = JSON.parse(readFileSync(statePath, 'utf8'));
              if (state.pid === process.pid && state.token === token) rmSync(statePath, { force: true });
            } catch {}
            if (server.listening) server.close();
            reject(error);
          }
        };
        server.once('error', onError);
        server.once('listening', onListening);
        if (useLoopbackTcp) server.listen(0, LOOPBACK_HOST);
        else server.listen(endpoint);
      });
      return true;
    } finally {
      releaseStartupLock(lockToken);
    }
  }

  function requestHost(method, url, body, timeoutMs = 45000) {
    const client = activeClient;
    if (!client) return Promise.resolve({ status: 503, body: '{"error":"no active desktop controller"}' });
    const requestId = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRequests.delete(requestId);
        reject(new Error('active host request timed out'));
      }, timeoutMs);
      timer.unref?.();
      pendingRequests.set(requestId, { client, resolve, reject, timer });
      if (!send(client, { type: 'host-request', requestId, method, url, body })) {
        clearTimeout(timer);
        pendingRequests.delete(requestId);
        reject(new Error('active host is disconnected'));
      }
    });
  }

  async function requestConfigHost(method, url, body) {
    let response;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      response = await requestHost(method, url, body);
      if (response?.status !== 409) return response;
      let reason = '';
      try {
        reason = JSON.parse(response.body || '{}').reason;
      } catch {}
      if (reason !== 'control-priority') return response;
    }
    return response;
  }

  function command(name, payload, epoch) {
    const client = activeClient;
    if (!client || (epoch !== undefined && epoch !== client.epoch)) {
      return Promise.resolve({ ok: false, reason: 'stale-controller' });
    }
    const requestId = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingCommands.delete(requestId);
        reject(new Error('control command timed out'));
      }, 10000);
      timer.unref?.();
      pendingCommands.set(requestId, { client, resolve, reject, timer });
      if (!send(client, { type: 'command', requestId, name, payload, epoch: client.epoch })) {
        clearTimeout(timer);
        pendingCommands.delete(requestId);
        reject(new Error('active host is disconnected'));
      }
    });
  }

  function close() {
    if (closed) return;
    closed = true;
    clearInterval(heartbeatTimer);
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    clients.clear();
    for (const [id, pending] of pendingRequests) {
      clearTimeout(pending.timer);
      pending.reject(new Error('control hub closed'));
      pendingRequests.delete(id);
    }
    for (const [id, pending] of pendingCommands) {
      clearTimeout(pending.timer);
      pending.reject(new Error('control hub closed'));
      pendingCommands.delete(id);
    }
    const cleanupEndpoint = () => {
      if (!ownsEndpoint) return;
      try {
        const state = JSON.parse(readFileSync(statePath, 'utf8'));
        if (state.pid === process.pid && state.token === token) rmSync(statePath, { force: true });
      } catch {}
      if (process.platform !== 'win32') rmSync(endpoint, { force: true });
      ownsEndpoint = false;
    };
    if (server.listening) server.close(cleanupEndpoint);
    else cleanupEndpoint();
  }

  const heartbeatTimer = setInterval(() => {
    const cutoff = Date.now() - 10000;
    for (const client of clients.values()) {
      if (client.lastHeartbeat < cutoff) client.socket.destroy();
    }
  }, 3000);
  heartbeatTimer.unref?.();

  return {
    listen,
    requestHost,
    command,
    isListening: () => server.listening,
    getAuthority: () => (activeClient ? snapshot(activeClient) : null),
    close,
  };
}

module.exports = { createControlHub, endpointFor, statePathFor, startupLockPathFor };
