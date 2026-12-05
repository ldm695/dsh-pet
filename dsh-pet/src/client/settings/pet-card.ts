/**
 * 选中宠物的配置卡：头像、名字 / 大小 / 显示位置、实例开关与人设。
 * 只编辑 main 条目的实例字段：条目级字段由成品配置回落，卡里不出现也不回写；文件宠物永不进这张卡。
 * 纯展示 + 回调，状态全在设置页外壳；`onChange` 的补丁形状即提交形状的预览。
 * 头像格与两组字段在 ./pet-card-parts，本文件只做编排。
 * @module dsh-pet/src/client/settings/pet-card
 */
import type { ChangeEvent, FunctionComponent } from 'react';
import type { Pet } from '../../shared/types.ts';
import type { SettingsRuntime } from './runtime.ts';
import { INPUT_CLASS, makeUiKit } from './ui.ts';
import { makePetAvatarCell, makePetIdentityFields, makePetPositionFields, type PetPatch } from './pet-card-parts.ts';

/** 宠物卡的全部输入。 */
export interface PetCardProps {
  /** 当前选中的宠物；`null` 表示列表为空。 */
  pet: Pet | null;
  /** 表单是否禁用（保存中或配置还没加载好）。 */
  busy: boolean;
  /** 条目级人设正文，作为实例人设输入框的 placeholder。 */
  entryPrompt: string;
  /** 当前条目是否有自主移动动画。 */
  hasMoveAnimation?: boolean;
  /** 头像预览地址（已带破缓存版本号）；没上传过时宿主回的就是默认 logo。 */
  avatarSrc: string;
  /** 头像正在上传：遮罩常显且文件框禁用。 */
  avatarBusy: boolean;
  /** 任一类语音播报开关已启用；全部关闭时隐藏语音选项不可编辑。 */
  voiceOutputEnabled: boolean;
  /** 选中一张新头像；内置条目没有这个能力，传 undefined 时只显示预览、不可点。 */
  onAvatar?: (file: File) => void;
  /** 改选中宠物的字段。 */
  onChange: (patch: PetPatch) => void;
  /** 删除当前宠物（先弹确认）。 */
  onRemove: () => void;
}

/**
 * 造宠物配置卡。
 *
 * @param rt - 注入的 react 能力与翻译函数。
 * @returns 卡片组件。
 */
export function makePetCard(rt: SettingsRuntime): FunctionComponent<PetCardProps> {
  const { h, t } = rt;
  const { q, field, toggleCell } = makeUiKit({ h, t });
  // 部件工厂在装配时各调一次：组件类型跨渲染稳定，卡片重渲染不会重建它们。
  const AvatarCell = makePetAvatarCell(rt);
  const IdentityFields = makePetIdentityFields(rt);
  const PositionFields = makePetPositionFields(rt);

  return function PetCard(props: PetCardProps) {
    const { pet, busy } = props;
    if (pet === null) return h('p', { className: 'dsh-pet-cfg__note', children: t('emptyPets') });
    const scopeToggle = (label: string, value: boolean, disabled: boolean, onToggle: (value: boolean) => void) =>
      h('label', {
        className: 'dsh-pet-cfg__scopeOption',
        children: [
          h('input', {
            type: 'checkbox',
            checked: value,
            disabled,
            onChange: (e: ChangeEvent<HTMLInputElement>) => onToggle(e.target.checked),
          }),
          h('span', { children: t(label) }),
        ],
      });
    return h('div', {
      className: 'dsh-pet-cfg__card',
      children: [
        h('div', {
          className: 'dsh-pet-cfg__cardHead',
          children: [
            h('span', { key: 't', className: 'dsh-pet-cfg__cardTitle', children: t('petCardTitle') }),
            q(t('petCardHint')),
            // 右侧只保留当前宠物的删除操作。
            h('div', {
              key: 'acts',
              style: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '6px' },
              children: [
                h('button', {
                  key: 'rm',
                  type: 'button',
                  onClick: props.onRemove,
                  disabled: busy,
                  className: 'dsh-pet-cfg__btn is-danger is-sm',
                  children: t('remove'),
                }),
              ],
            }),
          ],
        }),

        // 顶部一行：头像作左列，右侧是 2×2 的输入网格。
        h('div', {
          className: 'dsh-pet-cfg__topRow',
          children: [
            h(AvatarCell, {
              avatarSrc: props.avatarSrc,
              avatarBusy: props.avatarBusy,
              busy,
              onAvatar: props.onAvatar,
            }),
            h(IdentityFields, { pet, busy, onChange: props.onChange }),
          ],
        }),

        h(PositionFields, { pet, busy, onChange: props.onChange }),

        h('div', {
          className: 'dsh-pet-cfg__grid4',
          children: [
            toggleCell('balanceEnabled', !!pet.balanceEnabled, busy, (v) => props.onChange({ balanceEnabled: v })),
            toggleCell('whisperEnabled', !!pet.whisperEnabled, busy, (v) => props.onChange({ whisperEnabled: v })),
            toggleCell('workStatusEnabled', !!pet.workStatusEnabled, busy, (v) =>
              props.onChange({ workStatusEnabled: v }),
            ),
            toggleCell(
              'muteVoiceWhenHidden',
              pet.muteVoiceWhenHidden !== false,
              busy || !props.voiceOutputEnabled,
              (v) => props.onChange({ muteVoiceWhenHidden: v }),
            ),
            props.hasMoveAnimation !== false || pet.webFixedEnabled === true || pet.desktopFixedEnabled === true
              ? h('div', {
                  className: 'dsh-pet-cfg__scopeGroup',
                  role: 'group',
                  'aria-label': t('fixedEnabled'),
                  children: [
                    h('span', {
                      className: 'dsh-pet-cfg__scopeTitle',
                      children: [t('fixedEnabled'), q(t('fixedEnabledHint'))],
                    }),
                    h('div', {
                      className: 'dsh-pet-cfg__scopeChoices',
                      children: [
                        scopeToggle('horizontalOnlyWeb', !!pet.webFixedEnabled, busy, (value) =>
                          props.onChange({ webFixedEnabled: value }),
                        ),
                        scopeToggle('horizontalOnlyDesktop', !!pet.desktopFixedEnabled, busy, (value) =>
                          props.onChange({ desktopFixedEnabled: value }),
                        ),
                      ],
                    }),
                  ],
                })
              : null,
            props.hasMoveAnimation !== false || pet.webHorizontalOnly === true || pet.desktopHorizontalOnly === true
              ? h('div', {
                  className: 'dsh-pet-cfg__scopeGroup',
                  role: 'group',
                  'aria-label': t('horizontalOnly'),
                  children: [
                    h('span', {
                      className: 'dsh-pet-cfg__scopeTitle',
                      children: [t('horizontalOnly'), q(t('horizontalOnlyHint'))],
                    }),
                    h('div', {
                      className: 'dsh-pet-cfg__scopeChoices',
                      children: [
                        scopeToggle(
                          'horizontalOnlyWeb',
                          !!pet.webHorizontalOnly,
                          busy || !!pet.webFixedEnabled,
                          (value) => props.onChange({ webHorizontalOnly: value }),
                        ),
                        scopeToggle(
                          'horizontalOnlyDesktop',
                          !!pet.desktopHorizontalOnly,
                          busy || !!pet.desktopFixedEnabled,
                          (value) => props.onChange({ desktopHorizontalOnly: value }),
                        ),
                      ],
                    }),
                  ],
                })
              : null,
          ],
        }),

        // 人设（可选，实例级）：写在这只宠物上的 whisperPrompt，空 = 跟随所属条目的人设。
        // 只存储与回显，不在这里拼 system；拼装（名字声明 + 时间背景）在宿主半侧。
        // 占位符直接用条目人设正文，让「跟随的是什么」可见；人设没有长度上限，右下角只显示字数。
        field(
          t('personaLabel'),
          h('div', {
            className: 'dsh-pet-cfg__persona',
            children: [
              h('textarea', {
                className: INPUT_CLASS + ' dsh-pet-cfg__area',
                rows: 3,
                value: String(pet.whisperPrompt ?? ''),
                disabled: busy,
                placeholder: props.entryPrompt,
                onChange: (e: ChangeEvent<HTMLTextAreaElement>) => props.onChange({ whisperPrompt: e.target.value }),
              }),
              h('span', {
                className: 'dsh-pet-cfg__count',
                children: t('personaCount').replace('{n}', String(String(pet.whisperPrompt ?? '').length)),
              }),
            ],
          }),
          t('personaHint'),
        ),
      ],
    });
  };
}
