/**
 * 浏览器半侧的余额与碎碎念气泡：哑组件，只把 shared 的行数据或节点树映射成 React 节点。
 * 不发起请求，显隐与停留时长由 pet.ts 控制。
 * 依赖运行时注入的 react 与 shared 的 balance / whisper 视图。
 * 必须始终成立：样式与桌面端同源，文案与档位由 shared 计算。
 * @module dsh-pet/src/client/bubble
 */
import { balancePageView, customClickable, customViews, type BalanceState } from '../shared/balance/index.ts';
import {
  MEME_BUBBLE_CLASS,
  MEME_IMG_CLASS,
  injectMemeBubbleCss,
  memeImageUrl,
  whisperBubbleView,
} from '../shared/whisper.ts';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type * as ReactNS from 'react';
import type { jsx } from 'react/jsx-runtime';
import { ROUTE_PATH } from '../shared/constants.ts';
import type { EnvState } from '../shared/state.ts';
import { envBubbleView } from '../shared/env-view.ts';
import type { EnvIconShape } from '../shared/env-icon.ts';
import { BUBBLE_CSS as bubbleCss, WHISPER_POP_MS } from './bubble-style.ts';
import { rowsToNodes, treeToNodes } from './bubble-content.ts';

/** 注入气泡样式，每页只注入一次。 */
function injectBubbleCss(): void {
  if (typeof document !== 'undefined' && document.querySelector('style[data-plugin-css="dsh-pet/bubble"]') === null) {
    const tag = document.createElement('style');
    tag.dataset.plugin = 'dsh-pet';
    tag.dataset.pluginCss = 'dsh-pet/bubble';
    tag.textContent = bubbleCss;
    document.head.appendChild(tag);
  }
}

/** 换内容前的淡出等待（ms），与 opacity 过渡同为 250ms。 */
const BALANCE_FADE_MS = 250;

/** 制造余额气泡组件（工厂），注入样式一次。
 *  内容来自 shared 的 balancePageView（按页取行数据）；内置形态走行数据，
 *  custom 走第三方节点树。切页是淡出 → 换内容 → 淡入，显隐与 10s 计时归 pet.ts 管。
 */
export function makeBalanceBubble(rt: {
  h: typeof jsx;
  useState: <T>(init: T) => [T, Dispatch<SetStateAction<T>>];
  // 用 React 命名空间类型而非 typeof：type-only import 的 hook 无法进入声明导出（TS4078）。
  useEffect: (effect: ReactNS.EffectCallback, deps?: ReactNS.DependencyList) => void;
}): (props: {
  state: BalanceState;
  on: boolean;
  /** 目标页：0 为初始页；内置 windows 形态下 0 收起、1 窗口明细、2 区间用量。 */
  index: number;
  /** 点击气泡：上层切到下一页并重置 10s 计时器。 */
  onCycle: () => void;
}) => ReactNode {
  const { h, useState, useEffect } = rt;
  injectBubbleCss();

  return function BalanceBubble({
    state,
    on,
    index,
    onCycle,
  }: {
    state: BalanceState;
    on: boolean;
    index: number;
    onCycle: () => void;
  }) {
    // shown 是实际显示页，index 是目标页；分开是为了留出淡出换内容的 250ms。
    const [shown, setShown] = useState(0);
    const [fading, setFading] = useState(false);
    useEffect(() => {
      if (index === shown) return;
      setFading(true);
      const timer = window.setTimeout(() => {
        setShown(index);
        setFading(false);
      }, BALANCE_FADE_MS);
      return () => window.clearTimeout(timer);
    }, [index, shown]);

    // 行数据与第三方节点树二选一；custom 页索引越界时夹到最后一页，避免显示残页。
    const isCustom = state.ok && state.shape === 'custom';
    const views = isCustom ? customViews(state) : undefined;
    const tree = views ? views[Math.min(shown, views.length - 1)] : undefined;
    const rows = isCustom ? [] : balancePageView(state, shown);
    // 可点：windows 可展开；custom 只有多于 1 页才可点；其余形态点开没有新内容。
    const clickable = state.ok && (state.shape === 'windows' || (isCustom && customClickable(state)));
    // 不可用状态是多行说明，套用碎碎念的窄字号变体。
    const wrap = state.ok ? '' : ' dsh-pet-whisper';
    // 展开态字号只属于内置 windows 的窗口明细与用量两页；custom 各页是对等页面，翻页不该切紧凑字号。
    return h('div', {
      className:
        'dsh-pet-bubble' +
        wrap +
        (on ? ' is-on' : '') +
        (clickable ? ' is-clickable' : '') +
        (!isCustom && shown > 0 ? ' is-expanded' : '') +
        (fading ? ' is-fading' : ''),
      // 就地吞掉，避免触发宠物本体的点击与拖拽。
      onClick: clickable
        ? (e: ReactNS.MouseEvent<HTMLDivElement>) => {
            e.stopPropagation();
            onCycle();
          }
        : undefined,
      children: tree ? treeToNodes(h, tree, 'tree') : rowsToNodes(h, rows),
    });
  };
}

/** 制造碎碎念气泡组件（工厂），与余额气泡共用样式与行渲染。
 *  image 是池内名（按素材根拼路径），url 是第三方完整地址，两者互斥且由 host 判定层保证。
 *  有配图时渲染在文字上方，图片样式取自 shared 的 MEME_BUBBLE_CSS。
 *  可点有两个来源：工作状态气泡经 `onClick` 跳会话，说话气泡经 `onPop` 被戳破；两者不会同时给。
 */
export function makeWhisperBubble(rt: {
  h: typeof jsx;
  useState: <T>(init: T) => [T, Dispatch<SetStateAction<T>>];
  useEffect: (effect: ReactNS.EffectCallback, deps?: ReactNS.DependencyList) => void;
  useRef: <T>(initial: T) => ReactNS.MutableRefObject<T>;
}): (props: {
  text: string;
  image?: string;
  url?: string;
  assetRoot?: string;
  on: boolean;
  voiceState?: 'idle' | 'loading' | 'ready' | 'failed';
  /** 可点时的回调；工作状态气泡用它跳会话，缺省即不可点。 */
  onClick?: (e: ReactNS.MouseEvent<HTMLDivElement>) => void;
  /** 戳破回调：消失动画播完才调它；缺省即不可戳破。 */
  onPop?: () => void;
}) => ReactNode {
  const { h, useEffect, useRef, useState } = rt;
  injectBubbleCss();
  injectMemeBubbleCss();

  return function WhisperBubble({
    text,
    image,
    url,
    assetRoot,
    on,
    voiceState = 'idle',
    onClick,
    onPop,
  }: {
    text: string;
    image?: string;
    url?: string;
    assetRoot?: string;
    on: boolean;
    voiceState?: 'idle' | 'loading' | 'ready' | 'failed';
    onClick?: (e: ReactNS.MouseEvent<HTMLDivElement>) => void;
    onPop?: () => void;
  }) {
    // 戳破中：内容仍挂着，只是正在播消失动画；动画走完才由 onPop 收掉气泡。
    const [popping, setPopping] = useState(false);
    const popTimerRef = useRef<number | null>(null);
    // 换台词要撤销未到点的收起：上一条的计时不该收掉新台词。
    useEffect(() => {
      if (popTimerRef.current !== null) {
        window.clearTimeout(popTimerRef.current);
        popTimerRef.current = null;
      }
      setPopping(false);
    }, [text]);
    // 卸载时同理：卸载后再调 onPop 会对着已销毁的组件写状态。
    useEffect(
      () => () => {
        if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current);
      },
      [],
    );

    const rows = whisperBubbleView({ ok: true, text, ts: 0 });
    const key = String(image ?? '').trim();
    const href = String(url ?? '').trim();
    // 配图二选一：url 直接用，image 按素材根拼路径；判别位在字段名上，不靠 startsWith 嗅探。
    const src = href || (key ? memeImageUrl(key, ROUTE_PATH, assetRoot) : '');
    const body = src
      ? [
          h('img', {
            key: 'img',
            className: MEME_IMG_CLASS,
            // 名称形态拼本页路由前缀；url 形态是完整地址，与本页 origin 无关。
            src,
            alt: key || href,
          }),
          rowsToNodes(h, rows),
        ]
      : rowsToNodes(h, rows);
    // 两种可点语义共用命中样式：跳会话（工作气泡）与戳破（说话气泡）。
    const interactive = onPop !== undefined || onClick !== undefined;
    return h('div', {
      className:
        'dsh-pet-bubble dsh-pet-whisper' +
        (src ? ' ' + MEME_BUBBLE_CLASS : '') +
        (on ? ' is-on' : '') +
        (interactive ? ' is-clickable' : '') +
        (popping ? ' is-popping' : ''),
      // 点在气泡上不能漏到底下的宠物本体：那里是拖拽与「摸一下」的命中区。
      onClick: !interactive
        ? undefined
        : (e: ReactNS.MouseEvent<HTMLDivElement>) => {
            e.stopPropagation();
            if (popping) return; // 动画期间不重复触发
            if (onPop === undefined) {
              onClick?.(e);
              return;
            }
            setPopping(true);
            popTimerRef.current = window.setTimeout(() => {
              popTimerRef.current = null;
              onPop();
            }, WHISPER_POP_MS);
          },
      children: voiceState === 'idle' ? body : [body, voiceBadgeNode(h, voiceState)],
    });
  };
}

/** 环境气泡：视图与文案来自 shared 的 envBubbleView，这里只把行映射成 React 节点。
 *
 *  主区是天气图标 + 大字气温 + 中文短语，下面三行键值（体感 / 湿度 / 风速），脚注给观测时刻；
 *  没有天气数据时退化成一行「暂时查不到天气」——不画空数值，也不猜。
 *  图标几何由 {@link envBubbleView} 带出，描边颜色跟气泡内的次级灰同色系。
 */
export function makeEnvBubble(rt: { h: typeof jsx }): (props: { state: EnvState; on: boolean }) => ReactNode {
  const { h } = rt;
  injectBubbleCss();

  /** 形状 → SVG 子节点。 */
  const shapeNode = (shape: EnvIconShape, key: number): ReactNode => {
    if (shape.kind === 'path') return h('path', { key, d: shape.d });
    if (shape.kind === 'line') return h('line', { key, x1: shape.x1, y1: shape.y1, x2: shape.x2, y2: shape.y2 });
    return h('circle', { key, cx: shape.cx, cy: shape.cy, r: shape.r });
  };

  return function EnvBubble({ state, on }: { state: EnvState; on: boolean }) {
    const view = envBubbleView(state);
    const body: ReactNode[] = [h('div', { key: 'title', className: 'pet-bub-title', children: view.title })];
    if (view.emptyText !== undefined) {
      body.push(h('div', { key: 'none', className: 'pet-bub-row', children: view.emptyText }));
    } else {
      body.push(
        h('div', {
          key: 'main',
          className: 'pet-env-main',
          children: [
            h('span', {
              key: 'icon',
              className: 'pet-env-icon',
              children: h('svg', {
                viewBox: '0 0 24 24',
                fill: 'none',
                stroke: 'currentColor',
                // SVG 属性必须驼峰：kebab-case 在 React 里会走 attribute 透传并告警
                strokeWidth: 1.7,
                strokeLinecap: 'round',
                strokeLinejoin: 'round',
                children: (view.icon ?? []).map((shape, i) => shapeNode(shape, i)),
              }),
            }),
            h('span', { key: 'temp', className: 'pet-env-temp', children: view.temperature }),
            h('span', { key: 'summary', className: 'pet-env-summary', children: view.summary }),
          ],
        }),
        ...view.rows.map((row, i) =>
          h('div', {
            key: 'row' + i,
            className: 'pet-bub-row',
            children: [
              h('span', { key: 'k', className: 'pet-bub-sub', children: row.label }),
              h('span', { key: 'v', className: 'pet-bub-val', children: row.value }),
            ],
          }),
        ),
        view.footer === undefined ? null : h('div', { key: 'foot', className: 'pet-env-foot', children: view.footer }),
      );
    }
    return h('div', { className: 'dsh-pet-bubble' + (on ? ' is-on' : ''), children: body });
  };
}
/** 语音状态角标：只在手动触发的播报上出现，右下角绝对定位，不参与文字排版。
 *  `failed` 用静音喇叭——「本该有声却没响」，不是系统告警，所以不上警告符号。 */ function voiceBadgeNode(
  h: typeof jsx,
  state: 'loading' | 'ready' | 'failed',
): ReactNode {
  return h('span', {
    key: 'voice',
    className:
      'dsh-pet-voice-badge' + (state === 'loading' ? ' is-loading' : '') + (state === 'failed' ? ' is-failed' : ''),
    'aria-hidden': 'true',
    children: state === 'loading' ? null : state === 'failed' ? '🔇' : '🔊',
  });
}
