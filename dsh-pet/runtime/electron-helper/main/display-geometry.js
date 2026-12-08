'use strict';

const { rectanglesIntersect, rectAtPoint } = require('../shared-core.js');

function formatRectList(rects) {
  if (!Array.isArray(rects)) return '';
  return rects
    .map((rect) => `${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.width)},${Math.round(rect.height)}`)
    .sort()
    .join('|');
}

/** 生成显示器几何快照的稳定签名。 */
function geometrySignature(geo) {
  const box = geo?.hull;
  if (!box) return '';
  const viewPart = `${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)},${Math.round(box.height)}`;
  return `${viewPart}#${formatRectList(geo.areas)}#${formatRectList(geo.workAreas)}`;
}

/** 判断两个有效矩形是否相交。 */
function rectsIntersect(a, b) {
  if (!a || !b) return false;
  if (!(a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0)) return false;
  return rectanglesIntersect(a, b);
}

/** 判断矩形是否与任一活动显示器相交。 */
function rectIntersectsAnyDisplay(rect, displays) {
  if (!Array.isArray(displays) || displays.length === 0) return false;
  for (const display of displays) {
    if (display && display.bounds && rectsIntersect(rect, display.bounds)) return true;
  }
  return false;
}

/** 判断点是否落在任一半开矩形区域内。 */
function findContainingRect(x, y, rects) {
  if (!Array.isArray(rects) || rects.length === 0) return null;
  return rectAtPoint(rects, x, y);
}

function pointInRects(x, y, rects) {
  return findContainingRect(x, y, rects) !== null;
}

/** 丢弃无效区域并裁整到非负窗口坐标。 */
function normalizeRectList(list, maxW, maxH) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (!item) continue;
    const rawX = Number(item.x);
    const rawY = Number(item.y);
    const rawW = Number(item.width);
    const rawH = Number(item.height);
    if (![rawX, rawY, rawW, rawH].every(Number.isFinite) || rawW <= 0 || rawH <= 0) continue;
    const x0 = Math.max(0, Math.floor(rawX));
    const y0 = Math.max(0, Math.floor(rawY));
    const x1 = Number.isFinite(maxW) ? Math.min(Math.round(maxW), Math.ceil(rawX + rawW)) : Math.ceil(rawX + rawW);
    const y1 = Number.isFinite(maxH) ? Math.min(Math.round(maxH), Math.ceil(rawY + rawH)) : Math.ceil(rawY + rawH);
    if (x1 > x0 && y1 > y0) {
      out.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
    }
  }
  return out;
}

/**
 * 若设置窗口顶部可抓区域仍可见则返回 null，否则将窗口缩放并居中到活动主屏工作区。
 *
 * @param bounds - 当前窗口矩形。
 * @param displays - 活动显示器及其工作区。
 * @param primaryWorkArea - 主屏工作区；缺省时回退到首个显示器。
 * @returns 新窗口矩形；无需修正或没有有效工作区时返回 null。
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
  for (const display of list) {
    const workArea = display && (display.workArea || display.bounds);
    if (!workArea) continue;
    const overlapX = Math.min(bounds.x + bounds.width, workArea.x + workArea.width) - Math.max(bounds.x, workArea.x);
    const overlapY = Math.min(bounds.y + grabHeight, workArea.y + workArea.height) - Math.max(bounds.y, workArea.y);
    if (overlapX >= minVisibleW && overlapY >= minVisibleH) return null;
  }
  const fallback = primaryWorkArea || list[0]?.workArea || list[0]?.bounds;
  if (!fallback || !(fallback.width > 0 && fallback.height > 0)) return null;
  const width = Math.min(Math.round(bounds.width), Math.round(fallback.width));
  const height = Math.min(Math.round(bounds.height), Math.round(fallback.height));
  const x = Math.round(fallback.x + Math.max(0, (fallback.width - width) / 2));
  const y = Math.round(fallback.y + Math.max(0, (fallback.height - height) / 2));
  return { x, y, width, height };
}

module.exports = {
  geometrySignature,
  rectsIntersect,
  rectIntersectsAnyDisplay,
  findContainingRect,
  pointInRects,
  normalizeRectList,
  clampWindowToActiveDisplays,
};
