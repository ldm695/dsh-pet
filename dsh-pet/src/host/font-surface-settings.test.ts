import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { saveUserConfig } from './config/save-payload.ts';
import { mergeEntry, packBase } from './config/merge.ts';
import { DEFAULT_FONT } from '../shared/fonts.ts';

const read = (file: string): string => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const pet = {
  id: 'main',
  name: 'main',
  size: 240,
  balanceEnabled: true,
  whisperEnabled: true,
  workStatusEnabled: true,
  fixedEnabled: false,
  horizontalOnly: false,
  muteVoiceWhenHidden: true,
  display: 'desktop',
  position: { corner: 'bottom-right', marginX: 10, marginY: 10 },
};

describe('字体应用范围', () => {
  test('默认应用到右键菜单，不应用到设置页', () => {
    assert.equal(DEFAULT_FONT.applyToSettingsPage, false);
    assert.equal(DEFAULT_FONT.applyToContextMenu, true);
  });

  test('旧 font 段缺两个开关时补默认，非法布尔仍拒绝', () => {
    const oldFont = { family: 'yahei', size: 18, followPet: false } as const;
    const merged = mergeEntry({ font: DEFAULT_FONT, pets: [] }, { font: oldFont }, 'main', [], new Set());
    assert.deepEqual(merged.font, {
      ...oldFont,
      applyToSettingsPage: false,
      applyToContextMenu: true,
    });
    assert.deepEqual(packBase({ font: DEFAULT_FONT }, { font: oldFont }).font, merged.font);
    assert.equal(saveUserConfig({ pets: [pet], font: { ...oldFont, applyToContextMenu: 'yes' } }), null);
  });

  test('保存时归一化两个开关', () => {
    const saved = saveUserConfig({
      pets: [pet],
      font: { family: 'candy', size: 24, followPet: true, applyToSettingsPage: true, applyToContextMenu: false },
    });
    assert.deepEqual(saved?.font, {
      family: 'candy',
      size: 24,
      followPet: true,
      applyToSettingsPage: true,
      applyToContextMenu: false,
    });
  });

  test('设置页与右键菜单使用独立字体变量', () => {
    assert.match(read('src/shared/menu/css.ts'), /--dsh-pet-menu-font-family/);
    assert.match(read('runtime/electron-helper/renderer.js'), /--dsh-pet-menu-font-family/);
    assert.match(read('src/client/pet/multi.ts'), /applyToContextMenu === false/);
    assert.match(read('src/client/settings/css.ts'), /--dsh-pet-settings-font-family/);
    assert.match(read('src/standalone/settings-page/script/core.ts'), /applyToSettingsPage !== true/);
    assert.match(read('src/standalone/settings-page/script/globals.ts'), /应用到设置页面/);
    assert.match(read('src/standalone/settings-page/script/globals.ts'), /应用到右键菜单/);
    const settingsToggleLine =
      /toggleRow\('g-font-settings'[^\n]+/.exec(read('src/standalone/settings-page/script/globals.ts'))?.[0] ?? '';
    assert.ok(settingsToggleLine);
    assert.doesNotMatch(settingsToggleLine, /applyFontFamily/, '设置页开关只能改草稿，不能即时应用');
    assert.match(read('src/client/settings/config/persist.ts'), /--dsh-pet-settings-font-family/);
    assert.doesNotMatch(
      read('src/client/settings.ts'),
      /useEffect\(\(\) => \{\s*applySettingsPageFont\(font\)/,
      '浏览器设置页不得监听草稿字体并即时应用',
    );
  });
});
