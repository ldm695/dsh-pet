import type { PetDisplay } from './types.ts';

/** 宠物在桌面与网页两个显示面上的独立可见状态。 */
export interface PetVisibility {
  desktopVisible: boolean;
  webVisible: boolean;
  /** 兼容旧 UI / API 的派生四态值；不作为独立事实源。 */
  display: PetDisplay;
}

export interface PetVisibilitySource {
  display?: unknown;
  desktopVisible?: unknown;
  webVisible?: unknown;
}

export interface PetVisibilityPatch {
  display?: unknown;
  desktopVisible?: unknown;
  webVisible?: unknown;
}

/** 该显示档是否包含桌面端。 */
export function isDesktopVisible(display: unknown): display is Extract<PetDisplay, 'desktop' | 'both'> {
  return display === 'desktop' || display === 'both';
}

/** 该显示档是否包含网页端。 */
export function isWebVisible(display: unknown): display is Extract<PetDisplay, 'web' | 'both'> {
  return display === 'web' || display === 'both';
}

/** 两个布尔位 → 兼容显示枚举。 */
export function displayFromVisibility(desktopVisible: boolean, webVisible: boolean): PetDisplay {
  if (desktopVisible) return webVisible ? 'both' : 'desktop';
  return webVisible ? 'web' : 'none';
}

/** 兼容显示枚举 → 两个独立布尔位；未知枚举返回 undefined。 */
export function visibilityFromDisplay(display: unknown): PetVisibility | undefined {
  if (display === 'both') return { display, desktopVisible: true, webVisible: true };
  if (display === 'desktop') return { display, desktopVisible: true, webVisible: false };
  if (display === 'web') return { display, desktopVisible: false, webVisible: true };
  if (display === 'none') return { display, desktopVisible: false, webVisible: false };
  return undefined;
}

/**
 * 读取宠物配置的显示状态。
 *
 * 两个新布尔字段都写全时以它们为准；都未写时兼容旧 `display`。只写其中一个布尔字段视为
 * 不完整配置并返回 undefined，调用方负责告警或拒绝写入。
 */
export function readPetVisibility(source: PetVisibilitySource | null | undefined): PetVisibility | undefined {
  if (!source) return undefined;
  const hasDesktop = typeof source.desktopVisible === 'boolean';
  const hasWeb = typeof source.webVisible === 'boolean';
  if (hasDesktop && hasWeb) {
    return {
      desktopVisible: source.desktopVisible as boolean,
      webVisible: source.webVisible as boolean,
      display: displayFromVisibility(source.desktopVisible as boolean, source.webVisible as boolean),
    };
  }
  if (source.desktopVisible !== undefined || source.webVisible !== undefined) return undefined;
  return visibilityFromDisplay(source.display);
}

/**
 * 把“整值切换”或“单端布尔补丁”应用到当前宠物状态。
 *
 * - `{ display }`：兼容设置下拉框和右键菜单，同时切换两端，不能与布尔字段混用。
 * - `{ desktopVisible? , webVisible? }`：只修改显式给出的布尔位，另一位保持当前状态。
 */
export function applyPetVisibilityPatch(
  current: PetVisibilitySource | null | undefined,
  patch: PetVisibilityPatch,
): PetVisibility | undefined {
  const hasDesktop = patch.desktopVisible !== undefined;
  const hasWeb = patch.webVisible !== undefined;
  const hasDisplay = patch.display !== undefined;
  if (hasDisplay) {
    if (hasDesktop || hasWeb) return undefined;
    return visibilityFromDisplay(patch.display);
  }
  if (!hasDesktop && !hasWeb) return undefined;
  if (hasDesktop && typeof patch.desktopVisible !== 'boolean') return undefined;
  if (hasWeb && typeof patch.webVisible !== 'boolean') return undefined;
  const before = readPetVisibility(current);
  if (!before) return undefined;
  const desktopVisible = hasDesktop ? (patch.desktopVisible as boolean) : before.desktopVisible;
  const webVisible = hasWeb ? (patch.webVisible as boolean) : before.webVisible;
  return {
    desktopVisible,
    webVisible,
    display: displayFromVisibility(desktopVisible, webVisible),
  };
}
