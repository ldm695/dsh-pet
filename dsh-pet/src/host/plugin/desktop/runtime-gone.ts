/**
 * 运行实例消失后的动作决策：纯函数，供 spawn 与测试共用。
 * @module dsh-pet/src/host/plugin/desktop/runtime-gone
 */
import type { ControlSurface } from '../../../shared/control-surface.ts';
import type { ControlAuthority, RuntimeGoneReason } from '../../helper/control-client.ts';

/** 运行实例消失后宿主应采取的动作。 */
export type RuntimeGoneAction = 'start' | 'start-standalone' | 'none';

/**
 * 按宿主形态与消失原因决定是否拉起 Helper。
 *
 * Standalone 自己就是运行实例，只有确认连接断开（lost）时才允许外置 fallback；
 * unavailable 期间不拉起，避免与同进程中枢争抢端点。
 */
export function runtimeGoneAction(surface: ControlSurface, reason: RuntimeGoneReason): RuntimeGoneAction {
  if (surface !== 'standalone') return 'start';
  return reason === 'lost' ? 'start-standalone' : 'none';
}

/**
 * 运行实例断开时，记录“从旧活动端切换到我”的待发通知。
 *
 * 只在 lost 且旧活动端不是自己时生成；unavailable（从未连上）不产生，
 * 因此 Ctrl+C 后首次启动不会误报，而 Standalone 退出、Web 接管时能补发。
 */
export function pendingHandoffForLoss(
  surface: ControlSurface,
  reason: RuntimeGoneReason,
  authority: ControlAuthority | null,
): { from: ControlSurface; to: ControlSurface } | null {
  if (reason !== 'lost') return null;
  const from = authority?.surface;
  if (!from || from === surface) return null;
  return { from, to: surface };
}
