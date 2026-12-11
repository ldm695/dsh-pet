import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { buildTrayMenuModel } = require('../../runtime/electron-helper/main/tray-menu-data.js');

test('托盘模型组合当前端名称、退出权限与混合宠物显示状态', () => {
  const model = buildTrayMenuModel({
    merged: {
      main: { trayEnabled: true, pets: [{ id: 'main', name: '鲸鲸', display: 'both' }] },
      second: { pets: [{ id: 'second', name: '', display: 'web' }] },
    },
    authority: {
      surface: 'standalone',
      displayName: 'Test Pet · Standalone',
      trayIconPath: 'tray.ico',
      openTarget: 'standalone',
    },
    fallbackDisplayName: 'DSH Pet',
    canQuit: true,
  });

  assert.deepEqual(model.pets, [
    { id: 'main', name: '鲸鲸', display: 'both' },
    { id: 'second', name: '', display: 'web' },
  ]);
  assert.equal(model.menu.appName, 'Test Pet · Standalone');
  assert.equal(model.menu.iconPath, 'tray.ico');
  assert.deepEqual(model.menu.items[0], { label: '打开设置', action: 'settings' });
  assert.deepEqual(model.menu.items.at(-1), { label: '退出 Test Pet · Standalone', action: 'quit' });
  assert.deepEqual(model.menu.submenu.slice(0, 2), [
    { label: '全部显示', action: 'show-all', checked: false },
    { label: '全部隐藏', action: 'hide-all', checked: false },
  ]);
  assert.deepEqual(model.menu.submenu.at(-1), {
    label: 'second',
    action: 'toggle-pet',
    petId: 'second',
    checked: false,
  });
});

test('托盘关闭或没有桌宠时不生成菜单', () => {
  const base = { authority: null, fallbackDisplayName: 'DSH Pet', canQuit: false };
  assert.equal(buildTrayMenuModel({ ...base, merged: { main: { trayEnabled: false } } }), null);
  assert.equal(buildTrayMenuModel({ ...base, merged: { main: { pets: [] } } }), null);
});
