'use strict';

/** 热重载前冲刷活动窗口中尚未送达宿主的姿态记忆。 */
async function flushWindowPoses(windowsIterable) {
  const tasks = [];
  for (const win of windowsIterable) {
    if (!win || win.isDestroyed() || win.webContents.isDestroyed() || win.webContents.isLoading()) continue;
    tasks.push(
      Promise.race([
        win.webContents
          .executeJavaScript('window.__dshPetFlushPose ? window.__dshPetFlushPose() : true')
          .catch(() => false),
        new Promise((resolve) => setTimeout(() => resolve(false), 300)),
      ]),
    );
  }
  await Promise.all(tasks);
}

module.exports = { flushWindowPoses };
