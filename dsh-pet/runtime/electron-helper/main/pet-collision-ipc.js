'use strict';

const { sendToWindow } = require('./window-send.js');

/** 注册跨窗碰撞结果通道，只接受宠物窗口上报的有效目标与动量。 */
function registerPetCollisionIpc({ ipcMain, petWindows, isPetSender }) {
  ipcMain.on('pet:collide-result', (event, payload) => {
    if (!isPetSender(event)) return;
    const targetId = payload && typeof payload === 'object' ? String(payload.targetId || '') : '';
    const vx = Number(payload?.vx);
    const vy = Number(payload?.vy);
    if (!targetId || !Number.isFinite(vx) || !Number.isFinite(vy)) return;
    const targetWin = petWindows.state.windows.get(targetId);
    sendToWindow(targetWin, 'pet:hit', { targetId, vx, vy });
  });
}

module.exports = { registerPetCollisionIpc };
