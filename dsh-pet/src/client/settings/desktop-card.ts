/**
 * 桌面端专属配置：窗口模式、层级、托盘与硬件加速。
 * @module dsh-pet/src/client/settings/desktop-card
 */
import type { FunctionComponent } from 'react';
import type { DesktopWindowMode, PetDisplayPriority } from '../../shared/types.ts';
import { DESKTOP_WINDOW_MODES, PET_DISPLAY_PRIORITIES } from '../../shared/config.ts';
import type { GlobalFlagKey, GlobalFlags } from './global-card.ts';
import type { SettingsRuntime } from './runtime.ts';
import { makeUiKit } from './ui.ts';
import { makeSelect } from './panel/select.ts';

export interface DesktopCardProps {
  busy: boolean;
  values: GlobalFlags;
  onChange: (key: GlobalFlagKey, value: boolean) => void;
  displayPriority: PetDisplayPriority;
  onDisplayPriorityChange: (value: PetDisplayPriority) => void;
  desktopWindowMode: DesktopWindowMode;
  onDesktopWindowModeChange: (value: DesktopWindowMode) => void;
}

const TOGGLES: Array<{ key: GlobalFlagKey; label: string }> = [
  { key: 'confineToScreen', label: 'confineToggle' },
  { key: 'trayEnabled', label: 'trayToggle' },
  { key: 'desktopHardwareAcceleration', label: 'desktopHwAccelToggle' },
];

export function makeDesktopCard(rt: SettingsRuntime): FunctionComponent<DesktopCardProps> {
  const { h, t } = rt;
  const { cardHead, toggleCell, field } = makeUiKit({ h, t });
  const Select = makeSelect(rt);

  return function DesktopCard(props: DesktopCardProps) {
    return h('div', {
      className: 'dsh-pet-cfg__card',
      children: [
        cardHead(t('desktopSettingsTitle'), t('desktopSettingsHint')),
        h('div', {
          className: 'dsh-pet-cfg__grid4',
          children: TOGGLES.map((toggle) =>
            toggleCell(toggle.label, props.values[toggle.key], props.busy, (value) =>
              props.onChange(toggle.key, value),
            ),
          ),
        }),
        field(
          t('displayPriorityLabel'),
          h(Select, {
            label: t('displayPriorityLabel'),
            value: props.displayPriority,
            options: PET_DISPLAY_PRIORITIES.map((value) => ({ id: value, label: t('displayPriority.' + value) })),
            disabled: props.busy,
            onChange: (value: string) => props.onDisplayPriorityChange(value as PetDisplayPriority),
          }),
          t('displayPriorityHint'),
        ),
        field(
          t('desktopWindowModeLabel'),
          h(Select, {
            label: t('desktopWindowModeLabel'),
            value: props.desktopWindowMode,
            options: DESKTOP_WINDOW_MODES.map((value) => ({ id: value, label: t('desktopWindowMode.' + value) })),
            disabled: props.busy,
            onChange: (value: string) => props.onDesktopWindowModeChange(value as DesktopWindowMode),
          }),
          t('desktopWindowModeHint'),
        ),
      ],
    });
  };
}
