/**
 * 清除已不再对应当前草稿的设置保存成功提示。
 * @module dsh-pet/src/client/settings/use-save-feedback-invalidation
 */
import type { Dispatch, SetStateAction } from 'react';
import type { Feedback } from './actions.ts';
import type { SettingsRuntime } from './runtime.ts';

/** 草稿变化时撤下已不再对应当前配置的保存成功反馈。 */
export function useSaveFeedbackInvalidation(
  rt: Pick<SettingsRuntime, 'useEffect' | 'useRef'>,
  message: Feedback,
  draftFingerprint: string | null,
  setMessage: Dispatch<SetStateAction<Feedback>>,
): void {
  const { useEffect, useRef } = rt;
  const snapshot = useRef<{ message: Feedback; fingerprint: string } | null>(null);

  useEffect(() => {
    if (message.source !== 'config-save') {
      snapshot.current = null;
      return;
    }
    if (draftFingerprint === null) return;
    const previous = snapshot.current;
    if (!previous || previous.message !== message) {
      snapshot.current = { message, fingerprint: draftFingerprint };
      return;
    }
    if (previous.fingerprint !== draftFingerprint) {
      snapshot.current = null;
      setMessage((current) => (current === message ? { kind: '', text: '' } : current));
    }
  }, [draftFingerprint, message, setMessage]);
}
