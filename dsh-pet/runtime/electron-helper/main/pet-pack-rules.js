'use strict';

/** 桌宠包文件名与头像格式规则，供导入检查和移除流程共同使用。 */
/** 桌宠头像支持的文件扩展名。 */
const AVATAR_EXTENSIONS = ['.webp', '.png', '.jpg', '.jpeg', '.gif'];
const PET_PACK_ENTRY_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

/** 判断桌宠包条目标识是否符合文件名前缀约束。 */
function isValidPetPackEntryName(value) {
  return typeof value === 'string' && PET_PACK_ENTRY_PATTERN.test(value);
}

module.exports = { AVATAR_EXTENSIONS, isValidPetPackEntryName };
