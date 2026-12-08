/**
 * 桌面窗口显示器裁剪遮罩：渲染透明 cutout、处理渐变并回执主进程的过渡完成状态。
 *
 * 只依赖页面 DOM 与 preload 的 petBridge，不读取宠物精灵或配置状态。
 * @module dsh-pet/runtime/electron-helper/display-clip-mask
 */
'use strict';

let activeTransition = null;
let lastMaskDims = '';
let lastMaskRegionsKey = '';

function setMaskActive(active) {
  const root = document.getElementById('root');
  if (root) root.classList.toggle('dsh-pet-display-masked', active);
}

function finishTransition(id) {
  if (!activeTransition || activeTransition.id !== id) return;
  const finished = activeTransition;
  clearTimeout(finished.timer);
  activeTransition = null;
  if (finished.hideAfter) {
    setMaskActive(false);
    const cutouts = document.getElementById('dsh-pet-display-cutouts');
    if (cutouts) {
      while (cutouts.children.length > 0) cutouts.lastElementChild.remove();
      cutouts.style.transitionDuration = '0ms';
      cutouts.style.opacity = '0';
    }
    lastMaskRegionsKey = '';
  }
  window.petBridge?.completeDisplayClipTransition?.(id);
}

window.petBridge?.onDisplayClipMask?.((payload) => {
  if (!payload || !Array.isArray(payload.regions)) return;
  const base = document.getElementById('dsh-pet-display-mask-base');
  const cutouts = document.getElementById('dsh-pet-display-cutouts');
  const mask = document.getElementById('dsh-pet-display-mask');
  if (!base || !cutouts || !mask) return;

  const hasRegions = payload.regions.length > 0;
  const duration = payload.durationMs === null ? null : Math.max(0, Number(payload.durationMs) || 0);
  const opacity = payload.opacity === 1 ? '1' : '0';
  const isFadeOut = opacity === '0' && duration !== null && duration > 0;
  const shouldMask = hasRegions && (opacity === '1' || isFadeOut || duration === null);

  if (duration !== null && activeTransition && payload.transitionId !== activeTransition.id) {
    finishTransition(activeTransition.id);
  }

  if (!shouldMask) {
    setMaskActive(false);
    while (cutouts.children.length > 0) cutouts.lastElementChild.remove();
    if (duration !== null) {
      cutouts.style.transitionDuration = '0ms';
      cutouts.style.opacity = '0';
    }
    lastMaskRegionsKey = '';
    if (Number.isSafeInteger(payload.transitionId)) {
      window.petBridge?.completeDisplayClipTransition?.(payload.transitionId);
    }
    return;
  }

  setMaskActive(true);
  const width = Math.max(1, Math.ceil(window.innerWidth));
  const height = Math.max(1, Math.ceil(window.innerHeight));
  const dimsKey = `${width}x${height}`;
  if (lastMaskDims !== dimsKey) {
    lastMaskDims = dimsKey;
    base.setAttribute('width', String(width));
    base.setAttribute('height', String(height));
    mask.setAttribute('width', String(width));
    mask.setAttribute('height', String(height));
  }

  const regionsKey = JSON.stringify(payload.regions);
  if (lastMaskRegionsKey !== regionsKey) {
    lastMaskRegionsKey = regionsKey;
    while (cutouts.children.length > payload.regions.length) cutouts.lastElementChild.remove();
    for (let index = 0; index < payload.regions.length; index += 1) {
      const region = payload.regions[index];
      let rect = cutouts.children[index];
      if (!rect) {
        rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('fill', 'black');
        cutouts.appendChild(rect);
      }
      rect.setAttribute('x', String(Number(region.x) || 0));
      rect.setAttribute('y', String(Number(region.y) || 0));
      rect.setAttribute('width', String(Math.max(0, Number(region.width) || 0)));
      rect.setAttribute('height', String(Math.max(0, Number(region.height) || 0)));
    }
  }

  if (duration === null) return;
  cutouts.style.transitionDuration = `${duration}ms`;
  if (duration === 0) {
    cutouts.style.opacity = opacity;
    return;
  }
  cutouts.style.opacity = getComputedStyle(cutouts).opacity;
  requestAnimationFrame(() => {
    cutouts.style.opacity = opacity;
  });
  if (Number.isSafeInteger(payload.transitionId)) {
    const transition = { id: payload.transitionId, timer: null, hideAfter: opacity === '0' };
    activeTransition = transition;
    transition.timer = setTimeout(() => finishTransition(transition.id), duration + 80);
  }
});

document.getElementById('dsh-pet-display-cutouts')?.addEventListener('transitionend', (event) => {
  if (event.propertyName === 'opacity' && activeTransition) {
    finishTransition(activeTransition.id);
  }
});
