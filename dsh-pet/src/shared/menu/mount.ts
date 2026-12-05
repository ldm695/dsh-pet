/**
 * 右键菜单挂载：创建 DOM、定位、点击外关闭与回调派发。
 *
 * 不决定菜单内容（归 ./tree），只负责呈现与事件。
 * 必须始终成立：卸载时必须摘掉全部监听，不留悬挂元素。
 * @module dsh-pet/src/shared/menu/mount
 */
import type { ContextMenuMount, MenuBranch, MenuLeaf, MenuNode } from './types.ts';
import { pickPanelPosition } from './position.ts';

const CASCADE_PANEL_GAP = 4;

function isBranchNode(n: MenuNode): n is MenuBranch {
  return 'children' in n && Array.isArray((n as MenuBranch).children);
}

/** 挂载一个系统风格右键菜单（级联子菜单）到 document.body，位置为视口坐标。
 *  结构：根容器零尺寸，每级面板平级挂载、按触发项屏幕位置贴边定位（优先父面板右侧，
 *  放不下翻到父面板左侧，且不与任何已展开面板重叠）。
 *  级联：悬停分支展开子面板，移到同面板的非分支项收起子面板；指针在菜单树内移动不关闭整棵菜单，
 *  整体离开（root mouseleave，软 200ms）才关闭。
 *  clamp：允许占用的矩形（视口局部坐标）；桌面传「窗口 ∩ 工作区」——宠物贴边时窗口外扩的部分
 *  会被 OS 裁掉，约束进去即可完整显示，窗口与宠物零移动。 */
export function mountContextMenu(opts: {
  tree: MenuNode[];
  x: number;
  y: number;
  onAction: (leaf: MenuLeaf) => void;
  /** 菜单被关闭（点项/点外/Esc）后的通知：挂载方据此复位自身状态（如桌面可交互标记） */
  onClose?: () => void | Promise<void>;
  /** 当前级联位置会重叠时临时扩展可用范围；返回新夹取矩形。浏览器菜单不需要此回调。 */
  expandForSubmenu?: () => Promise<{ x: number; y: number; w: number; h: number } | null>;
  /** expandForSubmenu 成功但菜单已关闭时，撤销临时扩展。 */
  restoreSubmenuSpace?: () => Promise<void>;
  /** 菜单允许占用的矩形（视口局部坐标）；缺省 = 整个视口 */
  clamp?: { x: number; y: number; w: number; h: number };
}): ContextMenuMount {
  const { tree, x, y, onAction, onClose, clamp } = opts;
  // 防御：clamp 含非有限值（如坐标来源缺失变成 NaN）时回落整个视口，否则面板会落到 (0,0)
  let c =
    clamp && Number.isFinite(clamp.x + clamp.y + clamp.w + clamp.h)
      ? clamp
      : { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
  const root = document.createElement('div');
  root.className = 'dsh-pet-menu';
  root.style.left = '0px';
  root.style.top = '0px';
  root.addEventListener('contextmenu', (e) => e.preventDefault());

  let closed = false;

  /** 每个面板当前展开的子面板（无 = 未展开）；hideChain 会沿链清除 */
  const openChild = new Map<HTMLElement, HTMLElement>();
  /** 每个面板的直接子菜单，用于启动前测量整条菜单链的最大水平宽度。 */
  const childPanels = new Map<HTMLElement, HTMLElement[]>();
  const panels: HTMLElement[] = [];
  let cascadeDirection: 'left' | 'right' = 'right';
  /** 指针整体离开菜单树的兜底关闭定时器（root mouseover 重新进入即取消） */
  let leaveTimer: number | null = null;
  /** 点击菜单项后等待挂载方完成收尾（桌面端可能需要先恢复临时扩展的窗口）。 */
  let closeComplete: Promise<void> = Promise.resolve();

  /** 关闭某面板及其后代面板整条链（display:none + 清 openChild 链） */
  const hideChain = (panel: HTMLElement): void => {
    panel.style.display = 'none';
    const child = openChild.get(panel);
    if (child) {
      openChild.delete(panel);
      hideChain(child);
    }
  };

  /** 把子面板摆到触发项旁边：优先父面板右侧，放不下翻到父面板左侧，
   *  且不与任何已展开面板重叠；贴边时夹进 clamp。 */
  const showPanel = async (panel: HTMLElement, item: HTMLElement): Promise<void> => {
    panel.style.left = '';
    panel.style.top = '';
    panel.style.display = 'block';
    const getPositionInput = () => {
      const rect = item.getBoundingClientRect();
      const parentEl = item.parentElement;
      const pr = parentEl ? parentEl.getBoundingClientRect() : rect;
      return {
        panel: { w: panel.offsetWidth, h: panel.offsetHeight },
        item: { left: rect.left, right: rect.right, top: rect.top },
        parent: { left: pr.left, right: pr.right, top: pr.top },
        others: Array.from(root.querySelectorAll<HTMLElement>('.dsh-pet-menu-column'))
          .filter((p) => p !== panel && p.style.display !== 'none')
          .map((p) => {
            const b = p.getBoundingClientRect();
            return { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
          }),
        clamp: { x: c.x, y: c.y, w: c.w, h: c.h },
        direction: cascadeDirection,
      };
    };
    let input = getPositionInput();
    let pick = pickPanelPosition(input);
    const overlaps = (position: { left: number; top: number }): boolean =>
      input.others.some(
        (other) =>
          position.left < other.right &&
          position.left + input.panel.w > other.left &&
          position.top < other.bottom &&
          position.top + input.panel.h > other.top,
      );
    if (overlaps(pick) && opts.expandForSubmenu) {
      panel.style.visibility = 'hidden';
      let expandedClamp: { x: number; y: number; w: number; h: number } | null = null;
      try {
        expandedClamp = await opts.expandForSubmenu();
      } catch {
        /* 扩展失败时沿用原窗口夹取；下方仍有安全兜底定位。 */
      }
      if (closed) {
        if (expandedClamp && opts.restoreSubmenuSpace) {
          try {
            await opts.restoreSubmenuSpace();
          } catch {
            /* 关闭路径会再次请求恢复；不让过期的悬停继续展示面板。 */
          }
        }
        return;
      }
      if (expandedClamp) {
        c = expandedClamp;
        input = getPositionInput();
        pick = pickPanelPosition(input);
      }
    }
    panel.style.left = pick.left + 'px';
    panel.style.top = pick.top + 'px';
    panel.style.visibility = '';
  };

  /** 构建一层面板；分支项的子面板平级挂到 root 下、不嵌套。
   *  面板先入 DOM、子面板后入，层级越深绘制越靠上（子菜单盖在父菜单上层）。 */
  const buildPanel = (nodes: MenuNode[]): HTMLElement => {
    const panel = document.createElement('div');
    panel.className = 'dsh-pet-menu-column';
    panel.style.display = 'none';
    // 桌面 clamp：把列高封顶到可视矩形内（否则 62vh 相对的是窗口高度，可视区更小时仍会溢出被裁）
    if (clamp) panel.style.maxHeight = Math.min(460, Math.max(120, c.h - 16)) + 'px';
    root.appendChild(panel);
    panels.push(panel);
    const childrenForPanel: HTMLElement[] = [];
    childPanels.set(panel, childrenForPanel);
    for (const node of nodes) {
      const item = document.createElement('div');
      item.className = 'dsh-pet-menu-item';
      if (isBranchNode(node)) {
        item.classList.add('dsh-pet-menu-branch');
        const label = document.createElement('span');
        label.className = 'dsh-pet-menu-label';
        label.textContent = node.label;
        const arrow = document.createElement('span');
        arrow.className = 'dsh-pet-menu-arrow';
        arrow.textContent = '▸';
        item.appendChild(label);
        item.appendChild(arrow);
        const childPanel = buildPanel(node.children); // 递归：子面板已入树（晚于本面板）
        childrenForPanel.push(childPanel);
        // 悬停分支：先收掉本面板其它分支已展开的子面板链，再展开当前的。
        // 指针在本菜单树内移动绝不自动收起——跨 4px 缝隙或面板间隙都不会触发关闭。
        item.addEventListener('mouseenter', () => {
          const prev = openChild.get(panel);
          if (prev && prev !== childPanel) hideChain(prev);
          openChild.set(panel, childPanel);
          void showPanel(childPanel, item);
        });
      } else {
        // 叶子项不展开子菜单；进入时收起同面板已展开的子面板链，否则它会一直挂着
        item.addEventListener('mouseenter', () => {
          const prev = openChild.get(panel);
          if (prev) hideChain(prev);
        });
        // 缩略图必须在 label 之前：菜单项是 flex 行，图片靠左、文字紧随其后。
        // 只给配图叶子带 thumb，其余项结构不变（不占位、不改变行高）。
        if (node.thumb) {
          const thumb = document.createElement('img');
          thumb.className = 'dsh-pet-menu-thumb';
          thumb.src = node.thumb;
          thumb.alt = '';
          thumb.draggable = false;
          // 菜单面板可滚动：可视区外的图不必立刻下载（27 张原图共约 4.6MB）。
          thumb.loading = 'lazy';
          thumb.decoding = 'async';
          item.appendChild(thumb);
          // 图与文字的间距单独收窄（菜单默认 14px 是给「文字 ↔ 箭头」的，配图看着太散）
          item.classList.add('dsh-pet-menu-item-pic');
        }
        const label = document.createElement('span');
        label.className = 'dsh-pet-menu-label';
        label.textContent = node.label;
        item.appendChild(label);
        // 右侧灰色提示（如快捷键）：与 label 同一 flex 行，space-between 自动贴右
        if (node.hint) {
          const hint = document.createElement('span');
          hint.className = 'dsh-pet-menu-hint';
          hint.textContent = node.hint;
          item.appendChild(hint);
        }
        item.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          close();
          void closeComplete.catch(() => {}).then(() => onAction(node));
        });
      }
      panel.appendChild(item);
    }
    return panel;
  };

  const rootPanel = buildPanel(tree);
  rootPanel.style.display = 'block';

  // 必须先 append 到文档：未入文档时量不到面板尺寸，一切「静默无显示」
  document.body.appendChild(root);

  // 暂时显示所有列但隐藏绘制，以真实字体与内容测出整棵菜单树各列宽度。
  // 后续按最长级联路径预留空间，让整条菜单链统一朝同一侧展开。
  for (const panel of panels) {
    panel.style.visibility = 'hidden';
    panel.style.display = 'block';
  }
  const maxCascadeWidth = (panel: HTMLElement): number => {
    const children = childPanels.get(panel) ?? [];
    if (children.length === 0) return 0;
    return Math.max(...children.map((child) => child.offsetWidth + CASCADE_PANEL_GAP + maxCascadeWidth(child)));
  };
  const requiredCascadeWidth = maxCascadeWidth(panels[0]);
  for (const panel of panels) {
    panel.style.display = 'none';
    panel.style.visibility = '';
  }

  // 根面板定位：按 (x,y) 下落，超出 clamp 矩形时夹回（与子面板同一套逻辑但无触发项）
  rootPanel.style.left = '';
  rootPanel.style.top = '';
  rootPanel.style.display = 'block';
  const rw = rootPanel.offsetWidth;
  const rh = rootPanel.offsetHeight;
  rootPanel.style.left = Math.max(c.x + 4, Math.min(x, c.x + c.w - rw - 4)) + 'px';
  rootPanel.style.top = Math.max(c.y + 4, Math.min(y, c.y + c.h - rh - 4)) + 'px';
  const rootRect = rootPanel.getBoundingClientRect();
  const availableRight = c.x + c.w - 4 - rootRect.right - CASCADE_PANEL_GAP;
  if (availableRight < requiredCascadeWidth) cascadeDirection = 'left';

  // 指针整体离开菜单树（离开全部面板的并集）→ 200ms 后关闭整棵菜单；
  // 期间任何指针移动（mouseover 冒泡到 root）都视为仍在菜单内，取消关闭
  root.addEventListener('mouseleave', () => {
    if (leaveTimer !== null) window.clearTimeout(leaveTimer);
    leaveTimer = window.setTimeout(() => {
      leaveTimer = null;
      close();
    }, 200);
  });
  root.addEventListener('mouseover', () => {
    if (leaveTimer !== null) {
      window.clearTimeout(leaveTimer);
      leaveTimer = null;
    }
  });

  const onDocPointerDown = (e: MouseEvent): void => {
    if (closed) return;
    if (root.contains(e.target as Node)) return;
    close();
  };
  const onDocKeyDown = (e: KeyboardEvent): void => {
    if (closed) return;
    if (e.key === 'Escape') close();
  };
  document.addEventListener('mousedown', onDocPointerDown, true);
  document.addEventListener('keydown', onDocKeyDown, true);

  const close = (): void => {
    if (closed) return;
    closed = true;
    if (leaveTimer !== null) window.clearTimeout(leaveTimer);
    leaveTimer = null;
    document.removeEventListener('mousedown', onDocPointerDown, true);
    document.removeEventListener('keydown', onDocKeyDown, true);
    root.remove();
    if (onClose) {
      try {
        closeComplete = Promise.resolve(onClose());
      } catch {
        closeComplete = Promise.resolve();
      }
    }
  };

  return { el: root, close };
}
