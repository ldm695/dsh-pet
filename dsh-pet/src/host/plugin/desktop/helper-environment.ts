/** Desktop Helper 子进程环境变量的结构化映射。 */
import type { ControlSurface } from '../../../shared/control-surface.ts';

interface HelperEnvironmentInput {
  configUrl: string;
  siteUrl: string;
  openTarget: ControlSurface;
  displayName: string;
  appIcon: string;
  notificationIcon: string;
  handoffFromSurface: ControlSurface | null;
  standaloneFallback: boolean;
  pets: Array<{ id: string; size: number }>;
  displayPriority: string;
  stageMode: string;
  hardwareAcceleration: string;
}

/** 将桌面配置和宿主状态编码为 Helper 启动环境。 */
export function createHelperEnvironment(input: HelperEnvironmentInput): Record<string, string | undefined> {
  return {
    DSH_PET_CONFIG_URL: input.configUrl,
    // siteUrl 含启动令牌，只交给 Helper 内存使用；禁止写入日志。
    DSH_PET_SITE_URL: input.siteUrl,
    DSH_PET_OPEN_TARGET: input.openTarget,
    DSH_PET_DISPLAY_NAME: input.displayName,
    DSH_PET_APP_ICON: input.appIcon,
    DSH_PET_NOTIFICATION_ICON: input.notificationIcon,
    ...(input.handoffFromSurface ? { DSH_PET_CONTROL_HANDOFF_FROM: input.handoffFromSurface } : {}),
    DSH_PET_SCALE: '1',
    DSH_PET_BRIDGE: '1',
    ...(input.standaloneFallback ? { DSH_PET_IN_PROCESS: undefined, DSH_PET_APP_MODE: '0' } : {}),
    DSH_PET_PETS: JSON.stringify(input.pets),
    DSH_PET_DISPLAY_PRIORITY: input.displayPriority,
    DSH_PET_STAGE_MODE: input.stageMode,
    DSH_PET_HW_ACCEL: input.hardwareAcceleration,
  };
}
