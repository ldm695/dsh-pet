/** 将成品聚合中的独立宠物条目转换为设置页实例列表。 */
import type { Pet } from '../../../shared/types.ts';
import type { MergedConfig } from './types.ts';

/** 一个条目（种类）与它的全部实例；`key` 即素材根。 */
export interface ConfigEntry {
  /** 条目名：`main`，或 `pet/<前缀>-config.json(c)` 的前缀。 */
  readonly key: string;
  /** `main` 由设置页连同全局字段整包写；`pack` 单独写回自己的配置文件。 */
  readonly kind: 'main' | 'pack';
  /** 条目级人设正文：实例人设留空时跟随的就是它（pack 各自一份，不共用 main 的）。 */
  readonly entryPrompt?: string;
  /** 条目是否提供可用于自主移动的动画；缺少动画配置时未知。 */
  readonly hasMoveAnimation?: boolean;
  /** 该条目的实例；位置已深拷贝，`assetRoot` 即条目名。 */
  readonly pets: Pet[];
}

/**
 * 从成品聚合里读出全部条目及其实例（`main` 在前，其余按文件名顺序）。
 *
 * 只带实例字段：条目级的动画池、人设等大对象不挂到每只宠物上，避免提交体重复序列化。
 *
 * @param merged - `GET /config` 的响应体。
 * @returns 条目列表；`main.pets` 缺失或不是数组时返回 `null`。
 */
export function readConfigEntries(merged: MergedConfig): ConfigEntry[] | null {
  const main = merged.main;
  if (!main || !Array.isArray(main.pets)) return null;
  const out: ConfigEntry[] = [];
  for (const [key, conf] of Object.entries(merged)) {
    const pets = Array.isArray(conf?.pets) ? (conf.pets as Pet[]) : [];
    out.push({
      key,
      kind: key === 'main' ? 'main' : 'pack',
      ...(typeof conf?.whisperPrompt === 'string' ? { entryPrompt: conf.whisperPrompt } : {}),
      ...(conf?.animations && typeof conf.animations === 'object'
        ? { hasMoveAnimation: hasMoveAnimation(conf.animations) }
        : {}),
      pets: pets.map((pet) => ({ ...pet, position: { ...pet.position }, assetRoot: key })),
    });
  }
  return out;
}

/** 横向移动使用 moves.actions，纵向移动使用 drag 动画池。 */
function hasMoveAnimation(value: object): boolean {
  const animations = value as Record<string, unknown>;
  const moves = animations.moves as Record<string, unknown> | undefined;
  return (
    (Array.isArray(moves?.actions) && moves.actions.length > 0) ||
    (Array.isArray(animations.drag) && animations.drag.length > 0)
  );
}
