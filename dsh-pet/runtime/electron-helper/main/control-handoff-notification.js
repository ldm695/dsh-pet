'use strict';

/**
 * 控制权转交通知：在活动控制端发生净变化时显示一条 Windows 通知。
 *
 * 状态跨 Helper 进程持久化，避免旧 Helper 退出后新 Helper 再发一次；
 * 合并窗口覆盖宿主关闭/重启期间的连续切换，只提示最终接管者。
 * @module dsh-pet/runtime/electron-helper/main/control-handoff-notification
 */

const { join } = require('node:path');
const {
  AUTHORITY_STATE_VERSION,
  normalizeSurface,
  readAuthorityState,
  writeAuthorityState,
} = require('./control-authority-state.js');

const HANDOFF_SETTLE_MS = 2_000;
const HANDOFF_MAX_DELAY_MS = 4_000;
// Helper 在切换窗口内退出时，新 Helper 可以据此补发；超过该时间视为历史残留。
const PENDING_TTL_MS = 30_000;

const SURFACE_LABELS = {
  web: 'DeepSeek Harness 网页版插件',
  desktop: 'DeepSeek Harness 桌面版插件',
  standalone: '桌宠独立程序',
};

/**
 * 创建转交通知器。
 *
 * 首次运行或状态文件缺失时，第一条 authority 只建立基线，不通知。
 * 返回的 observe 只应由 Hub 拥有进程的 onAuthorityChange 调用。
 */
function createControlHandoffNotifier({
  Notification,
  statePath,
  iconPath,
  settleMs = HANDOFF_SETTLE_MS,
  maxDelayMs = HANDOFF_MAX_DELAY_MS,
  onShown = () => {},
  now = Date.now,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  readState = readAuthorityState,
  writeState = writeAuthorityState,
  env = process.env,
  logger = console,
}) {
  const initial = statePath ? readState(statePath) : null;
  const initialPending = initial?.pendingHandoff;
  const freshPending = initialPending && now() - initialPending.at <= PENDING_TTL_MS ? initialPending : null;
  // 进程启动后的第一条 authority 通常只建立基线；只有旧 Helper 留下了“确实发生过切换”的
  // pending 标记时，才把它当作接管来源。这样 Ctrl+C/强杀后首次启动不会误报，而切换窗口内
  // Helper 被宿主带走时，新 Helper 仍能补发。
  // 宿主侧在丢失运行实例时通过环境变量传递 pending，避免 Host/runtime 双写同一状态文件。
  const envFrom = normalizeSurface(env?.DSH_PET_PENDING_HANDOFF_FROM);
  let resumingFrom = envFrom ?? freshPending?.from ?? null;
  let pendingHandoff = envFrom ? { from: envFrom, to: envFrom, at: now() } : freshPending;
  let previous = null;
  let currentSurface = null;
  let lastNonEmptySurface = initial?.lastNonEmptySurface ?? null;
  let lastHandoff = initial?.lastHandoff ?? null;
  let lastDisplayName = initial?.activeDisplayName ?? '';
  let pending = null;
  let disposed = false;

  function persist(activeSurface, displayName = lastDisplayName) {
    if (!statePath) return;
    if (activeSurface) lastNonEmptySurface = activeSurface;
    if (typeof displayName === 'string' && displayName) lastDisplayName = displayName.slice(0, 80);
    const state = {
      version: AUTHORITY_STATE_VERSION,
      activeSurface,
      lastNonEmptySurface,
      activeDisplayName: lastDisplayName,
      updatedAt: now(),
      lastHandoff,
      pendingHandoff,
    };
    if (!writeState(statePath, state)) {
      logger?.warn?.('[dsh-pet-desktop-helper] control authority state write failed');
    }
  }

  function show(from, to) {
    const fromLabel = SURFACE_LABELS[from];
    const toLabel = SURFACE_LABELS[to];
    if (!fromLabel || !toLabel || from === to) return;
    if (!Notification?.isSupported?.()) {
      logger?.warn?.('[dsh-pet-desktop-helper] control handoff notification is not supported by this runtime');
      return;
    }
    try {
      new Notification({
        title: '桌宠控制端已切换',
        body: `桌面上的桌宠现在由「${toLabel}」控制。`,
        icon: iconPath || join(__dirname, '..', '..', '..', 'assets', 'pic', 'notify-done.png'),
      }).show();
      lastHandoff = { from, to, at: now() };
      onShown();
    } catch (error) {
      logger?.warn?.('[dsh-pet-desktop-helper] control handoff notification failed:', String(error?.message || error));
    }
  }

  function schedule(from, to) {
    const startedAt = pending?.startedAt ?? now();
    // 窗口内保留第一次的 from，只推进 to，才能把 A->B->A 识别为净变化为零。
    const originalFrom = pending?.from ?? from;
    if (pending?.timer) clearTimeoutImpl(pending.timer);
    const dueAt = Math.min(startedAt + maxDelayMs, now() + settleMs);
    const timer = setTimeoutImpl(() => flushPending(), Math.max(0, dueAt - now()));
    timer?.unref?.();
    pending = { from: originalFrom, to, startedAt, dueAt, timer };
  }

  function flushPending() {
    const item = pending;
    pending = null;
    if (!item || disposed) return;
    // 权威已经变化（例如活动端消失）时丢弃过期快照，避免回写旧控制端。
    if (currentSurface !== item.to) return;
    // 无论最终是否显示，pending 都视为已处理：净零切换、通知不支持或构造失败都不再跨进程补发。
    pendingHandoff = null;
    persist(item.to);
    show(item.from, item.to);
  }

  function observe(authority) {
    if (disposed) return;
    const next = normalizeSurface(authority?.surface);
    const displayName = typeof authority?.displayName === 'string' ? authority.displayName : '';

    if (!next) {
      // 活动端消失：取消已排程的通知，避免定时器用过期快照显示已消失的控制端。
      if (pending?.timer) clearTimeoutImpl(pending.timer);
      pending = null;
      previous = null;
      currentSurface = null;
      persist(null, displayName);
      return;
    }

    const from = resumingFrom ?? previous;
    resumingFrom = null;
    previous = next;
    currentSurface = next;
    if (from && from !== next) {
      pendingHandoff = { from, to: next, at: now() };
      persist(next, displayName);
      schedule(from, next);
      return;
    }
    pendingHandoff = null;
    persist(next, displayName);
  }

  function dispose() {
    disposed = true;
    if (pending?.timer) clearTimeoutImpl(pending.timer);
    pending = null;
  }

  return { observe, dispose };
}

module.exports = {
  HANDOFF_MAX_DELAY_MS,
  HANDOFF_SETTLE_MS,
  PENDING_TTL_MS,
  SURFACE_LABELS,
  createControlHandoffNotifier,
};
