/**
 * 把 shared 气泡数据结构映射成 React 节点，不持有 UI 状态或宿主行为。
 * @module dsh-pet/src/client/bubble-content
 */
import type { BalanceBubbleRow, CustomNode } from '../shared/balance/index.ts';
import type { ReactNode } from 'react';
import type { jsx } from 'react/jsx-runtime';

/** 把余额行数据映射成 React 节点。 */
export function rowsToNodes(h: typeof jsx, rows: BalanceBubbleRow[]): ReactNode {
  // 含档位段时同一行内联渲染，峰/谷着色。
  if (rows.some((r) => r.role === 'tier')) {
    return h('div', {
      className: 'pet-bub-row',
      children: rows.map((r, i) => {
        // 进度条行不会与档位段同现。
        if (r.role === 'quota') return null;
        if (r.role === 'tier') {
          return h('span', {
            key: i,
            className: 'pet-bub-tier pet-bub-tier-' + r.tier,
            children: r.text,
          });
        }
        return h('span', { key: i, children: r.text });
      }),
    });
  }
  // 其余每行一个块：label、sub、error、quota。
  return rows.map((r, i) => {
    // 展开态一行一个窗口；四段 flex 同行，进度条吃剩余宽度。
    if (r.role === 'quota') {
      return h('div', {
        key: i,
        className: 'pet-bub-quota',
        children: [
          h('span', { key: 'label', className: 'pet-bub-quota-label', children: r.label }),
          h('span', {
            key: 'bar',
            className: 'pet-bub-quota-bar',
            children: h('i', {
              className: 'pet-bub-quota-fill pet-bub-quota-' + r.tone,
              style: { width: Math.max(0, Math.min(100, r.percent)) + '%' },
            }),
          }),
          h('span', { key: 'used', className: 'pet-bub-quota-used', children: r.usedText }),
          h('span', { key: 'reset', className: 'pet-bub-quota-reset', children: r.resetText }),
        ],
      });
    }
    // 用量页：三行两列，总量是整卡唯一的大字；进/出各一处强调色，其余保持次级灰。
    if (r.role === 'usage') {
      return h('div', {
        key: i,
        className: 'pet-bub-usage',
        children: [
          h('div', {
            key: 'head',
            className: 'pet-bub-usage-line',
            children: [
              h('span', { key: 'title', className: 'pet-bub-usage-title', children: r.title }),
              h('span', { key: 'total', className: 'pet-bub-usage-total', children: r.total }),
            ],
          }),
          // 进出比例条：宽度即真实占比，输入通常压倒性占多数，条偏单色属正常。
          r.inputPercent === undefined
            ? null
            : h('div', {
                key: 'bar',
                className: 'pet-bub-usage-bar',
                children: [
                  h('i', { key: 'in', className: 'pet-bub-usage-bar-in', style: { width: r.inputPercent + '%' } }),
                  h('i', {
                    key: 'out',
                    className: 'pet-bub-usage-bar-out',
                    style: { width: 100 - r.inputPercent + '%' },
                  }),
                ],
              }),
          h('div', {
            key: 'io',
            className: 'pet-bub-usage-line',
            children: [
              h('span', { key: 'in', className: 'pet-bub-usage-in', children: r.input }),
              h('span', { key: 'out', className: 'pet-bub-usage-out', children: r.output }),
            ],
          }),
          h('div', {
            key: 'foot',
            className: 'pet-bub-usage-line',
            children: [
              h('span', { key: 'period', className: 'pet-bub-usage-period', children: r.period }),
              h('span', { key: 'spend', className: 'pet-bub-usage-spend', children: r.spend }),
            ],
          }),
        ],
      });
    }
    if (r.role === 'error') return h('div', { key: i, className: 'pet-bub-err', children: r.text });
    if (r.role === 'sub') return h('div', { key: i, className: 'pet-bub-row pet-bub-sub', children: r.text });
    return h('div', { key: i, className: 'pet-bub-row', children: r.text });
  });
}

/** 把自定义节点树映射成 React 节点，与 rowsToNodes 并列。
 *  行数据由插件定排版，这里把第三方定好的 tag、内联样式与文本原样映射。
 *  解析层已做白名单裁剪，故不做二次校验；不用 innerHTML，没有注入面。
 *  先文本后子节点，与 DOM 的 textContent + appendChild 顺序一致。
 */
export function treeToNodes(h: typeof jsx, node: CustomNode, key: string | number): ReactNode {
  const props: Record<string, unknown> = { key };
  if (node.style) props.style = node.style;
  if (node.tag === 'img') {
    // 配图地址只来自解析层的 http/https 白名单；alt 留空由周围文本承担。
    props.src = node.src ?? '';
    props.alt = '';
    return h('img', props);
  }
  const children: ReactNode[] = [];
  if (node.text) children.push(node.text);
  for (let i = 0; i < (node.children?.length ?? 0); i++) {
    children.push(treeToNodes(h, node.children![i]!, i));
  }
  props.children = children;
  return h(node.tag, props);
}
