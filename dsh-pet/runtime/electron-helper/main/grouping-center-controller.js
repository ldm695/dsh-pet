'use strict';

/** 负责桌面虚拟中心的解析、屏幕目标选择、持久化与运行时广播。 */
const { groupingTopologySignature } = require('../shared-core.js');
const { areaAtOrNearest, normalizePointToHull, randomPointInAreas } = require('./group-center-geometry.js');
const { sendToWindow, uniquePetWindows } = require('./window-send.js');

/**
 * 创建虚拟中心控制器，将中心策略与选点窗口生命周期分开。
 *
 * @param {object} deps 中心控制器依赖。
 * @returns {object} 中心查询、刷新、持久化及选屏方法。
 */
function createGroupingCenterController({
  petWindows,
  screen,
  settingsWindow,
  getGroupingCenter,
  getDesktopPets,
  persistGroupingCenter,
  gatherPets,
  marker,
}) {
  const intervalSecOf = (value) => Math.max(1_800, Math.min(2_147_483, Math.round(Number(value) || 3600)));
  const randomCenter = (areas = petWindows.geometry().areas) => randomPointInAreas(areas);
  const normalizeCenter = (point) => normalizePointToHull(point, petWindows.geometry().hull);

  const broadcastCenter = (point, intervalSec) => {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    const payload = {
      point: { x: Number(point.x), y: Number(point.y) },
      expiresAt: Date.now() + intervalSecOf(intervalSec) * 1000,
    };
    for (const win of uniquePetWindows(petWindows)) {
      sendToWindow(win, 'pet:group-center-override', payload);
    }
  };

  const persistCenter = async (point) => {
    const center = normalizeCenter(point);
    if (!center) return;
    await persistGroupingCenter({
      surface: 'desktop',
      center,
      topology: groupingTopologySignature(petWindows.geometry().areas),
    });
  };

  /** 复用已报告中心或固定中心；普通 Standalone 设置页从当前宿主读取动态中心。 */
  const showCenter = async (payload = {}) => {
    let center = payload.center;
    let topology = typeof payload.topology === 'string' ? payload.topology : null;
    if (payload.fixedCenterEnabled === true) {
      center = payload.fixedCenter;
      topology = null;
    } else if (!center) {
      try {
        const response = await getGroupingCenter();
        const snapshot = response?.status === 200 ? JSON.parse(response.body || '{}') : null;
        center = snapshot?.desktop?.center;
        topology = typeof snapshot?.desktop?.topology === 'string' ? snapshot.desktop.topology : null;
        if (!topology) return { ok: false, reason: 'center-unavailable' };
      } catch {
        return { ok: false, reason: 'center-unavailable' };
      }
    }
    return marker.show(center, topology);
  };

  const resolveTargetAreas = async (payload, settingsWin, allowRetarget = false) => {
    const geometry = petWindows.geometry();
    if (payload?.confineToScreen === true && payload?.groupingEnabled === true) {
      if (allowRetarget) return geometry.areas;
      const config = getDesktopPets() || {};
      const fixed = config.fixedCenterEnabled === true ? config.fixedCenter : null;
      if (fixed && geometry.hull.width > 0 && geometry.hull.height > 0) {
        const x = geometry.hull.x + fixed.x * geometry.hull.width;
        const y = geometry.hull.y + fixed.y * geometry.hull.height;
        const area = areaAtOrNearest(geometry.areas, x, y);
        if (area) return [area];
      }
      try {
        const response = await getGroupingCenter();
        const snapshot = response?.status === 200 ? JSON.parse(response.body || '{}') : null;
        const stored = snapshot?.desktop;
        const topology = groupingTopologySignature(geometry.areas);
        const center = stored?.topology === topology ? stored.center : null;
        const anchor = stored?.anchorTopology === topology ? stored.anchorCenter : null;
        const target = center || anchor;
        if (target && geometry.hull.width > 0 && geometry.hull.height > 0) {
          const x = geometry.hull.x + target.x * geometry.hull.width;
          const y = geometry.hull.y + target.y * geometry.hull.height;
          const area = areaAtOrNearest(geometry.areas, x, y);
          if (area) return [area];
        }
      } catch {
        /* No current center: use the primary screen as the initial target. */
      }
      const primaryIndex = Number.isInteger(geometry.primaryIndex) ? geometry.primaryIndex : 0;
      return geometry.areas[primaryIndex] ? [geometry.areas[primaryIndex]] : [];
    }
    return payload?.confineToScreen === true && settingsWin && !settingsWin.isDestroyed()
      ? [screen.getDisplayMatching(settingsWin.getBounds()).workArea]
      : geometry.areas;
  };

  const commitCenter = async (point, intervalSec) => {
    try {
      await persistCenter(point);
    } catch (error) {
      console.error('[dsh-pet-desktop-helper] grouping center persist failed:', String(error));
    }
    broadcastCenter(point, intervalSec);
    const config = getDesktopPets() || {};
    if (config.groupingEnabled === true && config.confineToScreen === true) {
      void gatherPets({ sleepingOnly: true, normalizedCenter: normalizeCenter(point) });
    }
    return { ok: true, point, normalized: normalizeCenter(point) };
  };

  const commitPickedCenter = (point, intervalSec) => commitCenter(point, intervalSecOf(intervalSec));

  const refreshCenter = async (payload = {}) => {
    const intervalSec = intervalSecOf(payload?.intervalSec);
    const areas = await resolveTargetAreas(payload, settingsWindow.getWindow());
    const point = randomCenter(areas);
    if (!point) return { ok: false, reason: 'no-display' };
    return commitCenter(point, intervalSec);
  };

  const ensureCenter = async (payload = {}) => {
    const geometry = petWindows.geometry();
    if (!geometry.areas.length) return { ok: false, reason: 'no-display' };
    const topology = groupingTopologySignature(geometry.areas);
    const config = getDesktopPets() || {};
    if (config.fixedCenterEnabled === true && config.fixedCenter) return { ok: true, unchanged: true };
    try {
      const response = await getGroupingCenter();
      const snapshot = response?.status === 200 ? JSON.parse(response.body || '{}') : null;
      const state = snapshot?.desktop;
      if (
        (state?.topology === topology && state.center) ||
        (state?.anchorTopology === topology && state.anchorCenter)
      ) {
        return { ok: true, unchanged: true };
      }
    } catch {
      /* Initialize a center on the primary screen if persisted state is unavailable. */
    }
    return refreshCenter(payload);
  };

  return { close: marker.close, showCenter, resolveTargetAreas, commitPickedCenter, refreshCenter, ensureCenter };
}

module.exports = { createGroupingCenterController };
