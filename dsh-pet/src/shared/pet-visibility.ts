/**
 * 纯桌宠批次显隐策略：为一批将要出现的桌宠分配有界、互不重合的启动时刻。
 * Web、Helper 与启动恢复共用此策略；具体 DOM/窗口动画由各运行时适配。
 * @module dsh-pet/src/shared/pet-visibility
 */

/** 可配置的批次错峰范围。 */
export interface PetAppearanceStaggerOptions {
  /** 整批最大错峰时长（毫秒）。 */
  maxDurationMs?: number;
  /** 两只宠物的最小间隔（毫秒）。 */
  minGapMs?: number;
  /** 两只宠物的最大间隔（毫秒）。 */
  maxGapMs?: number;
  /** 随机源，便于调用方控制同批次结果。 */
  random?: () => number;
}

/** 所有桌宠级显隐过渡统一使用的时长（毫秒）。 */
export const PET_VISIBILITY_FADE_MS = 240;
/** 一个批次的出现错峰上限（毫秒）。 */
export const PET_VISIBILITY_STAGGER_MAX_MS = 5000;

/** 为指定宠物 ID 分配随机顺序的渐显延迟，返回值保证不超过批次上限。 */
export function createPetAppearanceStagger(
  petIds: readonly string[],
  {
    maxDurationMs = PET_VISIBILITY_STAGGER_MAX_MS,
    minGapMs = 400,
    maxGapMs = 1500,
    random = Math.random,
  }: PetAppearanceStaggerOptions = {},
): Record<string, number> {
  const order = [...new Set(petIds.map((id) => String(id)).filter(Boolean))];
  for (let index = order.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [order[index], order[swapIndex]] = [order[swapIndex], order[index]];
  }
  const delays: Record<string, number> = {};
  if (order.length === 0) return delays;
  delays[order[0]] = 0;
  if (order.length === 1) return delays;

  const maxGap = Math.min(maxGapMs, maxDurationMs / (order.length - 1));
  const minGap = Math.min(minGapMs, maxGap);
  let elapsed = 0;
  for (let index = 1; index < order.length; index += 1) {
    elapsed += minGap + random() * (maxGap - minGap);
    delays[order[index]] = Math.min(maxDurationMs, Math.round(elapsed));
  }
  return delays;
}
