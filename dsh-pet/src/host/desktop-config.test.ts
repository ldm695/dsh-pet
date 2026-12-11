import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { desktopPetSpecsFromConfig, displayPriorityFromConfig } =
  require('../../runtime/electron-helper/main/desktop-config.js') as {
    desktopPetSpecsFromConfig(merged: unknown): { id: string; size: number; index: number }[];
    displayPriorityFromConfig(merged: unknown): string;
  };

describe('桌面配置热应用解析', () => {
  test('只保留 desktop/both，并生成连续 index', () => {
    const specs = desktopPetSpecsFromConfig({
      main: {
        pets: [
          { id: 'main', size: 480, display: 'both' },
          { id: 'web-only', size: 320, display: 'web' },
        ],
      },
      pack: {
        pets: [
          { id: 'pack-pet', size: 640, display: 'desktop' },
          { id: 'hidden', size: 200, display: 'none' },
        ],
      },
    });
    assert.deepEqual(specs, [
      { id: 'main', size: 480, index: 0, desktopFixedEnabled: false, desktopHorizontalOnly: false },
      { id: 'pack-pet', size: 640, index: 1, desktopFixedEnabled: false, desktopHorizontalOnly: false },
    ]);
  });

  test('读取显示层级，缺失时回落 always-on-top', () => {
    assert.equal(displayPriorityFromConfig({ main: { petDisplayPriority: 'normal' } }), 'normal');
    assert.equal(displayPriorityFromConfig({ main: {} }), 'always-on-top');
  });
});
