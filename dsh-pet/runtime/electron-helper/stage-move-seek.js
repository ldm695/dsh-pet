/**
 * 依据目标视频时长重算被接管移动动画的播放头与移动时间窗。
 * 只计算待应用字段；pendingMove 的所有权仍属于桌宠实例。
 * @module dsh-pet/runtime/electron-helper/stage-move-seek
 */
'use strict';

(() => {
  /**
   * 计算跨屏接管后的续播位置，不修改输入对象。
   *
   * @param {object} move - 当前移动计划。
   * @param {number} duration - 实际视频时长。
   * @returns {{ updates: object, seekTime: number }} 要合并到移动计划的字段与视频目标播放头。
   */
  function resolve(move, duration) {
    const updates = {};
    const validDuration = Number.isFinite(duration) && duration > 0;
    if (move.resumeFromTail === true && validDuration) {
      const origLead = Math.max(0, Number(move.animLeadSec ?? move.leadSec) || 0);
      const origTail = Math.max(0, Number(move.tailSec) || 0);
      const walkStart = Math.min(origLead, Math.max(0, duration - 0.25));
      const walkEnd = Math.max(walkStart + 0.1, duration - origTail);
      const maxWalkSec = Math.max(0.1, walkEnd - walkStart);
      const rawTravel =
        Number.isFinite(move.remainingTravelSec) && move.remainingTravelSec > 0
          ? move.remainingTravelSec
          : Number.isFinite(move.remainingDuration) && move.remainingDuration > 0
            ? Math.max(0.1, move.remainingDuration - origTail)
            : maxWalkSec;
      const clampedTravel = Math.min(maxWalkSec, Math.max(0.1, rawTravel));
      const tailSeek = Math.max(walkStart, walkEnd - clampedTravel);
      const effectiveTail = Math.max(0, duration - walkEnd);
      const startAnimTime = tailSeek < duration - 0.15 ? tailSeek : 0;
      Object.assign(updates, {
        startAnimTime,
        leadSec: Math.max(0, walkStart - startAnimTime),
        tailSec: effectiveTail,
        remainingDuration: Math.max(0.25, duration - startAnimTime),
        resumeFromTail: false,
      });
    } else if (
      move.resumeFromTail !== true &&
      validDuration &&
      Number.isFinite(move.startAnimTime) &&
      move.startAnimTime > 0
    ) {
      const origLead = Math.max(0, Number(move.origLeadSec ?? move.leadSec) || 0);
      const origTail = Math.max(0, Number(move.origTailSec ?? move.tailSec) || 0);
      const clampedSeek = Math.min(move.startAnimTime, Math.max(0, duration - 0.15));
      const walkEnd = Math.max(0, duration - origTail);
      const inOutro = move.outroOnly === true || clampedSeek >= walkEnd;
      Object.assign(updates, {
        rawDuration: duration,
        startAnimTime: clampedSeek,
        remainingDuration: Math.max(0.15, duration - clampedSeek),
        outroOnly: inOutro,
        ...(inOutro
          ? { leadSec: 0, tailSec: Math.max(0, duration - clampedSeek) }
          : { leadSec: Math.max(0, origLead - clampedSeek), tailSec: origTail }),
      });
    }

    const startAnimTime = updates.startAnimTime ?? move.startAnimTime;
    const seekTime =
      Number.isFinite(startAnimTime) && startAnimTime > 0 && validDuration && startAnimTime < duration - 0.15
        ? startAnimTime
        : 0;
    return { updates, seekTime };
  }

  window.DshPetStageMoveSeek = Object.freeze({ resolve });
})();
