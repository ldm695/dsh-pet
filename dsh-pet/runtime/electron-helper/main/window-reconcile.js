'use strict';

/**
 * 计算宠物窗口增量计划。
 *
 * 相同 id 且尺寸不变：保留窗口并刷新渲染配置。
 * 显示开关只增删窗口时，可关闭“刷新其它保留窗口”，避免无关桌宠闪动。
 * 新 id 或尺寸变化：创建新窗口并销毁旧窗口。
 * 不再需要的 id：只销毁旧窗口。
 */
function planWindowReconcile(desiredPets, currentSizes, { reloadUnchanged = true } = {}) {
  const desired = new Map();
  const reload = [];
  const replace = [];
  const remove = [];
  for (const pet of desiredPets) desired.set(pet.id, pet);

  for (const pet of desired.values()) {
    if (currentSizes.has(pet.id) && currentSizes.get(pet.id) === pet.size) {
      if (reloadUnchanged) reload.push(pet);
    } else replace.push(pet);
  }
  for (const id of currentSizes.keys()) {
    const next = desired.get(id);
    if (!next || next.size !== currentSizes.get(id)) remove.push(id);
  }
  return { reload, replace, remove };
}

module.exports = { planWindowReconcile };
