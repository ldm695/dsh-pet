'use strict';

const { join } = require('node:path');

const HANDOFF_SETTLE_MS = 1500;

/**
 * 桌面控制权仲裁发生变化时的系统通知文案与显示。
 * @module dsh-pet/runtime/electron-helper/main/control-handoff-notification
 */

/** 创建控制权切换通知器；短暂重连期间合并中间控制端，只提示最终接管者。 */
function createControlHandoffNotifier(Notification) {
  const surfaceLabels = {
    web: 'DeepSeek Harness 网页版插件',
    desktop: 'DeepSeek Harness 桌面版插件',
    standalone: '桌宠独立程序',
  };

  let timer = null;
  let pendingFrom = null;
  let pendingTo = null;

  function show(from, to) {
    const surfaceLabel = surfaceLabels[to?.surface];
    if (!surfaceLabels[from?.surface] || !surfaceLabel || from.surface === to.surface) return;
    if (!Notification?.isSupported?.()) {
      console.warn('[dsh-pet-desktop-helper] control handoff notification is not supported by this runtime');
      return;
    }
    try {
      new Notification({
        title: '桌宠控制端已切换',
        body: `桌面上的桌宠现在由「${surfaceLabel}」控制。`,
        icon: join(__dirname, '..', '..', '..', 'assets', 'pic', 'notify-done.png'),
      }).show();
    } catch (error) {
      console.warn('[dsh-pet-desktop-helper] control handoff notification failed:', String(error?.message || error));
    }
  }

  function flush() {
    timer = null;
    const from = pendingFrom;
    const to = pendingTo;
    pendingFrom = null;
    pendingTo = null;
    if (from && to) show(from, to);
  }

  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, HANDOFF_SETTLE_MS);
    timer.unref?.();
  }

  function notify(previous, next) {
    const from = surfaceLabels[previous?.surface] ? previous : null;
    const to = surfaceLabels[next?.surface] ? next : null;

    if (!pendingFrom && from) pendingFrom = from;
    pendingTo = to;

    if (pendingFrom && pendingTo && pendingFrom.surface === pendingTo.surface) {
      dispose();
      return;
    }
    if (pendingFrom) schedule();
  }

  function dispose() {
    if (timer) clearTimeout(timer);
    timer = null;
    pendingFrom = null;
    pendingTo = null;
  }

  return { notify, dispose };
}

module.exports = {
  createControlHandoffNotifier,
};
