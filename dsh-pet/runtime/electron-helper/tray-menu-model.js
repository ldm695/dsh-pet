'use strict';

function menuItem(item, onAction, rootSubmenu) {
  if (item.type === 'separator') return { type: 'separator' };
  if (item.type === 'status') return { label: item.label, enabled: false };
  if (item.submenu) {
    return {
      label: item.label,
      submenu: (item.children || rootSubmenu || []).map((child) => menuItem(child, onAction)),
    };
  }
  const template = {
    label: item.label,
    click: () => onAction(item.action, item.petId),
  };
  if (item.checked !== undefined) {
    template.type = 'checkbox';
    template.checked = item.checked === true;
  }
  return template;
}

/** 把 IPC 菜单数据转换为 Electron Menu.buildFromTemplate 可用的模板。 */
function buildTrayMenuTemplate(data, onAction) {
  return data.items.map((item) => menuItem(item, onAction, data.submenu));
}

module.exports = { buildTrayMenuTemplate };
