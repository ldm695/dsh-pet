/** 自动碎碎念循环；固定拍轮询所有实例并限制同一时刻只有一次生成。 */
import { findPetInstance, flattenPetList, readAllConfig } from '../config.ts';
import { isDisplayed } from '../surface.ts';
import { automaticWhisperSchedule } from '../whisper-policy.ts';
import { selectNextDuePetId } from './auto-event-policy.ts';
import type { LoopsInput } from './loops-types.ts';

/** 注册自动碎碎念调度，并在插件卸载时清除其唯一计时器。 */
export function registerWhisperLoop(
  deps: Pick<
    LoopsInput,
    | 'ctx'
    | 'configPaths'
    | 'lock'
    | 'log'
    | 'publishWhisper'
    | 'sleep'
    | 'standaloneAiPolicy'
    | 'whisperPeriodSec'
    | 'isWhisperValleyTime'
  >,
): void {
  const {
    ctx,
    configPaths,
    lock,
    log,
    publishWhisper,
    sleep,
    standaloneAiPolicy,
    whisperPeriodSec,
    isWhisperValleyTime = () => true,
  } = deps;
  const lastWhisperAt = new Map<string, number>();

  ctx.effect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastTriggeredPetId: string | undefined;
    let whisperInFlight = false;
    let valleyOnly = false;

    // 固定拍扫描配置，宠物增删和周期变更无需维护逐宠物定时器。
    async function triggerWhisper(petId: string, duePetIds: string[]): Promise<void> {
      whisperInFlight = true;
      try {
        try {
          valleyOnly = readAllConfig(configPaths).main?.whisperValleyOnly === true;
        } catch {
          valleyOnly = true;
        }
        if (valleyOnly && !isWhisperValleyTime()) {
          for (const duePetId of duePetIds) lastWhisperAt.delete(duePetId);
          log.info(`[dsh-pet] 碎碎念跳过 pet=${petId}（峰价时段）`);
        } else {
          await publishWhisper(petId, undefined, undefined, 'whisper');
        }
      } catch {
        // 失败原因已经由 publishWhisper 记录；本拍最多触发一只，不补发给其他宠物。
      } finally {
        whisperInFlight = false;
      }
    }

    function arm(sec: number): void {
      if (disposed) return;
      timer = setTimeout(() => void tick(), Math.max(1000, sec * 1000));
    }
    function tick(): void {
      let next = 300;
      try {
        const cfg = readAllConfig(configPaths);
        valleyOnly = cfg.main?.whisperValleyOnly === true;
        const now = Date.now();
        let min = Infinity;
        let checked = 0;
        let notDue = 0;
        const skipped: string[] = [];
        const pets = flattenPetList(cfg);
        const duePets: Array<{ id: string; periodSec: number }> = [];
        for (const pet of pets) {
          const petId = String(pet.id ?? '');
          if (!petId) continue;
          const found = findPetInstance(cfg, petId);
          if (!found) continue;
          checked += 1;
          const schedule = automaticWhisperSchedule(
            standaloneAiPolicy(),
            pet.whisperEnabled === true,
            whisperPeriodSec(found.conf),
          );
          if (!schedule.enabled) {
            skipped.push(petId + ': ' + (pet.whisperEnabled === true ? '独立模式 AI 未就绪' : 'whisperEnabled=false'));
            continue;
          }
          const display = String(pet.display ?? '');
          if (!isDisplayed(display)) {
            skipped.push(petId + ': display=none');
            continue;
          }
          const sec = schedule.periodSec;
          min = Math.min(min, sec);
          if (valleyOnly && !isWhisperValleyTime(new Date(now))) {
            skipped.push(petId + ': 峰价时段');
            continue;
          }
          if (now - (lastWhisperAt.get(petId) ?? 0) < sec * 1000) {
            notDue += 1;
            continue;
          }
          if (lock.locked(petId)) {
            // 瞬时事件不排队；锁释放后下一拍再判断，不推进该宠物周期。
            skipped.push(petId + ': 占用锁跳过');
            continue;
          }
          if (sleep.sleeping(petId)) {
            // 睡眠期间不生成，也不推进周期；醒来后的下一拍可立即补发。
            skipped.push(petId + ': 睡觉中');
            continue;
          }
          duePets.push({ id: petId, periodSec: sec });
        }
        for (const pet of duePets) lastWhisperAt.set(pet.id, now);
        let triggeredPetId: string | undefined;
        if (duePets.length > 0 && !whisperInFlight) {
          triggeredPetId = selectNextDuePetId(
            pets,
            duePets.map((pet) => pet.id),
            lastTriggeredPetId,
          );
          if (triggeredPetId) {
            lastTriggeredPetId = triggeredPetId;
            const selectedSec = duePets.find((pet) => pet.id === triggeredPetId)?.periodSec ?? min;
            log.info(`[dsh-pet] 碎碎念到点 pet=${triggeredPetId}（周期 ${selectedSec}s），本拍仅触发一只`);
            void triggerWhisper(
              triggeredPetId,
              duePets.map((pet) => pet.id),
            );
          }
        } else if (duePets.length > 0) {
          // 同一时刻最多一次模型调用；漏过的宠物不排队，按自身周期再次判断。
          skipped.push('上一句仍在生成，本拍不并发触发');
        }
        if (Number.isFinite(min)) next = min;
        log.info(
          `[dsh-pet] 碎碎念调度：检查 ${checked} 只 → 到点 ${duePets.length}、触发 ${triggeredPetId ?? '无'}、未到点 ${notDue}、跳过 ${skipped.length}` +
            (duePets.length > 1 ? `；同拍其余 ${duePets.length - 1} 只不排队，按各自周期等待下次` : '') +
            (skipped.length > 0 ? `（${skipped.join('；')}）` : '') +
            `；下一拍 ${next}s`,
        );
      } catch (error) {
        log.warn(
          '[dsh-pet] 碎碎念调度读配置失败，自动碎碎念已停止（重启 DSH 后恢复）：' +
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
  }, 'dsh-pet: whisper poll');
}
