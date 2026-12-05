'use strict';

/** 在单进程多宠物窗口下按共享状态 revision 去重，确保同一条 DSH 通知只弹一次。 */
function createNotificationRevisionGate() {
  const seen = new Set();
  return {
    claim(revision) {
      if (!Number.isSafeInteger(revision) || revision <= 0 || seen.has(revision)) return false;
      seen.add(revision);
      return true;
    },
  };
}

module.exports = { createNotificationRevisionGate };
