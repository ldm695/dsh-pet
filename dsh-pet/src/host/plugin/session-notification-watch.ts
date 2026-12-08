/**
 * 订阅 DSH 会话与 Agent 错误事件，并将通知帧写入宿主状态。
 * @module dsh-pet/src/host/plugin/session-notification-watch
 */
import {
  agentErrorFrame,
  lastAssistantText,
  isCompletionTurnEnd,
  reduceNotifyFrame,
  sessionIdOf,
  shouldNotifySession,
  withSessionId,
} from '../notify-events.ts';
import type { SessionNotify } from './session-notify.ts';
import type { HostContext } from './context.ts';

/** 通知监听器独立使用的状态与宿主入口。 */
export type SessionNotificationWatchInput = {
  /** 宿主上下文（apply 收到的那一个）。 */
  ctx: HostContext;
} & Pick<SessionNotify, 'lastReplyText' | 'notifyActivityTimers' | 'pushNotifyFrame' | 'scheduleCompletionNotify'>;

/** 注册通知事件监听；返回的清理函数由 ctx.effect 收集。 */
export function registerSessionNotificationWatch(input: SessionNotificationWatchInput): void {
  const { ctx, lastReplyText, notifyActivityTimers, pushNotifyFrame, scheduleCompletionNotify } = input;

  // 监听 turn/end、approval、提问与 agent/error，只写通知帧，不调用模型；桌面模式不消费这些帧。
  ctx.effect(() => {
    const sessionDispose = ctx.on(
      'session/event',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- session/event 载荷无公开类型，函数内立刻交给通知映射器
      (session: any, event: any) => {
        // 子代理 / 委派会话不发通知。shouldNotifySession 用 header.origin 而非 parentSession，
        // 避免把普通 fork 的主对话一起静音；判据不可用时放行，不让通知整体失效。
        if (!shouldNotifySession(session)) return;
        // 完成通知可能需要回复正文；只保留最近一段，缺失时下游使用空正文。
        if (event?.type === 'assistant/message') {
          const text = lastAssistantText(event as { type?: string; data?: Record<string, unknown> });
          if (text) lastReplyText.set(sessionIdOf(session), text);
        }
        // 团队 Lead 的回合结束不代表成员都已结束，因此完成事件会延迟确认活动状态；
        // 出错、输出截断、权限申请和用户选择等其它通知不走这道门。
        if (isCompletionTurnEnd(event)) {
          scheduleCompletionNotify(sessionIdOf(session), event);
          return;
        }
        // 非完成收尾用不到正文，避免残留到下一条完成通知。
        if (event?.type === 'turn/end') lastReplyText.delete(sessionIdOf(session));
        const frame = reduceNotifyFrame(event as Parameters<typeof reduceNotifyFrame>[0]);
        if (frame) pushNotifyFrame(withSessionId(frame, sessionIdOf(session)));
      },
    );

    // agent/error 没有会话标识，无法应用会话/活动门；低版本 DSH 没有该事件时只会少一条通知。
    const errorDispose = ctx.on(
      'agent/error',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 载荷无公开类型，按可选链读取 error
      (payload: any) => {
        pushNotifyFrame(agentErrorFrame(payload?.error));
      },
    );

    return () => {
      for (const timer of notifyActivityTimers.values()) clearTimeout(timer);
      notifyActivityTimers.clear();
      sessionDispose();
      errorDispose();
    };
  }, 'dsh-pet: notify frames');
}
