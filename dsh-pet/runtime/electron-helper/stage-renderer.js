/**
 * 每屏单窗舞台模式（per-display）的渲染端运行时：
 * 把 Fork 专属的多宠同窗区域裁剪、跨缝幽灵池、跨屏归属接管、全局输入监听、
 * 托盘增量同步与舞台启动流隔离在此，使上游 renderer.js 保持接近原版的单窗结构。
 *
 * 须在 index.html 中排在 events.js 之后、renderer.js 之前加载。
 * @module dsh-pet/runtime/electron-helper/stage-renderer
 */
'use strict';

(() => {
  /** 根据世界坐标中心点（VIEW 相对 CSS 坐标）判定所属显示器下标（精确命中优先，空洞取最近屏）。 */
  function resolveDisplayIndexAt(cx, cy) {
    if (PANELS.length <= 1) return 0;
    const exact = S.indexAtPoint(PANELS, cx, cy);
    if (exact >= 0) return exact;
    const nearest = S.nearestIndex(PANELS, cx, cy);
    return nearest >= 0 ? nearest : 0;
  }
  window.__dshPetResolveDisplayIndexAt = resolveDisplayIndexAt;

  const STAGE_CONTROL_SELECTOR = '.dsh-pet-menu-column, .dsh-pet-chat, .dsh-pet-todo, .pet-bubble.is-clickable';
  const hasStageControlDom = () =>
    sprites.some((s) => s.menuOpen || s.chatOpen || s.todoOpen || s.bubble?.classList.contains('is-clickable'));

  function fetchPetMemories(candidates) {
    return Promise.all(
      candidates.map(async (candidate) => {
        try {
          const memoryRes = await fetch(
            BASE + '/runtime-memory?pet=' + encodeURIComponent(candidate.id) + '&surface=desktop',
            { cache: 'no-store' },
          );
          if (memoryRes.ok) {
            const memory = await memoryRes.json();
            if (memory && memory.ok === true) return memory;
          }
        } catch {
          /* 记忆不可用时回退默认角落 */
        }
        return null;
      }),
    );
  }

  function resolveOwnerDisplayIndex(candidate, orphanIds = null) {
    if (orphanIds?.has(candidate.id)) return CONFIG.stageDisplayIndex;
    const pose = candidate.runtimeMemory?.pose;
    return pose && Number.isFinite(pose.x) && Number.isFinite(pose.y)
      ? resolveDisplayIndexAt(pose.x * VIEW.w, pose.y * VIEW.h)
      : CONFIG.primaryIndex;
  }

  function initMountedSprites(mounted, pageHidden, staggerStartup = false, appearanceDelays = null) {
    const generatedDelays =
      staggerStartup && !appearanceDelays
        ? S.createPetAppearanceStagger(mounted.map((sprite) => sprite.pet.id))
        : {};
    window.__dshPetInitMountedSprites(
      mounted,
      pageHidden,
      (sprite) => {
        if (!staggerStartup || pageHidden) return 0;
        const id = sprite.pet.id;
        const configured = CONFIG.stageStartDelays[id];
        const delay = appearanceDelays?.[id] ?? configured ?? generatedDelays[id] ?? 0;
        return Math.max(0, Math.min(S.PET_VISIBILITY_STAGGER_MAX_MS, Number(delay) || 0));
      },
      (sprite) => sprites.includes(sprite),
    );
  }

  let stageLoadConfig = null;
  let stageSyncQueue = Promise.resolve();
  let stageInteractiveState = null;
  let stageRegionRaf = null;
  let stageRegionTimer = null;
  let stageLastFlushAt = 0;
  let stageLastRegionKey = '';
  const STAGE_REGION_MIN_INTERVAL_MS = 80;
  const stageDragGhosts = new Map();

  function stageSetInteractive(flag) {
    const next = !!flag;
    if (next === stageInteractiveState) return;
    stageInteractiveState = next;
    window.__dshPetDebug.interactive = next;
    window.petBridge?.stageSetInteractive?.(next);
  }

  function stageClaimOwnedPets(petIdsOverride = null) {
    if (!CONFIG.stageMode) return;
    const ids = Array.isArray(petIdsOverride) ? petIdsOverride : sprites.map((s) => s.pet.id);
    window.petBridge?.stageClaimPets?.(ids);
    window.__dshPetDebug.spriteCount = sprites.length;
  }

  function stageFlushRegions() {
    stageRegionRaf = null;
    if (stageRegionTimer !== null) {
      clearTimeout(stageRegionTimer);
      stageRegionTimer = null;
    }
    stageLastFlushAt = performance.now();
    if (!CONFIG.stageMode || !window.petBridge?.stageUpdateRegions) return;
    // 先完整汇总全部宠物的交互状态，避免排在打开浮层宠物之前的精灵漏进 shapeRects。
    let dragging = activeGhostDrag !== null;
    let modalOpen = false;
    for (const s of sprites) {
      if (s.dragState.active) dragging = true;
      if (s.menuOpen || s.menuOpening || s.chatOpen || s.todoOpen) modalOpen = true;
    }
    const needShape = modalOpen && !dragging;
    const hitRects = [];
    const shapeRects = [];
    for (const s of sprites) {
      const lx = s.pos.x - STAGE.originX;
      const ly = s.pos.y - STAGE.originY;
      hitRects.push({
        x: Math.round(toScreen(lx + s.hitRect.x)),
        y: Math.round(toScreen(ly + s.hitRect.y)),
        width: Math.round(toScreen(s.hitRect.w)),
        height: Math.round(toScreen(s.hitRect.h)),
      });
      if (needShape) {
        shapeRects.push({
          x: Math.round(toScreen(lx - 8)),
          y: Math.round(toScreen(ly - 8)),
          width: Math.round(toScreen(s.size + 16)),
          height: Math.round(toScreen(s.winH + 16)),
        });
      }
    }
    for (const [petId, ghost] of stageDragGhosts.entries()) {
      if (!ghost.hitRect || !Number.isFinite(ghost.x) || !Number.isFinite(ghost.y)) continue;
      if (ghost.dragging && activeGhostDrag?.petId !== petId) continue;
      const lx = ghost.x - STAGE.originX;
      const ly = ghost.y - STAGE.originY;
      hitRects.push({
        x: Math.round(toScreen(lx + ghost.hitRect.x)),
        y: Math.round(toScreen(ly + ghost.hitRect.y)),
        width: Math.round(toScreen(ghost.hitRect.w)),
        height: Math.round(toScreen(ghost.hitRect.h)),
      });
    }
    const controlRects = [];
    // 浮层（右键菜单 / 对话窗 / 气泡）阴影外扩可达 ~48px；
    // 仅放大视觉裁切区 shapeRects（不放大命中区 controlRects），保证阴影完整淡出且阴影外仍可穿透。
    const shadowPad = Math.max(48, Math.round(toScreen(48)));
    const shadowPadBottom = Math.max(56, Math.round(toScreen(56)));
    const pushShadowRect = (rect) => {
      shapeRects.push({
        x: rect.x - shadowPad,
        y: rect.y - shadowPad,
        width: rect.width + shadowPad * 2,
        height: rect.height + shadowPad + shadowPadBottom,
      });
    };
    const toScreenRect = (r) => ({
      x: Math.round(toScreen(r.x)),
      y: Math.round(toScreen(r.y)),
      width: Math.round(toScreen(r.width)),
      height: Math.round(toScreen(r.height)),
    });
    if (hasStageControlDom()) {
      for (const el of document.querySelectorAll(STAGE_CONTROL_SELECTOR)) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const rect = toScreenRect(r);
          controlRects.push(rect);
          if (needShape) pushShadowRect(rect);
        }
      }
    }
    if (needShape) {
      for (const s of sprites) {
        if (!s.bubble || !s.bubble.classList.contains('is-on')) continue;
        const r = s.bubble.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) pushShadowRect(toScreenRect(r));
      }
      for (const ghost of stageDragGhosts.values()) {
        const r = ghost.el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          shapeRects.push({
            x: Math.round(toScreen(r.x - 8)),
            y: Math.round(toScreen(r.y - 8)),
            width: Math.round(toScreen(r.width + 16)),
            height: Math.round(toScreen(r.height + 16)),
          });
        }
      }
      for (const el of document.querySelectorAll('.pet-tooltip.is-on, #pet-error.visible, [class*="dsh-pet-score"]')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) pushShadowRect(toScreenRect(r));
      }
    }
    const payload = { dragging, modalOpen, hitRects, controlRects, shapeRects };
    const key = JSON.stringify(payload);
    if (key === stageLastRegionKey) return;
    stageLastRegionKey = key;
    window.petBridge.stageUpdateRegions(payload);
  }

  function stageScheduleRegions(urgent = false) {
    if (!CONFIG.stageMode) return;
    const activeInteraction =
      urgent === true ||
      activeGhostDrag !== null ||
      sprites.some((s) => s.dragState.active || s.menuOpen || s.menuOpening || s.chatOpen || s.todoOpen);
    if (activeInteraction) {
      if (stageRegionTimer !== null) {
        clearTimeout(stageRegionTimer);
        stageRegionTimer = null;
      }
      if (stageRegionRaf !== null) return;
      stageRegionRaf = requestAnimationFrame(stageFlushRegions);
      return;
    }
    if (stageRegionRaf !== null || stageRegionTimer !== null) return;
    const elapsed = performance.now() - stageLastFlushAt;
    if (elapsed >= STAGE_REGION_MIN_INTERVAL_MS) {
      stageRegionRaf = requestAnimationFrame(stageFlushRegions);
    } else {
      stageRegionTimer = setTimeout(
        () => {
          stageRegionTimer = null;
          if (stageRegionRaf === null) stageRegionRaf = requestAnimationFrame(stageFlushRegions);
        },
        Math.max(16, STAGE_REGION_MIN_INTERVAL_MS - elapsed),
      );
    }
  }
  window.__dshPetStageScheduleRegions = stageScheduleRegions;
  window.__dshPetStageAfterTransfer = () => {
    stageClaimOwnedPets();
    window.__dshPetWorkStatus.syncEligibility();
    stageScheduleRegions(true);
  };

  let activeGhostDrag = null;

  function finishActiveGhostDrag(e = null) {
    if (!activeGhostDrag) return;
    const current = activeGhostDrag;
    activeGhostDrag = null;
    current.hitEl?.classList?.remove('dragging');
    try {
      if (current.hitEl && current.pointerId != null) current.hitEl.releasePointerCapture(current.pointerId);
    } catch {
      /* ignore release failure */
    }
    window.petBridge?.stageSendGhostInput?.({
      petId: current.petId,
      type: 'pointerup',
      button: e && Number.isFinite(e.button) ? e.button : 0,
      screenX: e && Number.isFinite(e.screenX) ? e.screenX : undefined,
      screenY: e && Number.isFinite(e.screenY) ? e.screenY : undefined,
    });
    stageScheduleRegions(true);
  }

  function ensureGhostHitElement(petId, ghost) {
    if (!ghost || !ghost.stage) return;
    let hit = ghost.hit;
    if (!hit || !hit.isConnected) {
      hit = document.createElement('div');
      hit.className = 'pet-hit';
      hit.style.left = (S.HIT_BOX.x0 / 640) * 100 + '%';
      hit.style.top = (S.HIT_BOX.y0 / 360) * 100 + '%';
      hit.style.width = ((S.HIT_BOX.x1 - S.HIT_BOX.x0) / 640) * 100 + '%';
      hit.style.height = ((S.HIT_BOX.y1 - S.HIT_BOX.y0) / 360) * 100 + '%';
      hit.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (ghost.dragging && activeGhostDrag?.petId !== petId) return;
        e.preventDefault();
        hit.classList.add('dragging');
        try {
          hit.setPointerCapture(e.pointerId);
        } catch {
          /* ignore capture failure */
        }
        activeGhostDrag = { petId, pointerId: e.pointerId, hitEl: hit };
        stageSetInteractive(true);
        stageScheduleRegions(true);
        window.petBridge?.stageSendGhostInput?.({
          petId,
          type: 'pointerdown',
          button: e.button,
          screenX: e.screenX,
          screenY: e.screenY,
          worldX: STAGE.originX + e.clientX,
          worldY: STAGE.originY + e.clientY,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          shiftKey: e.shiftKey,
        });
      });
      hit.addEventListener('click', (e) => {
        if (ghost.dragging) return;
        window.petBridge?.stageSendGhostInput?.({
          petId,
          type: 'click',
          button: e.button,
          screenX: e.screenX,
          screenY: e.screenY,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          shiftKey: e.shiftKey,
        });
      });
      hit.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        window.petBridge?.stageSendGhostInput?.({
          petId,
          type: 'contextmenu',
          screenX: e.screenX,
          screenY: e.screenY,
        });
      });
      ghost.stage.appendChild(hit);
      ghost.hit = hit;
    }
    const interactive = !ghost.dragging || activeGhostDrag?.petId === petId;
    hit.style.pointerEvents = interactive ? 'auto' : 'none';
  }

  function handleStageGhostInput(payload) {
    if (!CONFIG.stageMode || !payload || typeof payload.petId !== 'string') return;
    const sprite = sprites.find((s) => s.pet.id === payload.petId);
    if (!sprite || sprite.disposed) return;
    const synthetic = {
      button: Number.isFinite(payload.button) ? payload.button : 0,
      buttons: Number.isFinite(payload.buttons) ? payload.buttons : 1,
      screenX: Number(payload.screenX),
      screenY: Number(payload.screenY),
      clientX: Number.isFinite(payload.worldX) ? payload.worldX - STAGE.originX : undefined,
      clientY: Number.isFinite(payload.worldY) ? payload.worldY - STAGE.originY : undefined,
      ctrlKey: payload.ctrlKey === true,
      metaKey: payload.metaKey === true,
      altKey: payload.altKey === true,
      shiftKey: payload.shiftKey === true,
      preventDefault() {},
      stopPropagation() {},
    };
    if (payload.type === 'pointerdown') sprite.onPointerDown(synthetic);
    else if (payload.type === 'pointermove') sprite.onPointerMove(synthetic);
    else if (payload.type === 'pointerup') sprite.onPointerUp(synthetic);
    else if (payload.type === 'click') sprite.onClick(synthetic);
    else if (payload.type === 'contextmenu') void sprite.openMenu();
  }

  function releaseGhostVideo(video) {
    if (!video) return;
    video.onended = null;
    video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
  }

  function clearStageDragGhost(petId) {
    const ghost = stageDragGhosts.get(petId);
    if (!ghost) return;
    stageDragGhosts.delete(petId);
    ghost.pendingToken = (ghost.pendingToken || 0) + 1;
    releaseGhostVideo(ghost.backVideo);
    ghost.backVideo = null;
    releaseGhostVideo(ghost.video);
    ghost.el.remove();
    stageScheduleRegions();
  }
  window.__dshPetClearStageDragGhost = clearStageDragGhost;

  function fadeStageDragGhost(petId) {
    const ghost = stageDragGhosts.get(petId);
    if (!ghost) return false;
    ghost.el.style.transition = 'opacity 180ms ease';
    void ghost.el.offsetWidth;
    ghost.el.style.opacity = '0';
    return true;
  }
  window.__dshPetFadeStageDragGhost = fadeStageDragGhost;

  function clearAllStageDragGhosts() {
    for (const petId of [...stageDragGhosts.keys()]) clearStageDragGhost(petId);
  }
  window.__dshPetClearAllStageDragGhosts = clearAllStageDragGhosts;

  function syncLocalAdoptGhost(petId, x, y, facing) {
    const ghost = stageDragGhosts.get(petId);
    if (!ghost) return;
    const lx = Math.round(Number(x) - STAGE.originX);
    const ly = Math.round(Number(y) - STAGE.originY);
    ghost.el.style.transform = `translate3d(${lx}px,${ly}px,0)`;
    const flip = facing === 'right' ? 'scaleX(-1)' : '';
    ghost.video.style.transform = flip;
    if (ghost.backVideo) ghost.backVideo.style.transform = flip;
  }
  window.__dshPetSyncLocalAdoptGhost = syncLocalAdoptGhost;

  function adoptSourceStageGhost(petId, info) {
    if (!CONFIG.stageMode || typeof petId !== 'string' || !info || !info.video) return false;
    clearStageDragGhost(petId);
    const lx = Math.round(Number(info.x) - STAGE.originX);
    const ly = Math.round(Number(info.y) - STAGE.originY);
    const video = info.video;
    video.onended = null;
    video.onerror = null;
    video.className = 'pet-video is-front';
    video.style.transition = '';
    video.style.opacity = '';
    video.style.transform = info.facing === 'right' ? 'scaleX(-1)' : '';
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    let el = info.el || null;
    let stage = null;
    if (el && el.isConnected) {
      // 原地复用已有 `.pet-sprite` 容器与已解码 `<video>`，完全避免 `<video>` 离树重挂导致的合成层闪烁。
      info.hit?.remove?.();
      info.bubble?.remove?.();
      if (info.backVideo && info.backVideo !== video) info.backVideo.remove();
      stage = el.querySelector('.pet-stage') || video.parentElement;
      el.style.transform = `translate3d(${lx}px,${ly}px,0)`;
      el.style.zIndex = String(++stageTopZ);
    } else {
      el = document.createElement('div');
      el.className = 'pet-sprite';
      el.style.left = '0px';
      el.style.top = '0px';
      el.style.zIndex = String(++stageTopZ);
      el.style.setProperty('--pet-size', info.size + 'px');
      el.style.transform = `translate3d(${lx}px,${ly}px,0)`;
      stage = document.createElement('div');
      stage.className = 'pet-stage';
      stage.style.transform = 'translateY(' + (Number(info.bottomPad) || 0) + 'px)';
      stage.appendChild(video);
      el.appendChild(stage);
      rootEl.appendChild(el);
    }
    if (video.paused) video.play().catch(() => {});
    const ghost = {
      el,
      stage,
      video,
      backVideo: null,
      hit: null,
      x: Number(info.x),
      y: Number(info.y),
      hitRect: info.hitRect || null,
      dragging: info.dragging === true,
      src: info.src || video.getAttribute('src') || '',
      pendingSrc: '',
      pendingToken: 0,
      adoptedFromSource: true,
      targetDisplayIndex: Number(info.targetDisplayIndex),
    };
    ensureGhostHitElement(petId, ghost);
    stageDragGhosts.set(petId, ghost);
    stageScheduleRegions();
    return true;
  }
  window.__dshPetAdoptSourceStageGhost = adoptSourceStageGhost;

  function applyGhostSeek(video, seekTime) {
    if (!Number.isFinite(seekTime) || seekTime <= 0) return false;
    try {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        const target = seekTime % video.duration;
        if (target > 0.05 && target < video.duration - 0.1) {
          video.currentTime = target;
          return video.seeking === true;
        }
      }
    } catch {
      /* ignore seek failure */
    }
    return false;
  }

  function switchGhostSourceSeamless(petId, ghost, src, seekTime, flip) {
    if (ghost.pendingSrc === src && ghost.backVideo) return;
    const token = ++ghost.pendingToken;
    ghost.pendingSrc = src;
    if (ghost.backVideo) {
      releaseGhostVideo(ghost.backVideo);
      ghost.backVideo = null;
    }
    const nextVideo = document.createElement('video');
    nextVideo.className = 'pet-video';
    nextVideo.style.transition = 'none';
    nextVideo.style.opacity = '0.001';
    nextVideo.style.transform = flip;
    nextVideo.muted = true;
    nextVideo.loop = true;
    nextVideo.playsInline = true;
    nextVideo.autoplay = true;
    ghost.stage.appendChild(nextVideo);
    ghost.backVideo = nextVideo;

    let finished = false;
    const commitSwap = () => {
      if (finished || ghost.pendingToken !== token || stageDragGhosts.get(petId) !== ghost) return;
      finished = true;
      const oldVideo = ghost.video;
      nextVideo.style.transition = 'none';
      nextVideo.style.opacity = '';
      nextVideo.classList.add('is-front');
      void nextVideo.offsetWidth;
      ghost.video = nextVideo;
      ghost.backVideo = null;
      ghost.src = src;
      ghost.pendingSrc = '';
      requestAnimationFrame(() => {
        if (oldVideo && oldVideo !== ghost.video) releaseGhostVideo(oldVideo);
      });
    };
    const scheduleSwap = () => {
      if (finished || ghost.pendingToken !== token) return;
      if (typeof nextVideo.requestVideoFrameCallback === 'function') {
        nextVideo.requestVideoFrameCallback(commitSwap);
      } else {
        requestAnimationFrame(commitSwap);
      }
      window.setTimeout(commitSwap, 160);
    };
    const onLoaded = () => {
      nextVideo.removeEventListener('loadeddata', onLoaded);
      if (finished || ghost.pendingToken !== token) return;
      const seeking = applyGhostSeek(nextVideo, seekTime);
      nextVideo.play().catch(() => {});
      if (seeking) {
        nextVideo.addEventListener('seeked', scheduleSwap, { once: true });
        window.setTimeout(commitSwap, 320);
      } else {
        scheduleSwap();
      }
    };
    nextVideo.onerror = () => {
      if (ghost.pendingToken !== token) return;
      releaseGhostVideo(nextVideo);
      if (ghost.backVideo === nextVideo) ghost.backVideo = null;
      ghost.pendingSrc = '';
    };
    nextVideo.addEventListener('loadeddata', onLoaded);
    nextVideo.src = src;
    nextVideo.load();
    if (nextVideo.readyState >= 2) onLoaded();
  }

  function applyStageDragGhost(payload) {
    if (!CONFIG.stageMode || !payload || typeof payload.petId !== 'string') return;
    if (payload.clear === true || window.__dshPetWindowHidden === true) {
      clearStageDragGhost(payload.petId);
      return;
    }
    const existing = sprites.find((s) => s.pet.id === payload.petId);
    if (existing) {
      // 刚跨屏接管且正等待首帧解码替换时，保留旧幽灵兜底，忽略旧屏在途残包。
      if (!existing._adoptGhostPending) clearStageDragGhost(payload.petId);
      return;
    }
    let ghost = stageDragGhosts.get(payload.petId);
    const src = payload.anim ? payload.assetBase + encodeURIComponent(payload.anim) + (S.ANIMATION_EXT || '.webm') : '';
    if (!ghost) {
      const el = document.createElement('div');
      el.className = 'pet-sprite';
      el.style.left = '0px';
      el.style.top = '0px';
      el.style.zIndex = String(++stageTopZ);
      el.style.setProperty('--pet-size', payload.size + 'px');
      const stage = document.createElement('div');
      stage.className = 'pet-stage';
      stage.style.transform = 'translateY(' + (Number(payload.bottomPad) || 0) + 'px)';
      const video = document.createElement('video');
      video.className = 'pet-video is-front';
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.autoplay = true;
      stage.appendChild(video);
      el.appendChild(stage);
      rootEl.appendChild(el);
      ghost = {
        el,
        stage,
        video,
        backVideo: null,
        hit: null,
        x: NaN,
        y: NaN,
        hitRect: null,
        dragging: false,
        src: '',
        pendingSrc: '',
        pendingToken: 0,
      };
      stageDragGhosts.set(payload.petId, ghost);
    }
    const prevDragging = ghost.dragging === true;
    const prevX = ghost.x;
    const prevY = ghost.y;
    const nextX = Number(payload.x);
    const nextY = Number(payload.y);
    const lx = Math.round(nextX - STAGE.originX);
    const ly = Math.round(nextY - STAGE.originY);
    const flip = payload.facing === 'right' ? 'scaleX(-1)' : '';
    ghost.adoptedFromSource = false;
    ghost.x = nextX;
    ghost.y = nextY;
    if (payload.hitRect) ghost.hitRect = payload.hitRect;
    ghost.dragging = payload.dragging === true;
    ensureGhostHitElement(payload.petId, ghost);
    ghost.el.style.transform = `translate3d(${lx}px,${ly}px,0)`;
    ghost.video.style.transform = flip;
    if (ghost.backVideo) ghost.backVideo.style.transform = flip;
    if (
      prevDragging !== ghost.dragging ||
      Math.round(prevX) !== Math.round(nextX) ||
      Math.round(prevY) !== Math.round(nextY)
    ) {
      stageScheduleRegions();
    }
    if (src && ghost.src !== src) {
      const seekTime = Number(payload.animTime);
      if (ghost.src && ghost.video.readyState >= 2 && ghost.stage) {
        // 已有正在出画的幽灵视频时走双缓冲切源，杜绝回归起步/动画切换瞬间空白闪烁。
        switchGhostSourceSeamless(payload.petId, ghost, src, seekTime, flip);
      } else {
        ghost.pendingToken = (ghost.pendingToken || 0) + 1;
        ghost.pendingSrc = '';
        if (ghost.backVideo) {
          releaseGhostVideo(ghost.backVideo);
          ghost.backVideo = null;
        }
        ghost.src = src;
        ghost.video.src = src;
        if (Number.isFinite(seekTime) && seekTime > 0) {
          ghost.video.addEventListener('loadedmetadata', () => applyGhostSeek(ghost.video, seekTime), { once: true });
        }
        ghost.video.play().catch(() => {});
      }
    }
  }

  function adoptTransferredPet(payload) {
    if (!CONFIG.stageMode || !payload || typeof payload.petId !== 'string') return;
    if (sprites.some((s) => s.pet.id === payload.petId)) {
      clearStageDragGhost(payload.petId);
      return;
    }
    const pet = stageAllDesktopPets.get(payload.petId);
    if (!pet) {
      clearStageDragGhost(payload.petId);
      return;
    }
    const pageHidden = window.__dshPetIsPageHidden();
    const keepGhostForSwap = !pageHidden && stageDragGhosts.has(payload.petId);
    if (!keepGhostForSwap) clearStageDragGhost(payload.petId);
    const sprite = new PetSprite(pet, { skipInitialPosition: true });
    const initialAnim =
      payload.sleeping === true && payload.sleepSet?.loop
        ? payload.sleepSet.loop
        : payload.headlessRoute?.anim ||
          payload.activeMoveState?.anim ||
          payload.pendingMove?.anim ||
          payload.anim ||
          '';
    if (initialAnim) sprite.anim = initialAnim;
    if (keepGhostForSwap) {
      sprite._adoptGhostPending = true;
      sprite._adoptDropTransition = payload.dragRelease === true;
      sprite._adoptGhostTimer = window.setTimeout(() => sprite.clearAdoptGhost(), 650);
    }
    sprites.push(sprite);
    sprite.bringToFront();
    sprite._facing = payload.facing === 'right' ? 'right' : 'left';
    sprite._facingY = payload.facingY === 'up' ? 'up' : 'down';
    if (payload.customPos && Number.isFinite(payload.customPos.rx) && Number.isFinite(payload.customPos.ry)) {
      sprite.customPos = { rx: payload.customPos.rx, ry: payload.customPos.ry };
    }
    sprite.topologyAnchor = payload.topologyAnchor ?? null;
    sprite.displayReturnReason = payload.displayReturnReason ?? null;
    sprite.displayCorrectionPending = payload.displayCorrectionPending === true;
    sprite.displayCorrectionAfterMove = payload.displayCorrectionAfterMove === true;
    sprite.displayContainmentCheckPending = payload.displayContainmentCheckPending === true;
    const remainingBubbleMs = (expiresAt) =>
      Number(expiresAt) > Date.now() ? Math.max(200, Number(expiresAt) - Date.now()) : BUBBLE_DURATION_MS;
    if (payload.workState) {
      sprite.workState = payload.workState;
      sprite.workText = payload.workText ?? null;
      sprite.workOn = payload.workOn === true;
      sprite.workSessionId = payload.workSessionId ?? null;
      sprite.syncMoveTargetWorking();
      if (sprite.workOn && S.isTerminalWorkStatus(payload.workState)) {
        sprite.scheduleTimedBubble('workTimer', 'workExpiresAt', 'workOn', remainingBubbleMs(payload.workExpiresAt));
      }
    }
    if (payload.whisper && payload.whisper.view) {
      sprite.whisperView = payload.whisper.view;
      sprite.whisperText = String(payload.whisper.text || '');
      sprite.whisperImage = String(payload.whisper.image || '');
      sprite.whisperUrl = String(payload.whisper.url || '');
      sprite.applyWhisperHold({ durationMs: BUBBLE_DURATION_MS, kind: 'show' });
    }
    if (payload.balanceBubble && payload.balanceBubble.view) {
      const bb = payload.balanceBubble;
      sprite.bubbleOn = true;
      sprite.balanceView = bb.view;
      sprite.balanceState = bb.state ?? null;
      sprite.balanceWrap = bb.wrap === true;
      sprite.balanceViewIndex = Number(bb.viewIndex) || 0;
      sprite.scheduleTimedBubble('bubbleTimer', 'bubbleExpiresAt', 'bubbleOn', remainingBubbleMs(bb.expiresAt));
    }
    if (payload.envBubble && payload.envBubble.state) {
      const eb = payload.envBubble;
      sprite.envState = eb.state;
      sprite.envOn = true;
      sprite.scheduleTimedBubble('envTimer', 'envExpiresAt', 'envOn', remainingBubbleMs(eb.expiresAt));
    }
    sprite.renderBubble();
    if (pageHidden) {
      // 目标屏已被全屏/最大化隐藏：同步置位无头态（跳过 300ms 防抖），既阻止 sendBounds 向可见邻屏反投
      // 停在屏缝的循环幽灵，又保证后续 startHeadlessMoveFromPending 能立即接管并走完剩余路线。
      sprite.pageVisibilityHidden = true;
      sprite.headlessHidden = true;
      window.__dshPetDebug.headlessHidden = true;
    } else {
      sprite.setPageHidden(false);
    }
    const px = Number(payload.pos?.x);
    const py = Number(payload.pos?.y);
    if (Number.isFinite(px) && Number.isFinite(py)) {
      // 目标动画尚未开始解码前先不反向广播跨缝幽灵，避免把默认的 idle[0]/animTime=0 覆盖回源屏。
      sprite.sendBounds(px, py, { skipGhost: true });
    } else {
      sprite.position();
    }
    if (Number(payload.lockExpiresAt) > Date.now()) {
      sprite.setLock({ locked: true, expiresAt: Number(payload.lockExpiresAt) });
    }
    const startAdoptedState = () => {
      if (Number(payload.lockExpiresAt) > Date.now()) return;
      if (payload.sleeping === true && payload.sleepSet) {
        sprite.restoreSleep(payload.sleepSet);
      } else if (payload.posMove && Number.isFinite(payload.posMove.rx) && Number.isFinite(payload.posMove.ry)) {
        if (payload.anim && !pageHidden) sprite.switchTo(payload.anim, payload.once !== false);
        sprite.moveToCenter(payload.posMove.rx, payload.posMove.ry, payload.posMove.mode, payload.posMove.duration || 0);
      } else if (payload.throwState) {
        const ts = payload.throwState;
        if (payload.anim) sprite.switchTo(payload.anim, payload.once !== false);
        else if (!pageHidden && sprite.animations.idle.length) sprite.playIdle();
        sprite.startThrow(ts.x, ts.y, ts.vx, ts.vy);
      } else if (payload.headlessRoute) {
        const hr = payload.headlessRoute;
        if (pageHidden) {
          sprite.headlessHidden = true;
          sprite.headlessRoute = { ...hr };
          sprite.startHeadlessMoveDrive();
        } else {
          sprite.startVisibleMoveFromHeadlessRoute(hr, { claimTarget: true, playbackId: hr.playbackId || null });
        }
      } else if (payload.activeMoveState || payload.pendingMove) {
        const move = payload.activeMoveState || payload.pendingMove;
        sprite.pendingMove = { ...move };
        sprite.moveAnim = move.anim;
        sprite.moveVertical = move.vertical === true;
        if (!move.outroOnly) sprite.beginMoveTarget(move.targetRatio, move.targetYRatio, 'claim');
        if (pageHidden) sprite.startHeadlessMoveFromPending();
        else sprite.switchTo(move.anim, true, move.playbackId || null);
      } else if (payload.dropped === true) {
        if (!pageHidden && !sprite.resumeWorkStatusAnim()) {
          if (payload.dragRelease === true && payload.anim) sprite.switchTo(payload.anim, payload.once !== false);
          else sprite.playIdle();
        }
        void sprite.flushPose();
        sprite.reportMoveTarget();
        sprite.startDisplayContainmentMove();
      } else if (payload.anim && !pageHidden) {
        sprite.switchTo(payload.anim, payload.once !== false);
      } else if (!pageHidden) {
        sprite.resumeVisibleAnimation({ restart: payload.groupingFadeIn === true });
      } else {
        sprite.scheduleHeadlessSample(0);
      }
    };
    if (!pageHidden) {
      sprite.showWithFade(
        Math.max(0, Math.min(S.PET_VISIBILITY_STAGGER_MAX_MS, Number(payload.appearanceDelayMs) || 0)),
        startAdoptedState,
      );
    } else {
      sprite.el.style.opacity = '1';
      startAdoptedState();
    }
    if (!pageHidden && !sprite.pending && !sprite._adoptGhostPending) {
      sprite.syncCrossDisplayGhost();
    }
    stageClaimOwnedPets();
    window.__dshPetWorkStatus.syncEligibility();
    stageScheduleRegions();
  }

  async function syncStagePets(payload) {
    if (!CONFIG.stageMode || typeof stageLoadConfig !== 'function') return;
    try {
      const cfg = await stageLoadConfig();
      config = cfg;
      const pets = cfg.pets.filter((p) => S.isDesktopVisible(p.display));
      const allowedIds = new Set(pets.map((p) => p.id));
      const orphanIds = new Set(Array.isArray(payload?.adoptOrphanIds) ? payload.adoptOrphanIds : []);
      const byId = new Map(pets.map((p) => [p.id, p]));

      // 1. 移除已隐藏/删除的宠物，以及尺寸已变化的宠物（原地重建单只，不打断同屏其它宠物）
      const kept = [];
      const removedSprites = [];
      for (const s of sprites) {
        const nextPet = byId.get(s.pet.id);
        if (!nextPet || !allowedIds.has(s.pet.id) || nextPet.size !== s.pet.size) {
          clearStageDragGhost(s.pet.id);
          removedSprites.push(s);
          continue;
        }
        nextPet.groupingRuntime = cfg.groupingRuntime || s.pet.groupingRuntime;
        s.pet = nextPet;
        s.confineToScreen = nextPet.confineToScreen === true || cfg.confineToScreen === true;
        kept.push(s);
      }
      sprites = kept;
      await Promise.all(removedSprites.map((sprite) => sprite.fadeOutWithFade(S.PET_VISIBILITY_FADE_MS)));
      for (const sprite of removedSprites) sprite.dispose();

      // 2. 更新全量桌面宠物缓存表
      stageAllDesktopPets.clear();
      for (const candidate of pets) {
        candidate.groupingRuntime = cfg.groupingRuntime || undefined;
        stageAllDesktopPets.set(candidate.id, candidate);
      }

      // 3. 仅拉取缺失宠物的运行记忆，并在本屏增量挂载归属本屏（或刚从断开屏迁出）的宠物
      const existingIds = new Set(sprites.map((s) => s.pet.id));
      const orphanStates = payload && typeof payload.orphanStates === 'object' ? payload.orphanStates : null;
      const missing = pets.filter((p) => !existingIds.has(p.id));
      if (missing.length > 0) {
        const memories = await fetchPetMemories(missing);
        const toMount = [];
        for (let i = 0; i < missing.length; i += 1) {
          const candidate = missing[i];
          if (memories[i]) candidate.runtimeMemory = memories[i];
          if (resolveOwnerDisplayIndex(candidate, orphanIds) === CONFIG.stageDisplayIndex) toMount.push(candidate);
        }
        if (toMount.length > 0) {
          for (const pet of toMount) clearStageDragGhost(pet.id);
          stageClaimOwnedPets([...sprites.map((s) => s.pet.id), ...toMount.map((p) => p.id)]);
          const mounted = toMount.map((pet) => new PetSprite(pet));
          const prevTransition = window.__dshPetLastTopologyTransition || null;
          if (prevTransition && orphanIds.size > 0) {
            const nextTopology = S.groupingTopologySignature(AREAS);
            for (const sprite of mounted) {
              if (!orphanIds.has(sprite.pet.id)) continue;
              const st = orphanStates?.[sprite.pet.id] || null;
              let centerOld = null;
              if (st && Number.isFinite(Number(st.x)) && Number.isFinite(Number(st.y))) {
                const oldSize = Number(st.size) > 0 ? toLocal(Number(st.size)) : sprite.size;
                const oldHalfW = oldSize / 2;
                const oldHalfH = (oldSize * 9) / 16 / 2;
                centerOld = { x: toLocal(Number(st.x)) + oldHalfW, y: toLocal(Number(st.y)) + oldHalfH };
              } else {
                const pose = sprite.pet.runtimeMemory?.pose;
                if (pose && Number.isFinite(pose.x) && Number.isFinite(pose.y)) {
                  centerOld = {
                    x: pose.x * prevTransition.prevView.w,
                    y: pose.y * prevTransition.prevView.h,
                  };
                }
              }
              if (!centerOld) continue;
              const res = S.resolveTopologyRelayout({
                centerOld,
                fromView: prevTransition.prevView,
                toView: VIEW,
                areas: AREAS,
                prevTopology: prevTransition.prevTopology,
                nextTopology,
                anchor: null,
                insetHalfW:
                  sprite.pet.desktopFixedEnabled === true
                    ? sprite.halfW
                    : sprite.halfW + Math.round(sprite.size * 0.25),
                insetHalfH:
                  sprite.pet.desktopFixedEnabled === true
                    ? sprite.halfH
                    : Math.max(sprite.halfH + sprite.bottomPad, Math.round(sprite.size * 0.35)),
              });
              sprite.topologyAnchor = res.nextAnchor;
              sprite.customPos = { rx: res.center.x / VIEW.w, ry: res.center.y / VIEW.h };
              sprite.position();
            }
          }
          sprites.push(...mounted);
          initMountedSprites(mounted, window.__dshPetIsPageHidden(), true, payload?.appearanceDelays || null);
        }
      }
      stageClaimOwnedPets();
      window.__dshPetWorkStatus.syncEligibility();
      stageScheduleRegions(true);
    } catch (error) {
      console.warn('[dsh-pet] stage incremental pet sync failed:', String(error?.message || error));
    }
  }

  let stageInputInstalled = false;
  function installStageGlobalHandlers() {
    if (!CONFIG.stageMode || stageInputInstalled) return;
    stageInputInstalled = true;
    const CONTROL_MUTATION_SELECTOR =
      '.dsh-pet-menu-column, .dsh-pet-menu, .dsh-pet-chat, .dsh-pet-todo, .pet-bubble.is-clickable';
    const menuStyleObservers = new Map();
    const syncMenuStyleObservers = () => {
      const activeMenus = new Set(document.querySelectorAll('.dsh-pet-menu'));
      for (const [el, observer] of [...menuStyleObservers.entries()]) {
        if (!activeMenus.has(el)) {
          observer.disconnect();
          menuStyleObservers.delete(el);
        }
      }
      for (const el of activeMenus) {
        if (menuStyleObservers.has(el)) continue;
        const observer = new MutationObserver(() => stageScheduleRegions(true));
        observer.observe(el, { attributes: true, attributeFilter: ['style'], subtree: true });
        menuStyleObservers.set(el, observer);
      }
    };
    const hasControlMutation = (records) =>
      records.some((rec) => {
        const matches = (nodes) => {
          for (const node of nodes) {
            if (node.nodeType !== 1) continue;
            if (node.matches?.(CONTROL_MUTATION_SELECTOR) || node.querySelector?.(CONTROL_MUTATION_SELECTOR)) {
              return true;
            }
          }
          return false;
        };
        return matches(rec.addedNodes) || matches(rec.removedNodes);
      });
    const stageMutation = new MutationObserver((records) => {
      const controlChanged = hasControlMutation(records);
      if (controlChanged) syncMenuStyleObservers();
      stageScheduleRegions(controlChanged);
    });
    stageMutation.observe(document.body, { childList: true, subtree: true });

    window.addEventListener('pointermove', (e) => {
      if (!activeGhostDrag) return;
      if (e.buttons === 0) {
        finishActiveGhostDrag(e);
        return;
      }
      window.petBridge?.stageSendGhostInput?.({
        petId: activeGhostDrag.petId,
        type: 'pointermove',
        screenX: e.screenX,
        screenY: e.screenY,
        buttons: e.buttons,
      });
    });
    window.addEventListener('pointerup', (e) => {
      if (activeGhostDrag) finishActiveGhostDrag(e);
    });
    window.addEventListener('pointercancel', (e) => {
      if (activeGhostDrag) finishActiveGhostDrag(e);
    });

    window.addEventListener('mousemove', (e) => {
      if (activeGhostDrag) {
        if (e.buttons === 0) finishActiveGhostDrag(e);
        else stageSetInteractive(true);
        return;
      }
      for (const s of sprites) {
        if (s.dragState.active && e.buttons === 0) s.onPointerUp(e);
      }
      if (sprites.some((s) => s.dragState.active)) {
        stageSetInteractive(true);
        return;
      }
      const wx = e.clientX;
      const wy = e.clientY;
      let inControl = false;
      if (hasStageControlDom()) {
        stageScheduleRegions(true);
        for (const el of document.querySelectorAll(STAGE_CONTROL_SELECTOR)) {
          const r = el.getBoundingClientRect();
          if (wx >= r.left && wx <= r.right && wy >= r.top && wy <= r.bottom) {
            inControl = true;
            break;
          }
        }
      }
      // 命中检测按 zIndex 从高到低，保证视觉最上层的宠物接管悬浮与交互。
      let hitSprite = null;
      let bestZ = -Infinity;
      for (let i = 0; i < sprites.length; i += 1) {
        const s = sprites[i];
        const lx = s.pos.x - STAGE.originX;
        const ly = s.pos.y - STAGE.originY;
        const px = wx - lx;
        const py = wy - ly;
        const r = s.hitRect;
        if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) {
          const z = Number(s.el.style.zIndex) || i;
          if (z >= bestZ) {
            bestZ = z;
            hitSprite = s;
          }
        }
      }
      // 仅在同屏有打开的右键菜单时屏蔽悬停；打开待办/对话弹窗时，同屏其它宠物仍可正常悬停与触发快捷键。
      const hasMenu = sprites.some((s) => s.menuOpen);
      for (const s of sprites) {
        const isHit = s === hitSprite && !inControl && !hasMenu && !s.chatOpen && !s.todoOpen;
        s.hoverBody = isHit;
        if (isHit) s.tipCursor = { x: STAGE.originX + wx, y: STAGE.originY + wy };
        s.setTip(isHit);
        if (s.tipOn) s.renderTip();
      }
      let hitGhost = false;
      if (!hitSprite && !inControl) {
        for (const ghost of stageDragGhosts.values()) {
          if (ghost.dragging || !ghost.hitRect || !Number.isFinite(ghost.x) || !Number.isFinite(ghost.y)) continue;
          const px = wx - (ghost.x - STAGE.originX);
          const py = wy - (ghost.y - STAGE.originY);
          const r = ghost.hitRect;
          if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) {
            hitGhost = true;
            break;
          }
        }
      }
      stageSetInteractive(Boolean(inControl || hitSprite || hitGhost));
    });

    window.addEventListener('blur', () => {
      if (activeGhostDrag) finishActiveGhostDrag();
      for (const s of sprites) {
        s.closeMenu();
        s.hearHold.release();
        if (s.dragState.active) s.onPointerUp();
      }
      if (!sprites.some((s) => s.chatOpen || s.todoOpen)) stageSetInteractive(false);
      stageScheduleRegions();
    });

    window.addEventListener('mouseleave', () => {
      for (const s of sprites) {
        s.closeMenu();
        s.hoverBody = false;
        s.setTip(false);
      }
      if (!activeGhostDrag && !sprites.some((s) => s.chatOpen || s.todoOpen || s.dragState.active)) {
        stageSetInteractive(false);
      }
      stageScheduleRegions();
    });

    window.petBridge?.onPointerLeft?.(() => {
      for (const s of sprites) {
        s.hoverBody = false;
        s.setTip(false);
      }
    });
    window.petBridge?.onStageAdoptPet?.(adoptTransferredPet);
    window.petBridge?.onStageDragGhost?.(applyStageDragGhost);
    window.petBridge?.onStageGhostInput?.(handleStageGhostInput);
    window.petBridge?.onStageSyncPets?.((payload) => {
      stageSyncQueue = stageSyncQueue.then(
        () => syncStagePets(payload),
        () => syncStagePets(payload),
      );
    });
    window.petBridge?.onOccludedDisplays?.((indexes) => {
      const prev = window.__dshPetOccludedDisplays;
      const next = new Set(Array.isArray(indexes) ? indexes.map(Number) : []);
      window.__dshPetOccludedDisplays = next;
      for (const [petId, ghost] of [...stageDragGhosts.entries()]) {
        if (ghost.adoptedFromSource && next.has(ghost.targetDisplayIndex)) {
          clearStageDragGhost(petId);
        }
      }
      // 本屏刚被遮挡（提前把仍探入可见邻屏的宠物交给邻屏，避免 220~300ms 停顿闪烁），
      // 或先前被遮挡的邻屏恢复可见（同步跨缝幽灵并交回中心已落在邻屏的宠物）。
      if (next.has(CONFIG.stageDisplayIndex) || (prev && prev.size > 0)) {
        for (const s of [...sprites]) {
          if (s.disposed || s.dragState.active || s.throwRef !== null) continue;
          if (!s.maybeTransferDisplay()) s.syncCrossDisplayGhost();
        }
      }
    });
    window.petBridge?.onStageFadePets?.((payload) => {
      const ids = new Set(Array.isArray(payload?.ids) ? payload.ids : []);
      for (const s of sprites) {
        if (!ids.has(s.pet.id)) continue;
        if (payload.fadeOut) void s.fadeOutWithFade(S.PET_VISIBILITY_FADE_MS);
        else s.showWithFade(Math.max(0, Number(payload.appearanceDelays?.[s.pet.id]) || 0));
      }
    });
  }

  async function bootStageMode({ cfg, pets, fullscreenHidden, loadConfig, setMuteVoiceWhenHidden }) {
    stageLoadConfig = loadConfig;
    installStageGlobalHandlers();
    stageAllDesktopPets.clear();
    const memories = await fetchPetMemories(pets);
    const ownedPets = [];
    for (let i = 0; i < pets.length; i += 1) {
      const candidate = pets[i];
      if (memories[i]) candidate.runtimeMemory = memories[i];
      candidate.groupingRuntime = cfg.groupingRuntime || undefined;
      stageAllDesktopPets.set(candidate.id, candidate);
      // 热插拔新增的舞台窗不能按 runtime-memory 重复挂载已有宠物（会导致同宠双屏克隆），
      // 只通过 stageClaimOwnedPets([]) 声明就绪并接收存量屏 relayout 交接过来的宠物。
      if (!CONFIG.stageHotAdded && resolveOwnerDisplayIndex(candidate) === CONFIG.stageDisplayIndex) {
        ownedPets.push(candidate);
      }
    }
    const muteAll = ownedPets.length > 0 && ownedPets.every((p) => p.muteVoiceWhenHidden !== false);
    setMuteVoiceWhenHidden(muteAll);
    S.setVoiceSuppressed(muteAll && fullscreenHidden);
    for (const s of sprites) s.dispose();
    // 先认领归属再建精灵：副屏首帧 new PetSprite -> position() -> reportMoveTarget() 才能通过主进程归属校验。
    stageClaimOwnedPets(ownedPets.map((pet) => pet.id));
    sprites = ownedPets.map((pet) => new PetSprite(pet));
    stageClaimOwnedPets();
    window.__dshPetDebug.configOk = true;
    window.__dshPetDebug.spriteCount = sprites.length;
    initMountedSprites(sprites, window.__dshPetIsPageHidden(), true);
    stageScheduleRegions();
    startLoops();
  }

  window.__dshPetStage = {
    boot: bootStageMode,
    scheduleRegions: stageScheduleRegions,
  };
})();
