'use strict';

/**
 * 控制权状态的跨进程持久化：记录当前/最近活动端与最后一次转交通知。
 *
 * 与 control-runtime.json 分开：后者是单实例端点，关闭时会删除，不能承载历史状态。
 * 读取失败或损坏一律返回 null，由调用方按“无基线”处理，绝不阻断控制权仲裁。
 * @module dsh-pet/runtime/electron-helper/main/control-authority-state
 */

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { CONTROL_SURFACE_PRIORITY } = require('../shared-core.js');

const AUTHORITY_STATE_VERSION = 1;
// 白名单从共享优先级表派生，避免与 Host/runtime 的控制端词表漂移。
const SURFACES = new Set(Object.keys(CONTROL_SURFACE_PRIORITY));

/** 控制权状态文件路径。 */
function authorityStatePathFor(home) {
  return path.join(home, 'dsh-pet', 'control-authority.json');
}

/** 把任意 surface 值归一成白名单内的值或 null。 */
function normalizeSurface(value) {
  return typeof value === 'string' && SURFACES.has(value) ? value : null;
}

/** 把一个 from/to 记录归一成可用值；缺字段或未知 surface 返回 null。 */
function normalizeHandoff(value) {
  if (!value || typeof value !== 'object') return null;
  const from = normalizeSurface(value.from);
  const to = normalizeSurface(value.to);
  if (!from || !to) return null;
  return { from, to, at: Number.isFinite(value.at) ? value.at : 0 };
}

/** 把任意值归一成可用的状态快照；版本或结构不符返回 null。 */
function normalizeAuthorityState(raw) {
  if (!raw || typeof raw !== 'object' || raw.version !== AUTHORITY_STATE_VERSION) return null;
  return {
    version: AUTHORITY_STATE_VERSION,
    activeSurface: normalizeSurface(raw.activeSurface),
    lastNonEmptySurface: normalizeSurface(raw.lastNonEmptySurface),
    activeDisplayName: typeof raw.activeDisplayName === 'string' ? raw.activeDisplayName.slice(0, 80) : '',
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
    lastHandoff: normalizeHandoff(raw.lastHandoff),
    pendingHandoff: normalizeHandoff(raw.pendingHandoff),
  };
}

/** 读取状态；文件不存在、损坏或版本不符时返回 null。 */
function readAuthorityState(statePath, fsImpl = fs) {
  try {
    return normalizeAuthorityState(JSON.parse(fsImpl.readFileSync(statePath, 'utf8')));
  } catch {
    return null;
  }
}

/** 原子写入状态；失败返回 false，调用方只告警、不中止控制权切换。 */
function writeAuthorityState(statePath, state, fsImpl = fs) {
  const normalized = normalizeAuthorityState({ ...state, version: AUTHORITY_STATE_VERSION });
  if (!normalized) return false;
  const directory = path.dirname(statePath);
  const temporary = `${statePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    fsImpl.mkdirSync(directory, { recursive: true });
    fsImpl.writeFileSync(temporary, JSON.stringify(normalized), { encoding: 'utf8', mode: 0o600 });
    fsImpl.renameSync(temporary, statePath);
    return true;
  } catch {
    try {
      fsImpl.rmSync(temporary, { force: true });
    } catch {
      // 清理失败不影响调用方。
    }
    return false;
  }
}

module.exports = {
  AUTHORITY_STATE_VERSION,
  authorityStatePathFor,
  normalizeSurface,
  normalizeAuthorityState,
  readAuthorityState,
  writeAuthorityState,
};
