/**
 * 桌面 Helper 的组合根：把宠物列表、进程拉起、重启串行化三块拼成对外能力。
 *
 * 只做装配，不含逻辑；三块的分工见 ./desktop/ 下各自模块头。
 * 必须始终成立：requestRestart 是唯一的重启入口，内部串行且不重叠。
 * @module dsh-pet/src/host/plugin/desktop-helper
 */
import { createDesktopPets } from './desktop/pets.ts';
import { createDesktopSpawn } from './desktop/spawn.ts';
import { createDesktopSync } from './desktop/sync.ts';
import type { DesktopHelperDeps } from './desktop/types.ts';

export type { DesktopHelperDeps };

/**
 * 创建桌面 Helper 的全部能力。
 * @param deps - 装配期对象与桌面侧需要的动作函数。
 * @returns 启动、停止、请求重启与素材根解析。
 */
export function createDesktopHelper(deps: DesktopHelperDeps) {
  const pets = createDesktopPets(deps);
  const spawn = createDesktopSpawn({
    ctx: deps.ctx,
    getHandlePetRoute: deps.getHandlePetRoute,
    log: deps.log,
    onConfigChanged: deps.onConfigChanged,
    reportDownload: deps.reportDownload,
    thumbUserRoot: deps.thumbUserRoot,
    getHasDesktopPet: pets.getHasDesktopPet,
    desktopPetList: pets.desktopPetList,
    getTrayOn: pets.getTrayOn,
    getDisplayPriority: pets.getDisplayPriority,
    getDesktopWindowMode: pets.getDesktopWindowMode,
    getDesktopHardwareAcceleration: pets.getDesktopHardwareAcceleration,
  });
  const sync = createDesktopSync({
    log: deps.log,
    logDesktopDecision: pets.logDesktopDecision,
    desktopPetList: pets.desktopPetList,
    getDisplayPriority: pets.getDisplayPriority,
    startHelper: spawn.startHelper,
    stopHelperAndWait: spawn.stopHelperAndWait,
    requestRuntimeReconcile: spawn.requestRuntimeReconcile,
  });
  return {
    startHelper: spawn.startHelper,
    stopHelper: spawn.stopHelper,
    requestRestart: sync.requestRestart,
    requestGroupingCenterMarker: spawn.requestGroupingCenterMarker,
    requestGroupingCenterRefresh: spawn.requestGroupingCenterRefresh,
    requestGroupingGather: spawn.requestGroupingGather,
    assetRootFor: spawn.assetRootFor,
    userRootFor: spawn.userRootFor,
    markDisposed: spawn.markDisposed,
    isActiveController: spawn.isActiveController,
    forwardConfigRequest: spawn.forwardConfigRequest,
  };
}

/** 桌面 Helper 生命周期的产出（供下游工厂按需 Pick）。 */
export type DesktopHelper = ReturnType<typeof createDesktopHelper>;
