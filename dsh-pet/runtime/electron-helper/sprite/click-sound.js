/**
 * 桌面宠物点击音效：复用浏览器端素材与参数，并以单例播放器节流。
 *
 * 依赖 constants.js 的 BASE、config 全局，须在 constants.js 后加载；以经典 script 提供全局词法函数，
 * 供 sprite/input.js 调用。
 * @module dsh-pet/runtime/electron-helper/sprite-click-sound
 */
'use strict';

const CLICK_SOUND_URL = BASE + '/sound/click-duck.wav';
const CLICK_SOUND_VOLUME = 0.5;
const CLICK_SOUND_THROTTLE_MS = 100;
let clickAudio = null;
let lastClickSoundAt = 0;

/** 按配置播放节流后的点击音效；素材或音频 API 不可用时静默忽略。 */
const playClickSound = () => {
  if (!config || config.clickSoundEnabled !== true) return;
  const now = Date.now();
  if (now - lastClickSoundAt < CLICK_SOUND_THROTTLE_MS) return;
  lastClickSoundAt = now;
  try {
    clickAudio = clickAudio || new Audio(CLICK_SOUND_URL);
    clickAudio.volume = CLICK_SOUND_VOLUME;
    clickAudio.currentTime = 0;
    const playback = clickAudio.play();
    if (playback && typeof playback.catch === 'function') playback.catch(() => {});
  } catch {
    /* 音频不可用：静默忽略 */
  }
};
