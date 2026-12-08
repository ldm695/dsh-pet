/**
 * Web 桌宠右键菜单的数据装配。
 *
 * 菜单树只依赖当前配置、睡眠状态和第三方菜单快照；DOM 挂载与动作派发由卡片入口负责。
 * @module dsh-pet/src/client/pet/card/context-menu
 */
import {
  buildMemeBranch,
  buildMenuTree,
  buildMoreBranch,
  displayMenuBranch,
  memeThumbUrl,
  type MenuMoreItem,
  type MenuNode,
} from '../../../shared/menu.ts';
import { CHAT_HOTKEY_HINT } from '../../../shared/chat/index.ts';
import { ROUTE_PATH } from '../../../shared/constants.ts';
import { SLEEP_HOTKEY_HINT } from '../../../shared/sleep-hotkey.ts';
import { TODO_HOTKEY_HINT } from '../../../shared/todo/hotkey.ts';
import type { RuntimePet } from '../types.ts';

/** 当前卡片生成 Web 右键菜单所需的快照。 */
export interface PetContextMenuInput {
  /** 已合并的本宠配置。 */
  config: RuntimePet;
  /** 第三方注册菜单的最新快照。 */
  menuItems: readonly MenuMoreItem[];
  /** 当前睡眠阶段是否正在运行。 */
  asleep: boolean;
}

/**
 * 按 Web 端菜单顺序组合共享菜单分支与桌面动作。
 *
 * @param input - 配置、菜单快照及睡眠状态。
 * @returns 可交给共享菜单挂载器的菜单树。
 */
export function buildPetContextMenu(input: PetContextMenuInput): MenuNode[] {
  const { config, menuItems, asleep } = input;
  const more = buildMoreBranch(menuItems);
  const memes = buildMemeBranch(config, (name) => memeThumbUrl(ROUTE_PATH, config.assetRoot, name));
  const canSleep = (config.animations.sleep ?? []).length > 0;
  const sleepItem: MenuNode = asleep
    ? { label: '起来', action: 'wake', hint: SLEEP_HOTKEY_HINT }
    : { label: '睡觉', action: 'sleep', hint: SLEEP_HOTKEY_HINT };
  const tools: MenuNode[] = [
    { label: '查看余额', action: 'show-balance' },
    { label: '查询天气', action: 'show-environment' },
    { label: '待办事项', action: 'todo', hint: TODO_HOTKEY_HINT },
    { label: '碎碎念', action: 'whisper' },
    { label: '对话', action: 'chat', hint: CHAT_HOTKEY_HINT },
    ...(memes ? [memes] : []),
    ...(canSleep ? [sleepItem] : []),
  ];
  const tail: MenuNode[] = [
    // 显示位置子菜单与桌面端同一份；改成不含 web 的值后本宠物会从页面消失。
    displayMenuBranch(),
    { label: '回到初始位置', action: 'home' },
  ];
  return [
    ...tools,
    ...buildMenuTree(config.animations, config.webHorizontalOnly === true),
    ...tail,
    ...(more ? [more] : []),
  ];
}
