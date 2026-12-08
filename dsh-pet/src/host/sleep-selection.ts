/** 睡眠动画与台词的纯配置选择逻辑。 */
import { stringPool } from './config/string-pool.ts';

/** 一套睡觉动作的名字（宿主挑好写进叶子，渲染端照此播 start → loop → end）。 */
export interface SleepSetNames {
  /** 入睡过渡（播一次） */
  readonly start: string;
  /** 睡眠循环（无限播） */
  readonly loop: string;
  /** 醒来过渡（播一次） */
  readonly end: string;
}

/** 条目级睡觉文案与情景提示词的解析结果；空池/空串 = 没配，由调用方决定不弹/不拼。 */
export interface SleepTexts {
  start: string[];
  end: string[];
  refuse: string[];
}

/**
 * 从池里随机挑一句；空池返回 undefined，调用方据此不弹气泡。
 *
 * 默认文案只存在于内置配置 `assets/config.jsonc`：合并层对缺失/非法字段都回落到它，
 * 所以正常安装下池永远非空。真的空了说明配置损坏——这时宁可不说话，也不在代码里再抄一份文案。
 */
export function pickSleepText(pool: readonly string[]): string | undefined {
  return pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : undefined;
}

/** 把条目配置里的睡觉文案收窄成可用池（合并层已填好默认值，这里只做类型收窄）。 */
export function sleepTextsOf(conf: Record<string, unknown>): SleepTexts {
  return {
    start: stringPool(conf.sleepStartTexts),
    end: stringPool(conf.sleepEndTexts),
    refuse: stringPool(conf.sleepRefuseTexts),
  };
}

/**
 * 从成品 `animations.sleep` 里挑一套：外层整套随机，三段各自在候选数组里随机挑一个。
 *
 * 三段必须来自同一套（否则蹲着入睡、趴着醒来），所以整轮挑选只有一次随机数决定套。
 * @param animations - 成品动画配置（可能来自任何一个条目）。
 * @param roll - 随机源，测试注入固定值。
 * @returns 选中的三段名字；没有可用套时 null（调用方据此拒绝入睡）。
 */
export function pickSleepNames(animations: unknown, roll: () => number = Math.random): SleepSetNames | null {
  const conf = animations && typeof animations === 'object' ? (animations as Record<string, unknown>) : {};
  const sets = Array.isArray(conf.sleep) ? conf.sleep : [];
  const usable: SleepSetNames[] = [];
  for (const set of sets) {
    if (!set || typeof set !== 'object') continue;
    const entry = set as Record<string, unknown>;
    const start = stringPool(entry.start);
    const loop = stringPool(entry.loop);
    const end = stringPool(entry.end);
    if (!start.length || !loop.length || !end.length) continue;
    usable.push({
      start: start[Math.floor(roll() * start.length)],
      loop: loop[Math.floor(roll() * loop.length)],
      end: end[Math.floor(roll() * end.length)],
    });
  }
  if (!usable.length) return null;
  return usable[Math.floor(roll() * usable.length)];
}
