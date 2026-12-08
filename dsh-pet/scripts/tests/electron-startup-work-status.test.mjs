/**
 * 启动错峰结束时，已恢复的工作状态动画即使名称匹配，也要重新同步工作槽的播放策略。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const sharedCoreScript = readFileSync(new URL('../../runtime/electron-helper/shared-core.js', import.meta.url), 'utf8');
const workStatusScript = readFileSync(new URL('../../runtime/electron-helper/work-status.js', import.meta.url), 'utf8');
const playbackScript = readFileSync(
  new URL('../../runtime/electron-helper/sprite/playback.js', import.meta.url),
  'utf8',
);
const startupScript = readFileSync(new URL('../../runtime/electron-helper/sprite/startup.js', import.meta.url), 'utf8');

function initSprite({ state, animation, hidden = false }) {
  function PetSprite() {}
  const context = {
    PetSprite,
    window: {
      setTimeout() {
        return 1;
      },
      clearTimeout() {},
      petBridge: null,
    },
    sprites: [],
    config: {},
    console,
    Date,
    Math,
    Object,
    Array,
    Number,
    String,
    Boolean,
  };
  runInNewContext(sharedCoreScript, context);
  context.S = context.PetShared || context.window.PetShared;
  runInNewContext(workStatusScript, context);
  runInNewContext(playbackScript, context);
  runInNewContext(startupScript, context);

  const sprite = Object.create(PetSprite.prototype);
  const videoA = { loop: true, onended: null, ended: false };
  Object.assign(sprite, {
    disposed: false,
    headlessHidden: hidden,
    workState: state,
    anim: animation,
    pet: { id: 'main', runtimeMemory: null },
    animations: { idle: ['idle'], events: { workStatus: [['thinking', 'thinking-alt'], 'success'] } },
    el: { style: { visibility: 'hidden' } },
    front: 0,
    videoA,
    videoB: { loop: false, onended: null, ended: false },
    frozen: false,
    sleeping: false,
    workAnimDeferTimer: null,
    setPageHidden() {},
    playIdle() {
      this.anim = 'idle';
    },
    switchTo(name) {
      this.anim = name;
    },
  });
  context.window.__dshPetInitMountedSprites(
    [sprite],
    false,
    () => 0,
    () => true,
  );
  return { sprite, videoA };
}

test('启动时工作动画名称已匹配，仍同步到工作档的单次轮换策略', () => {
  const { sprite, videoA } = initSprite({ state: 'thinking', animation: 'thinking' });

  assert.equal(sprite.anim, 'thinking');
  assert.equal(videoA.loop, false);
  assert.equal(typeof videoA.onended, 'function');
});

test('启动时动画名称未匹配，重新进入当前工作状态动画', () => {
  const { sprite } = initSprite({ state: 'thinking', animation: 'idle' });

  assert.equal(['thinking', 'thinking-alt'].includes(sprite.anim), true);
});

test('无工作状态仍从待机动画启动', () => {
  const { sprite } = initSprite({ state: null, animation: 'idle' });

  assert.equal(sprite.anim, 'idle');
});
