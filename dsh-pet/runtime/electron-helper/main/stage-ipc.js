'use strict';
/**
 * 每屏舞台 renderer 的 IPC 注册器；窗口归属与工作状态移交仍由注入的窗口协调器负责。
 * @module dsh-pet/runtime/electron-helper/main/stage-ipc
 */
const { liveSenderWindow } = require('./ipc-sender-window.js');

/** 注册舞台认领、交互区域与跨屏移交通道。 */
function registerStageIpc({ ipcMain, BrowserWindow, petWindows, workStatusAssignments }) {
  if (!petWindows.isStageMode) return;

  ipcMain.on('pet:stage-claim-pets', (event, petIds) => {
    const win = liveSenderWindow(BrowserWindow, event);
    if (!win) return;
    petWindows.claimStagePets(win, petIds);
    workStatusAssignments?.markStageClaimed(win, petIds);
  });
  ipcMain.on('pet:stage-regions', (event, payload) => {
    const win = liveSenderWindow(BrowserWindow, event);
    if (win) petWindows.updateStageRegions(win, payload);
  });
  ipcMain.on('pet:stage-interactive', (event, interactive) => {
    const win = liveSenderWindow(BrowserWindow, event);
    if (win) petWindows.setWindowIgnore(win, !interactive);
  });
  ipcMain.on('pet:stage-transfer', (event, payload) => {
    const win = liveSenderWindow(BrowserWindow, event);
    if (!win) return;
    const petId = typeof payload?.petId === 'string' ? payload.petId : '';
    const held = workStatusAssignments?.beginStageTransfer(petId) === true;
    const transferred = petWindows.transferPet(win, payload);
    if (!transferred && held) workStatusAssignments.finishStageTransfer(petId);
  });
  ipcMain.on('pet:stage-drag-ghost', (event, payload) => {
    const win = liveSenderWindow(BrowserWindow, event);
    if (win) petWindows.relayDragGhost(win, payload);
  });
  ipcMain.on('pet:stage-ghost-input', (event, payload) => {
    const win = liveSenderWindow(BrowserWindow, event);
    if (win) petWindows.relayGhostInput(win, payload);
  });
  ipcMain.on('pet:stage-pet-state', (event, payload) => {
    const win = liveSenderWindow(BrowserWindow, event);
    const petId = typeof payload?.petId === 'string' ? payload.petId : '';
    if (!win || !petId || petWindows.state.windows.get(petId) !== win) return;
    petWindows.updatePetState(petId, {
      x: Number(payload.x) || 0,
      y: Number(payload.y) || 0,
      size: Number(payload.size) || 0,
      bottomPad: Number(payload.bottomPad) || 0,
      vx: Number(payload.vx) || 0,
      vy: Number(payload.vy) || 0,
    });
  });
}

module.exports = { registerStageIpc };
