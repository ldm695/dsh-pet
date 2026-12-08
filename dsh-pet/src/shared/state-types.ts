/**
 * 共享状态协议的叶子名白名单与跨端基础类型。
 * @module dsh-pet/src/shared/state-types
 */
/** 一个叶子：计数器 + 载荷；data 为 null 表示还没有数据，消费端跳过。 */
export interface StateLeaf {
  counter: number;
  data: unknown;
}

/** 仅供单个渲染端消费的状态目标。缺省时沿用两端共享行为。 */
export type StateSurface = 'web' | 'desktop';

/** 宠物水平朝向；right 在渲染端通过水平镜像呈现。 */
export type PetFacing = 'left' | 'right';

/** 宠物纵向移动方向。 */
export type PetFacingY = 'up' | 'down';

/** 点播位置指令的运动方式。 */
export type PositionMode = 'instant' | 'spring' | 'line';

/** `/state` 全局段的叶子名白名单；类型与运行时路径校验共用此列表。 */
export const SECTION_LEAF_NAMES = [
  'config',
  'balance',
  'workStatus',
  'notify',
  'menu',
  'focusSession',
  'env',
  'grouping',
] as const;
export type SectionLeafName = (typeof SECTION_LEAF_NAMES)[number];

/** `/state` 单宠段的叶子名白名单；类型与运行时路径校验共用此列表。 */
export const PET_LEAF_NAMES = ['say', 'anim', 'position', 'throw', 'lock', 'sleep'] as const;
export type PetLeafName = (typeof PET_LEAF_NAMES)[number];
