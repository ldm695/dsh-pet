'use strict';

/** 创建按窗口渲染进程校验的过渡完成等待器。 */
function createTransitionWaiter(fallbackGraceMs = 140) {
  const waiters = new Map();
  return {
    wait(win, id, durationMs) {
      return new Promise((resolve) => {
        const timer = setTimeout(
          () => {
            waiters.delete(id);
            resolve();
          },
          Math.max(350, durationMs + fallbackGraceMs),
        );
        waiters.set(id, { rendererId: win.webContents.id, timer, resolve });
      });
    },
    resolveById(id) {
      const waiter = waiters.get(id);
      if (!waiter) return;
      clearTimeout(waiter.timer);
      waiters.delete(id);
      waiter.resolve();
    },
    onComplete(event, id) {
      const waiter = waiters.get(id);
      if (!waiter || waiter.rendererId !== event.sender.id) return;
      clearTimeout(waiter.timer);
      waiters.delete(id);
      waiter.resolve();
    },
  };
}

module.exports = { createTransitionWaiter };
