/**
 * 托盘图标多尺寸 ICO 解析与 DPI 自适应选帧回归测试。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const {
  parseIcoPngFrames,
  pickIcoFrameForSize,
  createTrayImage,
  resolveTrayImageInput,
} = require('../../runtime/electron-helper/tray-icon.js');
const { resolveTrayIconPath } = require('../../runtime/electron-helper/main/tray-host-client.js');
const { createTrayIconState } = require('../../runtime/electron-helper/tray-icon-state.js');

function pngSize(buf) {
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function createFakeNativeImage() {
  const wrap = (size, extra = {}) => {
    let template = false;
    const reps = [];
    const img = {
      isEmpty: () => (size.width <= 0 || size.height <= 0) && reps.length === 0,
      getSize: () => ({ ...size }),
      resize: ({ width, height, quality }) => wrap({ width, height }, { resizedFrom: size, quality }),
      toPNG: () => extra.buffer || Buffer.alloc(Math.max(1, size.width)),
      setTemplateImage: (next) => {
        template = Boolean(next);
      },
      addRepresentation: (rep) => reps.push(rep),
      _meta: () => ({ ...extra, size, template, reps }),
    };
    return img;
  };
  return {
    createEmpty: () => wrap({ width: 0, height: 0 }),
    createFromBuffer: (buf) => wrap(pngSize(buf), { from: 'buffer', buffer: buf }),
    createFromPath: (filePath) => wrap({ width: 256, height: 256 }, { from: 'path', filePath }),
  };
}

test('public icon.ico provides multi-size PNG frames', () => {
  const pubFrames = parseIcoPngFrames(readFileSync(new URL('../../build/editions/public/icon.ico', import.meta.url)));

  assert.deepEqual(
    pubFrames.map((f) => f.width),
    [16, 20, 24, 32, 40, 48, 64, 128, 256],
  );
  assert.equal(pickIcoFrameForSize(pubFrames, 24).width, 24);
});

test('createTrayImage selects native DPI size on Windows and 1x/2x template on macOS', () => {
  const nativeImage = createFakeNativeImage();
  const publicIco = fileURLToPath(new URL('../../build/editions/public/icon.ico', import.meta.url));
  const publicPng = fileURLToPath(new URL('../../build/editions/public/icon.png', import.meta.url));

  // Windows 150% DPI with public multi-size ICO -> exact 24x24 frame without resampling
  const pub24 = createTrayImage({
    filePath: publicIco,
    nativeImage,
    platform: 'win32',
    scaleFactor: 1.5,
  });
  assert.deepEqual(pub24.getSize(), { width: 24, height: 24 });
  assert.equal(pub24._meta().from, 'buffer');
  assert.equal(pub24._meta().resizedFrom, undefined);

  // Windows fallback PNG at 150% DPI -> resized to 24x24 instead of 16x16
  const png24 = createTrayImage({
    filePath: publicPng,
    nativeImage,
    platform: 'win32',
    scaleFactor: 1.5,
  });
  assert.deepEqual(png24.getSize(), { width: 24, height: 24 });
  assert.deepEqual(png24._meta().resizedFrom, { width: 256, height: 256 });

  // macOS -> 1x/2x template image based on 16pt
  const macImg = createTrayImage({
    filePath: publicIco,
    nativeImage,
    platform: 'darwin',
    scaleFactor: 2,
  });
  assert.equal(macImg._meta().template, true);
  assert.deepEqual(
    macImg._meta().reps.map((r) => ({ scaleFactor: r.scaleFactor, width: r.width, height: r.height })),
    [
      { scaleFactor: 1, width: 16, height: 16 },
      { scaleFactor: 2, width: 32, height: 32 },
    ],
  );
});

test('Windows Tray receives multi-size ICO paths directly', () => {
  const publicIco = fileURLToPath(new URL('../../build/editions/public/tray.ico', import.meta.url));
  const nativeImage = createFakeNativeImage();
  assert.equal(
    resolveTrayImageInput({ filePath: publicIco, nativeImage, platform: 'win32', scaleFactor: 1.5 }),
    publicIco,
  );

  const pngPath = fileURLToPath(new URL('../../build/editions/public/icon.png', import.meta.url));
  const pngImage = resolveTrayImageInput({ filePath: pngPath, nativeImage, platform: 'win32', scaleFactor: 1.5 });
  assert.deepEqual(pngImage.getSize(), { width: 24, height: 24 });
});

test('resolveTrayIconPath prefers a tray-specific ICO on win32 and falls back to the app ICO', () => {
  const existing = new Set(['d:/app/build/editions/public/icon.ico', 'd:/app/build/editions/public/tray.ico']);
  const winResolved = resolveTrayIconPath({
    helperDir: 'd:/app/runtime/electron-helper',
    env: { DSH_PET_APP_ICON: 'd:/app/build/editions/public/icon.png' },
    iconPath: 'd:/app/build/editions/public/icon.png',
    platform: 'win32',
    existsSync: (p) => existing.has(p.replace(/\\/g, '/')),
  });
  assert.equal(winResolved.replace(/\\/g, '/'), 'd:/app/build/editions/public/tray.ico');

  const macResolved = resolveTrayIconPath({
    helperDir: 'd:/app/runtime/electron-helper',
    env: { DSH_PET_APP_ICON: 'd:/app/build/editions/public/icon.png' },
    iconPath: 'd:/app/build/editions/public/icon.png',
    platform: 'darwin',
    existsSync: (p) => existing.has(p.replace(/\\/g, '/')),
  });
  assert.equal(macResolved.replace(/\\/g, '/'), 'd:/app/build/editions/public/icon.png');
});

test('托盘尚未就绪时收到的发行版图标会保留为首次创建图标', () => {
  const state = createTrayIconState('d:/web/icon.png');
  assert.equal(state.setPath('d:/standalone/icon.png'), true);
  assert.equal(state.getPath(), 'd:/standalone/icon.png');
  assert.equal(state.setPath('d:/standalone/icon.png'), false);
});
