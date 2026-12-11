/**
 * 桌面控制中枢的宿主连接：登记入口优先级，并为唯一桌宠运行实例代理宿主路由。
 * 连接断开后自动重连；不启动 Electron，也不持有桌宠窗口。
 * @module dsh-pet/src/host/helper/control-client
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';

import type { ControlSurface } from '../../shared/control-surface.ts';
import { dshHomeDir } from './electron.ts';
import type { BridgeHandler, BridgeRequest, BridgeResponse } from './bridge.ts';

export type { ControlSurface };

/** 桌宠控制权快照。 */
export interface ControlAuthority {
  clientId?: string;
  surface: ControlSurface | null;
  displayName?: string;
  openTarget?: ControlSurface;
  appMode?: boolean;
  settingsUrl?: string;
  trayIconPath?: string;
  epoch: number;
}

/** 运行实例消失的原因：从未连上/重连失败，或已登记连接断开。 */
export type RuntimeGoneReason = 'unavailable' | 'lost';

/** 运行实例消失事件；lost 携带断开前的控制权快照。 */
export interface RuntimeGoneEvent {
  reason: RuntimeGoneReason;
  authority: ControlAuthority | null;
}

/** 桌面控制中枢客户端配置。 */
export interface ControlClientOptions {
  surface: ControlSurface;
  displayName: string;
  openTarget: ControlSurface;
  appMode: boolean;
  settingsUrl: string;
  trayIconPath?: string;
  bridgeHandler: BridgeHandler;
  onAuthorityChange?: (authority: ControlAuthority | null) => void;
  onConfigChanged?: () => void;
  onCommand?: (name: string, payload: unknown) => Promise<unknown>;
  /** 运行实例不可用或断开时统一通知调用方。 */
  onRuntimeGone?: (event: RuntimeGoneEvent) => void;
  logger?: { warn?: (message: string) => void };
}

const LOOPBACK_HOST = '127.0.0.1';
const NORMAL_RETRY_MS = 700;
const BLOCKED_RETRY_MS = 3000;

interface RuntimeEndpoint {
  endpoint?: string;
  host?: string;
  port?: number;
  token: string;
  pid?: number;
  protocol: number;
}

type ConnectTarget = string | { host: string; port: number };

function resolveConnectTarget(runtime: RuntimeEndpoint): ConnectTarget | null {
  if (runtime.port !== undefined) {
    if (!Number.isInteger(runtime.port) || runtime.port <= 0 || runtime.port > 65535) return null;
    if (runtime.host !== undefined && runtime.host !== LOOPBACK_HOST) return null;
    return { host: LOOPBACK_HOST, port: runtime.port };
  }
  if (typeof runtime.endpoint === 'string' && runtime.endpoint && !runtime.endpoint.startsWith('tcp://')) {
    return runtime.endpoint;
  }
  return null;
}

function processExists(pid: unknown): boolean {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'EPERM');
  }
}

/** 连接唯一桌宠运行实例，并把活动控制端的宿主 API 请求代理到当前插件进程。 */
export class ControlClient {
  private readonly options: ControlClientOptions;
  private socket: Socket | undefined;
  private decoder = new StringDecoder('utf8');
  private buffer = '';
  private connecting: Promise<boolean> | undefined;
  private retryTimer: NodeJS.Timeout | undefined;
  private heartbeatTimer: NodeJS.Timeout | undefined;
  private stopped = false;
  private registered = false;
  private hasSeenRuntime = false;
  private runtimeBlocked = false;
  private blockedWarned = false;
  private authority: ControlAuthority | null = null;
  private readonly registrationId = randomBytes(12).toString('hex');
  private clientId = '';
  private nextRuntimeCommandId = 0;
  private readonly pendingRuntimeCommands = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();
  private readonly pendingConfigRequests = new Map<
    number,
    { resolve: (value: BridgeResponse) => void; timer: NodeJS.Timeout }
  >();

  constructor(options: ControlClientOptions) {
    this.options = options;
  }

  /** 按登记文件连接中枢；无中枢时返回 false，由调用方决定是否启动 Helper。 */
  connect(): Promise<boolean> {
    if (this.registered) return Promise.resolve(true);
    if (this.connecting) return this.connecting;
    this.connecting = this.connectOnce().finally(() => {
      this.connecting = undefined;
    });
    return this.connecting;
  }

  /** 在宿主生命周期内重试连接，并在插件卸载时撤销登记。 */
  start(): void {
    if (this.stopped) return;
    void this.connect().then((connected) => {
      if (!connected && !this.stopped && !this.retryTimer) {
        if (!this.runtimeBlocked) {
          this.options.onRuntimeGone?.({ reason: 'unavailable', authority: null });
        }
        this.retryTimer = setTimeout(
          () => {
            this.retryTimer = undefined;
            this.start();
          },
          this.runtimeBlocked ? BLOCKED_RETRY_MS : NORMAL_RETRY_MS,
        );
        this.retryTimer.unref?.();
      }
    });
  }

  /** 退出重连并关闭当前登记连接。 */
  stop(): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.retryTimer = undefined;
    this.heartbeatTimer = undefined;
    this.socket?.destroy();
    this.socket = undefined;
    this.registered = false;
    this.runtimeBlocked = false;
    this.blockedWarned = false;
    this.clientId = '';
    this.authority = null;
    this.rejectRuntimeCommands('control client stopped');
    this.rejectConfigRequests('control client stopped');
    this.options.onAuthorityChange?.(null);
  }

  /** 返回最近一次由中枢发布的控制权快照。 */
  getAuthority(): ControlAuthority | null {
    return this.authority;
  }

  /** 当前插件是否拥有桌面控制权。 */
  isActiveController(): boolean {
    return Boolean(!this.stopped && this.registered && this.clientId && this.authority?.clientId === this.clientId);
  }

  /** 是否仍与桌面运行中枢保持登记连接。 */
  isRuntimeConnected(): boolean {
    return !this.stopped && this.registered;
  }

  /** 是否已确认存在存活中枢但当前连接受阻（如权限不足），此时不应反复拉起新 Helper。 */
  isRuntimeBlocked(): boolean {
    return !this.stopped && this.runtimeBlocked;
  }

  /** 运行端内部动作仅允许当前控制端执行；配置编辑另经当前运行端串行处理。 */
  allowsWrites(): boolean {
    return !this.stopped && ((!this.registered && !this.hasSeenRuntime) || this.isActiveController());
  }

  /** 把非当前控制端的共享配置请求送到控制中枢，再由当前运行端对应的宿主保存。 */
  forwardConfigRequest(method: string, url: string, body?: string): Promise<BridgeResponse | null> {
    if (!this.hasSeenRuntime) return Promise.resolve(null);
    if (!this.registered || !this.socket || this.socket.destroyed) {
      return Promise.resolve({
        id: 0,
        status: 503,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ ok: false, reason: 'runtime-unavailable' }),
      });
    }
    const requestId = ++this.nextRuntimeCommandId;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingConfigRequests.delete(requestId);
        resolve({
          id: requestId,
          status: 504,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ ok: false, reason: 'runtime-timeout' }),
        });
      }, 45000);
      timer.unref?.();
      this.pendingConfigRequests.set(requestId, { resolve, timer });
      this.send({ type: 'config-request', requestId, method, url, body });
    });
  }

  /** 请求唯一桌宠运行时按最新配置重建窗口。 */
  requestRuntimeCommand(name: string, payload?: unknown): Promise<unknown> {
    const configRebuild = name === 'rebuild-config';
    if (!this.registered || (!configRebuild && !this.isActiveController())) {
      return Promise.resolve({ ok: false, reason: 'stale-controller' });
    }
    const requestId = ++this.nextRuntimeCommandId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRuntimeCommands.delete(requestId);
        reject(new Error('desktop runtime command timed out'));
      }, 15000);
      timer.unref?.();
      this.pendingRuntimeCommands.set(requestId, { resolve, reject, timer });
      this.send({
        type: 'runtime-command',
        requestId,
        name,
        payload,
        ...(!configRebuild && this.authority?.epoch !== undefined ? { epoch: this.authority.epoch } : {}),
      });
    });
  }

  private rejectRuntimeCommands(reason: string): void {
    for (const [id, pending] of this.pendingRuntimeCommands) {
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
      this.pendingRuntimeCommands.delete(id);
    }
  }

  private async connectOnce(): Promise<boolean> {
    if (this.stopped) return false;
    let source: string;
    try {
      source = readFileSync(join(dshHomeDir(), 'dsh-pet', 'control-runtime.json'), 'utf8');
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        this.hasSeenRuntime = false;
        this.runtimeBlocked = false;
        this.blockedWarned = false;
      }
      return false;
    }
    let runtime: RuntimeEndpoint;
    try {
      runtime = JSON.parse(source) as RuntimeEndpoint;
    } catch {
      this.runtimeBlocked = false;
      return false;
    }
    this.hasSeenRuntime = true;
    const target = resolveConnectTarget(runtime);
    if (runtime.protocol !== 1 || !target || typeof runtime.token !== 'string' || !runtime.token) {
      this.runtimeBlocked = false;
      return false;
    }

    return new Promise<boolean>((resolve) => {
      this.buffer = '';
      this.decoder = new StringDecoder('utf8');
      const socket = typeof target === 'string' ? connect(target) : connect(target);
      let settled = false;
      let connectErrorCode = '';
      const connectTimer = setTimeout(() => finish(false), 1500);
      connectTimer.unref?.();
      const finish = (connected: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(connectTimer);
        if (connected) {
          this.runtimeBlocked = false;
          this.blockedWarned = false;
        } else {
          const permissionDenied = connectErrorCode === 'EPERM' || connectErrorCode === 'EACCES';
          const activeOwner = processExists(runtime.pid);
          if (permissionDenied || activeOwner) {
            this.runtimeBlocked = true;
            if (!this.blockedWarned) {
              this.blockedWarned = true;
              this.options.logger?.warn?.(
                permissionDenied
                  ? '[dsh-pet] 无法连接已存在的桌宠运行中枢（权限受限，可能由不同权限实例持有），已暂停重复拉起 Helper；请重启相关实例以切换到本机端口通道'
                  : `[dsh-pet] 检测到桌宠运行中枢进程（pid=${String(runtime.pid)}）仍在运行但暂不可达，已暂停重复拉起 Helper`,
              );
            }
          } else {
            this.runtimeBlocked = false;
            this.blockedWarned = false;
          }
          socket.destroy();
        }
        resolve(connected);
      };
      this.socket = socket;
      socket.setNoDelay(true);
      socket.on('connect', () => {
        this.send({
          type: 'register',
          token: runtime.token,
          clientId: this.registrationId,
          surface: this.options.surface,
          displayName: this.options.displayName,
          openTarget: this.options.openTarget,
          appMode: this.options.appMode,
          settingsUrl: this.options.settingsUrl,
          trayIconPath: this.options.trayIconPath,
        });
      });
      socket.on('data', (chunk) => {
        this.buffer += this.decoder.write(chunk);
        let end: number;
        while ((end = this.buffer.indexOf('\n')) >= 0) {
          const line = this.buffer.slice(0, end);
          this.buffer = this.buffer.slice(end + 1);
          if (!line) continue;
          try {
            const message = JSON.parse(line) as Record<string, unknown>;
            if (message.type === 'registered') {
              this.clientId = String(message.clientId || '');
              this.registered = true;
              this.hasSeenRuntime = true;
              if (message.authority && typeof message.authority === 'object') {
                this.setAuthority(message.authority as ControlAuthority);
              }
              this.startHeartbeat();
              finish(true);
            } else {
              void this.handleMessage(message);
            }
          } catch {
            finish(false);
          }
        }
      });
      socket.once('error', (error: NodeJS.ErrnoException) => {
        connectErrorCode = typeof error?.code === 'string' ? error.code : '';
        finish(false);
      });
      socket.once('close', () => {
        if (this.socket !== socket) return;
        const hadRegistered = this.registered;
        const lostAuthority = this.authority;
        this.socket = undefined;
        this.registered = false;
        this.clientId = '';
        this.authority = null;
        finish(false);
        this.rejectRuntimeCommands('desktop runtime disconnected');
        this.rejectConfigRequests('desktop runtime disconnected');
        if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = undefined;
        this.options.onAuthorityChange?.(null);
        if (hadRegistered) {
          this.options.onRuntimeGone?.({ reason: 'lost', authority: lostAuthority });
          if (!this.stopped && !this.retryTimer) {
            this.retryTimer = setTimeout(() => {
              this.retryTimer = undefined;
              this.start();
            }, NORMAL_RETRY_MS);
            this.retryTimer.unref?.();
          }
        }
      });
    });
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      this.send({ type: 'heartbeat', settingsUrl: this.options.settingsUrl });
    }, 2500);
    this.heartbeatTimer.unref?.();
  }

  private async handleMessage(message: Record<string, unknown>): Promise<void> {
    if (message.type === 'authority' && message.authority && typeof message.authority === 'object') {
      this.setAuthority(message.authority as ControlAuthority);
      return;
    }
    if (message.type === 'config-changed') {
      this.options.onConfigChanged?.();
      return;
    }
    if (message.type === 'host-request' && typeof message.requestId === 'number') {
      const request = {
        id: message.requestId,
        method: typeof message.method === 'string' ? message.method : 'GET',
        url: typeof message.url === 'string' ? message.url : '/',
        ...(typeof message.body === 'string' ? { body: message.body } : {}),
      } satisfies BridgeRequest;
      let response: BridgeResponse;
      try {
        response = await this.options.bridgeHandler(request);
      } catch (error) {
        response = {
          id: request.id,
          status: 500,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ error: error instanceof Error ? error.message : String(error) }),
        };
      }
      this.send({ type: 'host-response', requestId: request.id, response });
      return;
    }
    if (message.type === 'command' && typeof message.requestId === 'number') {
      try {
        const response = await this.options.onCommand?.(String(message.name || ''), message.payload);
        this.send({ type: 'command-response', requestId: message.requestId, response: response ?? { ok: true } });
      } catch (error) {
        this.send({
          type: 'command-response',
          requestId: message.requestId,
          response: { ok: false, message: error instanceof Error ? error.message : String(error) },
        });
      }
      return;
    }
    if (message.type === 'runtime-command-response' && typeof message.requestId === 'number') {
      const pending = this.pendingRuntimeCommands.get(message.requestId);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pendingRuntimeCommands.delete(message.requestId);
      pending.resolve(message.response);
      return;
    }
    if (message.type === 'config-response' && typeof message.requestId === 'number') {
      const pending = this.pendingConfigRequests.get(message.requestId);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pendingConfigRequests.delete(message.requestId);
      const response = message.response;
      if (!response || typeof response !== 'object') {
        pending.resolve({
          id: message.requestId,
          status: 502,
          body: '{"ok":false,"reason":"invalid-runtime-response"}',
        });
        return;
      }
      const value = response as Partial<BridgeResponse>;
      pending.resolve({
        id: message.requestId,
        status: typeof value.status === 'number' ? value.status : 502,
        ...(typeof value.contentType === 'string' ? { contentType: value.contentType } : {}),
        ...(typeof value.body === 'string' ? { body: value.body } : {}),
      });
    }
  }

  private rejectConfigRequests(reason: string): void {
    for (const [id, pending] of this.pendingConfigRequests) {
      clearTimeout(pending.timer);
      pending.resolve({
        id,
        status: 503,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ ok: false, reason }),
      });
      this.pendingConfigRequests.delete(id);
    }
  }

  private setAuthority(authority: ControlAuthority): void {
    this.authority = authority;
    this.options.onAuthorityChange?.(authority);
  }

  private send(message: Record<string, unknown>): void {
    if (!this.socket || this.socket.destroyed) return;
    this.socket.write(`${JSON.stringify(message)}\n`);
  }
}
