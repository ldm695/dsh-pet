'use strict';
/**
 * 屏幕拓扑变化防抖与过渡期守卫：
 * 1. 生成桌面几何快照签名，防抖结束后若拓扑与变化前一致则跳过广播与重算；
 * 2. 在拓扑过渡期内阻止渲染端用旧几何调用 setContentBounds；
 * 3. 校验目标窗口矩形至少与当前某块活动显示器存在交集，避免往已关闭屏幕硬推窗口。
 * @module dsh-pet/runtime/electron-helper/main/display-topology-guard
 */

const DISPLAY_SYNC_DEBOUNCE_MS = 1000;
/** 拓扑结算后抑制外部移窗同步的冷却时长（ms）：覆盖 relayout、贴边微调、健康检查及 Windows 尾随 WM_MOVE。 */
const TOPOLOGY_SETTLE_SUPPRESS_MS = 500;

function formatRectList(rects) {
  if (!Array.isArray(rects)) return '';
  return rects
    .map((r) => `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}`)
    .sort()
    .join('|');
}

function geometrySignature(geo) {
  const box = geo?.hull;
  if (!box) return '';
  const viewPart = `${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)},${Math.round(box.height)}`;
  return `${viewPart}#${formatRectList(geo.areas)}#${formatRectList(geo.workAreas)}`;
}

function rectsIntersect(a, b) {
  if (!a || !b) return false;
  if (!(a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0)) return false;
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function rectIntersectsAnyDisplay(rect, displays) {
  if (!Array.isArray(displays) || displays.length === 0) return false;
  for (const d of displays) {
    if (d && d.bounds && rectsIntersect(rect, d.bounds)) return true;
  }
  return false;
}

/**
 * 辅助窗口（如独立设置窗）屏外保护：
 * 若窗口顶部可抓区域在任一活动屏工作区内均有足够可见交集，返回 null（无需移动）；
 * 否则将其尺寸夹入主屏工作区并居中/归位到可见区。
 */
function clampWindowToActiveDisplays(bounds, displays, primaryWorkArea) {
  if (
    !bounds ||
    ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
    !(bounds.width > 0 && bounds.height > 0)
  ) {
    return null;
  }
  const list = Array.isArray(displays) ? displays : [];
  const grabHeight = Math.min(48, bounds.height);
  const minVisibleW = Math.min(80, Math.round(bounds.width * 0.4));
  const minVisibleH = Math.min(32, grabHeight);
  for (const d of list) {
    const wa = d && (d.workArea || d.bounds);
    if (!wa) continue;
    const ox = Math.min(bounds.x + bounds.width, wa.x + wa.width) - Math.max(bounds.x, wa.x);
    const oy = Math.min(bounds.y + grabHeight, wa.y + wa.height) - Math.max(bounds.y, wa.y);
    if (ox >= minVisibleW && oy >= minVisibleH) return null;
  }
  const fallback = primaryWorkArea || list[0]?.workArea || list[0]?.bounds;
  if (!fallback || !(fallback.width > 0 && fallback.height > 0)) return null;
  const width = Math.min(Math.round(bounds.width), Math.round(fallback.width));
  const height = Math.min(Math.round(bounds.height), Math.round(fallback.height));
  const x = Math.round(fallback.x + Math.max(0, (fallback.width - width) / 2));
  const y = Math.round(fallback.y + Math.max(0, (fallback.height - height) / 2));
  return { x, y, width, height };
}

function createTopologyGuard({
  initialGeo = null,
  settleSuppressMs = TOPOLOGY_SETTLE_SUPPRESS_MS,
  now = () => Date.now(),
} = {}) {
  let pending = false;
  let lastSignature = initialGeo ? geometrySignature(initialGeo) : null;
  let suppressExternalMoveUntil = 0;
  const deferredBounds = new Map();

  return {
    beginTransition() {
      const wasPending = pending;
      pending = true;
      suppressExternalMoveUntil = 0;
      return !wasPending;
    },
    isPending() {
      return pending;
    },
    isExternalMoveSuppressed() {
      return pending || now() < suppressExternalMoveUntil;
    },
    deferBounds(winId, rect) {
      if (rect) deferredBounds.set(winId, { ...rect });
    },
    takeDeferredBounds() {
      const entries = [...deferredBounds.entries()];
      deferredBounds.clear();
      return entries;
    },
    settle(nextGeo) {
      pending = false;
      suppressExternalMoveUntil = settleSuppressMs > 0 ? now() + settleSuppressMs : 0;
      const nextSig = geometrySignature(nextGeo);
      const changed = lastSignature === null || nextSig !== lastSignature;
      if (changed) {
        lastSignature = nextSig;
        deferredBounds.clear();
      }
      return changed;
    },
    canApplyBounds(rect, displays) {
      if (pending) return false;
      return rectIntersectsAnyDisplay(rect, displays);
    },
    getLastSignature() {
      return lastSignature;
    },
  };
}

/**
 * 拓扑变化导致开启 confineToScreen 的宠物被迫跨屏迁出时，静默持久化关闭 confineToScreen。
 * 复用现有 GET /config 与 PUT /config?deferRestart=1，不弹窗、不重启宠物窗口。
 */
function createConfineAutoDisabler({ hostRequest, petRoute, onDisabled = () => {}, onError = () => {} }) {
  let inFlight = false;
  return async function disableConfineToScreenSilently() {
    if (inFlight) return false;
    inFlight = true;
    try {
      const res = await hostRequest('GET', petRoute + '/config');
      if (!res || res.status >= 400) return false;
      const merged = JSON.parse(res.body || '{}');
      const mainCfg = merged?.main;
      if (merged?.ok === false || !mainCfg || mainCfg.confineToScreen !== true || !Array.isArray(mainCfg.pets)) {
        return false;
      }
      const putRes = await hostRequest(
        'PUT',
        petRoute + '/config?deferRestart=1',
        JSON.stringify({ pets: mainCfg.pets, confineToScreen: false }),
      );
      if (!putRes || putRes.status >= 400) return false;
      const saved = JSON.parse(putRes.body || '{}');
      if (saved?.ok === false) return false;
      onDisabled();
      return true;
    } catch (error) {
      onError(error);
      return false;
    } finally {
      inFlight = false;
    }
  };
}

module.exports = {
  DISPLAY_SYNC_DEBOUNCE_MS,
  TOPOLOGY_SETTLE_SUPPRESS_MS,
  geometrySignature,
  rectsIntersect,
  rectIntersectsAnyDisplay,
  clampWindowToActiveDisplays,
  createTopologyGuard,
  createConfineAutoDisabler,
};
