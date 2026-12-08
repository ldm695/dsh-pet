/** 轮询循环装配：分别注册余额刷新、自动碎碎念与梦话的独立生命周期。 */
import { registerBalanceLoop } from './balance-loop.ts';
import { registerSleepTalkLoop } from './sleep-talk-loop.ts';
import { registerWhisperLoop } from './whisper-loop.ts';
import type { LoopsInput } from './loops-types.ts';

export type { LoopsInput } from './loops-types.ts';

/** 注册所有周期任务；各自 effect 负责安装和卸载对应计时器。 */
export function registerLoops(deps: LoopsInput): void {
  registerBalanceLoop(deps);
  registerWhisperLoop(deps);
  registerSleepTalkLoop(deps);
}

export { shouldSleepTalk } from './sleep-talk-loop.ts';
