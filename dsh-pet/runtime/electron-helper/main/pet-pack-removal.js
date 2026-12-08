'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { AVATAR_EXTENSIONS, isValidPetPackEntryName } = require('./pet-pack-rules.js');

/** 注册设置窗口移除桌宠包的 IPC；桌宠包文件通过 Electron 移入系统回收站。 */
function registerPetPackRemovalIpc({ ipcMain, shell, settingsWindow, petDir, reloadHost }) {
  ipcMain.handle('pet:settings-remove-pack', async (event, entry) => {
    if (!settingsWindow.isSender(event)) return { ok: false, message: '只能从桌宠设置窗口移除。' };
    if (entry === 'main' || !isValidPetPackEntryName(entry)) {
      return { ok: false, message: '不能移除默认条目或无效条目。' };
    }

    const names = await fs.readdir(petDir);
    const configName = names.find((name) => name === entry + '-config.json' || name === entry + '-config.jsonc');
    if (!configName) return { ok: false, message: '找不到「' + entry + '」的桌宠包配置。' };
    const packNames = names.filter((name) => {
      const lowerName = name.toLowerCase();
      const licensePrefix = (entry + '-license').toLowerCase();
      const noticePrefix = (entry + '-notice').toLowerCase();
      const avatarPrefix = (entry + '-avatar').toLowerCase();
      const avatarExt = path.extname(lowerName);
      return (
        name === configName ||
        name === entry + '-animation' ||
        name === entry + '-memes' ||
        (lowerName.startsWith(avatarPrefix) && AVATAR_EXTENSIONS.includes(avatarExt)) ||
        lowerName === licensePrefix ||
        lowerName.startsWith(licensePrefix + '.') ||
        lowerName === noticePrefix ||
        lowerName.startsWith(noticePrefix + '.')
      );
    });
    const staging = await fs.mkdtemp(path.join(petDir, '.dsh-pet-remove-'));
    const moved = [];
    try {
      for (const name of packNames) {
        const source = path.join(petDir, name);
        const stat = await fs.lstat(source);
        if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) {
          throw new Error('桌宠包包含不支持的文件类型：' + name);
        }
        const destination = path.join(staging, name);
        await fs.rename(source, destination);
        moved.push({ source, destination });
      }
      await shell.trashItem(staging);
    } catch (error) {
      await Promise.all(
        moved.reverse().map(({ source, destination }) => fs.rename(destination, source).catch(() => {})),
      );
      await fs.rm(staging, { recursive: true, force: true });
      return { ok: false, message: error instanceof Error ? error.message : '移除桌宠包失败。' };
    }

    try {
      await reloadHost();
    } catch (error) {
      return {
        ok: false,
        removed: true,
        message: '桌宠包已移入回收站，但刷新配置失败：' + (error instanceof Error ? error.message : String(error)),
      };
    }
    return { ok: true, entry };
  });
}

module.exports = { registerPetPackRemovalIpc };
