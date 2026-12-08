'use strict';
/** 纯函数生成托盘显示名称、菜单项和桌宠显示子菜单。 */

const { isDesktopVisible } = require('./desktop-config.js');

const CONTROL_SURFACE_LABELS = Object.freeze({
  web: 'Web',
  desktop: 'Desktop',
  standalone: 'Standalone',
});

/** 根据当前配置与控制端生成托盘宿主所需的菜单模型。 */
function buildTrayMenuModel({ merged, authority, fallbackDisplayName, canQuit }) {
  if (merged?.main?.trayEnabled === false || merged?.ok === false) return null;
  const pets = Object.values(merged || {})
    .flatMap((conf) => (conf && Array.isArray(conf.pets) ? conf.pets : []))
    .map((pet) => ({
      id: String(pet?.id || ''),
      name: String(pet?.name || '').trim(),
      display: String(pet?.display || ''),
    }))
    .filter((pet) => pet.id);
  if (!pets.length) return null;

  const allVisible = pets.every((pet) => isDesktopVisible(pet.display));
  const allHidden = pets.every((pet) => !isDesktopVisible(pet.display));
  const displayName = String(authority?.displayName || fallbackDisplayName);
  const surfaceLabel = CONTROL_SURFACE_LABELS[authority?.surface] || '';
  let appName = displayName;
  if (surfaceLabel) {
    const baseName = displayName.replace(new RegExp(`(?:\\s*·)?\\s+${surfaceLabel}$`, 'i'), '').trim();
    appName = `${baseName || displayName} · ${surfaceLabel}`;
  }

  return {
    pets,
    menu: {
      appName,
      iconPath: authority?.trayIconPath || '',
      items: [
        { label: authority?.openTarget === 'standalone' ? '打开设置' : '打开工作台', action: 'settings' },
        { label: '查看日志', action: 'logs' },
        { type: 'separator' },
        { label: '桌宠显示', action: 'display', submenu: true },
        { type: 'separator' },
        ...(canQuit ? [{ label: `退出 ${displayName}`, action: 'quit' }] : []),
      ],
      submenu: [
        { label: '全部显示', action: 'show-all', checked: allVisible },
        { label: '全部隐藏', action: 'hide-all', checked: allHidden },
        { type: 'separator' },
        ...pets.map((pet) => ({
          label: pet.name || pet.id,
          action: 'toggle-pet',
          petId: pet.id,
          checked: isDesktopVisible(pet.display),
        })),
      ],
    },
  };
}

module.exports = { buildTrayMenuModel };
