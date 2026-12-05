'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { dshHomeDir } = require('./user-data.js');

/** Windows 托盘优先使用同目录 `tray.ico`；没有专用图标时回退到应用图标。 */
function resolveTrayIconPath({ helperDir, env, iconPath, platform = process.platform, existsSync = fs.existsSync }) {
  const resolveWindowsIcon = (sourcePath) => {
    if (platform !== 'win32' || path.extname(sourcePath).toLowerCase() !== '.png') return sourcePath;
    const trayIcon = path.join(path.dirname(sourcePath), 'tray.ico');
    if (existsSync(trayIcon)) return trayIcon;
    const icoCandidate = sourcePath.replace(/\.png$/i, '.ico');
    return existsSync(icoCandidate) ? icoCandidate : sourcePath;
  };
  if (iconPath) {
    return resolveWindowsIcon(iconPath);
  }
  if (env.DSH_PET_TRAY_ICON) return env.DSH_PET_TRAY_ICON;
  const packageRoot = path.join(helperDir, '..', '..');
  const packageManifest = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
  const packageIcon = path.join(packageRoot, packageManifest.icon);
  const appIcon = env.DSH_PET_APP_ICON || packageIcon;
  return resolveWindowsIcon(appIcon);
}

function createTrayHostClient({ electronPath, helperDir, env = process.env, onAction = () => {}, spawnImpl = spawn }) {
  const entry = path.join(helperDir, 'tray-host.js');
  const icon = resolveTrayIconPath({ helperDir, env });
  const userData = path.join(dshHomeDir(), 'dsh-pet', 'tray-user-data');
  const logFile = path.join(dshHomeDir(), 'dsh-pet', 'tray-host.log');
  let child = null;
  let lastMenu = null;
  let lastIcon = icon;

  function start() {
    if (child) return;
    const childEnv = {
      ...env,
      DSH_PET_TRAY_USER_DATA: userData,
      DSH_PET_TRAY_ICON: icon,
      DSH_PET_TRAY_LOG: logFile,
    };
    delete childEnv.ELECTRON_RUN_AS_NODE;
    delete childEnv.DSH_PET_FORCE_DSF;
    const spawned = spawnImpl(electronPath, [entry, '--dsh-pet-tray-host'], {
      env: childEnv,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    child = spawned;
    if (spawned.stderr && typeof spawned.stderr.on === 'function') {
      spawned.stderr.on('data', (chunk) => {
        const text = String(chunk || '').trim();
        if (text) console.error('[dsh-pet-tray-host]', text);
      });
    }
    spawned.on('message', (message) => {
      if (message?.type === 'action') onAction(String(message.action || ''), message.petId);
    });
    spawned.on('exit', (code, signal) => {
      if (child === spawned) {
        child = null;
        console.error(
          `[dsh-pet-desktop-helper] tray-host exited unexpectedly: code=${String(code)} signal=${String(signal)}`,
        );
      }
    });
    if (lastMenu) spawned.send?.({ type: 'menu', data: lastMenu, iconPath: lastIcon });
  }

  function update(data) {
    lastMenu = data;
    lastIcon = resolveTrayIconPath({ helperDir, env, iconPath: data?.iconPath, platform: process.platform }) || icon;
    if (!child) {
      start();
      return;
    }
    child?.send?.({ type: 'menu', data, iconPath: lastIcon });
  }

  function stop() {
    if (!child) return;
    const current = child;
    child = null;
    try {
      current.send?.({ type: 'quit' });
    } catch {
      /* 通道已断开时直接结束。 */
    }
    setTimeout(() => current.kill?.(), 500).unref?.();
  }

  return { start, update, stop, isRunning: () => Boolean(child) };
}

module.exports = { createTrayHostClient, resolveTrayIconPath };
