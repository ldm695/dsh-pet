/**
 * 播放状态机：换源、前后台交替、收尾、冻结与占用锁、空闲随机链。
 *
 * PetSprite 由 sprite.js 定义，本文件只往原型上挂方法，必须在其后加载。
 * 只读实例状态与 shared-core 的选池函数，副作用是 DOM 视频源与 this.* 字段。
 * @module dsh-pet/runtime/electron-helper/sprite-playback
 */
'use strict';

Object.assign(PetSprite.prototype, {
  clearPlaybackRecovery() {
    if (this.playbackRecoveryTimer != null) {
      window.clearTimeout(this.playbackRecoveryTimer);
      this.playbackRecoveryTimer = null;
    }
  },

  /** 素材加载/解码/播放异常中断时延迟重试恢复动画链，避免旧视频播完后宠物永久定格。 */
  schedulePlaybackRecovery(reason, delayMs = 600) {
    if (this.disposed || this.headlessHidden || this.frozen || this.dragState?.active) return;
    if (this.playbackRecoveryTimer != null) return;
    const expectedGen = this.gen;
    this.playbackRecoveryTimer = window.setTimeout(() => {
      this.playbackRecoveryTimer = null;
      if (this.disposed || this.headlessHidden || this.frozen || this.dragState?.active) return;
      if (this.gen !== expectedGen || this.pending) return;
      console.warn('[dsh-pet] 尝试恢复停滞动画链 pet=' + this.pet.id + ' reason=' + reason);
      if (this.sleeping) {
        if (this.sleepPhase === 'end') {
          this.sleeping = false;
          this.setMoveTargetSleeping(false);
          this.sleepSet = null;
          this.sleepPhase = null;
          this.playIdle();
          return;
        }
        if (this.sleepSet?.loop) {
          this.sleepPhase = 'loop';
          this.switchTo(this.sleepSet.loop, false);
          return;
        }
      }
      if (this.resumeWorkStatusAnim()) return;
      this.playIdle();
    }, delayMs);
  },

  switchTo(next, nextOnce, playbackId, url) {
    if (this.disposed || !next) return;
    this.clearPlaybackRecovery();
    // 无头隐藏期间不加载媒体；显式点播在隐藏态直接取消，恢复后再按当前状态重新抽取。
    if (this.headlessHidden) {
      if (playbackId) this.reportPlayback(playbackId, 'cancelled', 'hidden');
      return;
    }
    // 「当前在播哪一段」只在这里写：ended 分流、回空闲补丁、随机链避重都读它。
    // 交给调用方维护时 switchTo(x, false) 会留下过期值，events.js 判「是不是工作动画」就永远不成立。
    this.anim = next;
    this.once = !nextOnce;
    const pending = this.pending;
    if (pending && pending.anim === next && pending.once === nextOnce) {
      // 防重命中（单动画点击时目标=当前动画，不重播）：仍消费 Q 弹标记，压当前前台视频，
      // 保证「点击唯一动画」时挤压反馈不丢（与浏览器同构）。
      if (this.pendingSquash) {
        this.pendingSquash = false;
        this.startSquash(this.front === 0 ? this.videoA : this.videoB);
      }
      // 这次点播的目标本来就在播（没换源但确实在播）→ 如实回 playing，否则调用方只能干等 timeout
      if (playbackId) {
        this.playback = playbackId;
        this.reportPlayback(playbackId, 'playing');
      }
      return;
    }
    // A planned route belongs to its movement animation. If another animation replaces it
    // while the asset loads or during playback, stop the route at its current position.
    if (
      (this.pendingMove && this.pendingMove.anim !== next) ||
      (this.moveAnim && this.moveAnim !== next) ||
      (this.moveOutroState && this.moveOutroState.anim !== next)
    ) {
      this.stopMoveForAnimation();
    }
    const gen = ++this.gen;
    if (this.backVideoReleaseTimer) {
      window.clearTimeout(this.backVideoReleaseTimer);
      this.backVideoReleaseTimer = null;
    }
    this.pending = { anim: next, once: nextOnce, gen };
    const target = this.front === 0 ? this.videoB : this.videoA;
    const el = target;
    if (!el) return;
    // 素材地址两条路：url 形态直接用第三方给的完整地址（宿主已把 scheme 卡在 http/https，
    // 不经 bridge、也不拼 BASE）；name 形态按「素材根 + 名字」拼。
    el.src = url || this.assetBase + encodeURIComponent(next) + (S.ANIMATION_EXT || '.webm');
    el.loop = !nextOnce;
    el.muted = true;
    el.autoplay = true;
    el.playsInline = true;
    const isCurrentPlayback = () =>
      this.gen === gen && this.anim === next && (this.front === 0 ? this.videoA : this.videoB) === el;
    el.onended = nextOnce
      ? () => {
          // The previous front video can finish while this replacement is still loading.
          // Its ended event belongs to the old generation and must not advance the new chain.
          if (isCurrentPlayback()) this.handleEnded();
        }
      : () => {
          if (isCurrentPlayback()) this.restartLoop(el);
        };
    // 加载兜底（同浏览器端 10s 超时）：素材加载失败或卡住时必须释放 pending，否则它永久挂起——
    // 相同目标会被防重分支吞掉、不同目标靠 gen 覆盖，表现就是「点了没反应」。
    const loadGuard = (why) => {
      if (!this.pending || this.pending.gen !== gen) return;
      this.pending = null;
      this.clearAdoptGhost?.();
      if (this.pendingMove && this.pendingMove.anim === next) {
        this.finishMoveTarget();
        this.pendingMove = null;
        this.moveOutroState = null;
        this.moveVertical = false;
        this.moveAnim = null;
        this.displayCorrectionPending = false;
        this.displayCorrectionAfterMove = false;
      }
      console.warn('[dsh-pet] 素材加载失败 pet=' + this.pet.id + ' anim=' + next + '：' + why + '（已释放本次切换）');
      // 播放回执：这一段没能播起来 → 如实回 failed（而不是让调用方干等到 timeout）
      if (playbackId) {
        if (this.playback === playbackId) this.playback = null;
        this.reportPlayback(playbackId, 'failed', why === 'video error' ? 'decode-error' : 'asset-load');
      }
      this.schedulePlaybackRecovery(why);
    };
    const loadTimer = window.setTimeout(() => loadGuard('10s 超时'), 10000);
    el.onerror = () => {
      window.clearTimeout(loadTimer);
      loadGuard('video error');
    };
    el.load();
    const onReady = () => {
      el.removeEventListener('loadeddata', onReady);
      window.clearTimeout(loadTimer);
      el.onerror = () => {
        if (isCurrentPlayback()) this.schedulePlaybackRecovery('playback error');
      };
      if (this.headlessHidden || !this.pending || this.pending.gen !== gen) return;
      const old = this.front === 0 ? this.videoA : this.videoB;
      const instantAdoptSwap = this._adoptGhostPending === true;
      const awaitSeek = this.prepareStageMoveSeek?.(el, next) === true;
      if (!instantAdoptSwap) el.classList.add('is-front');
      if (old && old !== el) {
        old.classList.remove('is-front');
        old.onended = null;
        old.onerror = null;
        old.pause();
        // 被换下去的那一段若属第三方点播且没播完 → 如实回 cancelled（被新点播顶掉由宿主受理时标记，
        // 这里补的是点击/拖拽/碎碎念/余额/工作状态/空闲回收这类非点播打断）。
        if (this.playback && this.playback !== playbackId) {
          this.reportPlayback(this.playback, 'cancelled', 'superseded');
        }
      }
      this.front = this.front === 0 ? 1 : 0;
      this._frontAnim = next;
      this.pending = null;
      this.playback = playbackId || null;
      // 等 180ms 淡出过渡结束后释放退居后台的旧视频源，避免每只宠物长期常驻两条解码管线。
      if (old && old !== el) {
        if (this.backVideoReleaseTimer) {
          window.clearTimeout(this.backVideoReleaseTimer);
          this.backVideoReleaseTimer = null;
        }
        const releaseGen = gen;
        const inactiveEl = old;
        this.backVideoReleaseTimer = window.setTimeout(() => {
          this.backVideoReleaseTimer = null;
          const currentFront = this.front === 0 ? this.videoA : this.videoB;
          if (this.gen !== releaseGen || currentFront === inactiveEl || this.pending) return;
          inactiveEl.onended = null;
          inactiveEl.onerror = null;
          inactiveEl.pause();
          inactiveEl.removeAttribute('src');
          inactiveEl.load();
        }, 240);
      }
      el.style.transform = this.facing === 'right' ? 'scaleX(-1)' : '';
      if (instantAdoptSwap) {
        this.attachStageAdoptSwap?.(el, gen, { awaitSeek, fade: this._adoptDropTransition === true });
      } else if (CONFIG.stageMode || this._dragGhostActive) {
        this.syncCrossDisplayGhost?.();
      }
      el.play()
        .then(() => {
          // 只有 play() 兑现才代表确实开始出画（loadeddata 只代表可解码）
          if (playbackId) this.reportPlayback(playbackId, 'playing');
        })
        .catch(() => {
          // 自动播放被拒 / 元素不可播：如实回 failed，并尝试恢复随机链避免永久定格
          if (playbackId) {
            if (this.playback === playbackId) this.playback = null;
            this.reportPlayback(playbackId, 'failed', 'play-rejected');
          }
          if (isCurrentPlayback()) this.schedulePlaybackRecovery('play-rejected');
        });
      // 点击 Q 弹：等新动画就位后才压（压的是新点击动画的首帧，与浏览器一致）
      if (this.pendingSquash) {
        this.pendingSquash = false;
        this.startSquash(el);
      }
      if (this.pendingMove && this.pendingMove.anim === next) this.startMoveDrive(el);
    };
    el.addEventListener('loadeddata', onReady);
    if (el.readyState >= 2) onReady();
  },

  /**
   * 循环段收到 ended：原地回起点续播。
   *
   * 循环段本不该有 ended；出现说明素材被截断或解码提前结束，画面已停在末帧。
   * 不换源：换源会重建整条播放链，代价更大，还可能在同一处再次截断。
   */
  restartLoop(el) {
    if (this.disposed || this.headlessHidden || this.frozen) return;
    el.currentTime = 0;
    void el.play().catch(() => {});
  },

  playOnce(name, playbackId, url) {
    this.switchTo(name, true, playbackId, url);
  },

  // 直接播一个外部地址。单独一个方法、不复用 onMenuAction：那套是菜单语义（文字类强制朝左的镜像
  // 修正、移动类走真实位移），裸地址没有这些属性。这里只停掉漫游并换源播一次，播完回到正常动画链；
  // 地址本身同时是 pending 的防重键与日志标识。
  playUrlOnce(url, playbackId) {
    this.stopMoveForAnimation();
    this.playOnce(url, playbackId, url);
  },

  /**
   * 占用锁：冻结 / 解冻（与浏览器同一套语义）。
   *
   * 冻结期间只挡四件事，且都在渲染端：随机链、当前自播动画（暂停定帧）、自动来源的余额与
   * 工作状态表现（见 events.js 的 onBalanceTick / onWorkTick / showBalanceNotice）、屏上的任务
   * 状态气泡（锁生效就收掉，解冻不补亮）。
   * 显式指令（say / anim / position / throw）一概不挡——那正是占用要保护的东西。
   */
  applyFreeze(next) {
    if (this.frozen === next) return;
    this.frozen = next;
    const el = this.front === 0 ? this.videoA : this.videoB;
    const stamp = '[dsh-pet] ' + new Date().toTimeString().slice(0, 8) + ' pet=' + this.pet.id;
    if (next) {
      // 停住正在播的那一段：宿主停不掉一段视频，完全静止只能由渲染端执行；只堵随机链入口不够，
      // 那个入口要等动画播完才被调用。
      this.stopMoveForAnimation();
      if (el) el.pause();
      // 播放回执：冻结打断了正在播的第三方点播 → 如实回 cancelled，而不是让它一直挂着 playing
      // （挂 wait=ended 的调用方会白等一个 timeout）。解冻走的是回 idle/恢复档位，不会把它接回来。
      // 先清 this.playback 再上报，免得后续换源又当成「被顶掉」再报一次。
      const interrupted = this.playback;
      if (interrupted) {
        this.playback = null;
        this.reportPlayback(interrupted, 'cancelled', 'frozen');
      }
      // 任务状态气泡：锁一生效就收掉，解冻不补亮
      this.clearWorkAnimDefer?.();
      if (this.workTimer !== null) window.clearTimeout(this.workTimer);
      this.workTimer = null;
      this.workOn = false;
      this.renderBubble();
      console.log(stamp + ' 占用锁生效：冻结（随机链停 + 当前动画暂停 + 任务状态气泡收起）');
      return;
    }
    console.log(stamp + ' 占用锁解除：恢复');
    if (this.headlessHidden) return;
    if (this.runDeferredDisplayContainmentCheck()) return;
    // 解冻：睡姿优先接回（冻结只暂停、没换源，续播即可），其次非终态工作状态回档位循环，
    // 否则回 idle 一次，播完由 handleEnded 接回随机链。
    if (this.resumeSleepAnim()) return;
    if (this.resumeWorkStatusAnim()) return;
    if (this.animations.idle.length) this.playOnce(S.pick(this.animations.idle, this.anim));
  },

  /**
   * 锁叶子 → 冻结 / 解冻。
   *
   * expiresAt 已经过去 = 没有锁：窗口重载后拿到的陈旧叶子必须这么判，不能只看 locked。
   * 宿主不会到点推「锁没了」，所以这里自己定时解除，两端的「到点」因此同源。
   */
  setLock(state) {
    if (this.lockTimer !== null) {
      window.clearTimeout(this.lockTimer);
      this.lockTimer = null;
    }
    const expiresAt = state && state.locked === true ? state.expiresAt : 0;
    this.lockExpiresAt = expiresAt > Date.now() ? expiresAt : 0;
    this.applyFreeze(expiresAt > Date.now());
    if (expiresAt <= Date.now()) return;
    this.lockTimer = window.setTimeout(
      () => {
        this.lockTimer = null;
        this.lockExpiresAt = 0;
        this.applyFreeze(false);
      },
      Math.max(0, expiresAt - Date.now()),
    );
  },

  /**
   * 睡觉叶子 → 进睡 / 醒来（与 setLock 同风格：只认叶子里的值，不往回写）。
   *
   * 三段名由宿主挑定，这里照播不重挑——自己挑会让两端播到不同的一套（蹲着入睡、趴着醒来）。
   * 醒来不立刻清睡觉态：`end` 还得播一遍，清态与回随机链都在 handleEnded 里收尾。
   * @param state - `{ sleeping: true, start, loop, end }` 或 `{ sleeping: false }`。
   */
  setSleep(state) {
    if (!state) return;
    const stamp = '[dsh-pet] ' + new Date().toTimeString().slice(0, 8) + ' pet=' + this.pet.id;
    if (!state.sleeping) {
      this.displayReturnWakePending = false;
      // 没在睡：醒来是幂等的空操作（重复叶子、老宿主，或叫醒一个本来醒着的宠物）
      if (!this.sleeping || this.sleepPhase === 'end') return;
      // 入睡过渡里被叫醒：取消这次入睡，不播「起来」——它不是真的睡着过。
      // 这里不换源：点击路径已自己播了点击回应；菜单叫醒时当前「开始」播完会自然回随机链。
      if (this.sleepPhase === 'start') {
        this.sleeping = false;
        this.setMoveTargetSleeping(false);
        this.sleepSet = null;
        this.sleepPhase = null;
        console.log(stamp + ' 入睡被打断：不播起来');
        return;
      }
      this.sleepPhase = 'end';
      this.stopMoveForAnimation();
      this.playOnce(this.sleepSet.end);
      console.log(stamp + ' 醒来：播 ' + this.sleepSet.end + ' 一遍');
      return;
    }
    // 已在睡（含正在播「起来」的过渡段）：重复叶子不重放，保持原套
    if (this.sleeping) return;
    this.sleeping = true;
    this.setMoveTargetSleeping(true);
    this.clearWorkAnimDefer?.();
    this.sleepSet = { start: state.start, loop: state.loop, end: state.end };
    if (state.restored === true) {
      this.sleepPhase = 'loop';
      this.stopMove();
      if (this.workTimer !== null) window.clearTimeout(this.workTimer);
      this.workTimer = null;
      this.workOn = false;
      this.renderBubble();
      this.switchTo(state.loop, false);
      console.log(stamp + ' 恢复睡眠循环：' + state.loop);
      return;
    }
    this.sleepPhase = 'start';
    this.stopMoveForAnimation();
    // 与占用锁同一口径：进睡就把任务状态气泡收掉（醒来不补亮，等下一次状态变化再对齐）
    if (this.workTimer !== null) window.clearTimeout(this.workTimer);
    this.workTimer = null;
    this.workOn = false;
    this.renderBubble();
    this.playOnce(state.start);
    console.log(stamp + ' 进睡：' + state.start + ' → ' + state.loop);
  },

  /**
   * 请求进睡 / 叫醒：只发请求，画面等 sleep 叶子回来才动（三段名由宿主挑定）。
   *
   * 点击与右键菜单共用这一条路径；失败只记日志，不弹框——菜单动作不该打断用户。
   * @param action - `'sleep'` = 睡下，`'wake'` = 叫醒。
   */
  postSleepAction(action) {
    const route = action === 'wake' ? '/wake' : '/sleep';
    S.postAction(BASE + route + '?pet=' + encodeURIComponent(this.pet.id)).then((ok) => {
      if (!ok) {
        if (action === 'wake') this.displayReturnWakePending = false;
        console.error('[dsh-pet] ' + (action === 'wake' ? '叫醒' : '进睡') + '请求未成功 pet=' + this.pet.id);
      }
    });
  },

  // 动画链（纯逻辑在 shared）
  playIdle() {
    if (this.disposed) return;
    // 占用锁：锁生效时不掷骰。这里是随机链的唯一入口（动画播完才会走到），一句判断就把随机动画、
    // 随机转向与自主走位一起停住——宠物停在最后一帧，等持锁者的下一条指令（走 /anim，不经这里）。
    if (this.frozen || this.headlessHidden) return;
    // 睡觉：随机链整个停住——不掷骰、不自己走、不自己翻朝向。醒来时 setSleep 先播 end，
    // 播完由 handleEnded 清掉睡觉态再回到这里（那时 sleeping 已经为 false）。
    if (this.sleeping) return;
    this.stopMove();
    if (this.needsRelocation && !this.pet.desktopFixedEnabled) {
      const yielded = this.tryMove(undefined, undefined, false);
      if (yielded !== false) {
        if (typeof yielded === 'string') this.playOnce(yielded);
        else this.playOnce(this.anim);
        return;
      }
    }
    const { animations, animationWeights } = { animations: this.animations, animationWeights: this.weights };
    const roll = Math.random();
    // 宠物固定：掷骰时把「转向 / 移动」两档权重按 0 算，随机链不再让宠物自己翻朝向或走开；
    // 菜单点播与 /anim 不走这里，不受影响。
    const k = S.rollKind(roll, animationWeights, { fixed: this.pet.desktopFixedEnabled });
    let next;
    if (k === 'idle') {
      next = S.pick(animations.idle, this.anim);
    } else if (k === 'turn') {
      next = S.pick(animations.turn, this.anim);
    } else if (k === 'move') {
      const moved = this.tryMove(undefined, undefined, false);
      if (moved === false) {
        const act = S.pickCategoryAction(animations.categories, animations.idle, this.facing, this.anim);
        next = act.name;
      } else if (typeof moved === 'string') {
        next = moved;
      } else {
        // 已有一场移动进行中：重播当前动画，不另设（绝不加载不存在的动作）
        this.playOnce(this.anim);
        return;
      }
    } else {
      const act = S.pickCategoryAction(animations.categories, animations.idle, this.facing, this.anim);
      next = act.name;
    }
    this.playOnce(next);
  },

  handleEnded() {
    if (this.disposed) return;
    // 播放回执：前台视频真的播完了 → 如实回 ended。放在拖拽守卫之前——「播完了」是既成事实，
    // 拖拽守卫管的是动画链怎么推进，不该影响回执的准确性。
    if (this.playback) {
      const done = this.playback;
      this.playback = null; // 先清再上报：后续链式换源不该把它当成「被打断」
      this.reportPlayback(done, 'ended');
    }
    // 睡觉：动画链的推进归睡觉状态机（start 播完 → loop；end 播完 → 清态回随机链）。
    // 放在拖拽守卫之前：睡着时拖拽不换动画、睡姿照播，start 播完必须照常切 loop，否则松手就停在末帧。
    // 这几条分支都提前 return，其余 ended 逻辑（事件轮换、朝向翻转、随机链）在被拦住时一律不执行。
    if (this.sleeping) {
      const set = this.sleepSet;
      if (set && this.sleepPhase === 'start') {
        this.sleepPhase = 'loop';
        // 循环段：loop=true；万一素材提前 ended，restartLoop 原地续播，不进 handleEnded。
        this.switchTo(set.loop, false);
        return;
      }
      if (this.sleepPhase === 'end') {
        // 醒来收尾：先清睡觉态再回随机链，否则 playIdle 会被自己的门禁挡住
        this.sleeping = false;
        this.setMoveTargetSleeping(false);
        this.sleepSet = null;
        this.sleepPhase = null;
        if (this.runDeferredDisplayContainmentCheck()) return;
        if (this.displayReturnReason && this.startDisplayContainmentMove()) return;
        this.playIdle();
        return;
      }
      // loop 段本不该有 ended；真收到说明前台被别的动画（本地菜单点播）顶掉过，接回睡姿，别停在末帧
      if (set && this.anim !== set.loop) {
        this.switchTo(set.loop, false);
      }
      return;
    }
    if (this.dragState.active) return;
    // 占用锁：冻结期间动画链一律不推进，事件动画播完就停在最后一帧。下面几条路都会换源播放，
    // 而它们读的是实时 workState、与 workTick 无关，onWorkTick 的门禁拦不住——尤其「事件动画播完
    // 恢复档位」：持锁者每投一次带 anim 的气泡，说话动画播完就把工作状态动画点回来。
    // 播放回执已在上面上报，不受这一行影响。
    if (this.frozen) return;
    if (this.moveAnim === this.anim && this.finishMoveDrive) this.finishMoveDrive();
    if (this.moveOutroState && this.moveOutroState.anim === this.anim) this.moveOutroState = null;
    if (this.runDeferredDisplayContainmentCheck()) return;
    if (this.displayCorrectionAfterMove) {
      this.displayCorrectionAfterMove = false;
      if (this.startDisplayContainmentMove()) return;
    }
    // A sleep transition may have been canceled while entering sleep. Once that animation
    // finishes, resume the deferred display return before advancing the ordinary random chain.
    if (this.displayReturnReason && !this.sleeping && this.startDisplayContainmentMove()) return;
    // Let the current route finish, then handle the sleeper/worker-specific departure immediately.
    // Display-return handling above retains its higher priority.
    if (
      this.needsMoveImmediately &&
      !this.sleeping &&
      !this.frozen &&
      !this.pet.desktopFixedEnabled &&
      !this.isWorkingBusy()
    ) {
      this.playIdle();
      return;
    }
    const { animations } = { animations: this.animations };
    // 事件动画播完：回 idle（与 drag/clicks 同分支，不进随机链）；气泡由定时器自动消失，与动画解耦
    const isEvent = S.isEventAnim(animations.events, this.anim);
    if (isEvent) {
      // 工作状态多候选档位：播完一段自动轮换到下一候选，长时间状态不单段重复；仅非终态档位轮换，
      // 终态播完即止；单候选档位由 loop 无限循环（正常不触发 ended，走不到这里）。
      const nonTerminal = Boolean(this.workState) && !S.isTerminalWorkStatus(this.workState);
      const workPool = animations.events?.workStatus ?? [];
      const workIndex = this.workState ? S.WORK_STATUS_INDEX[this.workState] : undefined;
      const workSlot = workIndex === undefined ? undefined : workPool[workIndex];
      const belongsToActiveWorkSlot = workSlot !== undefined && S.workStatusSlotIncludes(workSlot, this.anim);
      const nextWork = nonTerminal && belongsToActiveWorkSlot ? S.nextWorkStatusAnim(workPool, this.anim) : null;
      if (nextWork !== null) {
        console.log(
          '[dsh-pet] ' +
            new Date().toTimeString().slice(0, 8) +
            ' pet=' +
            this.pet.id +
            ' workStatus 档内轮换: ' +
            this.anim +
            ' -> ' +
            nextWork,
        );
        this.playOnce(nextWork); // 继续播一遍（once=true）→ ended 再轮换
        return;
      }
      // 非 workStatus 事件动画（余额/碎碎念）播完：workStatus 仍非终态 → 立即恢复档位循环动画，
      // 不进随机链（长事件期间状态不变，随机链会一直播到状态切换才被拉回）
      if (this.resumeWorkStatusAnim()) return;
      if (animations.idle.length) this.playOnce(S.pick(animations.idle, this.anim));
      return;
    }
    if (animations.turn.includes(this.anim)) {
      const next = this.facing === 'left' ? 'right' : 'left';
      this.facing = next; // 立即同步：翻转后的 pickNext 用新朝向过滤 noMirror
    }
    if (this.moveVertical && this.moveAnim === this.anim) {
      this.moveVertical = false;
      this.moveAnim = null;
      this.playIdle();
      return;
    }
    if (animations.drag.includes(this.anim) || animations.clicks.includes(this.anim)) {
      // 互动动画播完：workStatus 非终态时恢复状态循环，否则回 idle（与浏览器同一语义）
      if (this.resumeWorkStatusAnim()) return;
      if (animations.idle.length) this.playOnce(S.pick(animations.idle, this.anim));
      return;
    }
    this.playIdle();
  },

  isWorkingBusy() {
    if (!this.pet.workStatusEnabled || !this.workState) return false;
    return S.isWorkingOverlapProtectedState(this.workState);
  },

  // 互动/事件动画播完后恢复工作状态档位循环：非终态 → 按当前档位重选动画（避开当前段）；
  // preserveSameSlot = true 时若正播片段已在新档位槽内则仅同步 loop，不重切视频。
  resumeWorkStatusAnim(preserveSameSlot = false) {
    this.clearWorkAnimDefer();
    // 占用锁：冻结期间不许由这条路把工作状态动画点回来——它读的是实时 workState，与 workTick 无关，
    // 持锁者每投一次带 anim 的气泡，说话动画播完就会走到这里。解冻路径是先置 frozen=false 再调它。
    if (this.frozen) return false;
    // 睡觉：自动来源不接管动画——睡姿循环整段归睡觉状态机，醒来由 end 播完回随机链。
    if (this.sleeping) return false;
    const state = this.workState;
    if (!state || S.isTerminalWorkStatus(state)) return false;
    const pool = this.animations.events?.workStatus;
    if (!pool || pool.length === 0) return false;
    const idx = S.WORK_STATUS_INDEX[state];
    const slot = pool[idx];
    if (slot === undefined) return false;
    const rotating = Array.isArray(slot) && slot.length > 1;
    if (preserveSameSlot && S.workStatusSlotIncludes(slot, this.anim)) {
      this.syncWorkSlotLoop(rotating);
      return true;
    }
    const name = S.pickSlot(slot, this.anim); // 避开当前正播动画（避免连续重复）
    console.log(
      '[dsh-pet] ' + new Date().toTimeString().slice(0, 8) + ' pet=' + this.pet.id + ' 恢复工作状态动画: ' + name,
    );
    this.lastWorkAnimAt = Date.now();
    if (rotating)
      this.playOnce(name); // 多候选：播完由 handleEnded 轮换
    else this.switchTo(name, false); // 单候选：无限循环
    return true;
  },

  // 睡觉期间被冻结暂停的那段接回播放（冻结只 pause、不换源，原地续播即可，start 播完照样能走 handleEnded）。
  // 不在睡返回 false，让调用方继续走它原来的恢复路径。
  resumeSleepAnim() {
    if (!this.sleeping) return false;
    const el = this.front === 0 ? this.videoA : this.videoB;
    if (el) el.play().catch(() => {});
    return true;
  },

  /**
   * 移动被 relayout / 外部移窗 / 菜单停走等路径中途打断且未发起新移动时，
   * 回收移动视频并按当前状态切回睡姿、工作状态循环或空闲，杜绝原地空播移动动画。
   */
  recoverInterruptedMove() {
    if (this.headlessHidden) return;
    const frontEl = this.front === 0 ? this.videoA : this.videoB;
    if (this.frozen) {
      if (frontEl) frontEl.pause();
      return;
    }
    if (this.sleeping) {
      if (this.sleepPhase !== 'end' && this.sleepSet?.loop && this.anim !== this.sleepSet.loop) {
        this.switchTo(this.sleepSet.loop, false);
        return;
      }
      this.resumeSleepAnim();
      return;
    }
    if (this.resumeWorkStatusAnim()) return;
    if (this.animations.idle.length > 0) {
      this.playOnce(S.pick(this.animations.idle, this.anim));
      return;
    }
    if (frontEl) frontEl.pause();
  },

  // 漫游（rAF 驱动，动画首尾各 leadSec/tailSec 秒原地不动；几何在 shared/planMove）。
  // preferredName 传入时固定用该动画（菜单点播移动动画），否则与随机链一致随机选。
  tryMove(preferredName, playbackId, verticalOnly) {
    if (this.moveRef !== null || this.pendingMove || this.throwRef !== null) return true;
    if (this.runDeferredDisplayContainmentCheck()) return true;
    if (this.displayReturnReason) {
      const started = this.startDisplayContainmentMove();
      if (!started) return false;
      if (this.pendingMove && this.headlessHidden) this.startHeadlessMoveFromPending();
      return this.pendingMove ? this.pendingMove.anim : true;
    }
    const moves = this.animations.moves;
    const actions = moves.actions;
    const verticalPool =
      (verticalOnly || !preferredName) && this.pet.desktopHorizontalOnly !== true ? this.animations.drag : [];
    if (verticalOnly && verticalPool.length === 0) return false;
    const useVertical =
      verticalOnly === true || (verticalPool.length > 0 && (actions.length === 0 || Math.random() < 0.5));
    if (!actions.length && !verticalPool.length) return false;
    const chosen = useVertical
      ? null
      : preferredName
        ? actions.find((a) => a.name === preferredName) || null
        : actions[Math.floor(Math.random() * actions.length)];
    if (!useVertical && !chosen) return false;
    const moveAnim = useVertical ? S.pick(verticalPool) : chosen.name;
    const mp = Object.assign({}, moves.default, chosen ? chosen.params || {} : {});
    // 朝向 → 走路方向：只看当前 facing。turn 播完会立即同步朝向，所以这里不能再做 XOR 修正，
    // 否则方向会多翻一次（镜像朝右、人往左走）。
    const currentDir = this.facing === 'right' ? 1 : -1;
    const dir = currentDir;
    const W = VIEW.w;
    const H = VIEW.h;
    const distScale = this.size / S.PET_REF_WIDTH;
    const cx = this.pos.x + this.halfW;
    const cy = this.pos.y + this.halfH;
    // 落点按显示器判定：默认走并集（能骑缝跨屏，但走不进外接矩形里的空洞）。confineToScreen 开启时
    // 只按宠物现在所在那块屏判定，屏缝与空洞一样当墙、越界那一步直接取消。抛掷是逐帧物理边界，
    // 漫游是一次性落点规划、没有反弹语义；宠物落在空洞里时 resolveRect 取最近那块屏，仍走得动。
    const wanderArea = this.confineToScreen ? S.resolveRect(AREAS, cx, cy) : null;
    const currentVerticalSign = this.facingY === 'down' ? 1 : -1;
    const verticalSign = currentVerticalSign;
    const yielding =
      this.needsRelocation && !this.pet.desktopFixedEnabled && !this.isWorkingBusy() && !preferredName && !verticalOnly;
    const groupEligible =
      this.confineToScreen !== true &&
      this.pet.groupingEnabled === true &&
      this.pet.desktopFixedEnabled !== true &&
      this.pet.desktopHorizontalOnly !== true &&
      !preferredName &&
      !verticalOnly &&
      !yielding &&
      (this.moveTargets || []).filter(
        (target) => target.groupEligible !== false && !target.suspended && !target.sleeping,
      ).length > 1;
    const headings = yielding
      ? [
          { dir: currentDir, verticalSign: currentVerticalSign },
          { dir: -currentDir, verticalSign: currentVerticalSign },
          ...(!this.pet.desktopHorizontalOnly
            ? [
                { dir: currentDir, verticalSign: -currentVerticalSign },
                { dir: -currentDir, verticalSign: -currentVerticalSign },
              ]
            : []),
        ]
      : groupEligible
        ? S.groupingHeadings(this.facing, this.facingY).map((heading) => ({
            dir: heading.facing === 'right' ? 1 : -1,
            verticalSign: heading.facingY === 'down' ? 1 : -1,
          }))
        : [{ dir, verticalSign }];
    let routed = null;
    const groupCandidates = [];
    const artworkMetrics = groupEligible ? this.captureArtworkMetrics() : null;
    let bestClearance = -Infinity;
    let bestHeadingChanges = Infinity;
    for (const heading of headings)
      for (let i = 0; i < (yielding ? 16 : groupEligible ? 32 : 1); i++) {
        const distance = S.randomBetween(mp.minDist * distScale, mp.maxDist * distScale);
        const angleDeg =
          this.pet.desktopHorizontalOnly === true
            ? 0
            : useVertical
              ? 75 + Math.random() * 15
              : -45 + Math.random() * 90;
        const candidate = S.planMoveWithTurn({
          cx,
          cy,
          W,
          H,
          dir: heading.dir,
          distance,
          angleDeg,
          verticalSign: heading.verticalSign,
          margin: mp.margin,
          halfW: this.halfW,
          sideAllow: this.sideAllow,
          areas: wanderArea ? [wanderArea] : AREAS,
        });
        if (!candidate) continue;
        if (groupEligible) {
          const point = { x: candidate.plan.targetRatio * W, y: candidate.plan.targetYRatio * H, size: this.size };
          groupCandidates.push({
            value: candidate,
            point: { ...point, artRect: this.artworkRectLocalAt(point, artworkMetrics) },
          });
          continue;
        }
        const clearance = this.needsRelocation
          ? this.endpointClearance(candidate.plan.targetRatio, candidate.plan.targetYRatio)
          : 0;
        const headingChanges =
          Number(candidate.dir !== currentDir) +
          Number(candidate.verticalDir !== null && candidate.verticalDir !== currentVerticalSign);
        const safe = clearance >= 0;
        const bestSafe = bestClearance >= 0;
        const prefer =
          !routed ||
          (safe && !bestSafe) ||
          (safe === bestSafe && safe && headingChanges < bestHeadingChanges) ||
          (safe === bestSafe && (!safe || headingChanges === bestHeadingChanges) && clearance > bestClearance);
        if (prefer) {
          routed = candidate;
          bestClearance = clearance;
          bestHeadingChanges = headingChanges;
        }
      }
    if (groupCandidates.length > 0) {
      const allPeers = (this.moveTargets || []).map((target) => ({
        x: toLocal(target.x) - VIEW.x,
        y: toLocal(target.y) - VIEW.y,
        size: toLocal(target.size),
        eligible: target.groupEligible,
        suspended: target.suspended,
        sleeping: target.sleeping,
        working: target.working,
        artRect: target.artRect
          ? {
              x: toLocal(target.artRect.x) - VIEW.x,
              y: toLocal(target.artRect.y) - VIEW.y,
              width: toLocal(target.artRect.width),
              height: toLocal(target.artRect.height),
            }
          : undefined,
      }));
      const overrideX =
        this.groupCenterOverride && Number.isFinite(this.groupCenterOverride.x)
          ? toLocal(this.groupCenterOverride.x) - VIEW.x
          : NaN;
      const overrideY =
        this.groupCenterOverride && Number.isFinite(this.groupCenterOverride.y)
          ? toLocal(this.groupCenterOverride.y) - VIEW.y
          : NaN;
      const fixedPoint = this.pet.groupingFixedCenterEnabled === true ? this.pet.groupingFixedCenter : undefined;
      const fixedX = fixedPoint && Number.isFinite(fixedPoint.x) ? fixedPoint.x * VIEW.w : NaN;
      const fixedY = fixedPoint && Number.isFinite(fixedPoint.y) ? fixedPoint.y * VIEW.h : NaN;
      const groupingRuntime = this.confineToScreen ? undefined : this.pet.groupingRuntime?.desktop;
      const topology = S.groupingTopologySignature(AREAS);
      const storedCenterCandidate =
        groupingRuntime?.center && groupingRuntime.topology === topology
          ? { x: groupingRuntime.center.x * VIEW.w, y: groupingRuntime.center.y * VIEW.h }
          : null;
      const bounds = (wanderArea ? [wanderArea] : AREAS).map((area) => ({
        x: area.x,
        y: area.y,
        width: area.width,
        height: area.height,
      }));
      const storedCenter =
        storedCenterCandidate &&
        bounds.some((area) => S.groupCenterWithinArea(storedCenterCandidate, area)) &&
        S.groupCenterWithinArea(storedCenterCandidate, wanderArea)
          ? storedCenterCandidate
          : null;
      const center = S.resolveGroupCenter({
        override: this.groupCenterOverride
          ? { x: overrideX, y: overrideY, expiresAt: this.groupCenterOverride.expiresAt }
          : null,
        fixedCenter: Number.isFinite(fixedX) && Number.isFinite(fixedY) ? { x: fixedX, y: fixedY } : null,
        storedCenter,
        peers: allPeers,
        bounds,
        wanderArea,
        now: groupingRuntime && !storedCenter ? groupingRuntime.generationAt : Date.now(),
        intervalSec: this.pet.groupingCenterIntervalSec,
        size: this.size,
      });
      if (
        center &&
        groupingRuntime &&
        !storedCenter &&
        !fixedPoint &&
        !(this.groupCenterOverride && this.groupCenterOverride.expiresAt > Date.now())
      ) {
        const reportUrl = BASE + '/grouping-center/report';
        const reportBody = {
          surface: 'desktop',
          center: { x: center.x / VIEW.w, y: center.y / VIEW.h },
          topology,
          generation: groupingRuntime.generation,
        };
        S.postAction(reportUrl, reportBody).then((ok) => {
          if (!ok) console.warn('[dsh-pet] 聚集中心回报未送达 pet=' + this.pet.id);
        });
      }
      const peers = allPeers.filter((_entry, index) => this.moveTargets[index]?.petId !== this.pet.id);
      const safeGroupCandidates = groupCandidates.filter(
        ({ point }) => !this.endpointOverlapsProtected(point.x / W, point.y / H),
      );
      const candidatesForGroup = safeGroupCandidates.length > 0 ? safeGroupCandidates : groupCandidates;
      routed = center ? S.chooseBalancedGroupCandidate(candidatesForGroup, peers, center) || null : null;
    }
    if (!routed) return false;
    const { plan, dir: finalDir, turnRequired, verticalDir, verticalTurnRequired } = routed;
    this.pendingMove = {
      ...plan,
      dir: finalDir,
      leadSec: mp.leadSec,
      tailSec: mp.tailSec,
      anim: moveAnim,
      vertical: useVertical,
      playbackId: playbackId || null,
    };
    this.beginMoveTarget(
      plan.targetRatio,
      plan.targetYRatio,
      this.needsMoveImmediately && !this.pet.desktopFixedEnabled
        ? 'sleep-escape'
        : this.needsRelocation
          ? 'yield'
          : 'claim',
    );
    if (turnRequired || ((yielding || groupEligible) && finalDir !== currentDir)) {
      this.facing = finalDir === 1 ? 'right' : 'left';
    }
    if (
      verticalDir !== null &&
      (verticalTurnRequired || ((yielding || groupEligible) && verticalDir !== currentVerticalSign))
    ) {
      this.facingY = verticalDir < 0 ? 'up' : 'down';
    }
    if (this.headlessHidden) this.startHeadlessMoveFromPending();
    else this.switchTo(moveAnim, true, playbackId || null);
    return moveAnim;
  },
});
