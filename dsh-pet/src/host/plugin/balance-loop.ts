/** 余额自动刷新循环；每个循环由宿主 effect 单独持有和清理。 */
import { flattenPetList, readAllConfig } from '../config.ts';
import { selectNextEnabledBalancePet } from './auto-event-policy.ts';
import type { LoopsInput } from './loops-types.ts';

/** 独立模式启动期 AI 未就绪时的余额复查间隔（ms）。 */
const BALANCE_AI_WARMUP_MS = 4000;
/** 启动期最多进行三次短间隔复查。 */
const BALANCE_AI_WARMUP_ATTEMPTS = 3;

/** 注册余额周期刷新，并在插件卸载时清除其唯一计时器。 */
export function registerBalanceLoop(
  deps: Pick<
    LoopsInput,
    | 'ctx'
    | 'balancePeriodSec'
    | 'configPaths'
    | 'log'
    | 'refreshBalance'
    | 'sleep'
    | 'standaloneAiBalance'
    | 'standaloneAiPolicy'
  >,
): void {
  const { ctx, balancePeriodSec, configPaths, log, refreshBalance, sleep, standaloneAiBalance, standaloneAiPolicy } =
    deps;
  let lastAutoBalancePetId: string | undefined;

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
        // 余额数据虽全局共享，自动事件仍轮流归属给一只醒着且启用余额的宠物。
        const pets = flattenPetList(cfg);
        const balancePet = selectNextEnabledBalancePet(
          pets,
          lastAutoBalancePetId,
          (pet) => String(pet.id ?? ''),
          (petId) => sleep.sleeping(petId),
        );
        const aiPolicy = standaloneAiPolicy();
        if (!balancePet) {
          // 无可响应宠物时不发外部查询，避免白花调用。
          log.info('[dsh-pet] 余额周期跳过：没有醒着且启用余额的宠物');
        } else if (aiPolicy && !aiPolicy.isReady()) {
          // 启动时短暂复查；AI 长期未就绪后恢复正常周期，避免高频唤醒。
          log.info('[dsh-pet] 余额周期跳过：独立模式 AI 未就绪');
          if (warmupRemaining > 0) {
            warmupRemaining -= 1;
            delayMs = Math.min(delayMs, BALANCE_AI_WARMUP_MS);
          }
        } else if (aiPolicy && standaloneAiBalance && !standaloneAiBalance()?.provider) {
          log.info('[dsh-pet] 余额周期跳过：未配置独立余额查询服务商');
        } else {
          warmupRemaining = 0;
          lastAutoBalancePetId = String(balancePet.id);
          await refreshBalance(false, lastAutoBalancePetId);
        }
      } catch (error) {
        // 配置根文件损坏时停止重试，避免无意义地长期占用定时器。
        log.warn(
          '[dsh-pet] 余额周期读配置失败，周期刷新已停止（重启 DSH 后恢复）：' +
            (error instanceof Error ? error.message : String(error)),
        );
        return;
      }
      arm(delayMs);
    }
    void tick();
    return () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, 'dsh-pet: balance poll');
}
