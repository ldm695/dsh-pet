/**
 * 轮询循环：余额定时刷新与碎碎念定时触发，随插件卸载一并停止。
 *
 * 不实现取数与文案（归 balance-poll / chat-memory），只负责节奏与生命周期。
 * @module dsh-pet/src/host/plugin/loops
 */
import { findPetInstance, flattenPetList, readAllConfig } from '../config.ts';
import { isDisplayed } from '../surface.ts';
import { automaticWhisperSchedule } from '../whisper-policy.ts';
import { selectNextDuePetId, selectNextEnabledBalancePet } from './auto-event-policy.ts';
import { clampPeriodSec } from './period.ts';
import type { BalancePoll } from './balance-poll.ts';
import type { ChatMemory } from './chat-memory.ts';
import type { PetLookup } from './pet-lookup.ts';
import type { HostSetup } from './setup.ts';
import type { HostContext } from './context.ts';

/** 梦话周期的兜底值（秒）：配置里 eventsRefreshSec.sleepTalk 缺失/非法时用它。 */
const SLEEP_TALK_DEFAULT_SEC = 60;

/** 轮询循环的输入。 */
export type LoopsInput = {
  /** 宿主上下文（apply 收到的那一个）。 */
  ctx: HostContext;
} & Pick<BalancePoll, 'balancePeriodSec'> &
  Pick<HostSetup, 'configPaths'> &
  Pick<ChatMemory, 'lastWhisperAt'> &
  Pick<PetLookup, 'lock'> &
  Pick<PetLookup, 'sleep'> &
  Pick<HostSetup, 'log'> &
  Pick<ChatMemory, 'publishWhisper'> &
  Pick<ChatMemory, 'publishSleepTalk'> &
  Pick<BalancePoll, 'refreshBalance'> &
  Pick<HostSetup, 'standaloneAiPolicy'> &
  Partial<Pick<HostSetup, 'standaloneAiBalance'>> &
  Pick<BalancePoll, 'whisperPeriodSec'> & {
    /** 当前是否允许触发谷价限定的自动碎碎念；具体计价实现由装配根注入。 */
    isWhisperValleyTime?: (now?: Date) => boolean;
  };

/** 独立模式启动期等待异步 AI 校验完成时的余额复查间隔（ms）。 */
const BALANCE_AI_WARMUP_MS = 4000;
/** 独立模式启动期等待 AI 就绪的最多短间隔复查次数，避免未配置用户长期高频唤醒。 */
const BALANCE_AI_WARMUP_ATTEMPTS = 3;

/** 注册轮询循环；返回的清理函数由 ctx.effect 收集。 */
export function registerLoops(deps: LoopsInput): void {
  const {
    ctx,
    balancePeriodSec,
    configPaths,
    lastWhisperAt,
    lock,
    log,
    publishWhisper,
    publishSleepTalk,
    refreshBalance,
    sleep,
    standaloneAiBalance,
    standaloneAiPolicy,
    whisperPeriodSec,
    isWhisperValleyTime = () => true,
  } = deps;
  /** 自动余额事件的轮转游标：只记上次响应该周期结果的宠物 id。 */
  let lastAutoBalancePetId: string | undefined;
  // 余额周期刷新：host 侧唯一定时器。周期每次重新读配置 eventsRefreshSec.balance，改了下一拍跟上。
  // 没有任何启用余额的宠物，或独立模式下 AI 未就绪/未选余额服务商时跳过查询：不白花调用，也不弹错误提示气泡。
  ctx.effect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let warmupRemaining = BALANCE_AI_WARMUP_ATTEMPTS;
    function arm(delayMs: number): void {
      if (disposed) return;
      timer = setTimeout(() => void tick(), delayMs);
    }
    async function tick(): Promise<void> {
      let sec: number;
      let delayMs: number;
      try {
        const cfg = readAllConfig(configPaths);
        sec = balancePeriodSec(cfg);
        delayMs = Math.max(1000, sec * 1000);
        // 没有任何「醒着且启用余额」的宠物 → 不查（省外部调用）：睡着的宠物不看不听，
        // 拉了也只会白花一次外部 API；配置改了或醒了，下一拍自然跟上。
        const pets = flattenPetList(cfg);
        const balancePet = selectNextEnabledBalancePet(
          pets,
          lastAutoBalancePetId,
          (pet) => String(pet.id ?? ''),
          (petId) => sleep.sleeping(petId),
        );
        const aiPolicy = standaloneAiPolicy();
        if (!balancePet) {
          log.info('[dsh-pet] 余额周期跳过：没有醒着且启用余额的宠物');
        } else if (aiPolicy && !aiPolicy.isReady()) {
          // 独立模式下 AI 未就绪时设置页会冻结「余额功能」开关，此时不触发自动查询，避免首屏弹出异常提示气泡。
          log.info('[dsh-pet] 余额周期跳过：独立模式 AI 未就绪');
          if (warmupRemaining > 0) {
            warmupRemaining -= 1;
            delayMs = Math.min(delayMs, BALANCE_AI_WARMUP_MS);
          }
        } else if (aiPolicy && standaloneAiBalance && !standaloneAiBalance()?.provider) {
          // 独立模式明确未选余额查询服务商（空串表示不查询）时跳过，不回落到 'standalone' 报错。
          log.info('[dsh-pet] 余额周期跳过：未配置独立余额查询服务商');
        } else {
          warmupRemaining = 0;
          // 余额数据仍是全局一份，但自动事件只归属给一只醒着且启用余额的宠物，并按顺序轮流响应。
          lastAutoBalancePetId = String(balancePet.id);
          await refreshBalance(false, lastAutoBalancePetId);
        }
      } catch (e) {
        // 读配置抛错 = 安装损坏（readAllConfig 只在内置默认缺失/损坏时抛，用户层写坏只会告警回退）：
        // 不再重排——每 30 分钟重试一次没有意义，而且会白占一个常驻定时器。留一行 warn：这条路径
        // 会让余额周期永久停摆，不打日志就与「查了但没变化」无法区分。
        log.warn(
          '[dsh-pet] 余额周期读配置失败，周期刷新已停止（重启 DSH 后恢复）：' +
            (e instanceof Error ? e.message : String(e)),
        );
        return;
      }
      arm(delayMs);
    }
    void tick(); // 启动即拉一次，不等第一个周期
    return () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, 'dsh-pet: balance poll');

  // 碎碎念周期：host 侧调度。一拍最多触发一只宠物，按顺序轮转；同拍其它到期宠物不排队，周期从本拍重算。
  // 用固定拍 + 逐宠物比对 lastWhisperAt，而不是每宠一个定时器：宠物随配置增删、周期随条目改，
  // 固定拍天然跟上，不用维护一堆定时器的生命周期。
  ctx.effect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    /** 上次实际触发的宠物：相邻调度周期从下一只开始，避免总由配置列表前面的宠物响应。 */
    let lastTriggeredPetId: string | undefined;
    /** 生成仍在进行时到达下一拍，则跳过本拍，避免并发模型请求。 */
    let whisperInFlight = false;
    /** 当前 main 配置是否要求自动碎碎念只在谷价时段触发。 */
    let valleyOnly = false;

    /** 触发一只宠物。临派发前复核谷价，避免调度与真正发起之间跨过峰谷边界。 */
    async function triggerWhisper(petId: string, duePetIds: string[]): Promise<void> {
      whisperInFlight = true;
      try {
        // 再读一次开关并在真正派发前复核时段。
        try {
          valleyOnly = readAllConfig(configPaths).main?.whisperValleyOnly === true;
        } catch {
          valleyOnly = true; // 配置读失败时按更严格的限制处理。
        }
        if (valleyOnly && !isWhisperValleyTime()) {
          for (const duePetId of duePetIds) lastWhisperAt.delete(duePetId);
          log.info(`[dsh-pet] 碎碎念跳过 pet=${petId}（峰价时段）`);
        } else {
          // kind=whisper 让生成侧按 voiceWhisperEnabled 决定要不要带 voiceTo。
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
        // 每一拍的账：检查几只、到点几只、实际触发谁、没到点几只、跳过几只。
        let checked = 0;
        let notDue = 0;
        const skipped: string[] = [];
        const pets = flattenPetList(cfg);
        const duePets: Array<{ id: string; periodSec: number }> = [];
        for (const pet of pets) {
          const petId = String(pet.id ?? '');
          if (!petId) continue;
          // petId 就是从同一份 cfg 拍平出来的，所以必然命中（findPetInstance 与 flattenPetList
          // 搜索同一集合）；查不到只可能是两者口径漂移——跳过这一拍，不猜也不兜底 main。
          const found = findPetInstance(cfg, petId);
          if (!found) continue;
          checked += 1;
          const schedule = automaticWhisperSchedule(
            standaloneAiPolicy(),
            pet.whisperEnabled === true,
            whisperPeriodSec(found.conf),
          );
          if (!schedule.enabled) {
            // 两种「没启用」分开记：宠物自己关掉，与独立模式 AI 未就绪，处理方式完全不同
            skipped.push(petId + ': ' + (pet.whisperEnabled === true ? '独立模式 AI 未就绪' : 'whisperEnabled=false'));
            continue;
          }
          // 配置上不显示的宠物不生成：用户选「都不显示」就是不用了，后台继续调模型纯属白烧额度（#237）。
          // 放在 min 之前：不可见的宠物也不该把整拍的周期拖住。不推进 lastWhisperAt——
          // 与占用锁同一口径，重新可见后下一拍立刻补一句。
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
          // 占用锁：这只宠物被占用时跳过这一拍——不生成也不补（碎碎念是瞬时事件，过期即弃），
          // 且不推进 lastWhisperAt：锁一放开，下一拍就该照常说。
          // 只挡这一处 per-pet 来源；全局段（balance / workStatus）由渲染端按宠物忽略——
          // 宿主跳过写入会连带静音别的宠物。
          if (lock.locked(petId)) {
            skipped.push(petId + ': 占用锁跳过');
            continue;
          }
          // 睡觉：不生成、也不推进 lastWhisperAt——醒来的下一拍立刻补一句，与占用锁同一口径。
          if (sleep.sleeping(petId)) {
            skipped.push(petId + ': 睡觉中');
            continue;
          }
          duePets.push({ id: petId, periodSec: sec });
        }
        // 同拍到期的其它宠物不缓存、不补发；每只到期宠物都从本拍起重新计算自己的周期。
        // 因此即使存在多个开启碎碎念的实例，一拍最多消耗一次模型调用。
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
          skipped.push('上一句仍在生成，本拍不并发触发');
        }
        if (Number.isFinite(min)) next = min;
        // 每拍一行汇总：调度是否还在跑、触发对象与跳过原因，全在这一行里。
        log.info(
          `[dsh-pet] 碎碎念调度：检查 ${checked} 只 → 到点 ${duePets.length}、触发 ${triggeredPetId ?? '无'}、未到点 ${notDue}、跳过 ${skipped.length}` +
            (duePets.length > 1 ? `；同拍其余 ${duePets.length - 1} 只不排队，按各自周期等待下次` : '') +
            (skipped.length > 0 ? `（${skipped.join('；')}）` : '') +
            `；下一拍 ${next}s`,
        );
      } catch (e) {
        // 读配置抛错 = 安装损坏（同余额定时器）：不再重排，别白占常驻句柄。
        // 但必须留一行 warn：这条路径会让自动碎碎念永久停摆。
        log.warn(
          '[dsh-pet] 碎碎念调度读配置失败，自动碎碎念已停止（重启 DSH 后恢复）：' +
            (e instanceof Error ? e.message : String(e)),
        );
        return;
      }
      arm(next);
    }
    void tick(); // 启动即生成一次，不等第一个周期
    return () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, 'dsh-pet: whisper poll');

  // 梦话周期：只对正在睡的宠物，按各自条目的 eventsRefreshSec.sleepTalk 排。
  // 与碎碎念同一个形态（固定拍 + 逐宠物比对 lastAt），宠物增删与周期改动天然跟上。
  ctx.effect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    /** petId → 上一次说梦话的时刻；醒来不清，下次睡着时按周期自然接着算。 */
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
          // 与碎碎念同口径：关掉碎碎念的宠物不再有任何后台生成，配置上不显示的也不生成（#237）。
          // 放在 min 之前：被跳过的宠物不该把整拍的周期拖住。不推进 lastTalkAt——重新可见后下一拍立刻补一句。
          if (!shouldSleepTalk(found.pet)) continue;
          const sec = sleepTalkPeriodSec(found.conf);
          min = Math.min(min, sec);
          if (now - (lastTalkAt.get(petId) ?? 0) < sec * 1000) continue;
          lastTalkAt.set(petId, now);
          // 不 await：生成要几秒，别把调度拍拖住
          void publishSleepTalk(petId).catch(() => {});
        }
        if (Number.isFinite(min)) next = min;
      } catch (e) {
        // 读配置抛错 = 安装损坏：停止本循环并留一行日志（与另外两个循环同一口径）
        log.warn(
          '[dsh-pet] 梦话调度读配置失败，说梦话已停止（重启 DSH 后恢复）：' +
            (e instanceof Error ? e.message : String(e)),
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

/**
 * 这只宠物这一刻该不该说梦话。
 *
 * 两道判定与碎碎念同口径：宠物自己关掉碎碎念就不再有任何后台生成；配置上不显示的
 * 宠物也不生成——用户选「都不显示」就是不用了，后台继续调模型纯属白烧额度（#237）。
 *
 * @param pet - 成品配置拍平后的宠物条目。
 * @returns 两道判定都通过时为 true。
 * @internal
 */
export function shouldSleepTalk(pet: Record<string, unknown>): boolean {
  if (pet.whisperEnabled !== true) return false;
  return isDisplayed(String(pet.display ?? ''));
}

/** 梦话周期（秒）：条目级 eventsRefreshSec.sleepTalk，读不到按 60 兜底（与配置注释同一口径）。 */
function sleepTalkPeriodSec(conf: Record<string, unknown>): number {
  const table = conf.eventsRefreshSec as Record<string, unknown> | undefined;
  return clampPeriodSec(table?.sleepTalk, SLEEP_TALK_DEFAULT_SEC);
}
