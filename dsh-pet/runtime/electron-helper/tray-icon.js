'use strict';

const fs = require('node:fs');
const path = require('node:path');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const TRAY_BASE_PX = 16;

/**
 * 解析标准 `.ico` 容器内嵌入的 PNG 帧，并按边长升序排列。
 */
function parseIcoPngFrames(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 6) return [];
  if (buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return [];
  const count = buf.readUInt16LE(4);
  if (count <= 0 || buf.length < 6 + count * 16) return [];
  const frames = [];
  for (let i = 0; i < count; i += 1) {
    const entryOffset = 6 + i * 16;
    const width = buf[entryOffset] || 256;
    const height = buf[entryOffset + 1] || 256;
    const byteLength = buf.readUInt32LE(entryOffset + 8);
    const dataOffset = buf.readUInt32LE(entryOffset + 12);
    if (byteLength < PNG_SIGNATURE.length || dataOffset < 6 || dataOffset + byteLength > buf.length) continue;
    const slice = buf.subarray(dataOffset, dataOffset + byteLength);
    if (!slice.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) continue;
    frames.push({ width, height, buffer: Buffer.from(slice) });
  }
  return frames.sort((a, b) => a.width - b.width || a.height - b.height);
}

/**
 * 为目标物理像素选出最合适的帧：优先精确匹配，其次取最小的不低于目标尺寸的高分帧，最后兜底最大帧。
 */
function pickIcoFrameForSize(frames, targetPx) {
  if (!Array.isArray(frames) || frames.length === 0) return null;
  for (const frame of frames) {
    if (frame.width >= targetPx && frame.height >= targetPx) return frame;
  }
  return frames[frames.length - 1];
}

function resizeIfNeeded(image, targetPx) {
  if (!image || image.isEmpty()) return image;
  const size = image.getSize();
  if (size.width === targetPx && size.height === targetPx) return image;
  return image.resize({ width: targetPx, height: targetPx, quality: 'best' });
}

function buildDarwinTemplateImage({ filePath, frames, nativeImage }) {
  const result = nativeImage.createEmpty();
  const baseImage = frames.length ? null : nativeImage.createFromPath(filePath);
  const frame1x = pickIcoFrameForSize(frames, TRAY_BASE_PX);
  const img1x = frame1x ? nativeImage.createFromBuffer(frame1x.buffer) : baseImage;
  const scaled1x = resizeIfNeeded(img1x, TRAY_BASE_PX);
  if (scaled1x && !scaled1x.isEmpty()) {
    result.addRepresentation({ scaleFactor: 1, width: TRAY_BASE_PX, height: TRAY_BASE_PX, buffer: scaled1x.toPNG() });
  }
  const frame2x = pickIcoFrameForSize(frames, TRAY_BASE_PX * 2);
  const src2x = frame2x ? nativeImage.createFromBuffer(frame2x.buffer) : baseImage;
  if (src2x && !src2x.isEmpty() && src2x.getSize().width >= TRAY_BASE_PX * 2) {
    const scaled2x = resizeIfNeeded(src2x, TRAY_BASE_PX * 2);
    if (scaled2x && !scaled2x.isEmpty()) {
      result.addRepresentation({
        scaleFactor: 2,
        width: TRAY_BASE_PX * 2,
        height: TRAY_BASE_PX * 2,
        buffer: scaled2x.toPNG(),
      });
    }
  }
  const finalImage = result.isEmpty() && baseImage ? resizeIfNeeded(baseImage, TRAY_BASE_PX) : result;
  if (finalImage && !finalImage.isEmpty()) finalImage.setTemplateImage(true);
  return finalImage || nativeImage.createEmpty();
}

/**
 * 为托盘构建匹配当前平台与屏幕 DPI 缩放的 NativeImage：
 * - Windows / Linux：避免硬缩成 16x16，优先从多尺寸 `.ico` 取不小于 `16 * scaleFactor` 的帧（精确命中时零重采样）；
 * - macOS：保持 16pt 逻辑尺寸并注入 `@1x` / `@2x` 模板图。
 */
function createTrayImage({
  filePath,
  nativeImage,
  platform = process.platform,
  scaleFactor = 1,
  readFileSync = fs.readFileSync,
}) {
  if (!filePath) return nativeImage.createEmpty();
  let frames = [];
  if (path.extname(filePath).toLowerCase() === '.ico') {
    try {
      frames = parseIcoPngFrames(readFileSync(filePath));
    } catch {
      frames = [];
    }
  }
  if (platform === 'darwin') {
    return buildDarwinTemplateImage({ filePath, frames, nativeImage });
  }
  const safeScale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  const targetPx = Math.max(TRAY_BASE_PX, Math.round(TRAY_BASE_PX * safeScale));
  const chosen = pickIcoFrameForSize(frames, targetPx);
  const source = chosen ? nativeImage.createFromBuffer(chosen.buffer) : nativeImage.createFromPath(filePath);
  return resizeIfNeeded(source, targetPx);
}

/** Windows Tray 直接使用多尺寸 ICO 路径，避免 PNG 转 NativeImage 时产生托盘边缘伪影。 */
function resolveTrayImageInput(options) {
  const { filePath, platform = process.platform } = options;
  if (platform === 'win32' && filePath && path.extname(filePath).toLowerCase() === '.ico') return filePath;
  return createTrayImage(options);
}

module.exports = {
  TRAY_BASE_PX,
  parseIcoPngFrames,
  pickIcoFrameForSize,
  createTrayImage,
  resolveTrayImageInput,
};
