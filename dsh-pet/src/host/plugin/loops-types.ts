/** 宿主周期任务的依赖契约，由循环装配层与各循环共同引用。 */
import type { BalancePoll } from './balance-poll.ts';
import type { ChatMemory } from './chat-memory.ts';
import type { PetLookup } from './pet-lookup.ts';
import type { HostSetup } from './setup.ts';
import type { HostContext } from './context.ts';

/** 余额、碎碎念与梦话循环的共同依赖。 */
export type LoopsInput = {
  /** 宿主上下文（apply 收到的那一个）。 */
  ctx: HostContext;
} & Pick<BalancePoll, 'balancePeriodSec'> &
  Pick<HostSetup, 'configPaths'> &
  Pick<PetLookup, 'lock'> &
  Pick<PetLookup, 'sleep'> &
  Pick<HostSetup, 'log'> &
  Pick<ChatMemory, 'publishWhisper'> &
  Pick<ChatMemory, 'publishSleepTalk'> &
  Pick<BalancePoll, 'refreshBalance'> &
  Pick<HostSetup, 'standaloneAiPolicy'> &
  Partial<Pick<HostSetup, 'standaloneAiBalance'>> &
  Pick<BalancePoll, 'whisperPeriodSec'> & {
    /** 当前是否允许触发谷价限定的自动碎碎念；计价实现由装配根注入。 */
    isWhisperValleyTime?: (now?: Date) => boolean;
  };
