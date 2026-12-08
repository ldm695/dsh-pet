/**
 * 自绘下拉选择器：替代原生 select。
 *
 * 菜单挂在 body 上并用 fixed 定位，避免被面板的滚动容器裁掉；打开新菜单前先关闭旧菜单。
 * 选择器不持有业务状态，值由调用方的 onChange 收走。
 * @module dsh-pet/src/standalone/settings-page/script/overlay
 */

/** 生成覆盖层片段。 */
export function overlayScript(): string {
  return `
let openMenu = null;

function closeMenu() {
  if (!openMenu) return;
  const dispose = openMenu;
  openMenu = null;
  dispose();
}

function chevron() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'selectChevron');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M4 6.5 8 10.5 12 6.5');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.4');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

function placeMenu(menu, trigger, widthOf, placementGap) {
  const rect = trigger.getBoundingClientRect();
  const span = widthOf ? widthOf.getBoundingClientRect() : rect;
  const gap = Number.isFinite(placementGap) ? placementGap : 4;
  const viewportPadding = 8;
  const above = Math.max(0, rect.top - gap - viewportPadding);
  const below = Math.max(0, window.innerHeight - rect.bottom - gap - viewportPadding);
  const openAbove = menu.scrollHeight > below && above > below;
  const available = openAbove ? above : below;
  menu.style.left = Math.round(span.left) + 'px';
  menu.style.width = Math.round(span.width) + 'px';
  menu.style.maxHeight = Math.floor(available) + 'px';
  menu.style.bottom = 'auto';
  const height = menu.getBoundingClientRect().height;
  menu.style.top = Math.round(openAbove ? rect.top - height - gap : rect.bottom + gap) + 'px';
}

/**
 * 打开一个下拉菜单。
 * @param trigger - 触发按钮，用来定位、判断「点外面」与标记展开状态。
 * @param options - 候选项，每项 { value, label }。
 * @param current - 当前值。
 * @param onPick - 选中回调。
 * @param widthOf - 菜单对齐宽度的参照元素；缺省与 trigger 同宽，用于触发按钮比菜单窄的组合框。
 */
function openSelectMenu(trigger, options, current, onPick, widthOf, placementGap) {
  closeMenu();
  const menu = make('ul', { class: 'selectMenu' });
  menu.setAttribute('role', 'listbox');
  const items = [];
  // 分组标题只是分隔行：不进 items，键盘索引与高亮完全不受影响
  let prevGroup = null;
  for (const option of options) {
    if (option.group && option.group !== prevGroup) {
      const title = make('li', { class: 'selectGroup', text: option.group });
      title.setAttribute('role', 'presentation');
      menu.append(title);
      prevGroup = option.group;
    }
    const item = make('li', { class: 'selectItem', text: option.label });
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', option.value === current ? 'true' : 'false');
    item.addEventListener('click', () => pick(option.value));
    menu.append(item);
    items.push({ node: item, value: option.value });
  }
  document.body.append(menu);
  placeMenu(menu, trigger, widthOf, placementGap);
  trigger.setAttribute('aria-expanded', 'true');
  let active = Math.max(0, options.findIndex((option) => option.value === current));
  highlight(active);

  function highlight(index) {
    active = (index + items.length) % items.length;
    items.forEach((entry, position) => {
      const on = position === active;
      entry.node.classList.toggle('active', on);
      if (on) entry.node.scrollIntoView({ block: 'nearest' });
    });
  }

  function pick(value) {
    dispose();
    onPick(value);
  }

  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dispose();
      trigger.focus();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      highlight(active + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      pick(items[active].value);
      trigger.focus();
    } else if (event.key === 'Tab') {
      dispose();
    }
  }

  function onPointer(event) {
    if (menu.contains(event.target) || trigger.contains(event.target)) return;
    dispose();
  }

  function onReflow() {
    placeMenu(menu, trigger, widthOf, placementGap);
  }

  function dispose() {
    if (!menu.isConnected) return;
    menu.remove();
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onPointer, true);
    window.removeEventListener('scroll', onReflow, true);
    window.removeEventListener('resize', onReflow);
    if (openMenu === dispose) openMenu = null;
  }

  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onPointer, true);
  window.addEventListener('scroll', onReflow, true);
  window.addEventListener('resize', onReflow);
  openMenu = dispose;
}

/**
 * 造一个下拉选择器。
 * @param options - 候选项，每项 { value, label }。
 * @param value - 初始值。
 * @param onChange - 用户选择后回调。
 * @returns 根节点与读写当前值的方法。
 */
function createSelect(options, value, onChange) {
  const root = make('div', { class: 'select' });
  const trigger = make('button', { type: 'button', class: 'selectTrigger' });
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  const label = make('span', { class: 'selectValue' });
  trigger.append(label, chevron());
  root.append(trigger);
  let current = value;

  function paint() {
    const hit = options.find((option) => option.value === current);
    label.textContent = hit ? hit.label : current;
    trigger.disabled = options.length <= 1;
  }

  trigger.addEventListener('click', () => {
    if (openMenu) {
      closeMenu();
      return;
    }
    openSelectMenu(trigger, options, current, (picked) => {
      current = picked;
      paint();
      onChange(picked);
    });
  });

  paint();
  return {
    root: root,
    getValue: () => current,
    setValue: (next) => {
      current = next;
      paint();
    },
    redraw: paint,
  };
}
`;
}
