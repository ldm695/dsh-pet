/**
 * 聊天历史的展示模型与纯派生规则。
 *
 * 不负责 HTTP 请求、状态更新或 DOM 渲染。
 * @module dsh-pet/src/client/chat/history-model
 */

/** 消息里带的图片引用（与宿主 `PetImageRef` 同形，只取显示用到的字段）。 */
export interface ChatImageRef {
  readonly attachmentId: string;
  readonly mediaType: string;
  readonly bytes: number;
  readonly width: number;
  readonly height: number;
}

/** 历史里的一条消息（窗口只显示这几项）。 */
export interface ChatMessageView {
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly ts: number;
  /** 该轮用户上传的图（`/attachment` 取回）；缺省 = 纯文字。 */
  readonly image?: ChatImageRef;
  /** 该轮 AI 配的表情包名（`/pic/memes` 取回）；缺省 = 没配图。 */
  readonly meme?: string;
  /** 该轮 AI 表演的动作名（重播按钮的入参）；缺省 = 没演动作。 */
  readonly action?: string;
}

/** 一轮对话：一问一答共享同一个 ts，缺一侧（例如删过）也只占一轮。 */
export interface ChatRound {
  readonly ts: number;
  readonly user?: ChatMessageView;
  readonly assistant?: ChatMessageView;
}

/** 按轮分组：同一 `ts` 的问与答合成一轮；无时间戳消息各自成轮。 */
export function groupRounds(messages: readonly ChatMessageView[]): ChatRound[] {
  const rounds: ChatRound[] = [];
  for (const message of messages) {
    const last = rounds[rounds.length - 1];
    if (last !== undefined && last.ts === message.ts && message.ts !== 0) {
      rounds[rounds.length - 1] =
        message.role === 'user' ? { ...last, user: message } : { ...last, assistant: message };
      continue;
    }
    rounds.push(message.role === 'user' ? { ts: message.ts, user: message } : { ts: message.ts, assistant: message });
  }
  return rounds;
}

/** 记忆边界：线画在最近 `memoryRounds` 轮开始之前。 */
export function memoryBoundaryIndex(totalRounds: number, memoryRounds: number | undefined): number | null {
  if (memoryRounds === undefined || memoryRounds <= 0) return null;
  const cut = totalRounds - memoryRounds;
  return cut > 0 ? cut : null;
}

/** 分界线节点定位标记；工具栏按它查找元素，不依赖 class 名。 */
export const MEMORY_LINE_ATTR = 'data-pet-chat-memory';

/** 展示记忆分界线所需的最少历史轮数；非法或未启用记忆时无需额外展示。 */
export function roundsToRevealMemory(memoryRounds: number): number {
  return memoryRounds > 0 ? memoryRounds + 1 : 0;
}
