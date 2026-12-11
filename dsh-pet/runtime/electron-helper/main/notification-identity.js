'use strict';

/**
 * Windows 通知身份：让通知卡片左上角使用当前发行版的图标，而不是 electron.exe 的默认图标。
 *
 * 主路径写 HKCU\Software\Classes\AppUserModelId\<AUMID> 的 DisplayName/IconUri；
 * 快捷方式只在显式启用 fallback 时创建，目标带通知专用早退参数，避免点击打开欢迎页。
 *
 * 技术债：Electron 显示通知时会重建默认 Electron.lnk；本模块通过周期性清理抵消该行为。
 * 根因、风险与移除条件见 docs/TECH_DEBT.md。
 * @module dsh-pet/runtime/electron-helper/main/notification-identity
 */

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { resolveTrayIconPath } = require('./tray-host-client.js');

const SHORTCUT_NAME = 'DSH Pet Notifications.lnk';
/** fallback 快捷方式使用的通知专用早退参数；必须与 main.js、src/app/main.ts 保持一致。 */
const NOTIFICATION_ONLY_FLAG = '--dsh-pet-notification-only';
const SHORTCUT_CLEANUP_INTERVAL_MS = 3000;
const SHORTCUT_CLEANUP_DELAY_MS = 1200;

/** 选择通知身份图标的源文件：显式注入优先，其次使用应用图标，最后回退托盘图标。 */
function resolveNotificationIconSource({
  helperDir,
  env = process.env,
  iconPath,
  platform = process.platform,
  existsSync = fs.existsSync,
}) {
  const explicit = env.DSH_PET_NOTIFICATION_ICON;
  if (explicit && existsSync(explicit)) return explicit;
  // 使用版别应用图标原图；托盘 ICO 只在没有应用图标时兜底。
  const appIcon = env.DSH_PET_APP_ICON;
  if (appIcon && existsSync(appIcon)) return appIcon;
  return resolveTrayIconPath({ helperDir, env, iconPath, platform, existsSync });
}

/** 从可执行文件名推导产品名；electron.exe 等通用宿主名不算产品名。 */
function productNameFromExecutable(execPath) {
  if (typeof execPath !== 'string' || !execPath) return '';
  const base = path.basename(execPath, path.extname(execPath));
  return base && base.toLowerCase() !== 'electron' ? base : '';
}

/**
 * 解析通知身份使用的产品名。
 *
 * 优先显式注入，其次私有 package.json 字段，独立程序再按 EXE 名推导，最后回退公开默认值。
 * 公开源码不包含任何个人版品牌字面量。
 */
function resolveProductName({
  appMode = false,
  execPath = process.execPath,
  packageMetadata = {},
  env = process.env,
} = {}) {
  const explicit = env.DSH_PET_PRODUCT_NAME;
  if (typeof explicit === 'string' && explicit.trim()) return explicit.trim();
  const packageName = packageMetadata.dshPetProductName;
  if (typeof packageName === 'string' && packageName.trim()) return packageName.trim();
  if (appMode) {
    const executableName = productNameFromExecutable(execPath);
    if (executableName) return executableName;
  }
  return 'DSH Pet';
}

/**
 * 把图标物化成 Windows Shell 可读的真实文件。
 *
 * asar 内路径只有 Electron 能读；注册表和快捷方式必须指向磁盘上的文件。
 * 文件名带内容哈希，个人版与大众版不会互相覆盖。
 */
function materializeNotificationIcon({ sourcePath, destDir, fsImpl = fs }) {
  const bytes = fsImpl.readFileSync(sourcePath);
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const ext = path.extname(sourcePath).toLowerCase() === '.png' ? '.png' : '.ico';
  const destination = path.join(destDir, `notification-${hash}${ext}`);
  try {
    const existing = fsImpl.statSync(destination);
    if (existing.size === bytes.length) return destination;
  } catch {
    // 不存在，继续写入。
  }
  fsImpl.mkdirSync(destDir, { recursive: true });
  const temporary = `${destination}.${process.pid}.tmp`;
  try {
    fsImpl.writeFileSync(temporary, bytes);
    fsImpl.renameSync(temporary, destination);
  } finally {
    try {
      fsImpl.rmSync(temporary, { force: true });
    } catch {
      // 清理失败不影响结果。
    }
  }
  return destination;
}

/** 构造写入 AppUserModelId 注册表项的参数。 */
function buildAppUserModelIdRegistryArgs({ aumid, displayName, iconUri }) {
  const key = `HKCU\\Software\\Classes\\AppUserModelId\\${aumid}`;
  return [
    ['add', key, '/v', 'DisplayName', '/t', 'REG_SZ', '/d', displayName, '/f'],
    ['add', key, '/v', 'IconUri', '/t', 'REG_SZ', '/d', iconUri, '/f'],
  ];
}

/** 开始菜单里的通知身份快捷方式路径。 */
function notificationShortcutPathFor(appData) {
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', SHORTCUT_NAME);
}

/**
 * 删除 Electron 显示通知时自动生成的默认快捷方式。
 *
 * 只处理 target 指向本机 Electron 运行时、无参数且描述恰为 “Electron” 的条目；
 * 其它 Electron 应用的快捷方式一律不动。文件送入回收站。
 */
async function removeDefaultElectronShortcut({
  appData,
  electronPath,
  shell,
  logger = console,
  fsImpl = fs,
  platform = process.platform,
}) {
  if (platform !== 'win32' || !appData || !electronPath) return false;
  const shortcutPath = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Electron.lnk');
  try {
    if (!fsImpl.existsSync(shortcutPath)) return false;
    const details = typeof shell?.readShortcutLink === 'function' ? shell.readShortcutLink(shortcutPath) : null;
    if (!details) return false;
    const target = path.resolve(String(details.target || ''));
    const expected = path.resolve(String(electronPath));
    if (target.toLowerCase() !== expected.toLowerCase()) return false;
    if (String(details.args || '').trim() !== '') return false;
    if (String(details.description || '') !== 'Electron') return false;
    if (typeof shell?.trashItem === 'function') await shell.trashItem(shortcutPath);
    else fsImpl.unlinkSync(shortcutPath);
    return true;
  } catch (error) {
    logger?.warn?.('[dsh-pet-desktop-helper] remove default Electron shortcut failed:', String(error));
    return false;
  }
}

/** 构造 fallback 快捷方式属性。 */
function buildNotificationShortcutDetails({ execPath, helperMain, iconPath, aumid }) {
  return {
    target: execPath,
    args: helperMain ? `"${helperMain}" ${NOTIFICATION_ONLY_FLAG}` : NOTIFICATION_ONLY_FLAG,
    cwd: path.dirname(execPath),
    description: 'DSH Pet 通知身份',
    icon: iconPath,
    iconIndex: 0,
    appUserModelId: aumid,
  };
}

/**
 * 注册 Windows 通知身份。失败只告警，不影响桌宠运行。
 *
 * @returns {{ applied: 'registry' | 'shortcut' | 'none', status: 'applied' | 'skipped' | 'failed', iconPath?: string }}
 */
function ensureWindowsNotificationIdentity({
  app,
  platform = process.platform,
  aumid,
  displayName,
  iconSource,
  home,
  execPath = process.execPath,
  helperMain,
  shell,
  appData = app?.getPath?.('appData'),
  logger = console,
  enableShortcutFallback = process.env.DSH_PET_NOTIFICATION_SHORTCUT_FALLBACK === '1',
  fsImpl = fs,
  execFileSyncImpl = execFileSync,
}) {
  if (platform !== 'win32') return { applied: 'none', status: 'skipped' };
  // 主进程装配测试会用临时 DSH_HOME 加载 main.js，不能让测试改写真实用户注册表。
  if (process.env.DSH_PET_NOTIFICATION_IDENTITY === '0') return { applied: 'none', status: 'skipped' };
  if (!iconSource) {
    logger?.warn?.('[dsh-pet-desktop-helper] notification icon source not found');
    return { applied: 'none', status: 'failed' };
  }

  let iconPath;
  try {
    iconPath = materializeNotificationIcon({
      sourcePath: iconSource,
      destDir: path.join(home, 'dsh-pet', 'notification-icons'),
      fsImpl,
    });
  } catch (error) {
    logger?.warn?.('[dsh-pet-desktop-helper] notification icon materialize failed:', String(error));
    return { applied: 'none', status: 'failed' };
  }

  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  const regExe = path.join(systemRoot, 'System32', 'reg.exe');
  try {
    for (const args of buildAppUserModelIdRegistryArgs({ aumid, displayName, iconUri: iconPath })) {
      execFileSyncImpl(regExe, args, { windowsHide: true, timeout: 5000 });
    }
    return { applied: 'registry', status: 'applied', iconPath };
  } catch (error) {
    logger?.warn?.('[dsh-pet-desktop-helper] AppUserModelId registry write failed:', String(error));
  }

  if (!enableShortcutFallback || !shell?.writeShortcutLink || !appData) {
    return { applied: 'none', status: 'failed', iconPath };
  }

  let shortcutPath;
  try {
    shortcutPath = notificationShortcutPathFor(appData);
    const details = buildNotificationShortcutDetails({
      execPath,
      helperMain,
      iconPath,
      aumid,
    });
    const operation = fsImpl.existsSync(shortcutPath) ? 'update' : 'create';
    if (!shell.writeShortcutLink(shortcutPath, operation, details)) {
      throw new Error('shell.writeShortcutLink returned false');
    }
    execFileSyncImpl(path.join(systemRoot, 'System32', 'attrib.exe'), ['+h', shortcutPath], {
      windowsHide: true,
      timeout: 5000,
    });
    return { applied: 'shortcut', status: 'applied', iconPath };
  } catch (error) {
    logger?.warn?.('[dsh-pet-desktop-helper] notification shortcut fallback failed:', String(error));
    // attrib 失败会留下可见快捷方式；回滚，避免开始菜单出现无法解释的条目。
    if (shortcutPath) {
      try {
        fsImpl.rmSync(shortcutPath, { force: true });
      } catch {
        // 回滚失败保持原样，交给下一次安装重试。
      }
    }
    return { applied: 'none', status: 'failed', iconPath };
  }
}

/**
 * 安装通知身份并维护默认 Electron.lnk 的清理。
 *
 * main.js 只调用一次；启动、通知显示后与周期检查都委托给本模块，
 * 避免把平台策略散落在主进程组合根里。
 */
function installWindowsNotificationIdentity({
  app,
  platform = process.platform,
  aumid,
  displayName,
  iconSource,
  home,
  execPath = process.execPath,
  helperMain,
  shell,
  appData = app?.getPath?.('appData'),
  logger = console,
  enableShortcutFallback = process.env.DSH_PET_NOTIFICATION_SHORTCUT_FALLBACK === '1',
  cleanupIntervalMs = SHORTCUT_CLEANUP_INTERVAL_MS,
  cleanupDelayMs = SHORTCUT_CLEANUP_DELAY_MS,
  fsImpl = fs,
  execFileSyncImpl = execFileSync,
  setIntervalImpl = setInterval,
  setTimeoutImpl = setTimeout,
  clearIntervalImpl = clearInterval,
  clearTimeoutImpl = clearTimeout,
}) {
  const identity = ensureWindowsNotificationIdentity({
    app,
    platform,
    aumid,
    displayName,
    iconSource,
    home,
    execPath,
    helperMain,
    shell,
    appData,
    logger,
    enableShortcutFallback,
    fsImpl,
    execFileSyncImpl,
  });

  // 非 Windows 或主动禁用时不启动任何清理副作用。
  if (platform !== 'win32' || process.env.DSH_PET_NOTIFICATION_IDENTITY === '0') {
    return { ...identity, cleanupShortcutSoon() {}, dispose() {} };
  }

  const runCleanup = () =>
    removeDefaultElectronShortcut({
      appData,
      electronPath: execPath,
      shell,
      logger,
      fsImpl,
      platform,
    });

  void runCleanup();
  const interval = setIntervalImpl(() => {
    void runCleanup();
  }, cleanupIntervalMs);
  interval?.unref?.();

  let soonTimer = null;
  return {
    ...identity,
    cleanupShortcutSoon() {
      if (soonTimer) clearTimeoutImpl(soonTimer);
      soonTimer = setTimeoutImpl(() => {
        soonTimer = null;
        void runCleanup();
      }, cleanupDelayMs);
      soonTimer?.unref?.();
    },
    dispose() {
      if (interval) clearIntervalImpl(interval);
      if (soonTimer) clearTimeoutImpl(soonTimer);
      soonTimer = null;
    },
  };
}

module.exports = {
  NOTIFICATION_ONLY_FLAG,
  SHORTCUT_CLEANUP_INTERVAL_MS,
  SHORTCUT_NAME,
  buildAppUserModelIdRegistryArgs,
  buildNotificationShortcutDetails,
  ensureWindowsNotificationIdentity,
  installWindowsNotificationIdentity,
  materializeNotificationIcon,
  notificationShortcutPathFor,
  removeDefaultElectronShortcut,
  resolveNotificationIconSource,
  resolveProductName,
};
