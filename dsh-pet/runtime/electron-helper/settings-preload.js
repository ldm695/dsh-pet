'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Limited bridge for the standalone settings page. It exposes grouping-center actions only;
 * no Node, filesystem, token, or general IPC surface reaches page code.
 */
contextBridge.exposeInMainWorld('dshPetGrouping', {
  refresh(intervalSec, theme, confineToScreen, groupingEnabled) {
    return ipcRenderer.invoke('pet:grouping-center-refresh', { intervalSec, theme, confineToScreen, groupingEnabled });
  },
  pick(intervalSec, theme, confineToScreen, fontFamily, applyToSettingsPage, groupingEnabled) {
    return ipcRenderer.invoke('pet:grouping-center-pick', {
      intervalSec,
      theme,
      confineToScreen,
      fontFamily,
      applyToSettingsPage,
      groupingEnabled,
    });
  },
  showCenter(fixedCenterEnabled, fixedCenter) {
    return ipcRenderer.invoke('pet:grouping-center-show', { fixedCenterEnabled, fixedCenter });
  },
  gather(options = {}) {
    return ipcRenderer.invoke('pet:grouping-gather', options);
  },
});

contextBridge.exposeInMainWorld('dshPetSettings', {
  configSaved() {
    ipcRenderer.send('pet:settings-config-saved');
  },
  applyConfig() {
    return ipcRenderer.invoke('pet:settings-apply-config');
  },
  restartApp() {
    return ipcRenderer.invoke('pet:settings-restart-app');
  },
  consumeConfineAutoDisabledNotice() {
    return ipcRenderer.invoke('pet:settings-consume-confine-notice');
  },
  onConfineAutoDisabled(cb) {
    ipcRenderer.on('pet:settings-confine-auto-disabled', () => cb());
  },
  getAutoStartStatus() {
    return ipcRenderer.invoke('pet:settings-get-auto-start');
  },
  setAutoStartEnabled(enabled) {
    return ipcRenderer.invoke('pet:settings-set-auto-start', enabled);
  },
  importPetPack(existingIds) {
    return ipcRenderer.invoke('pet:settings-import-pack', existingIds);
  },
  removePetPack(entry) {
    return ipcRenderer.invoke('pet:settings-remove-pack', entry);
  },
});
