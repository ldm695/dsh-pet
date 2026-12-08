/** 判断当前桌面配置是否有足够宠物参与聚集模式。 */
import { isDesktopVisible } from '../shared/config.ts';
import { isGroupingMovementAllowed } from '../shared/pet-grouping.ts';

/** 至少两只可移动桌宠才启动虚拟中心周期。 */
export function hasEligibleDesktopGroupingPets(
  merged: Record<string, Record<string, unknown>>,
  isSleeping: (petId: string) => boolean,
): boolean {
  let eligible = 0;
  for (const conf of Object.values(merged)) {
    if (conf.groupingEnabled !== true || conf.groupingFixedCenterEnabled === true) continue;
    const pets = Array.isArray(conf.pets) ? (conf.pets as Record<string, unknown>[]) : [];
    for (const pet of pets) {
      if (
        isDesktopVisible(pet.display) &&
        isGroupingMovementAllowed(pet, 'desktop') &&
        !isSleeping(String(pet.id ?? ''))
      ) {
        eligible += 1;
        if (eligible >= 2) return true;
      }
    }
  }
  return false;
}
