'use strict';

/** 构造单窗与舞台窗创建时共用的宠物、几何和 renderer 启动参数。 */
const { DEFAULT_CONFIG_URL, clampDesktopPetSize } = require('./desktop-config.js');

/** 根据当前显示器与平台构造桌面几何。 */
function buildCurrentDeskGeometry(buildDeskGeometry, screen) {
  return buildDeskGeometry(screen.getAllDisplays(), screen.getPrimaryDisplay().id, process.platform);
}

/** 读取宿主透传的桌面宠物清单；未提供时创建默认桌宠。 */
function petsFromEnv({ includeIndex = false } = {}) {
  try {
    const arr = JSON.parse(process.env.DSH_PET_PETS || '');
    if (Array.isArray(arr)) {
      return arr.map((pet, index) => {
        const id = String(pet?.id ?? `pet-${index}`);
        return {
          id,
          size: clampDesktopPetSize(pet?.size, id),
        };
      });
    }
  } catch {
    /* fallthrough */
  }
  return [includeIndex ? { id: 'main', size: 462, index: 0 } : { id: 'main', size: 462 }];
}

/** 构造 renderer 首帧使用的配置地址、桌面模式与显示器几何参数。 */
function buildCommonWindowQuery({ isBridge, openTarget, scale, geo }) {
  const currentOpenTarget = typeof openTarget === 'function' ? openTarget() : openTarget;
  return {
    configUrl: process.env.DSH_PET_CONFIG_URL || DEFAULT_CONFIG_URL,
    bridge: isBridge ? '1' : '0',
    openTarget: currentOpenTarget,
    scale: String(scale),
    workAreaW: String(geo.hull.width),
    workAreaH: String(geo.hull.height),
    workAreaX: String(geo.hull.x),
    workAreaY: String(geo.hull.y),
    areas: JSON.stringify(geo.areas),
    workAreas: JSON.stringify(geo.workAreas),
    topInsetRatio: String(geo.topInsetRatio),
    panels: JSON.stringify(geo.panels),
    primaryIndex: String(geo.primaryIndex),
  };
}

module.exports = { buildCommonWindowQuery, buildCurrentDeskGeometry, petsFromEnv };
