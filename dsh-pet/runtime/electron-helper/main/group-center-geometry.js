'use strict';

const { resolveRect } = require('../shared-core.js');

/** 返回包含点的显示器；点落在屏幕间隙时选择最近的显示器。 */
function areaAtOrNearest(areas, x, y) {
  return resolveRect(areas, x, y);
}

/** 随机选择一个显示器，再在其矩形范围内均匀选择桌面坐标。 */
function randomPointInAreas(areas) {
  if (!Array.isArray(areas) || areas.length === 0) return null;
  const area = areas[Math.floor(Math.random() * areas.length)];
  return { x: area.x + Math.random() * area.width, y: area.y + Math.random() * area.height };
}

/** 将桌面坐标转换为由整个显示器布局包围盒定义的归一化坐标。 */
function normalizePointToHull(point, hull) {
  if (!point || hull.width <= 0 || hull.height <= 0) return undefined;
  return {
    x: Math.min(1, Math.max(0, (point.x - hull.x) / hull.width)),
    y: Math.min(1, Math.max(0, (point.y - hull.y) / hull.height)),
  };
}

module.exports = { areaAtOrNearest, normalizePointToHull, randomPointInAreas };
