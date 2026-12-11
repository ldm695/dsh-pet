import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  MAX_DESKTOP_PET_SIZE,
  MAX_DESKTOP_WINDOW_DIM,
  clampDesktopPetSize,
  clampWindowDimensions,
  desktopPetSpecsFromConfig,
} = require('../../runtime/electron-helper/main/desktop-config.js') as {
  MAX_DESKTOP_PET_SIZE: number;
  MAX_DESKTOP_WINDOW_DIM: number;
  clampDesktopPetSize(rawSize: unknown, petId?: string): number;
  clampWindowDimensions(width: unknown, height: unknown): { width: number; height: number };
  desktopPetSpecsFromConfig(merged: Record<string, unknown>): Array<{ id: string; size: number; index: number }>;
};

describe('桌面窗口尺寸安全上限保护', () => {
  test('异常超大宠物尺寸会被钳制到安全上限，避免透明分层窗口 OOM', () => {
    assert.equal(clampDesktopPetSize(480, 'main'), 480);
    assert.equal(clampDesktopPetSize(32220, 'pet-2'), MAX_DESKTOP_PET_SIZE);
    assert.equal(clampDesktopPetSize(62240, 'pet-3'), MAX_DESKTOP_PET_SIZE);
    assert.equal(clampDesktopPetSize(0, 'bad'), 462);
    assert.equal(clampDesktopPetSize(Number.NaN, 'nan'), 462);
  });

  test('窗口尺寸钳制函数限制极端宽/高并保留正常值', () => {
    assert.deepEqual(clampWindowDimensions(1440, 1159), { width: 1440, height: 1159 });
    assert.deepEqual(clampWindowDimensions(186720, 150247), {
      width: MAX_DESKTOP_WINDOW_DIM,
      height: MAX_DESKTOP_WINDOW_DIM,
    });
    assert.deepEqual(clampWindowDimensions(-5, 0), { width: 1, height: 1 });
  });

  test('desktopPetSpecsFromConfig 在汇总桌面宠物清单时应用尺寸安全上限', () => {
    const specs = desktopPetSpecsFromConfig({
      main: {
        pets: [
          { id: 'main', size: 480, display: 'desktop' },
          { id: 'pet-2', size: 32220, display: 'both' },
          { id: 'pet-3', size: 62240, display: 'none' },
        ],
      },
    });
    assert.deepEqual(specs, [
      { id: 'main', size: 480, index: 0, desktopFixedEnabled: false, desktopHorizontalOnly: false },
      {
        id: 'pet-2',
        size: MAX_DESKTOP_PET_SIZE,
        index: 1,
        desktopFixedEnabled: false,
        desktopHorizontalOnly: false,
      },
    ]);
  });
});
