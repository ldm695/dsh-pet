/**
 * 聚集模式卡片：聚集配置、虚拟中心显示，以及桌面版的刷新和手动选点。
 * @module dsh-pet/src/client/settings/grouping-card
 */
import type { FunctionComponent } from 'react';
import {
  DEFAULT_GROUP_CENTER_INTERVAL_SEC,
  MAX_GROUP_CENTER_INTERVAL_SEC,
  MIN_GROUP_CENTER_INTERVAL_SEC,
} from '../../shared/pet-grouping.ts';
import { ROUTE_PATH } from '../../shared/constants.ts';
import type { SettingsRuntime } from './runtime.ts';
import { makeUiKit, numberInputProps } from './ui.ts';

interface GroupingCenterPoint {
  x: number;
  y: number;
}

interface GroupingCenterResult {
  ok: boolean;
  reason?: string;
  point?: GroupingCenterPoint;
  normalized?: GroupingCenterPoint;
}

interface GroupingBridge {
  refresh(
    intervalSec: number,
    theme?: 'system' | 'light' | 'dark',
    confineToScreen?: boolean,
  ): Promise<GroupingCenterResult>;
  pick(
    intervalSec: number,
    theme?: 'system' | 'light' | 'dark',
    confineToScreen?: boolean,
  ): Promise<GroupingCenterResult>;
  showCenter(fixedCenterEnabled: boolean, fixedCenter: GroupingCenterPoint): Promise<GroupingCenterResult>;
}

export interface GroupingCardProps {
  busy: boolean;
  enabled: boolean;
  available: boolean;
  centerIntervalSec: number;
  uiTheme: 'system' | 'light' | 'dark';
  confineToScreen: boolean;
  fixedCenterEnabled: boolean;
  fixedCenter: { x: number; y: number };
  onEnabledChange: (value: boolean) => void;
  onCenterIntervalChange: (value: number) => void;
  onFixedCenterEnabledChange: (value: boolean) => void;
  onFixedCenterChange: (value: { x: number; y: number }) => void;
}

const groupingBridge = (): GroupingBridge | undefined =>
  (globalThis as unknown as { dshPetGrouping?: GroupingBridge }).dshPetGrouping;

export function makeGroupingCard(rt: SettingsRuntime): FunctionComponent<GroupingCardProps> {
  const { h, t, useState } = rt;
  const { cardHead, field, toggleCell } = makeUiKit({ h, t });

  return function GroupingCard(props: GroupingCardProps) {
    const [actionBusy, setActionBusy] = useState(false);
    const [feedback, setFeedback] = useState<{ error: boolean; text: string }>({ error: false, text: '' });
    const bridge = groupingBridge();
    const controlsAvailable = props.available && props.enabled && !props.busy;
    const refreshAvailable = controlsAvailable && !props.fixedCenterEnabled;
    const centerIntervalMinutes = Math.round((props.centerIntervalSec || DEFAULT_GROUP_CENTER_INTERVAL_SEC) / 60);

    const run = async (kind: 'refresh' | 'pick' | 'show') => {
      if ((!bridge && kind === 'pick') || !controlsAvailable || actionBusy) return;
      setActionBusy(true);
      setFeedback({
        error: false,
        text:
          kind === 'show'
            ? t('groupingCenterShowing')
            : kind === 'refresh'
              ? t('groupingRefreshing')
              : t('groupingPicking'),
      });
      try {
        let result: GroupingCenterResult;
        if (kind === 'show') {
          result = bridge
            ? await bridge.showCenter(props.fixedCenterEnabled, props.fixedCenter)
            : await fetch(ROUTE_PATH + '/grouping-center/show', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  fixedCenterEnabled: props.fixedCenterEnabled,
                  fixedCenter: props.fixedCenter,
                }),
              }).then((response) => response.json() as Promise<GroupingCenterResult>);
        } else if (kind === 'refresh') {
          result = bridge
            ? await bridge.refresh(props.centerIntervalSec, props.uiTheme, props.confineToScreen)
            : await fetch(ROUTE_PATH + '/grouping-center/refresh', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  intervalSec: props.centerIntervalSec,
                  confineToScreen: props.confineToScreen,
                }),
              }).then((response) => response.json() as Promise<GroupingCenterResult>);
        } else {
          result = await bridge!.pick(props.centerIntervalSec, props.uiTheme, props.confineToScreen);
        }
        if (kind === 'pick' && result.normalized) props.onFixedCenterChange(result.normalized);
        if (kind === 'show' && result.ok) {
          setFeedback({ error: false, text: t('groupingCenterShown') });
        } else if (
          kind === 'show' &&
          (result.reason === 'grouping-center-unavailable' || result.reason === 'center-unavailable')
        ) {
          setFeedback({ error: true, text: t('groupingCenterUnavailable') });
        } else if (kind === 'show' && result.reason === 'desktop-runtime-unavailable') {
          setFeedback({ error: true, text: t('groupingDesktopRuntimeUnavailable') });
        } else if (result.ok && result.point) {
          setFeedback({
            error: false,
            text: t(kind === 'refresh' ? 'groupingRefreshed' : 'groupingPicked').replace(
              '{point}',
              `${Math.round(result.point.x)}, ${Math.round(result.point.y)}`,
            ),
          });
        } else if (kind === 'pick' && result.reason === 'cancelled') {
          setFeedback({ error: false, text: t('groupingPickCancelled') });
        } else {
          setFeedback({ error: true, text: t('groupingCenterFailed') });
        }
      } catch {
        setFeedback({ error: true, text: t('groupingCenterFailed') });
      } finally {
        setActionBusy(false);
      }
    };

    return h('div', {
      className: 'dsh-pet-cfg__card',
      children: [
        cardHead(t('groupingTitle'), t('groupingHint')),
        toggleCell('groupingToggle', props.enabled, props.busy || !props.available, props.onEnabledChange),
        toggleCell(
          'groupingFixedCenterToggle',
          props.fixedCenterEnabled,
          props.busy || !props.available,
          props.onFixedCenterEnabledChange,
        ),
        field(
          t('groupingCenterIntervalLabel'),
          h(
            'input',
            numberInputProps(
              centerIntervalMinutes,
              (value) =>
                props.onCenterIntervalChange(
                  Math.round(
                    Math.min(MAX_GROUP_CENTER_INTERVAL_SEC, Math.max(MIN_GROUP_CENTER_INTERVAL_SEC, value * 60)),
                  ),
                ),
              {
                min: String(Math.ceil(MIN_GROUP_CENTER_INTERVAL_SEC / 60)),
                max: String(Math.floor(MAX_GROUP_CENTER_INTERVAL_SEC / 60)),
                step: '1',
                disabled: props.busy || props.fixedCenterEnabled,
              },
            ),
          ),
          t('groupingCenterIntervalHint'),
        ),
        h('div', {
          className: 'dsh-pet-cfg__grouping-actions',
          children: [
            h('button', {
              type: 'button',
              className: 'dsh-pet-cfg__btn',
              disabled: !controlsAvailable || actionBusy,
              onClick: () => void run('show'),
              children: t('groupingShowCenter'),
            }),
            h('button', {
              type: 'button',
              className: 'dsh-pet-cfg__btn',
              disabled: !refreshAvailable || actionBusy,
              onClick: () => void run('refresh'),
              children: t('groupingRefresh'),
            }),
            ...(bridge
              ? [
                  h('button', {
                    type: 'button',
                    className: 'dsh-pet-cfg__btn',
                    disabled: !controlsAvailable || actionBusy,
                    onClick: () => void run('pick'),
                    children: t('groupingPick'),
                  }),
                ]
              : []),
          ],
        }),
        h('p', {
          className: 'dsh-pet-cfg__note',
          children:
            feedback.text ||
            (!props.available
              ? t('groupingUnavailable')
              : !props.enabled
                ? t('groupingToggleHint')
                : props.fixedCenterEnabled
                  ? `${t('groupingFixedCenterHint')} ${Math.round(props.fixedCenter.x * 1000) / 10}% × ${Math.round(props.fixedCenter.y * 1000) / 10}%`
                  : !bridge
                    ? t('groupingDesktopOnly')
                    : t('groupingSaveHint')),
          style: feedback.error ? { color: 'var(--dsw-alias-state-error-primary)' } : undefined,
        }),
      ],
    });
  };
}
