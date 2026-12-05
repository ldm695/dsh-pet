'use strict';
const { BrowserWindow, desktopCapturer } = require('electron');
const { decideWindowIgnore } = require('../pointer-target.js');
const { registerGroupPickerIpc } = require('./group-picker.js');
const { registerMenuWindowIpc } = require('./menu-window.js');
const { isDesktopRunning, openDesktopApp } = require('./desktop-app-launcher.js');
const { resolveDshWebUrl } = require('./dsh-web-target.js');
const { createDshWebLauncher } = require('./dsh-web-launcher.js');
const { createStandaloneSettingsWindowController } = require('./settings-window.js');
const { registerStandaloneAiStatusIpc } = require('./standalone-ai-status.js');
const { sendToWindow, uniquePetWindows } = require('./window-send.js');
const { DEFAULT_CONFIG_URL, clampWindowDimensions } = require('./desktop-config.js');
const { registerPetPackImportIpc, registerPetPackRemovalIpc } = require('./pet-pack-import.js');
/**
 * 渲染端到主进程的 ipc：窗口跟随、飞行状态、碰撞转发、穿透翻转、输入租约与「打开工作台」菜单动作。
 *
 * 唯一的窗口状态入口是 windows 模块导出的方法与 state；本模块不自己存任何状态。
 * @module dsh-pet/runtime/electron-helper/main/ipc
 */

/**
 * 注册全部 ipc 处理器。
 *
 * @param deps.ipcMain - Electron ipcMain。
 * @param deps.petWindows - 窗口能力（state 与方法）。
 * @param deps.shell - Electron shell（打开站点）。
 * @param deps.openTarget - 菜单首项的去向：desktop 唤起桌面应用，standalone 在 Helper 窗口打开设置，其余交给默认浏览器。
 */
function registerIpc({
  app,
  ipcMain,
  dialog,
  petDir,
  petWindows,
  shell,
  screen,
  topologyGuard = null,
  settingsDpiScale,
  openTarget,
  getAuthority = () => null,
  workStatusAssignments = null,
  getGroupingCenter = async () => null,
  reloadHost = async () => {},
  persistGroupingCenter = async () => {},
  applySavedConfig = async () => ({ ok: false, message: '当前环境不支持即时应用配置' }),
  restartApp = async () => ({ ok: false, message: '当前环境不支持自动重启应用' }),
  autoStart = {
    getStatus: async () => ({ supported: false, available: false, enabled: false }),
    setEnabled: async () => ({ ok: false, enabled: false, message: '当前环境不支持开机自启动' }),
  },
  canQuit = async () => false,
  quitApp = () => {},
}) {
  const settingsWindow = createStandaloneSettingsWindowController({
    app,
    screen,
    settingsDpiScale,
    getAuthenticatedUrl: () => getAuthority()?.settingsUrl || process.env.DSH_PET_SITE_URL || '',
    onConfigSavedAndClosed: reloadHost,
  });
  registerPetPackImportIpc({ ipcMain, dialog, settingsWindow, petDir });
  registerPetPackRemovalIpc({ ipcMain, shell, settingsWindow, petDir, reloadHost });
  const groupPicker = registerGroupPickerIpc({
    app,
    ipcMain,
    screen,
    settingsDpiScale,
    petWindows,
    settingsWindow,
    getGroupingCenter,
    persistGroupingCenter,
  });
  ipcMain.handle('pet:grouping-center-show', async (event, payload) => {
    if (!settingsWindow.isSender(event)) return { ok: false, reason: 'forbidden' };
    return groupPicker.showCenter(payload);
  });
  const getOpenTarget = () => getAuthority()?.openTarget || openTarget;
  registerStandaloneAiStatusIpc({
    ipcMain,
    petWindows,
    getOpenTarget,
    getAuthenticatedUrl: () => getAuthority()?.settingsUrl || process.env.DSH_PET_SITE_URL || '',
    openTarget,
  });
  const menuWindow = registerMenuWindowIpc({ ipcMain, screen, petWindows });
  petWindows.setExternalMoveSuppressor?.((win) =>
    Boolean(topologyGuard?.isExternalMoveSuppressed() || menuWindow.isExpanded(win)),
  );
  petWindows.setMenuExpandedChecker?.((win) => menuWindow.isExpanded(win));
  const dshWebLauncher = createDshWebLauncher({ shell });
  const settingsOrigin = new URL(process.env.DSH_PET_CONFIG_URL || DEFAULT_CONFIG_URL).origin;
  let cachedDisplays = null;
  const invalidateDisplaysCache = () => {
    cachedDisplays = null;
  };
  if (screen && typeof screen.on === 'function') {
    screen.on('display-added', invalidateDisplaysCache);
    screen.on('display-removed', invalidateDisplaysCache);
    screen.on('display-metrics-changed', invalidateDisplaysCache);
  }
  const getCachedDisplays = () => {
    if (cachedDisplays === null) {
      cachedDisplays = typeof screen?.getAllDisplays === 'function' ? screen.getAllDisplays() : [];
    }
    return cachedDisplays;
  };
  const findPetId = (win) =>
    petWindows.state.windowToPetId?.get(win.id) ??
    [...petWindows.state.windows.keys()].find((id) => petWindows.state.windows.get(id) === win);
  app?.on?.('before-quit', () => dshWebLauncher.stop());

  ipcMain.handle('pet:settings-consume-confine-notice', (event) => {
    return settingsWindow.isSender(event) && settingsWindow.consumeConfineAutoDisabledNotice();
  });

  ipcMain.on('pet:settings-config-saved', (event) => {
    if (settingsWindow.isSender(event)) settingsWindow.markConfigSaved();
  });
  ipcMain.handle('pet:settings-apply-config', async (event) => {
    if (!settingsWindow.isSender(event)) return { ok: false, message: 'forbidden' };
    try {
      const result = await applySavedConfig();
      settingsWindow.markConfigApplied();
      return result;
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle('pet:settings-restart-app', async (event) => {
    if (!settingsWindow.isSender(event)) return { ok: false, message: 'forbidden' };
    try {
      return await restartApp();
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle('pet:settings-get-auto-start', async (event) => {
    if (!settingsWindow.isSender(event)) return { supported: false, available: false, enabled: false };
    return autoStart.getStatus();
  });
  ipcMain.handle('pet:settings-set-auto-start', async (event, enabled) => {
    if (!settingsWindow.isSender(event)) return { ok: false, enabled: false, message: 'forbidden' };
    if (typeof enabled !== 'boolean') return { ok: false, enabled: false, message: 'invalid auto-start value' };
    try {
      return await autoStart.setEnabled(enabled);
    } catch (error) {
      return { ok: false, enabled: false, message: error instanceof Error ? error.message : String(error) };
    }
  });

  // 宠物窗口跟随：renderer 逐帧上报窗口内容区位置/尺寸
  ipcMain.on('pet:set-bounds', (event, bounds) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    if (menuWindow.isExpanded(win)) return;
    const x = Number(bounds?.x);
    const y = Number(bounds?.y);
    const width = Number(bounds?.width);
    const height = Number(bounds?.height);
    if (![x, y, width, height].every(Number.isFinite)) return;
    // 去重必须比较我们上一次请求的值，绝不能拿 win.getContentBounds() 的回读值来比：
    // 跨缩放屏的 DIP↔物理往返有向外取整与原点舍入，读回值永远不等于设定值，去重就永远不生效。
    const clampedSize = clampWindowDimensions(width, height);
    const rect = { x: Math.round(x), y: Math.round(y), width: clampedSize.width, height: clampedSize.height };
    const key = rect.x + ',' + rect.y + ',' + rect.width + ',' + rect.height;
    if (topologyGuard?.isPending()) {
      topologyGuard.deferBounds(win.id, rect);
      return;
    }
    const canMoveWindow = !topologyGuard || topologyGuard.canApplyBounds(rect, getCachedDisplays());
    if (canMoveWindow && petWindows.state.lastRequestedBounds.get(win.id) !== key) {
      petWindows.state.lastRequestedBounds.set(win.id, key);
      petWindows.markProgrammaticBounds?.(win, rect);
      win.setContentBounds(rect, false);
    }
    // Keep the native window region aligned with its live position. This clips only the pixels
    // over displays suppressed by the current display-priority mode.
    petWindows.updateWindowDisplayShape(win, rect);
    // 窗口原点到本体原点的距离（左/上）：命中区判定的依据。它不再恒等于余量——窗口被系统钳回
    // 工作区后本体在窗口内的偏移变大，右侧只剩「窗口宽 − 本体宽 − 左偏移」，一并算出并记下。
    const ml = Number(bounds?.marginL);
    const mt = Number(bounds?.marginT);
    const bodyWidth = Number(bounds?.size);
    if (Number.isFinite(ml) && Number.isFinite(mt) && Number.isFinite(bodyWidth)) {
      petWindows.state.winMargins.set(win.id, { l: ml, t: mt, r: rect.width - ml - bodyWidth });
    }
    // 碰撞站场的位置必须用包围盒左上角（渲染端显式上报 boxX/boxY）：窗口坐标 = 包围盒 − margin，
    // 直接拿窗口坐标会让跨窗检测整体错位。
    const petId = findPetId(win);
    if (petId) {
      const bx = Number(bounds?.boxX);
      const by = Number(bounds?.boxY);
      const size = Number(bounds?.size);
      const bottomPad = Number(bounds?.bottomPad);
      const vx = Number(bounds?.vx);
      const vy = Number(bounds?.vy);
      // 位置 + 尺寸 + 速度一并登记：set-bounds 每次位置变化都会触发，带上尺寸静止宠物才能被
      // 跨窗碰撞检测看见；速度取渲染端上报值（飞行中实时、静止/拖拽 = 0），落地后不残留旧速度。
      petWindows.updatePetState(petId, {
        x: Number.isFinite(bx) ? bx : x,
        y: Number.isFinite(by) ? by : y,
        size: Number.isFinite(size) && size > 0 ? size : petWindows.state.petStates.get(petId)?.size || 0,
        bottomPad:
          Number.isFinite(bottomPad) && bottomPad > 0
            ? bottomPad
            : petWindows.state.petStates.get(petId)?.bottomPad || 0,
        vx: Number.isFinite(vx) ? vx : 0,
        vy: Number.isFinite(vy) ? vy : 0,
      });
    }
  });

  // 碰撞结果转发：飞行方窗口检测到撞到 targetId → 把动量结果（目标新初速）转发给目标窗口
  ipcMain.on('pet:collide-result', (event, payload) => {
    const targetId = payload && typeof payload === 'object' ? String(payload.targetId || '') : '';
    const vx = Number(payload?.vx);
    const vy = Number(payload?.vy);
    if (!targetId || !Number.isFinite(vx) || !Number.isFinite(vy)) return;
    const targetWin = petWindows.state.windows.get(targetId);
    sendToWindow(targetWin, 'pet:hit', { targetId, vx, vy });
  });

  // 每屏一窗舞台模式（DSH_PET_STAGE_MODE=per-display）专用通道
  if (petWindows.isStageMode) {
    ipcMain.on('pet:stage-claim-pets', (event, petIds) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || win.isDestroyed()) return;
      petWindows.claimStagePets(win, petIds);
      workStatusAssignments?.markStageClaimed(win, petIds);
    });
    ipcMain.on('pet:stage-regions', (event, payload) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (win && !win.isDestroyed()) petWindows.updateStageRegions(win, payload);
    });
    ipcMain.on('pet:stage-interactive', (event, interactive) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (win && !win.isDestroyed()) petWindows.setWindowIgnore(win, !interactive);
    });
    ipcMain.on('pet:stage-transfer', (event, payload) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || win.isDestroyed()) return;
      const petId = typeof payload?.petId === 'string' ? payload.petId : '';
      const held = workStatusAssignments?.beginStageTransfer(petId) === true;
      const transferred = petWindows.transferPet(win, payload);
      if (!transferred && held) workStatusAssignments.finishStageTransfer(petId);
    });
    ipcMain.on('pet:stage-drag-ghost', (event, payload) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (win && !win.isDestroyed()) petWindows.relayDragGhost(win, payload);
    });
    ipcMain.on('pet:stage-ghost-input', (event, payload) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (win && !win.isDestroyed()) petWindows.relayGhostInput(win, payload);
    });
    ipcMain.on('pet:stage-pet-state', (event, payload) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      const petId = typeof payload?.petId === 'string' ? payload.petId : '';
      if (!win || win.isDestroyed() || !petId || petWindows.state.windows.get(petId) !== win) return;
      petWindows.updatePetState(petId, {
        x: Number(payload.x) || 0,
        y: Number(payload.y) || 0,
        size: Number(payload.size) || 0,
        bottomPad: Number(payload.bottomPad) || 0,
        vx: Number(payload.vx) || 0,
        vy: Number(payload.vy) || 0,
      });
    });
  }

  // 点击穿透翻转：渲染端在光标进出身体命中区时上报；穿透期间仍保留 forward。
  // 兜底轮询也走同一个出口 setWindowIgnore，两条通道共享同一份镜像状态。
  ipcMain.on('pet:set-interactive', (event, interactive) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    const input = petWindows.state.inputRegions.get(win.id);
    // 渲染端的旧 menuOpen/chatOpen 守卫会请求整窗可交互；这里按真实光标和控件矩形裁定。
    const ignoring =
      interactive && input && petWindows.state.inputBusy.get(win.id)
        ? decideWindowIgnore(
            win.getContentBounds(),
            screen.getCursorScreenPoint(),
            false,
            true,
            0,
            input,
            petWindows.state.winMargins.get(win.id),
          )
        : !interactive;
    petWindows.setWindowIgnore(win, ignoring);
  });

  // 拖拽持有完整输入租约；菜单/对话则由 petWindows.state.inputRegions 把交互限制在实际控件矩形内。
  // 这里只存标记、不直接翻窗口——唯一出口仍是 setWindowIgnore，否则两条通道会抢着翻同一个窗口。
  ipcMain.on('pet:input-busy', (event, busy) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    petWindows.state.inputBusy.set(win.id, !!busy);
  });

  ipcMain.on('pet:input-regions', (event, input) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed() || !input || !Array.isArray(input.rects)) return;
    const rects = input.rects.filter(
      (r) => r && [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0,
    );
    petWindows.state.inputRegions.set(win.id, { dragging: input.dragging === true, rects });
  });

  // 文本输入框拿到 DOM 焦点不等于窗口拿到键盘焦点：窗口是 showInactive 显示的，从不主动请求焦点，
  // 于是光标在闪、按键却落到上一个窗口（Linux/X11 上必现）。这里补一次激活请求；
  // 已聚焦或已销毁时跳过，避免把焦点从别的应用抢过来。
  ipcMain.on('pet:request-keyboard-focus', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed() || win.isFocused()) return;
    win.focus();
    win.webContents.focus();
  });

  // 宠物右键菜单的「打开工作台」按宿主形态唤起桌面窗口或交给系统浏览器，不建专属窗口——
  // 宠物窗口是透明小窗，不该承载常规网页浏览。URL 由渲染端从 configUrl 推导。
  const openSite = (url) => {
    // 宿主注入的已鉴权站点 URL（含本进程启动令牌）：DSH 只在 GET / 接受它并换发浏览器 Cookie，
    // 裸 origin 在默认浏览器里必然 401。令牌等价登录态，只在与目标同 origin 时启用，
    // 绝不让它被带去别的站点；取不到该变量时行为与以前一致。
    let target = url;
    const authed = process.env.DSH_PET_SITE_URL || '';
    if (/^https?:[/][/]/.test(authed)) {
      try {
        if (new URL(authed).origin === new URL(url).origin) target = authed;
      } catch {
        /* 形状不对：保持裸地址（原行为） */
      }
    }
    shell.openExternal(target).catch((error) => {
      console.error('[dsh-pet-desktop-helper] openExternal failed:', error);
    });
  };

  // 优先按开始菜单的启动上下文直接拉起安装目录中的 exe；协议只作为兼容兜底。
  const focusDesktopApp = () => openDesktopApp({ shell, platform: process.platform });

  // 去向由宿主形态决定：desktop 把主窗口叫回前台，比 spawn 宿主 exe 干净；site 则是原行为：
  // 系统默认浏览器打开站点。
  ipcMain.on('pet:open-site', (event, payload) => {
    const authority = getAuthority();
    const activeOpenTarget = getOpenTarget();
    const authorityClientId = authority?.clientId;
    const authorityEpoch = authority?.epoch;
    const authoritySettingsUrl = authority?.settingsUrl;
    const stillCurrent = () => {
      const current = getAuthority();
      return (
        current?.clientId === authorityClientId &&
        current?.epoch === authorityEpoch &&
        current?.settingsUrl === authoritySettingsUrl &&
        getOpenTarget() === activeOpenTarget
      );
    };
    const suppliedUrl = payload && typeof payload === 'object' ? String(payload.url || '') : '';
    const activeUrl = typeof authority?.settingsUrl === 'string' ? authority.settingsUrl : '';
    const url = activeUrl || suppliedUrl;
    const valid = /^https?:[/][/]/.test(url);
    if (!valid) return;
    if (activeOpenTarget === 'standalone') {
      const context = payload?.petContext;
      const intent = { tab: 'config' };
      if (
        isPetSender(event) &&
        typeof context?.entry === 'string' &&
        typeof context?.petId === 'string' &&
        context.entry !== '' &&
        context.petId !== ''
      ) {
        intent.tab = 'chat';
        intent.entry = context.entry;
        intent.petId = context.petId;
      }
      settingsWindow.open(url, intent, activeUrl || process.env.DSH_PET_SITE_URL);
      return;
    }
    if (activeOpenTarget === 'web') {
      void isDesktopRunning().then((desktopRunning) => {
        if (!stillCurrent()) return;
        if (!desktopRunning) {
          openSite(url);
          return;
        }
        shell.openExternal('dsh://open').catch((error) => {
          console.warn(
            '[dsh-pet-desktop-helper] focus DSH Desktop failed, falling back to Web:',
            error && error.message,
          );
          openSite(url);
        });
      });
      return;
    }
    if (activeOpenTarget === 'desktop') {
      focusDesktopApp().catch((error) => {
        console.error('[dsh-pet-desktop-helper] open dsh:// failed, falling back to site:', error);
        openSite(url);
      });
      return;
    }
    openSite(url);
  });

  // 只叫窗口、不改去向：被别的窗口挡住时把主窗口提到前台。
  ipcMain.on('pet:focus-host', () => {
    if (getOpenTarget() !== 'desktop') return;
    focusDesktopApp().catch((error) => {
      console.warn('[dsh-pet-desktop-helper] focus host failed:', error && error.message);
    });
  });

  function isPetSender(event) {
    const win = BrowserWindow.fromWebContents(event.sender);
    return Boolean(
      win && !win.isDestroyed() && uniquePetWindows(petWindows).some((petWindow) => petWindow.id === win.id),
    );
  }

  ipcMain.on('pet:open-dsh-desktop', (event) => {
    if (!isPetSender(event)) return;
    focusDesktopApp().catch((error) => {
      console.warn('[dsh-pet-desktop-helper] open DSH Desktop failed:', error && error.message);
    });
  });

  ipcMain.on('pet:open-dsh-web', (event) => {
    if (!isPetSender(event)) return;
    const target = resolveDshWebUrl({ openTarget: getOpenTarget(), env: process.env });
    dshWebLauncher.open(target).catch((error) => {
      console.warn('[dsh-pet-desktop-helper] open DSH Web failed:', error && error.message);
    });
  });

  ipcMain.handle('pet:can-quit', async (event) => {
    if (!isPetSender(event)) return false;
    try {
      return (await canQuit()) === true;
    } catch {
      return false;
    }
  });

  ipcMain.on('pet:quit-app', (event) => {
    if (!isPetSender(event)) return;
    void Promise.resolve(quitApp()).catch((error) => {
      console.warn('[dsh-pet-desktop-helper] pet menu quit failed:', error && error.message);
    });
  });

  /**
   * 截一帧桌面：只取宠物所在那块屏，按物理像素请求缩略图，回一次 JPEG base64。
   * 不做流、不落盘；渲染端拿到后与上传图片走同一条预算编码。
   */
  ipcMain.handle('pet:capture-screen', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const display = win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
    const scale = display.scaleFactor || 1;
    const size = {
      width: Math.max(1, Math.min(4096, Math.round(display.size.width * scale))),
      height: Math.max(1, Math.min(4096, Math.round(display.size.height * scale))),
    };
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    // display_id 是字符串；取不到对应屏时退回第一块，总比"点了没反应"好
    const source = sources.find((item) => String(item.display_id) === String(display.id)) ?? sources[0];
    if (!source || source.thumbnail.isEmpty()) return null;
    const thumbnail = source.thumbnail;
    const { width, height } = thumbnail.getSize();
    const data = thumbnail.toJPEG(85).toString('base64');
    return { mediaType: 'image/jpeg', data, width, height, bytes: Math.floor((data.length * 3) / 4) };
  });

  return {
    openSettings: () => {
      const authority = getAuthority();
      const activeUrl = authority?.settingsUrl || process.env.DSH_PET_SITE_URL || settingsOrigin;
      if (getOpenTarget() === 'standalone') {
        settingsWindow.open(activeUrl, { tab: 'config' }, activeUrl);
      } else if (getOpenTarget() === 'desktop') {
        focusDesktopApp().catch((error) => console.error('[dsh-pet-desktop-helper] focus host failed:', error));
      } else {
        openSite(activeUrl);
      }
    },
    setAuthority: (authority) => {
      if (authority?.openTarget !== 'standalone') settingsWindow.hide();
    },
    notifyConfineAutoDisabled: () => settingsWindow.notifyConfineAutoDisabled(),
    handleTopologyChanged: () => {
      groupPicker.close(null);
      groupPicker.closeMarker();
      menuWindow.resetAllExpanded();
      settingsWindow.ensureOnScreen();
    },
    showGroupingCenter: (payload) => groupPicker.showCenter(payload),
    refreshGroupingCenter: (payload) => groupPicker.refreshCenter(payload),
  };
}

module.exports = { registerIpc };
