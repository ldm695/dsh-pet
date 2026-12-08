/**
 * 设置页宠物列表的纯投影：按素材种类统计实例，并筛出主配置层实例。
 * @module dsh-pet/src/client/settings/pet-list-model
 */
import type { Pet } from '../../shared/types.ts';

/** 种类条的一项。 */
export interface PetKind {
  /** `main` 或 pet/<前缀>-config.json 的前缀。 */
  readonly entry: string;
  /** `main` 显示为「内置」，其余直接显示前缀。 */
  readonly kind: 'main' | 'pack';
  /** 该种类的实例数（标签上括注）。 */
  readonly count: number;
}

/**
 * 把拍平的实例列表按 `assetRoot` 归纳成种类列表（顺序即首次出现顺序）。
 *
 * @param pets - 全条目的实例列表。
 * @returns 种类列表；没有 `assetRoot` 的实例归到 main。
 */
export function petKinds(pets: readonly Pet[]): PetKind[] {
  const order: string[] = [];
  const counts = new Map<string, number>();
  for (const pet of pets) {
    const entry = pet.assetRoot ?? 'main';
    if (!counts.has(entry)) order.push(entry);
    counts.set(entry, (counts.get(entry) ?? 0) + 1);
  }
  return order.map((entry) => ({
    entry,
    kind: entry === 'main' ? 'main' : 'pack',
    count: counts.get(entry) ?? 0,
  }));
}

/**
 * 筛出只属于 main 层的实例。
 *
 * `PUT /config` 写的是用户主配置（`main-config.jsonc`），只能收 main 层的实例：带上其它种类
 * 会把它们复制进 main 层，读回时与该种类自己的文件撞 id，合并器随后跳过种类实例并回落默认宠物。
 *
 * @param pets - 全条目的实例列表。
 * @returns main 层的实例（没有 `assetRoot` 的也算 main）。
 */
export function mainPetsOf(pets: readonly Pet[]): Pet[] {
  return pets.filter((pet) => (pet.assetRoot ?? 'main') === 'main');
}
