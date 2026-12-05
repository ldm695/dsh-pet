'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const AVATAR_EXTENSIONS = ['.webp', '.png', '.jpg', '.jpeg', '.gif'];
const MAX_AVATAR_BYTES = 768 * 1024;
const IMPORT_PREFERENCES_FILE = 'pet-pack-import.json';

/** 将已校验的桌宠包安全安装到用户宠物目录。 */
function registerPetPackImportIpc({ ipcMain, dialog, settingsWindow, petDir }) {
  ipcMain.handle('pet:settings-import-pack', async (event, existingIds) => {
    if (!settingsWindow.isSender(event)) return { ok: false, message: '只能从桌宠设置窗口导入。' };
    const owner = settingsWindow.getWindow();
    const defaultPath = await readLastImportDirectory(petDir);
    const selected = await dialog.showOpenDialog(owner, {
      title: '导入桌宠包',
      ...(defaultPath ? { defaultPath } : {}),
      properties: ['openFile'],
      filters: [{ name: '桌宠包', extensions: ['dshpet', 'zip'] }],
    });
    if (selected.canceled || selected.filePaths.length === 0) return { ok: false, canceled: true };

    const source = selected.filePaths[0];
    await rememberLastImportDirectory(petDir, path.dirname(source)).catch(() => {
      // 目录记忆只是体验增强，写入失败不应阻止桌宠包导入。
    });
    await fs.mkdir(petDir, { recursive: true });
    // 在目标目录所在卷解压，后续 rename 才不会触发 Windows 的 EXDEV。
    const staging = await fs.mkdtemp(path.join(petDir, '.dsh-pet-pack-'));
    try {
      const archiveStat = await fs.stat(source);
      if (!archiveStat.isFile() || archiveStat.size > 2 * 1024 * 1024 * 1024) {
        throw new Error('桌宠包必须是小于 2 GB 的文件。');
      }
      const { default: extract } = await import('@electron-internal/extract-zip');
      await extract(source, { dir: staging });
      const roots = await findPackRoots(staging);
      if (roots.length !== 1) throw new Error('桌宠包必须且只能包含一组配置文件与动画目录。');
      const root = roots[0];
      const entry = path.basename(root.config, '-config.json');
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(entry)) {
        throw new Error('桌宠包名称只能使用英文字母、数字、下划线和连字符，且不能超过 64 个字符。');
      }
      if (entry === 'main') throw new Error('桌宠包名称 main 已保留给默认条目。');
      root.avatar = await findPackAvatar(path.dirname(root.config), entry);
      const configStat = await fs.lstat(root.config);
      if (!configStat.isFile() || configStat.isSymbolicLink()) throw new Error('桌宠配置必须是普通文件。');
      const config = JSON.parse(await fs.readFile(root.config, 'utf8'));
      if (
        !config ||
        typeof config !== 'object' ||
        Array.isArray(config) ||
        !Array.isArray(config.pets) ||
        config.pets.length === 0
      ) {
        throw new Error('桌宠配置无效：至少需要包含一只宠物。');
      }
      const displayName =
        typeof config.displayName === 'string' && config.displayName.trim() ? config.displayName.trim() : entry;
      config.displayName = displayName;
      const occupiedIds = new Set(Array.isArray(existingIds) ? existingIds.filter((id) => typeof id === 'string') : []);
      config.pets = config.pets.map((pet, index) => {
        if (!pet || typeof pet !== 'object' || Array.isArray(pet)) {
          throw new Error('桌宠配置无效：pets 中每项必须是对象。');
        }
        const id = entry + (index === 0 ? '-main' : '-' + (index + 1));
        if (id.length > 64) throw new Error('桌宠包名称过长，无法生成符合长度限制的桌宠标识。');
        if (occupiedIds.has(id)) throw new Error('生成的桌宠标识「' + id + '」已被其它桌宠占用。');
        occupiedIds.add(id);
        return { ...pet, id, desktopVisible: true, webVisible: true, display: 'both' };
      });
      await fs.writeFile(root.config, JSON.stringify(config, null, 2), 'utf8');
      await assertRegularTree(root.animation);
      const animations = await fs.readdir(root.animation);
      if (animations.length === 0) throw new Error('动画素材目录不能为空。');
      const destinations = [
        [root.config, path.join(petDir, entry + '-config.json'), false],
        [root.animation, path.join(petDir, entry + '-animation'), false],
      ];
      if (root.memes) destinations.push([root.memes, path.join(petDir, entry + '-memes'), false]);
      if (root.avatar) {
        destinations.push([root.avatar.file, path.join(petDir, entry + '-avatar' + root.avatar.ext), true]);
      }
      const notices = (await fs.readdir(path.dirname(root.config), { withFileTypes: true }))
        .filter((item) => item.isFile() && /^(license|notice)(\.|$)/i.test(item.name))
        .map((item) => [
          path.join(path.dirname(root.config), item.name),
          path.join(petDir, entry + '-' + item.name),
          true,
        ]);
      destinations.push(...notices);
      for (const [, destination] of destinations) {
        try {
          await fs.access(destination);
          throw new Error('已有同名桌宠包「' + entry + '」，请先移除旧包或修改新包名称。');
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      const installed = [];
      try {
        for (const [from, to, copy] of destinations) {
          if (copy) await fs.copyFile(from, to);
          else await fs.rename(from, to);
          installed.push(to);
        }
      } catch (error) {
        await Promise.all(installed.map((file) => fs.rm(file, { recursive: true, force: true })));
        throw error;
      }
      return { ok: true, entry, name: displayName };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : '桌宠包导入失败。' };
    } finally {
      await fs.rm(staging, { recursive: true, force: true });
    }
  });
}

async function readLastImportDirectory(petDir) {
  const preferencesPath = path.join(path.dirname(petDir), IMPORT_PREFERENCES_FILE);
  try {
    const preferences = JSON.parse(await fs.readFile(preferencesPath, 'utf8'));
    if (typeof preferences.lastDirectory !== 'string' || !path.isAbsolute(preferences.lastDirectory)) return null;
    return (await fs.stat(preferences.lastDirectory)).isDirectory() ? preferences.lastDirectory : null;
  } catch {
    return null;
  }
}

async function rememberLastImportDirectory(petDir, directory) {
  const preferencesPath = path.join(path.dirname(petDir), IMPORT_PREFERENCES_FILE);
  await fs.mkdir(path.dirname(preferencesPath), { recursive: true });
  await fs.writeFile(preferencesPath, JSON.stringify({ lastDirectory: directory }), 'utf8');
}

/** 注册设置窗口移除导入桌宠包的 IPC；桌宠包文件通过 Electron 移入系统回收站。 */
function registerPetPackRemovalIpc({ ipcMain, shell, settingsWindow, petDir, reloadHost }) {
  ipcMain.handle('pet:settings-remove-pack', async (event, entry) => {
    if (!settingsWindow.isSender(event)) return { ok: false, message: '只能从桌宠设置窗口移除。' };
    if (typeof entry !== 'string' || entry === 'main' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(entry)) {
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

async function findPackRoots(directory) {
  const matches = [];
  for (const item of await fs.readdir(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, item.name);
    if (item.isDirectory()) matches.push(...(await findPackRoots(fullPath)));
    else if (item.isFile() && item.name.endsWith('-config.json')) {
      const prefix = item.name.slice(0, -'-config.json'.length);
      const animation = path.join(directory, prefix + '-animation');
      const memes = path.join(directory, prefix + '-memes');
      try {
        if ((await fs.stat(animation)).isDirectory()) {
          matches.push({
            config: fullPath,
            animation,
            memes: (await fs.stat(memes).catch(() => null))?.isDirectory() ? memes : null,
          });
        }
      } catch {
        continue;
      }
    }
  }
  return matches;
}

async function findPackAvatar(directory, entry) {
  const candidates = [];
  for (const ext of AVATAR_EXTENSIONS) {
    const file = path.join(directory, entry + '-avatar' + ext);
    try {
      await fs.access(file);
      candidates.push({ file, ext });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  if (candidates.length > 1) throw new Error('桌宠包只能包含一张默认头像。');
  if (candidates.length === 0) return null;

  const avatar = candidates[0];
  const stat = await fs.lstat(avatar.file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('桌宠包头像必须是普通文件。');
  if (stat.size === 0 || stat.size > MAX_AVATAR_BYTES) throw new Error('桌宠包头像必须小于 768 KiB。');
  const bytes = await fs.readFile(avatar.file);
  if (!hasAvatarSignature(bytes, avatar.ext)) throw new Error('桌宠包头像内容与文件格式不匹配。');
  return avatar;
}

function hasAvatarSignature(bytes, ext) {
  if (ext === '.png') return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (ext === '.jpg' || ext === '.jpeg')
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (ext === '.webp') return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (ext === '.gif') return bytes.toString('ascii', 0, 6) === 'GIF87a' || bytes.toString('ascii', 0, 6) === 'GIF89a';
  return false;
}

async function assertRegularTree(directory) {
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('动画素材必须是普通目录。');
  for (const item of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, item.name);
    const child = await fs.lstat(file);
    if (child.isSymbolicLink()) throw new Error('桌宠包不能包含符号链接。');
    if (child.isDirectory()) await assertRegularTree(file);
    else if (!child.isFile()) throw new Error('桌宠包只能包含普通文件和目录。');
  }
}

module.exports = { registerPetPackImportIpc, registerPetPackRemovalIpc };
