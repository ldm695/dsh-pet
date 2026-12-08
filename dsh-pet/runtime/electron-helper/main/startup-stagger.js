'use strict';
/**
 * 桌宠首次启动的错峰延迟策略。
 * @module dsh-pet/runtime/electron-helper/main/startup-stagger
 */

/** 为一批首次启动的桌宠分配随机但互不相同的出现延迟，整个错峰过程不超过 5 秒。 */
function createStartupStagger(pets, maxDurationMs = 5000) {
  const order = (Array.isArray(pets) ? pets : []).map((pet) => String(pet?.id ?? '')).filter(Boolean);
  for (let index = order.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [order[index], order[swapIndex]] = [order[swapIndex], order[index]];
  }
  const delays = new Map();
  if (order.length === 0) return delays;
  delays.set(order[0], 0);
  if (order.length === 1) return delays;

  const maxGap = Math.min(1500, maxDurationMs / (order.length - 1));
  const minGap = Math.min(400, maxGap);
  let elapsed = 0;
  for (let index = 1; index < order.length; index += 1) {
    elapsed += minGap + Math.random() * (maxGap - minGap);
    delays.set(order[index], Math.round(elapsed));
  }
  return delays;
}

module.exports = { createStartupStagger };
