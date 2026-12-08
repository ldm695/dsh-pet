/** 梦话调度循环：按宠物配置周期轮询当前睡眠实例。 */
import { findPetInstance, readAllConfig } from '../config.ts';
import { isDisplayed } from '../surface.ts';
import { clampPeriodSec } from './period.ts';
import type { LoopsInput } from './loops-types.ts';

/** 梦话周期的兜底值（秒）。 */
const SLEEP_TALK_DEFAULT_SEC = 60;

/** 这只宠物这一刻是否允许触发梦话。 */
export function shouldSleepTalk(pet: Record<string, unknown>): boolean {
  if (pet.whisperEnabled !== true) return false;
  return isDisplayed(String(pet.display ?? ''));
}

/** 注册梦话周期，并在插件卸载时清除其唯一计时器。 */
export function registerSleepTalkLoop(
  deps: Pick<LoopsInput, 'ctx' | 'configPaths' | 'log' | 'publishSleepTalk' | 'sleep'>,
): void {
  const { ctx, configPaths, log, publishSleepTalk, sleep } = deps;
  ctx.effect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // 醒来不清历史时间；再次入睡后仍按原周期继续计算。
    const lastTalkAt = new Map<string, number>();
    function arm(sec: number): void {
      if (disposed) return;
      timer = setTimeout(() => void tick(), Math.max(1000, sec * 1000));
    }
    function tick(): void {
      let next = SLEEP_TALK_DEFAULT_SEC;
      try {
        const cfg = readAllConfig(configPaths);
        const now = Date.now();
        let min = Infinity;
        for (const petId of sleep.ids()) {
          const found = findPetInstance(cfg, petId);
          if (!found) continue;
          if (!shouldSleepTalk(found.pet)) continue;
          const sec = sleepTalkPeriodSec(found.conf);
          min = Math.min(min, sec);
          if (now - (lastTalkAt.get(petId) ?? 0) < sec * 1000) continue;
          lastTalkAt.set(petId, now);
          void publishSleepTalk(petId).catch(() => {});
        }
        if (Number.isFinite(min)) next = min;
      } catch (error) {
        log.warn(
          '[dsh-pet] 梦话调度读配置失败，说梦话已停止（重启 DSH 后恢复）：' +
            (error instanceof Error ? error.message : String(error)),
        );
        return;
      }
      arm(next);
    }
    void tick();
    return () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, 'dsh-pet: sleep talk poll');
}

function sleepTalkPeriodSec(conf: Record<string, unknown>): number {
  const table = conf.eventsRefreshSec as Record<string, unknown> | undefined;
  return clampPeriodSec(table?.sleepTalk, SLEEP_TALK_DEFAULT_SEC);
}
