/**
 * DeepSeek 两条路由共用的业务口径：档位基准与峰谷计价。
 *
 * 不负责取数，也不属于展示层——展示层只认数据里带出的档位与基准。
 * 两条路由（官方 API Key 与 DSH 账号）必须使用同一套基准，否则气泡档位会不一致。
 *
 * @module dsh-pet/src/host/balance/deepseek-common
 */
import type { PricingTier } from './types.ts';

/**
 * 余额档位基准（按币种）：余额 ≥ 该值视为未消耗，据此折算已用百分比。
 * CNY 20 / USD 5 是余量充足的参照（DeepSeek 充值以 10 元为最小档）；币种不同不能换算。
 */
export const DEEPSEEK_FULL_BALANCE: Record<string, string> = { CNY: '20', USD: '5' };

/** 取某币种的档位基准；没有基准时返回 undefined，不替它猜一个。 */
export function deepseekFullBalance(currency: string): string | undefined {
  return DEEPSEEK_FULL_BALANCE[currency];
}

/** DeepSeek 官方规则下全天按谷价的 2026 法定节假日（北京时间）。 */
const DEEPSEEK_HOLIDAY_VALLEY_DATES = new Set([
  '2026-01-01',
  '2026-01-02',
  '2026-01-03',
  '2026-02-15',
  '2026-02-16',
  '2026-02-17',
  '2026-02-18',
  '2026-02-19',
  '2026-02-20',
  '2026-02-21',
  '2026-02-22',
  '2026-02-23',
  '2026-04-04',
  '2026-04-05',
  '2026-04-06',
  '2026-05-01',
  '2026-05-02',
  '2026-05-03',
  '2026-05-04',
  '2026-05-05',
  '2026-06-19',
  '2026-06-20',
  '2026-06-21',
  '2026-09-25',
  '2026-09-26',
  '2026-09-27',
  '2026-10-01',
  '2026-10-02',
  '2026-10-03',
  '2026-10-04',
  '2026-10-05',
  '2026-10-06',
  '2026-10-07',
]);

/**
 * DeepSeek 峰谷计价（北京时间）：工作日 9:00–12:00、14:00–18:00 为高峰；
 * 周末全天、法定节假日全天（包括落在工作日的假期）按低谷计费。
 * 节假日表按官方年度安排维护；每年公布下一年安排后需更新此表。
 * 在取数时刻算好随数据带出，展示层因此不需要知道任何计价规则。
 */
export function deepseekPricingTier(now: Date = new Date()): PricingTier {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23', // 避免午夜被格式化为 24:00。
  }).formatToParts(now);
  const pick = (type: Intl.DateTimeFormatPartTypes): string | undefined => parts.find((p) => p.type === type)?.value;
  const weekday = pick('weekday');
  const hour = Number(pick('hour'));
  if (weekday === 'Sat' || weekday === 'Sun') return 'idle';
  const date = `${pick('year')}-${pick('month')}-${pick('day')}`;
  if (DEEPSEEK_HOLIDAY_VALLEY_DATES.has(date)) return 'idle';
  return (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18) ? 'peak' : 'idle';
}
