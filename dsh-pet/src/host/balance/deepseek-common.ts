/**
 * DeepSeek 两条余额路由共用的币种档位基准。
 *
 * 不负责取数，也不属于展示层——展示层只认数据里带出的基准。
 * 两条路由（官方 API Key 与 DSH 账号）必须使用同一套币种基准，否则气泡档位会不一致。
 *
 * @module dsh-pet/src/host/balance/deepseek-common
 */
/**
 * 余额档位基准（按币种）：余额 ≥ 该值视为未消耗，据此折算已用百分比。
 * CNY 20 / USD 5 是余量充足的参照（DeepSeek 充值以 10 元为最小档）；币种不同不能换算。
 */
export const DEEPSEEK_FULL_BALANCE: Record<string, string> = { CNY: '20', USD: '5' };

/** 取某币种的档位基准；没有基准时返回 undefined，不替它猜一个。 */
export function deepseekFullBalance(currency: string): string | undefined {
  return DEEPSEEK_FULL_BALANCE[currency];
}
