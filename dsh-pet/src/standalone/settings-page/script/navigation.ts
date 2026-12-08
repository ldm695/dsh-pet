/** Standalone 设置页的一级标签和分类导航；片段与页面脚本共用同一 IIFE。 */

/** 生成设置页导航脚本片段。 */
export function settingsNavigationScript(): string {
  return `
function selectTab(name) {
  for (const cell of document.querySelectorAll('[data-tab]')) {
    const active = cell.dataset.tab === name;
    cell.setAttribute('aria-selected', active ? 'true' : 'false');
    const panel = byId('panel-' + cell.dataset.tab);
    if (panel) panel.hidden = !active;
    if (active && cell.dataset.title) {
      const title = byId('page-title');
      if (title) title.textContent = cell.dataset.title;
    }
  }
  const saveButton = byId('save-all');
  if (saveButton) saveButton.hidden = name !== 'config';
  const saveStatus = byId('save-status');
  if (saveStatus) saveStatus.hidden = name !== 'config';
  if (name === 'config') {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(syncActiveSettingCategory);
    else syncActiveSettingCategory();
  }
}

function applySettingsOpenIntent(intent) {
  if (intent && (intent.tab === 'chat' || intent.tab === 'config')) selectTab(intent.tab);
  if (!intent || typeof intent.entry !== 'string' || typeof intent.petId !== 'string') return;
  window.__dshPetChatPetId = intent.petId;
  window.dispatchEvent(new CustomEvent('dsh-pet-chat-select', { detail: { petId: intent.petId } }));
  const petsTab = document.querySelector('[data-setting-target="setting-panel-pets"]');
  if (petsTab && !petsTab.hidden) petsTab.click();
  if (!selectSettingsPet(intent.entry, intent.petId)) {
    pendingSettingsPet = { entry: intent.entry, petId: intent.petId };
  } else {
    pendingSettingsPet = null;
  }
}

function wireTabs() {
  const cells = Array.prototype.slice.call(document.querySelectorAll('.navCell'));
  cells.forEach((cell, index) => {
    cell.addEventListener('click', () => selectTab(cell.dataset.tab));
    cell.addEventListener('keydown', (event) => {
      const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight';
      const backward = event.key === 'ArrowUp' || event.key === 'ArrowLeft';
      if (!forward && !backward) return;
      event.preventDefault();
      const step = forward ? 1 : -1;
      const next = cells[(index + step + cells.length) % cells.length];
      next.focus();
      selectTab(next.dataset.tab);
    });
  });
}

function sectionHasContent(section) {
  if (!section) return false;
  if (typeof section.querySelector === 'function') {
    return Boolean(section.querySelector('.card, form, .empty'));
  }
  const globalHost =
    section.id && section.id.startsWith('setting-panel-')
      ? byId('global-' + section.id.slice('setting-panel-'.length))
      : null;
  if (globalHost) return Array.isArray(globalHost.children) && globalHost.children.length > 0;
  return true;
}

function visibleSettingSections() {
  const cells = Array.prototype.slice.call(document.querySelectorAll('[data-setting-target]'));
  return cells
    .filter((cell) => !cell.hidden)
    .map((cell) => byId(cell.dataset.settingTarget))
    .filter((section) => section && !section.hidden);
}

function updateSettingCategory(name) {
  for (const cell of document.querySelectorAll('[data-setting-target]')) {
    if (cell.dataset.settingTarget === name && !cell.hidden) cell.setAttribute('aria-current', 'location');
    else cell.removeAttribute('aria-current');
  }
}

function syncActiveSettingCategory() {
  const scroller = typeof document.querySelector === 'function' ? document.querySelector('.settingsScroll') : null;
  const sections = visibleSettingSections();
  if (sections.length === 0) {
    updateSettingCategory('');
    return;
  }
  if (!scroller || typeof scroller.getBoundingClientRect !== 'function') {
    updateSettingCategory(sections[0].id);
    return;
  }
  const scrollerRect = scroller.getBoundingClientRect();
  if (!(scrollerRect.height > 0)) {
    updateSettingCategory(sections[0].id);
    return;
  }
  if (scroller.scrollHeight > scroller.clientHeight && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) {
    updateSettingCategory(sections[sections.length - 1].id);
    return;
  }
  const marker = scrollerRect.top + 36;
  let active = sections[0];
  for (const section of sections) {
    if (section.getBoundingClientRect().top <= marker) active = section;
    else break;
  }
  if (active) updateSettingCategory(active.id);
}

function syncSettingCategories() {
  const cells = Array.prototype.slice.call(document.querySelectorAll('[data-setting-target]'));
  for (const cell of cells) {
    const section = byId(cell.dataset.settingTarget);
    const visible = sectionHasContent(section);
    cell.hidden = !visible;
    if (section) section.hidden = !visible;
  }
  syncActiveSettingCategory();
}

function wireSettingCategories() {
  const nav = typeof document.querySelector === 'function' ? document.querySelector('.settingsNav') : null;
  const scroller = typeof document.querySelector === 'function' ? document.querySelector('.settingsScroll') : null;
  let scrollFrame = 0;

  if (nav) {
    nav.addEventListener('click', (event) => {
      const target =
        event && event.target && typeof event.target.closest === 'function'
          ? event.target.closest('[data-setting-target]')
          : null;
      if (!target || target.hidden) return;
      const section = byId(target.dataset.settingTarget);
      if (!section || section.hidden || !scroller) return;
      updateSettingCategory(section.id);
      const top = section.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      scroller.scrollTo({ top, behavior });
    });
  }

  if (scroller) {
    scroller.addEventListener('scroll', () => {
      if (scrollFrame) cancelAnimationFrame(scrollFrame);
      scrollFrame = requestAnimationFrame(syncActiveSettingCategory);
    }, { passive: true });
  }
}
`;
}
