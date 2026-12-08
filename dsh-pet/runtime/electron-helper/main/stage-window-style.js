'use strict';
/** 让每屏透明舞台窗避开 Chromium 遮挡误判，并提供扩展样式不可用时的透明度回退。 */

const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x00000080;
const WS_EX_APPWINDOW = 0x00040000;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOZORDER = 0x0004;
const SWP_NOACTIVATE = 0x0010;
const SWP_FRAMECHANGED = 0x0020;
const STAGE_FALLBACK_OPACITY = 254 / 255;

let win32ToolStyleApi;

function getWin32ToolStyleApi() {
  if (win32ToolStyleApi !== undefined) return win32ToolStyleApi;
  if (process.platform !== 'win32') {
    win32ToolStyleApi = null;
    return null;
  }
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    win32ToolStyleApi = {
      getWindowLong: user32.func('int32_t __stdcall GetWindowLongW(uintptr_t hWnd, int32_t nIndex)'),
      setWindowLong: user32.func('int32_t __stdcall SetWindowLongW(uintptr_t hWnd, int32_t nIndex, int32_t dwNewLong)'),
      setWindowPos: user32.func(
        'int32_t __stdcall SetWindowPos(uintptr_t hWnd, uintptr_t hWndInsertAfter, int32_t X, int32_t Y, int32_t cx, int32_t cy, uint32_t uFlags)',
      ),
    };
  } catch (error) {
    console.warn(
      '[dsh-pet stage] win32 WS_EX_TOOLWINDOW init failed, falling back to opacity:',
      String(error?.message || error),
    );
    win32ToolStyleApi = null;
  }
  return win32ToolStyleApi;
}

/** 确保 Windows 舞台窗使用工具窗口扩展样式；无法设置时用近乎不透明回退规避遮挡误判。 */
function ensureStageToolWindowStyle(win) {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return false;
  const api = getWin32ToolStyleApi();
  if (!api) {
    try {
      if (
        typeof win.setOpacity === 'function' &&
        (typeof win.getOpacity !== 'function' || win.getOpacity() > STAGE_FALLBACK_OPACITY)
      ) {
        win.setOpacity(STAGE_FALLBACK_OPACITY);
      }
    } catch {
      /* The opacity fallback is best-effort when the native window has already closed. */
    }
    return false;
  }
  const buf = win.getNativeWindowHandle();
  if (!buf || buf.length < 4) return false;
  try {
    const hwnd = buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0));
    if (hwnd === 0n) return false;
    const cur = api.getWindowLong(hwnd, GWL_EXSTYLE) >>> 0;
    // Chromium 的全屏遮挡跟踪会跳过 TOOLWINDOW；舞台仍需置顶，但不能被误判为被覆盖。
    const next = ((cur | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW) >>> 0;
    if (next === cur) return true;
    api.setWindowLong(hwnd, GWL_EXSTYLE, next | 0);
    api.setWindowPos(hwnd, 0n, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    return true;
  } catch (error) {
    console.warn('[dsh-pet stage] apply WS_EX_TOOLWINDOW failed:', String(error?.message || error));
    return false;
  }
}

module.exports = { STAGE_FALLBACK_OPACITY, ensureStageToolWindowStyle };
