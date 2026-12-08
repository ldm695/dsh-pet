'use strict';
/**
 * 进程级多宠工作状态 1v1 分配协调器：
 * 收集各宠物窗口上报的合格宠物清单（桌面可见、清醒且开启工作状态联动）与最新 agents 快照，
 * 经共享层 WorkStatusAssignmentManager 统一分配后通过安全 IPC 广播到全部存活窗口。
 * @module dsh-pet/runtime/electron-helper/main/work-status
 */
const { WorkStatusAssignmentManager } = require('../shared-core.js');
const { sendToWindow } = require('./window-send.js');
const { liveSenderWindow } = require('./ipc-sender-window.js');

const STAGE_TRANSFER_HOLD_MS = 2_000;

function createWorkStatusAssignments({ app, BrowserWindow, ipcMain, petWindows, random }) {
  const manager = new WorkStatusAssignmentManager(random);
  const eligiblePetIdsByRenderer = new Map();
  const stageTransferTimers = new Map();
  let sourceRendererId = null;
  let latestAgents = [];
  let latestStateCounter = -1;

  function allPetWindows() {
    return typeof petWindows.uniqueWindows === 'function'
      ? petWindows.uniqueWindows()
      : [...new Set(petWindows.state.windows.values())];
  }

  function broadcast() {
    const eligiblePetIds = [
      ...new Set([...eligiblePetIdsByRenderer.values()].flat().concat([...stageTransferTimers.keys()])),
    ];
    const result = manager.reconcile(latestAgents, eligiblePetIds);
    const payload = { agents: latestAgents, ...result };
    for (const target of allPetWindows()) {
      sendToWindow(target, 'pet:work-status-assignments', payload);
    }
  }

  function resolveOwnedEligible(event, rawEligiblePetIds) {
    const sourceWindow = liveSenderWindow(BrowserWindow, event);
    if (!sourceWindow) return null;
    const windows = [...petWindows.state.windows.entries()];
    const ownedPetIds = new Set(windows.filter(([, win]) => win === sourceWindow).map(([petId]) => petId));
    const isKnownStage = petWindows.isStageMode === true && allPetWindows().includes(sourceWindow);
    if (ownedPetIds.size === 0 && !isKnownStage) return null;
    if (!Array.isArray(rawEligiblePetIds)) return null;
    return rawEligiblePetIds.filter((petId) => typeof petId === 'string' && ownedPetIds.has(petId));
  }

  function acceptSnapshot(event, snapshot) {
    if (!Array.isArray(snapshot?.agents)) return;
    const eligiblePetIds = resolveOwnedEligible(event, snapshot?.eligiblePetIds);
    if (eligiblePetIds === null) return;

    eligiblePetIdsByRenderer.set(event.sender.id, eligiblePetIds);
    if (Number.isSafeInteger(snapshot.stateCounter) && snapshot.stateCounter >= 0) {
      if (snapshot.stateCounter >= latestStateCounter) {
        latestStateCounter = snapshot.stateCounter;
        latestAgents = snapshot.agents;
        sourceRendererId = event.sender.id;
      }
    } else if (sourceRendererId === null || sourceRendererId === event.sender.id) {
      sourceRendererId = event.sender.id;
      latestAgents = snapshot.agents;
    }
    broadcast();
  }

  function acceptEligibility(event, payload) {
    const eligiblePetIds = resolveOwnedEligible(event, payload?.eligiblePetIds);
    if (eligiblePetIds === null) return;
    eligiblePetIdsByRenderer.set(event.sender.id, eligiblePetIds);
    finishStageTransfersOwnedBy(liveSenderWindow(BrowserWindow, event));
    broadcast();
  }

  function beginStageTransfer(petId) {
    if (typeof petId !== 'string' || !petId) return false;
    if (stageTransferTimers.has(petId)) return true;
    const isEligible = [...eligiblePetIdsByRenderer.values()].some((ids) => ids.includes(petId));
    if (!isEligible) return false;

    // 两个舞台窗分别上报资格，交接间隙暂留原资格以维持同一只宠物的工作状态分配。
    const transfer = { claimed: false, timer: setTimeout(() => finishStageTransfer(petId), STAGE_TRANSFER_HOLD_MS) };
    stageTransferTimers.set(petId, transfer);
    broadcast();
    return true;
  }

  function finishStageTransfer(petId) {
    if (!clearStageTransfer(petId)) return false;
    broadcast();
    return true;
  }

  function clearStageTransfer(petId) {
    if (!stageTransferTimers.has(petId)) return false;
    clearTimeout(stageTransferTimers.get(petId).timer);
    stageTransferTimers.delete(petId);
    return true;
  }

  function markStageClaimed(ownerWindow, petIds) {
    if (!ownerWindow || !Array.isArray(petIds)) return;
    const claimedPetIds = new Set(petIds.filter((petId) => typeof petId === 'string'));
    for (const [petId, transfer] of stageTransferTimers) {
      if (claimedPetIds.has(petId) && petWindows.state.windows.get(petId) === ownerWindow) transfer.claimed = true;
    }
  }

  function finishStageTransfersOwnedBy(ownerWindow) {
    if (!ownerWindow) return;
    let changed = false;
    for (const [petId, transfer] of stageTransferTimers) {
      if (!transfer.claimed || petWindows.state.windows.get(petId) !== ownerWindow) continue;
      clearTimeout(transfer.timer);
      stageTransferTimers.delete(petId);
      changed = true;
    }
    return changed;
  }

  function clearStageTransfers() {
    for (const transfer of stageTransferTimers.values()) clearTimeout(transfer.timer);
    stageTransferTimers.clear();
  }

  function releaseRenderer(rendererId) {
    if (!eligiblePetIdsByRenderer.has(rendererId) && sourceRendererId !== rendererId) return;
    eligiblePetIdsByRenderer.delete(rendererId);
    if (sourceRendererId === rendererId) sourceRendererId = null;
    if (eligiblePetIdsByRenderer.size === 0) {
      latestStateCounter = -1;
      latestAgents = [];
    }
    broadcast();
  }

  function removePet(petId) {
    if (typeof petId !== 'string' || !petId) return;
    const transferFinished = clearStageTransfer(petId);
    let changed = false;
    for (const [rendererId, ids] of eligiblePetIdsByRenderer) {
      const filtered = ids.filter((id) => id !== petId);
      if (filtered.length !== ids.length) {
        eligiblePetIdsByRenderer.set(rendererId, filtered);
        changed = true;
      }
    }
    if (changed || transferFinished) broadcast();
  }

  /** 控制权切换到另一宿主时清空旧宿主留下的多来源工作状态与计数器，并广播释放全部已分配宠物。 */
  function reset() {
    clearStageTransfers();
    latestAgents = [];
    latestStateCounter = -1;
    sourceRendererId = null;
    broadcast();
  }

  const onContentsCreated = (_event, contents) => {
    contents.once('destroyed', () => releaseRenderer(contents.id));
  };
  ipcMain.on('pet:work-status-snapshot', acceptSnapshot);
  ipcMain.on('pet:work-status-eligibility', acceptEligibility);
  app.on('web-contents-created', onContentsCreated);

  return {
    beginStageTransfer,
    finishStageTransfer,
    markStageClaimed,
    removePet,
    reset,
    dispose() {
      ipcMain.removeListener('pet:work-status-snapshot', acceptSnapshot);
      ipcMain.removeListener('pet:work-status-eligibility', acceptEligibility);
      app.removeListener('web-contents-created', onContentsCreated);
      clearStageTransfers();
      for (const rendererId of [...eligiblePetIdsByRenderer.keys()]) releaseRenderer(rendererId);
    },
  };
}

module.exports = { createWorkStatusAssignments };
