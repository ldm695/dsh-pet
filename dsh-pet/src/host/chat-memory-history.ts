/** 对话记忆按完整轮次裁剪和删除的纯逻辑。
 * @module dsh-pet/src/host/chat-memory-history
 */

/** 对话记忆截取：取尾部 rounds 轮（1 轮 = 1 问 1 答 → 2 条）。 */
export function sliceMemoryRounds<T>(messages: T[], rounds: number): T[] {
  // rounds=0 时 slice(-0) 会返回原数组，所以必须明确返回空历史。
  return rounds > 0 ? messages.slice(-Math.floor(rounds) * 2) : [];
}

/** 对话记忆按轮删除，返回保留的消息与删除条数；空时间戳集合表示不删除。 */
export function removeRoundsByTs<T extends { ts: number }>(
  messages: readonly T[],
  ts: readonly number[],
): { messages: T[]; removed: number } {
  const doomed = new Set(ts);
  const messages_ = messages.filter((m) => !doomed.has(m.ts));
  return { messages: messages_, removed: messages.length - messages_.length };
}
