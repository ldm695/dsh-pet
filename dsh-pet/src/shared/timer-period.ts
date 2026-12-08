/**
 * 可安全交给 JavaScript 定时器的最大秒数。
 * @module dsh-pet/src/shared/timer-period
 */

/** Node 将大于 2^31-1ms 的定时器延时折为 1ms，因此秒数取整后不得超过此值。 */
export const MAX_TIMER_PERIOD_SEC = Math.floor(2_147_483_647 / 1000);
