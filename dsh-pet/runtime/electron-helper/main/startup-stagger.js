'use strict';

const { createPetAppearanceStagger, PET_VISIBILITY_STAGGER_MAX_MS } = require('../shared-core.js');
/**
 * 桌宠首次启动与批量显现的错峰延迟适配器。
 * @module dsh-pet/runtime/electron-helper/main/startup-stagger
 */

/** 为一批首次启动的桌宠分配随机但互不相同的出现延迟，整个错峰过程不超过 5 秒。 */
function createStartupStagger(pets, maxDurationMs = PET_VISIBILITY_STAGGER_MAX_MS) {
  const ids = (Array.isArray(pets) ? pets : []).map((pet) => String(pet?.id ?? '')).filter(Boolean);
  return new Map(Object.entries(createPetAppearanceStagger(ids, { maxDurationMs })));
}

module.exports = { createStartupStagger };
