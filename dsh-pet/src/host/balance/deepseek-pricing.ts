/** DeepSeek 官方计价时段与年度节假日规则。 */
import type { PricingTier } from './types.ts';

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
