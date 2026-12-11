'use strict';

/**
 * 原生窗口透明度淡出。
 *
 * 托盘隐藏会在写回配置后很快销毁 BrowserWindow，来不及走渲染端全屏渐隐通道；
 * 这里只操作 BrowserWindow.setOpacity，不改变显示层级状态，避免两条动画互相取消。
 *
 * @module dsh-pet/runtime/electron-helper/main/window-fade
 */

const { PET_VISIBILITY_FADE_MS } = require('../shared-core.js');
const TRAY_HIDE_FADE_MS = PET_VISIBILITY_FADE_MS;
const FADE_FRAME_MS = 16;

function canFade(win, platform) {
  return (
    platform !== 'linux' &&
    win &&
    typeof win.isDestroyed === 'function' &&
    !win.isDestroyed() &&
    typeof win.setOpacity === 'function'
  );
}

function animateWindowOpacity(
  win,
  {
    platform = process.platform,
    durationMs = TRAY_HIDE_FADE_MS,
    targetOpacity,
    direction,
    resolveOnDestroy,
    shouldContinue,
  },
) {
  if (!canFade(win, platform)) return Promise.resolve(false);
  if (typeof shouldContinue === 'function' && !shouldContinue()) return Promise.resolve(false);
  const target = Math.max(0, Math.min(1, Number.isFinite(Number(targetOpacity)) ? Number(targetOpacity) : 1));
  const startOpacity =
    typeof win.getOpacity === 'function'
      ? Math.max(0, Math.min(direction === 'out' ? 1 : target, Number(win.getOpacity())))
      : direction === 'out'
        ? 1
        : 0;
  const duration = Math.max(0, Number(durationMs) || 0);
  const alreadyAtTarget = direction === 'out' ? startOpacity <= target : startOpacity >= target;
  if (duration === 0 || alreadyAtTarget) {
    try {
      win.setOpacity(target);
      return Promise.resolve(true);
    } catch {
      return Promise.resolve(false);
    }
  }

  const startedAt = Date.now();
  // 先落一次当前透明度：动画的第一帧可能已经推进过，起点必须是确定值，
  // 否则调用方读到的第一个写值取决于帧调度延迟。
  try {
    win.setOpacity(startOpacity);
  } catch {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const tick = () => {
      if (win.isDestroyed()) {
        resolve(resolveOnDestroy);
        return;
      }
      if (typeof shouldContinue === 'function' && !shouldContinue()) {
        resolve(false);
        return;
      }
      const progress = Math.min(1, (Date.now() - startedAt) / duration);
      const eased = 1 - (1 - progress) ** 3;
      const next =
        direction === 'out'
          ? Math.max(target, startOpacity + (target - startOpacity) * eased)
          : Math.min(target, startOpacity + (target - startOpacity) * eased);
      try {
        win.setOpacity(next);
      } catch {
        resolve(false);
        return;
      }
      if (progress >= 1) {
        resolve(true);
        return;
      }
      setTimeout(tick, FADE_FRAME_MS);
    };
    tick();
  });
}

/**
 * 将窗口透明度从当前值平滑降到 0。
 *
 * @param win - Electron BrowserWindow。
 * @param options - 测试可覆盖的平台、时长与继续判定。
 * @returns 窗口实际执行完淡出时为 true。
 */
function fadeOutWindow(win, { platform = process.platform, durationMs = TRAY_HIDE_FADE_MS, shouldContinue } = {}) {
  return animateWindowOpacity(win, {
    platform,
    durationMs,
    targetOpacity: 0,
    direction: 'out',
    resolveOnDestroy: true,
    shouldContinue,
  });
}

/**
 * 将窗口透明度从当前值平滑升至目标值（默认 1）。
 *
 * @param win - Electron BrowserWindow。
 * @param options - 平台、时长、目标不透明度与继续判定。
 * @returns 窗口实际完成淡入时为 true。
 */
function fadeInWindow(
  win,
  { platform = process.platform, durationMs = TRAY_HIDE_FADE_MS, targetOpacity = 1, delayMs = 0, shouldContinue } = {},
) {
  const start = () =>
    animateWindowOpacity(win, {
      platform,
      durationMs,
      targetOpacity,
      direction: 'in',
      resolveOnDestroy: false,
      shouldContinue,
    });
  const delay = Math.max(0, Number(delayMs) || 0);
  if (delay === 0) return start();
  return new Promise((resolve) => {
    setTimeout(() => {
      if (!win || win.isDestroyed()) return resolve(false);
      resolve(start());
    }, delay);
  });
}

/** 取消尚未被配置重载销毁的托盘淡出，把窗口恢复到完全不透明。 */
function restoreWindowOpacity(win, { platform = process.platform } = {}) {
  if (!canFade(win, platform)) return false;
  try {
    win.setOpacity(1);
    return true;
  } catch {
    return false;
  }
}

module.exports = { TRAY_HIDE_FADE_MS, fadeOutWindow, fadeInWindow, restoreWindowOpacity };
