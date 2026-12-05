'use strict';

const WS_EX_TRANSPARENT = 0x00000020;
const WS_EX_TOOLWINDOW = 0x00000080;
const WS_EX_NOACTIVATE = 0x08000000;
const DESKTOP_SHELL_CLASSES = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd']);

function overlapSize(rect, bounds) {
  return {
    width: Math.min(rect.right, bounds.right) - Math.max(rect.left, bounds.left),
    height: Math.min(rect.bottom, bounds.bottom) - Math.max(rect.top, bounds.top),
  };
}

// Windows 最大化窗口的 GetWindowRect 在四边带约 8px 不可见 DWM 缩放边框，会越过屏缝伸进邻屏。
// Z 序遮挡检测要求交集宽高超过 20px，避免邻屏最大化窗口的 8px 边框把本屏窗口误判为非顶层。
const SEAM_BORDER_BLEED_PX = 20;

function overlapsBeyondSeamBorder(rect, bounds) {
  const size = overlapSize(rect, bounds);
  return size.width > SEAM_BORDER_BLEED_PX && size.height > SEAM_BORDER_BLEED_PX;
}

/** 最大化窗口必须至少覆盖目标显示器宽高各 50%，防止 8px 跨缝边框连带隐藏邻屏桌宠。 */
function isMaximizedOverDisplay(rect, bounds) {
  const size = overlapSize(rect, bounds);
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
  return size.width >= width * 0.5 && size.height >= height * 0.5;
}

/**
 * Non-interactive floating overlays must not prevent a fullscreen game from
 * being considered foreground. Transparent/hit-through overlays and tool
 * windows that cannot activate are informational layers, not primary windows.
 */
function isNonInteractiveOverlayStyle(extendedStyle) {
  const style = Number(extendedStyle) >>> 0;
  return (style & WS_EX_TRANSPARENT) !== 0 || ((style & WS_EX_TOOLWINDOW) !== 0 && (style & WS_EX_NOACTIVATE) !== 0);
}

/**
 * Read foreground-window and Lossless Scaling output-window state inside the existing Electron helper process.
 * This is loaded only when Windows fullscreen or maximized-window hiding is enabled, so the normal
 * display modes do not initialize the FFI binding or create a polling process.
 */
function createFullscreenWindowProbe({ screen } = {}) {
  if (process.platform !== 'win32') {
    throw new Error('Win32 fullscreen detection is only available on Windows.');
  }
  if (!screen || typeof screen.dipToScreenRect !== 'function') {
    throw new Error('Electron screen physical-coordinate conversion is unavailable.');
  }

  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  const dwmapi = koffi.load('dwmapi.dll');
  const Handle = koffi.pointer('DshPetFullscreenHandle', koffi.opaque());
  const Hwnd = koffi.alias('DshPetFullscreenHwnd', Handle);
  const Rect = koffi.struct('DshPetFullscreenRect', {
    left: 'int32_t',
    top: 'int32_t',
    right: 'int32_t',
    bottom: 'int32_t',
  });
  const EnumWindowsProc = koffi.proto(
    'int32_t __stdcall DshPetFullscreenEnumWindowsProc(DshPetFullscreenHwnd hWnd, void *lParam)',
  );

  const getForegroundWindow = user32.func('DshPetFullscreenHwnd __stdcall GetForegroundWindow()');
  const getWindow = user32.func('DshPetFullscreenHwnd __stdcall GetWindow(DshPetFullscreenHwnd hWnd, uint32_t uCmd)');
  const getWindowLong = user32.func('int32_t __stdcall GetWindowLongW(DshPetFullscreenHwnd hWnd, int32_t nIndex)');
  const getWindowRect = user32.func(
    'int32_t __stdcall GetWindowRect(DshPetFullscreenHwnd hWnd, _Out_ DshPetFullscreenRect *lpRect)',
  );
  const isWindowVisible = user32.func('int32_t __stdcall IsWindowVisible(DshPetFullscreenHwnd hWnd)');
  const isIconic = user32.func('int32_t __stdcall IsIconic(DshPetFullscreenHwnd hWnd)');
  const isZoomed = user32.func('int32_t __stdcall IsZoomed(DshPetFullscreenHwnd hWnd)');
  const dwmGetWindowAttribute = dwmapi.func(
    'int32_t __stdcall DwmGetWindowAttribute(DshPetFullscreenHwnd hWnd, uint32_t dwAttribute, _Out_ int32_t *pvAttribute, uint32_t cbAttribute)',
  );
  const enumWindows = user32.func('__stdcall', 'EnumWindows', 'int32_t', [koffi.pointer(EnumWindowsProc), 'void *']);
  const getClassNameWide = user32.func(
    'int32_t __stdcall GetClassNameW(DshPetFullscreenHwnd hWnd, _Out_ uint16_t *lpClassName, int32_t nMaxCount)',
  );
  const getWindowThreadProcessId = user32.func(
    'uint32_t __stdcall GetWindowThreadProcessId(DshPetFullscreenHwnd hWnd, _Out_ uint32_t *lpdwProcessId)',
  );
  const openProcess = kernel32.func(
    'DshPetFullscreenHandle __stdcall OpenProcess(uint32_t dwDesiredAccess, int32_t bInheritHandle, uint32_t dwProcessId)',
  );
  const queryFullProcessImageName = kernel32.func(
    'int32_t __stdcall QueryFullProcessImageNameW(DshPetFullscreenHandle hProcess, uint32_t dwFlags, _Out_ uint16_t *lpExeName, _Inout_ uint32_t *lpdwSize)',
  );
  const closeHandle = kernel32.func('int32_t __stdcall CloseHandle(DshPetFullscreenHandle hObject)');
  const DWMWA_CLOAKED = 14;
  const GW_HWNDPREV = 3;

  function isCloaked(hWnd) {
    const value = Buffer.alloc(4);
    return dwmGetWindowAttribute(hWnd, DWMWA_CLOAKED, value, value.length) === 0 && value.readInt32LE(0) !== 0;
  }

  function isVisibleWindow(hWnd) {
    return isWindowVisible(hWnd) && !isIconic(hWnd) && !isCloaked(hWnd);
  }

  function isCandidateWindow(hWnd) {
    if (!isVisibleWindow(hWnd)) return false;
    const extendedStyle = getWindowLong(hWnd, -20) >>> 0;
    return (extendedStyle & (WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)) === 0;
  }

  function overlaps(rect, bounds) {
    const size = overlapSize(rect, bounds);
    return size.width > 0 && size.height > 0;
  }

  function physicalDisplays(displayBounds) {
    return displayBounds.map((bounds, index) => {
      let rect;
      try {
        rect = screen.dipToScreenRect(null, {
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
        });
      } catch {
        const error = new Error('Display coordinate conversion failed.');
        error.code = 'DSH_DISPLAY_COORDINATE_CONVERSION_FAILED';
        throw error;
      }
      if (
        !rect ||
        ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
        rect.width <= 0 ||
        rect.height <= 0
      ) {
        const error = new Error('Display coordinate conversion returned invalid bounds.');
        error.code = 'DSH_DISPLAY_COORDINATE_CONVERSION_FAILED';
        throw error;
      }
      return {
        index,
        rect: {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          left: rect.x,
          top: rect.y,
          right: rect.x + rect.width,
          bottom: rect.y + rect.height,
        },
      };
    });
  }

  function isTopmostOnDisplay(hWnd, bounds, petWindowHandles) {
    // GetWindow(GW_HWNDPREV) walks toward windows above this one in Z order. Ignore only
    // this helper's pet windows: settings and other app windows in the same process still count.
    let above = getWindow(hWnd, GW_HWNDPREV);
    for (let count = 0; above && count < 512; count++, above = getWindow(above, GW_HWNDPREV)) {
      try {
        if (petWindowHandles.has(above) || !isVisibleWindow(above)) continue;
        if (DESKTOP_SHELL_CLASSES.has(readClassName(above))) continue;
        if (isNonInteractiveOverlayStyle(getWindowLong(above, -20))) continue;
        const rect = {};
        if (getWindowRect(above, rect) && overlapsBeyondSeamBorder(rect, bounds)) return false;
      } catch {
        // A transient window must not prevent considering the fullscreen candidate.
      }
    }
    return true;
  }

  function displayIndexesAtTop(hWnd, rect, displays, requireFullDisplay = false, petWindowHandles = new Set()) {
    const indexes = [];
    for (const display of displays) {
      const { index, rect: bounds } = display;
      if (!overlaps(rect, bounds)) continue;
      const width = bounds.right - bounds.left;
      const height = bounds.bottom - bounds.top;
      if (requireFullDisplay) {
        const tolerance = Math.max(10, Math.round(Math.min(width, height) * 0.03));
        if (
          Math.abs(rect.left - bounds.left) > tolerance ||
          Math.abs(rect.top - bounds.top) > tolerance ||
          Math.abs(rect.right - bounds.right) > tolerance ||
          Math.abs(rect.bottom - bounds.bottom) > tolerance
        ) {
          continue;
        }
      } else if (!isMaximizedOverDisplay(rect, bounds)) {
        continue;
      }
      if (isTopmostOnDisplay(hWnd, bounds, petWindowHandles)) indexes.push(index);
    }
    return indexes;
  }

  function readClassName(hWnd) {
    const buffer = Buffer.alloc(512);
    const length = getClassNameWide(hWnd, buffer, buffer.length / 2);
    return length > 0 ? buffer.toString('utf16le', 0, length * 2) : '';
  }

  function readProcessName(processId, processNameCache) {
    if (!processId) return '';
    const cached = processNameCache.get(processId);
    if (cached) return cached;

    const processHandle = openProcess(0x1000, 0, processId);
    if (!processHandle) return '';
    try {
      const buffer = Buffer.alloc(2048);
      const length = Buffer.alloc(4);
      length.writeUInt32LE(buffer.length / 2);
      if (!queryFullProcessImageName(processHandle, 0, buffer, length)) return '';
      const charsWritten = length.readUInt32LE(0);
      const imagePath = buffer.toString('utf16le', 0, charsWritten * 2);
      const separator = Math.max(imagePath.lastIndexOf('\\'), imagePath.lastIndexOf('/'));
      const processName = imagePath.slice(separator + 1).replace(/\.exe$/i, '');
      if (processName) {
        if (processNameCache.size >= 128) processNameCache.clear();
        processNameCache.set(processId, processName);
      }
      return processName;
    } finally {
      try {
        closeHandle(processHandle);
      } catch {}
    }
  }

  function readForegroundWindow(displayBounds = [], petWindowHandles = new Set()) {
    const displays = physicalDisplays(displayBounds);
    const hWnd = getForegroundWindow();
    if (!hWnd || !isCandidateWindow(hWnd)) return null;

    const rect = {};
    if (!getWindowRect(hWnd, rect)) return null;
    const fullscreenDisplayIndexes = displayIndexesAtTop(hWnd, rect, displays, true, petWindowHandles);
    const maximizedDisplayIndexes = displayIndexesAtTop(hWnd, rect, displays, false, petWindowHandles);

    return {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      className: readClassName(hWnd),
      isMaximized: Boolean(isZoomed(hWnd)),
      isTopmost: Boolean(getWindowLong(hWnd, -20) & 0x8),
      fullscreenDisplayIndexes,
      maximizedDisplayIndexes,
    };
  }

  function enumerateOccludingWindows(
    displayBounds = [],
    petWindowHandles = new Set(),
    { includeMaximized = false, includeLosslessScaling = false } = {},
  ) {
    const fullscreen = [];
    const maximized = [];
    const losslessScaling = [];
    const handles = [];
    const processNameCache = new Map();
    const displays = physicalDisplays(displayBounds);
    // Keep the native EnumWindows callback deliberately trivial. Calling other
    // user32/kernel32 functions from inside a Koffi callback can stall Electron's
    // browser thread on some Windows window stacks. Snapshot handles first, then
    // inspect them after EnumWindows has returned.
    const callback = (hWnd) => {
      if (hWnd) handles.push(hWnd);
      return 1;
    };

    if (!enumWindows(callback, null)) throw new Error('EnumWindows failed while checking occluding windows.');

    for (const hWnd of handles) {
      try {
        if (!isCandidateWindow(hWnd)) continue;
        const rect = {};
        if (!getWindowRect(hWnd, rect)) continue;
        const fullDisplayIndexes = displayIndexesAtTop(hWnd, rect, displays, true, petWindowHandles);
        const zoomed = includeMaximized && Boolean(isZoomed(hWnd));
        if (fullDisplayIndexes.length === 0 && !zoomed) continue;

        const className = readClassName(hWnd);
        if (DESKTOP_SHELL_CLASSES.has(className)) continue;

        if (fullDisplayIndexes.length > 0) {
          const rectCopy = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
          fullscreen.push({ className, rect: rectCopy, displayIndexes: fullDisplayIndexes });
          if (includeLosslessScaling) {
            let processName = '';
            const matchesClass = className.toLowerCase().includes('losslessscaling');
            if (!matchesClass) {
              const processIdBuffer = Buffer.alloc(4);
              getWindowThreadProcessId(hWnd, processIdBuffer);
              processName = readProcessName(processIdBuffer.readUInt32LE(0), processNameCache);
            }
            if (matchesClass || processName.toLowerCase().includes('losslessscaling')) {
              losslessScaling.push({ className, processName, rect: rectCopy, displayIndexes: fullDisplayIndexes });
            }
          }
        }
        if (zoomed) {
          const maxDisplayIndexes = displayIndexesAtTop(hWnd, rect, displays, false, petWindowHandles);
          if (maxDisplayIndexes.length > 0) {
            maximized.push({
              className,
              rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
              displayIndexes: maxDisplayIndexes,
            });
          }
        }
      } catch {
        // A transient window or an inaccessible process must not affect other windows.
      }
    }
    return { fullscreen, maximized, losslessScaling };
  }

  return {
    readForegroundWindow,
    enumerateOccludingWindows,
  };
}

module.exports = {
  DESKTOP_SHELL_CLASSES,
  createFullscreenWindowProbe,
  isNonInteractiveOverlayStyle,
  isMaximizedOverDisplay,
  overlapsBeyondSeamBorder,
};
