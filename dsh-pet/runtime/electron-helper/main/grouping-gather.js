'use strict';

/** 承担桌面聚集操作：解析中心、规划安全落点并通知宠物窗口。 */
const {
  createPetAppearanceStagger,
  groupingTopologySignature,
  isGroupingMovementAllowed,
  planGroupingLayout,
} = require('../shared-core.js');
const { areaAtOrNearest } = require('./group-center-geometry.js');
const { sendToWindow, uniquePetWindows } = require('./window-send.js');

/**
 * 创建桌面聚集执行器，将聚集策略与选点窗口、IPC 注册生命周期分开。
 *
 * @param {object} deps 聚集执行所需的运行时依赖。
 * @returns {(options?: object) => Promise<object>} 执行一次聚集并返回结果。
 */
function createGroupingGatherer({ petWindows, getGroupingCenter, getDesktopPets, getMoveTargets }) {
  return async function gatherPets({ sleepingOnly = false, normalizedCenter = null, oneShot = false } = {}) {
    const geometry = petWindows.geometry();
    const config = getDesktopPets() || {};
    if (!oneShot && config.groupingEnabled !== true) {
      return { ok: false, reason: 'grouping-disabled' };
    }
    let normalized = normalizedCenter || (config.fixedCenterEnabled === true ? config.fixedCenter : null);
    if (!normalized) {
      try {
        const response = await getGroupingCenter();
        const snapshot = response?.status === 200 ? JSON.parse(response.body || '{}') : null;
        const stored = snapshot?.desktop;
        const topology = groupingTopologySignature(geometry.areas);
        normalized = stored?.topology === topology ? stored.center : null;
        if (!normalized && stored?.anchorTopology === topology) normalized = stored.anchorCenter || null;
      } catch {
        normalized = null;
      }
    }
    if (!normalized || !(geometry.hull.width > 0) || !(geometry.hull.height > 0))
      return { ok: false, reason: 'center-unavailable' };
    const center = {
      x: geometry.hull.x + normalized.x * geometry.hull.width,
      y: geometry.hull.y + normalized.y * geometry.hull.height,
    };
    const targetArea = areaAtOrNearest(geometry.areas, center.x, center.y);
    if (!targetArea) return { ok: false, reason: 'center-unavailable' };
    const specs = Array.isArray(config.pets) ? config.pets : [];
    const sleepingIds = new Set(
      getMoveTargets()
        .filter((target) => target.sleeping === true)
        .map((target) => target.petId),
    );
    const movable = specs.filter(
      (pet) => isGroupingMovementAllowed(pet, 'desktop') && (!sleepingOnly || sleepingIds.has(pet.id)),
    );
    if (movable.length === 0) return { ok: true, moved: 0 };
    const movingIds = new Set(movable.map((pet) => pet.id));
    const bottomPadFor = (size) => (size * 9 * 30) / (16 * 360);
    const blocked = [];
    for (const pet of specs) {
      if (movingIds.has(pet.id)) continue;
      const state = petWindows.state.petStates.get(pet.id);
      if (state && state.size > 0) {
        blocked.push({
          id: pet.id,
          x: state.x + state.size / 2,
          y: state.y + (state.size * 9) / 32,
          size: state.size,
          bottomPad: state.bottomPad || bottomPadFor(state.size),
        });
      }
    }
    const points = planGroupingLayout(
      targetArea,
      center,
      movable.map((pet) => ({ id: pet.id, size: Number(pet.size) || 462 })),
      blocked,
    );
    if (!points) return { ok: false, reason: 'no-layout' };
    const appearanceDelays = createPetAppearanceStagger(points.map((point) => point.id));
    const payload = { points, durationMs: 260, appearanceDelays };
    for (const win of uniquePetWindows(petWindows)) sendToWindow(win, 'pet:grouping-gather', payload);
    return { ok: true, moved: points.length };
  };
}

module.exports = { createGroupingGatherer };
