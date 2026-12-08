/**
 * 在组合模式确认生效后执行一次立即聚集。
 * @module dsh-pet/src/client/settings/use-immediate-grouping-gather
 */
import type { Dispatch, SetStateAction } from 'react';
import type { Feedback } from './actions.ts';
import { requestGroupingAction } from './grouping-commands.ts';
import type { SettingsRuntime } from './runtime.ts';

/** 将立即聚集安排在两个组合设置更新之后。 */
export function useImmediateGroupingGather(
  rt: Pick<SettingsRuntime, 'useEffect' | 'useRef'>,
  confineToScreen: boolean,
  groupingEnabled: boolean,
  busy: boolean,
  setMessage: Dispatch<SetStateAction<Feedback>>,
  t: (key: string) => string,
): (immediate: boolean) => void {
  const { useEffect, useRef } = rt;
  const pending = useRef(false);

  useEffect(() => {
    if (!pending.current || !confineToScreen || !groupingEnabled || busy) return;
    pending.current = false;
    void (async () => {
      try {
        const result = await requestGroupingAction({ kind: 'gather' });
        setMessage({
          kind: result.ok ? 'ok' : 'err',
          text: t(result.ok ? 'groupingGathered' : 'groupingGatherFailed'),
        });
      } catch {
        setMessage({ kind: 'err', text: t('groupingGatherFailed') });
      }
    })();
  }, [confineToScreen, groupingEnabled, busy, setMessage, t]);

  return (immediate) => {
    pending.current = immediate;
  };
}
