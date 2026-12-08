/** DSH event-to-notification mapping. */

/** Decide whether an event from the selected session can create a desktop notification. */
export function shouldNotifyForSessionEvent(session, sessionId, selection) {
  const { selectedSessionId, dshFocused, selectionUpdatedAt, selectionTtlMs } = selection;
  return (
    selectedSessionId === sessionId &&
    !dshFocused &&
    Date.now() - selectionUpdatedAt <= selectionTtlMs &&
    session?.header?.origin !== 'subagent' &&
    !(typeof session?.header?.delegationDepth === 'number' && session.header.delegationDepth > 0)
  );
}

/** Map a DSH session event to a user-facing notification, when applicable. */
export function notificationFromEvent(event) {
  const data = event?.data ?? {};
  if (event?.type === 'turn/end') {
    const reason = data.reason ?? {};
    if (reason.kind === 'completed') return { title: '对话完成', body: '', icon: 'notify-done' };
    if (reason.kind === 'error')
      return { title: '生成失败', body: String(reason.error?.message ?? ''), icon: 'notify-error' };
    if (reason.kind === 'max-tokens')
      return { title: '输出被截断', body: '已达到输出 token 上限', icon: 'notify-truncated' };
  }
  if (event?.type === 'approval/asked') {
    const tool = typeof data.toolName === 'string' && data.toolName ? `工具「${data.toolName}」` : '';
    const reason = typeof data.reason === 'string' && data.reason ? `：${data.reason}` : '';
    return { title: '正在申请权限', body: tool + reason, icon: 'notify-approval' };
  }
  if (event?.type === 'tool/call' && String(data.name ?? '') === 'ask_user_question') {
    try {
      const questions = JSON.parse(String(data.arguments ?? '')).questions;
      const question = Array.isArray(questions) ? questions[0]?.question : '';
      if (Array.isArray(questions) && questions.length > 0) {
        return {
          title: '模型在等你回答',
          body: typeof question === 'string' ? question : '',
          icon: 'notify-question',
        };
      }
    } catch {
      // Invalid question payloads do not produce a notification.
    }
  }
  return null;
}

/** Convert a DSH Agent error to the bridge notification shape. */
export function agentErrorNotification(error) {
  const body = typeof error === 'string' ? error : error instanceof Error ? error.message : String(error ?? '');
  return { title: '生成失败', body, icon: 'notify-error' };
}
