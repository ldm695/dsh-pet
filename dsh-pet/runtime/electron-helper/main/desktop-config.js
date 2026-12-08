'use strict';

/** 本地默认配置 URL；未注入 DSH_PET_CONFIG_URL 时用于推导 origin / 渲染端默认地址。 */
const DEFAULT_CONFIG_URL = 'http://127.0.0.1:3080/dsh-pet-7340/config';
/** 单只桌宠画框尺寸安全上限（px），防止异常配置触发巨型透明窗 OOM 崩溃。 */
const MAX_DESKTOP_PET_SIZE = 2048;
/** 单个桌面透明窗口任一边的物理/逻辑安全上限（px）。 */
const MAX_DESKTOP_WINDOW_DIM = 8192;
const { isDesktopVisible } = require('../shared-core.js');

/** 将宠物尺寸钳制在安全范围内；异常超大值记录告警，避免 Chromium 合成器 OOM。 */
function clampDesktopPetSize(rawSize, petId = '') {
  const size = Number(rawSize);
  if (!Number.isFinite(size) || size <= 0) return 462;
  if (size > MAX_DESKTOP_PET_SIZE) {
    console.warn(
      `[dsh-pet-desktop-helper] pet size clamped${petId ? ` (${petId})` : ''}: ${size} -> ${MAX_DESKTOP_PET_SIZE}`,
    );
    return MAX_DESKTOP_PET_SIZE;
  }
  return size;
}

/** 将透明窗宽/高钳制在安全上限内，防止极端参数触发分层窗口内存耗尽。 */
function clampWindowDimensions(width, height) {
  const w = Math.max(1, Math.min(MAX_DESKTOP_WINDOW_DIM, Math.round(Number(width) || 1)));
  const h = Math.max(1, Math.min(MAX_DESKTOP_WINDOW_DIM, Math.round(Number(height) || 1)));
  return { width: w, height: h };
}

/** 从宿主 /config 成品聚合中抽取需要桌面窗口的宠物规格。 */
function desktopPetSpecsFromConfig(merged) {
  const specs = [];
  if (!merged || typeof merged !== 'object') return specs;
  for (const entry of Object.values(merged)) {
    if (!entry || !Array.isArray(entry.pets)) continue;
    for (const pet of entry.pets) {
      if (!pet || !isDesktopVisible(pet.display)) continue;
      const id = String(pet.id || '').trim();
      if (!id) continue;
      specs.push({
        id,
        size: clampDesktopPetSize(pet.size, id),
        index: specs.length,
        desktopFixedEnabled: pet.desktopFixedEnabled === true,
        desktopHorizontalOnly: pet.desktopHorizontalOnly === true,
      });
    }
  }
  return specs;
}

function displayPriorityFromConfig(merged) {
  const value = merged?.main?.petDisplayPriority;
  return typeof value === 'string' && value ? value : 'always-on-top';
}

/** 从宿主配置中读取桌面聚集运行状态。 */
function desktopGroupingConfigFromConfig(merged, pets) {
  return {
    pets,
    groupingEnabled: merged?.main?.groupingEnabled === true,
    confineToScreen: merged?.main?.confineToScreen === true,
    fixedCenterEnabled: merged?.main?.groupingFixedCenterEnabled === true,
    fixedCenter: merged?.main?.groupingFixedCenter,
    centerIntervalSec: Number(merged?.main?.groupingCenterIntervalSec) || 3600,
  };
}

module.exports = {
  DEFAULT_CONFIG_URL,
  MAX_DESKTOP_PET_SIZE,
  MAX_DESKTOP_WINDOW_DIM,
  clampDesktopPetSize,
  clampWindowDimensions,
  desktopPetSpecsFromConfig,
  displayPriorityFromConfig,
  desktopGroupingConfigFromConfig,
  isDesktopVisible,
};
