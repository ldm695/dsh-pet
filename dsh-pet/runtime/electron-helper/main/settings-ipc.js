'use strict';
/** 注册设置窗口的授权、配置应用与开机启动 IPC。 */

/** 绑定设置窗口控制器，保证只有设置窗口可调用这些特权操作。 */
function registerSettingsIpc({ ipcMain, settingsWindow, applySavedConfig, restartApp, autoStart }) {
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
}

module.exports = { registerSettingsIpc };
