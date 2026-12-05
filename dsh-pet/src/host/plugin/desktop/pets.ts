/**
 * 桌面宠物判定：按成品配置回答「现在要不要桌面窗、托盘要不要、窗口列表是什么」。
 * 三个取值函数每次现读配置，不缓存判定结果——缓存后下游拿到的是解构那一刻的快照，会一直用旧结论。
 * 读配置失败一律保守降级：按没有桌面宠物处理，托盘按仍要处理。
 * 不拉进程、不管重启时序（归 ./spawn 与 ./sync）。
 * @module dsh-pet/src/host/plugin/desktop/pets
 */
import { flattenPetList, readAllConfig } from '../../config.ts';
import type { ConfigPaths } from '../../config.ts';
import { DESKTOP_WINDOW_MODE_SET, PET_DISPLAY_PRIORITY_SET } from '../../config/constants.ts';
import type { DesktopHelperDeps } from './types.ts';

/** DesktopPets的输入。 */
export type DesktopPetsInput = Pick<DesktopHelperDeps, 'configPaths' | 'effectivePetList' | 'log'>;

/** 该宠物是否参与桌面模式（Electron 透明窗）。 */
const isDesktopVisible = (display: unknown): boolean => display === 'desktop' || display === 'both';

/** 一次现读的判定结果（`flattenPetList` 的元素形状由配置层决定，这里只关心数量与 display）。 */
interface DesktopDecision {
  /** 配置里的全部宠物。 */
  pets: Array<Record<string, unknown>>;
  /** 参与桌面模式的宠物。 */
  desktopPets: Array<Record<string, unknown>>;
}

/** 现读配置并算出判定；读不出来时抛出，由各取值函数决定降级方式。 */
function readDecision(configPaths: ConfigPaths): DesktopDecision {
  const merged = readAllConfig(configPaths);
  const pets = flattenPetList(merged);
  return { pets, desktopPets: pets.filter((pet) => isDesktopVisible(pet.display)) };
}

/**
 * 造桌面判定：三个取值函数 + 一行判定日志，都不持有状态。
 *
 * @param deps - 配置路径、桌面窗用的宠物列表来源与日志。
 * @returns 取值函数与诊断日志入口。
 */
export function createDesktopPets(deps: DesktopPetsInput) {
  const { configPaths, effectivePetList, log } = deps;

  /** 现在有没有桌面宠物；读配置失败按「没有」处理——宁可不起 helper，也不起一个没有宠物的空进程。 */
  const getHasDesktopPet = (): boolean => {
    try {
      return readDecision(configPaths).desktopPets.length > 0;
    } catch {
      return false;
    }
  };

  /** 托盘开关的当前值；读失败按「仍要托盘」处理（保守保留常驻图标）。 */
  const getTrayOn = (): boolean => {
    try {
      return readAllConfig(configPaths).main?.trayEnabled !== false;
    } catch {
      return true;
    }
  };

  /** 仅从 main 条目读取的桌面窗口层级；配置缺失或非法时按旧行为置顶。 */
  const getDisplayPriority = (): string => {
    try {
      const value = readAllConfig(configPaths).main?.petDisplayPriority;
      return typeof value === 'string' && PET_DISPLAY_PRIORITY_SET.has(value) ? value : 'always-on-top';
    } catch {
      return 'always-on-top';
    }
  };

  /** 仅从 main 条目读取的多宠窗口模式；配置缺失或非法时沿用上游独立窗口行为（per-pet）。 */
  const getDesktopWindowMode = (): string => {
    try {
      const value = readAllConfig(configPaths).main?.desktopWindowMode;
      return typeof value === 'string' && DESKTOP_WINDOW_MODE_SET.has(value) ? value : 'per-pet';
    } catch {
      return 'per-pet';
    }
  };

  /** 仅从 main 条目读取的 Windows 硬件加速开关；缺失或读失败默认关闭。 */
  const getDesktopHardwareAcceleration = (): boolean => {
    try {
      return readAllConfig(configPaths).main?.desktopHardwareAcceleration === true;
    } catch {
      return false;
    }
  };

  /** 参与桌面窗的宠物（给 helper 的启动参数）；读失败返回空列表。 */
  const desktopPetList = (): Array<{ id: string; size: number }> => {
    try {
      return effectivePetList()
        .filter((pet) => isDesktopVisible(pet.display))
        .map((pet) => ({ id: String(pet.id), size: Number(pet.size) }));
    } catch {
      return [];
    }
  };

  /** 打一行判定日志（诊断用）：设置页显示「仅桌面」却没有 helper 进程时，这行能分辨宿主读到的是 web 还是 desktop。 */
  const logDesktopDecision = (): void => {
    try {
      const { pets, desktopPets } = readDecision(configPaths);
      const trayOn = readAllConfig(configPaths).main?.trayEnabled !== false;
      log.info(
        `[dsh-pet] 桌面判定：pets=${pets.length}，桌面可见=${desktopPets.length}` +
          `（${desktopPets.map((pet) => String(pet.id)).join(',') || '无'}）→` +
          ` hasDesktopPet=${desktopPets.length > 0} tray=${trayOn}`,
      );
    } catch (e) {
      log.warn(`[dsh-pet] 宠物配置非法，桌面模式已跳过：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // 装配时先打一行，便于对照「这次进程起来时判定成了什么」。
  logDesktopDecision();

  return {
    getHasDesktopPet,
    getTrayOn,
    getDisplayPriority,
    getDesktopWindowMode,
    getDesktopHardwareAcceleration,
    desktopPetList,
    logDesktopDecision,
  };
}

/** DesktopPets的产出。 */
export type DesktopPets = ReturnType<typeof createDesktopPets>;
