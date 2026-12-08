'use strict';

/** 检查桌宠包归档、配置、素材目录与头像文件。 */
const fs = require('node:fs/promises');
const path = require('node:path');
const { AVATAR_EXTENSIONS } = require('./pet-pack-rules.js');

const MAX_AVATAR_BYTES = 768 * 1024;

/** 递归查找同时具备配置与动画目录的桌宠包根目录。 */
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

/** 查找并验证桌宠包中的默认头像。 */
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

/** 拒绝动画目录中的链接与特殊文件。 */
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

module.exports = {
  findPackRoots,
  findPackAvatar,
  assertRegularTree,
};
