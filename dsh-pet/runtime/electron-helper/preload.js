/**
 * preload 桥：向渲染端暴露窗口控制与跨窗碰撞的原语。
 *
 * 只做 IPC 转发，不持有状态、不做判定；翻转与判定都在主进程。依赖 Electron 的
 * contextBridge/ipcRenderer，频道名必须与主进程逐字一致。
 *
 * @module dsh-pet/runtime/electron-helper/preload
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petBridge', {
  setReducedMotionPreference(value) {
    ipcRenderer.send('pet:motion-preference', !!value);
  },
  onFullscreenVisibilityTransition(cb) {
    ipcRenderer.on('pet:fullscreen-visibility-transition', (_event, payload) => cb(payload));
  },
  onDisplayClipMask(cb) {
    ipcRenderer.on('pet:display-clip-mask', (_event, payload) => cb(payload));
  },
  onWindowVisibility(cb) {
    ipcRenderer.on('pet:window-visibility', (_event, payload) => cb(payload));
  },
  onControlAuthority(cb) {
    const listener = (_event, authority) => cb(authority);
    ipcRenderer.on('pet:control-authority', listener);
    return () => ipcRenderer.removeListener('pet:control-authority', listener);
  },
  completeDisplayClipTransition(id) {
    ipcRenderer.send('pet:display-clip-transition-complete', id);
  },
  completeFullscreenVisibilityTransition(id) {
    ipcRenderer.send('pet:fullscreen-transition-complete', id);
  },
  reconcileWorkStatus(agents, eligiblePetIds, stateCounter) {
    ipcRenderer.send('pet:work-status-snapshot', { agents, eligiblePetIds, stateCounter });
  },
  syncWorkStatusEligibility(eligiblePetIds) {
    ipcRenderer.send('pet:work-status-eligibility', { eligiblePetIds });
  },
  onWorkStatusAssignments(cb) {
    const listener = (_event, result) => cb(result);
    ipcRenderer.on('pet:work-status-assignments', listener);
    return () => ipcRenderer.removeListener('pet:work-status-assignments', listener);
  },
  getStateSnapshot() {
    return ipcRenderer.invoke('pet:get-state-snapshot');
  },
  onStateSnapshot(cb) {
    const listener = (_event, snapshot) => cb(snapshot);
    ipcRenderer.on('pet:state-snapshot', listener);
    return () => ipcRenderer.removeListener('pet:state-snapshot', listener);
  },
  showDshNotification(revision, data, notifyWhenFocused = false) {
    ipcRenderer.send('pet:dsh-notification', { revision, data, notifyWhenFocused: notifyWhenFocused === true });
  },
  // 宠物窗口逐帧跟随：x/y/width/height 是窗口内容区坐标（用于移动窗口），
  // boxX/boxY 是宠物包围盒左上角的工作区坐标——碰撞站场必须用包围盒，窗口坐标差半只宠物宽。
  // size/bottomPad 让静止宠物也登记进碰撞站场，vx/vy 是当前速度（静止/拖拽为 0）。
  // marginL/marginT 是窗口原点到本体原点的距离：上边距按气泡最大高度加高后四边不相等，
  // 窗口被系统钳回工作区后还会变大，主进程不能按「窗口宽/4」反推命中区，所以必须上报。
  setBounds(x, y, width, height, boxX, boxY, size, bottomPad, vx, vy, marginL, marginT) {
    ipcRenderer.send('pet:set-bounds', {
      x,
      y,
      width,
      height,
      boxX,
      boxY,
      size,
      bottomPad,
      vx,
      vy,
      marginL,
      marginT,
    });
  },
  // 点击穿透翻转：窗口默认整窗穿透，渲染端在光标进出身体命中区时上报。
  setInteractive(interactive) {
    ipcRenderer.send('pet:set-interactive', !!interactive);
  },
  // 我正在用这个窗口的鼠标输入（拖拽中/菜单开/弹窗开）。主进程光看光标与窗口位移分不清
  // 拖拽跟手与漫游/抛掷，而渲染端知道；busy 期间兜底通道绝不翻回穿透，否则输入链会断。
  // 只在状态翻转时发一次，不逐帧。
  setInputBusy(busy) {
    ipcRenderer.send('pet:input-busy', !!busy);
  },
  // 控件矩形：菜单/聊天框只让自己那块接收点击，其余透明区域继续穿透。
  setInputRegions(input) {
    ipcRenderer.send('pet:input-regions', input);
  },
  // 多级菜单空间不足时，主进程临时扩展当前宠物窗口；收起菜单后恢复原窗口矩形。
  expandMenuWindow() {
    return ipcRenderer.invoke('pet:menu-window-expand');
  },
  restoreMenuWindow() {
    return ipcRenderer.invoke('pet:menu-window-restore');
  },
  // 文本输入拿到 DOM 焦点时向主进程要一次系统键盘焦点：X11 上 DOM 焦点不等于 X 键盘焦点，
  // 窗口又是 showInactive 显示的，不要就一直打不了字（处理在 main/ipc.js）。
  requestKeyboardFocus() {
    ipcRenderer.send('pet:request-keyboard-focus');
  },
  // 查询独立 AI 服务是否就绪；认证令牌仅由主进程持有。
  standaloneAiReady() {
    return ipcRenderer.invoke('pet:standalone-ai-ready');
  },
  // 查询当前模式是否允许从桌面右键菜单退出整个应用，以及执行安全退出。
  canQuitApp() {
    return ipcRenderer.invoke('pet:can-quit');
  },
  quitApp() {
    ipcRenderer.send('pet:quit-app');
  },
  // 右键菜单「打开工作台」：来源宠物身份只用于独立设置页的预选。
  openDshSite(url, petContext) {
    ipcRenderer.send('pet:open-site', { url, ...(petContext ? { petContext } : {}) });
  },
  // 只把 DSH 主窗口提到前台：走应用自注册的 dsh:// 协议（单实例锁会让它聚焦），被别的窗口挡住也有效。
  // 主进程按宿主形态门控：只有桌面应用宿主才真发，web 形态下发它会把桌面版拉起来。
  focusDshHost() {
    ipcRenderer.send('pet:focus-host');
  },
  openDshDesktop() {
    ipcRenderer.send('pet:open-dsh-desktop');
  },
  openDshWeb() {
    ipcRenderer.send('pet:open-dsh-web');
  },
  // 截一帧桌面（宠物所在那块屏）：一次性读取，不建流、不留存。
  // 返回 { mediaType, data, width, height, bytes } 或 null（取不到画面）。
  captureScreen() {
    return ipcRenderer.invoke('pet:capture-screen');
  },
  // 宠物间碰撞（跨窗 broker）：位置与速度随 setBounds 捎带，主进程汇聚后广播；被撞方收 pet:hit 后按新初速抛出。
  onFlightStates(cb) {
    const listener = (_e, states) => cb(states);
    ipcRenderer.on('pet:flight-states', listener);
    return () => ipcRenderer.removeListener('pet:flight-states', listener);
  },
  reportCollide(targetId, vx, vy) {
    ipcRenderer.send('pet:collide-result', { targetId, vx, vy });
  },
  onPetHit(cb) {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('pet:hit', listener);
    return () => ipcRenderer.removeListener('pet:hit', listener);
  },
  stageClaimPets(petIds) {
    ipcRenderer.send('pet:stage-claim-pets', petIds);
  },
  stageUpdateRegions(payload) {
    ipcRenderer.send('pet:stage-regions', payload);
  },
  stageSetInteractive(interactive) {
    ipcRenderer.send('pet:stage-interactive', !!interactive);
  },
  stageTransferPet(payload) {
    ipcRenderer.send('pet:stage-transfer', payload);
  },
  onStageAdoptPet(cb) {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('pet:stage-adopt', listener);
    return () => ipcRenderer.removeListener('pet:stage-adopt', listener);
  },
  stageSendDragGhost(payload) {
    ipcRenderer.send('pet:stage-drag-ghost', payload);
  },
  onStageDragGhost(cb) {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('pet:stage-drag-ghost', listener);
    return () => ipcRenderer.removeListener('pet:stage-drag-ghost', listener);
  },
  stageSendGhostInput(payload) {
    ipcRenderer.send('pet:stage-ghost-input', payload);
  },
  onStageGhostInput(cb) {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('pet:stage-ghost-input', listener);
    return () => ipcRenderer.removeListener('pet:stage-ghost-input', listener);
  },
  stageUpdatePetState(payload) {
    ipcRenderer.send('pet:stage-pet-state', payload);
  },
  onStageFadePets(cb) {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('pet:stage-fade-pets', listener);
    return () => ipcRenderer.removeListener('pet:stage-fade-pets', listener);
  },
  onStageSyncPets(cb) {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('pet:stage-sync-pets', listener);
    return () => ipcRenderer.removeListener('pet:stage-sync-pets', listener);
  },
  onOccludedDisplays(cb) {
    const listener = (_event, indexes) => cb(indexes);
    ipcRenderer.on('pet:occluded-displays', listener);
    return () => ipcRenderer.removeListener('pet:occluded-displays', listener);
  },
  updateMoveTarget(point, claim = true, petId) {
    ipcRenderer.send('pet:move-target-update', { ...point, claim, ...(petId ? { petId } : {}) });
  },
  beginMoveTarget(payload) {
    ipcRenderer.send('pet:move-target-begin', payload);
  },
  endMoveTarget(payload) {
    ipcRenderer.send('pet:move-target-end', payload);
  },
  suspendMoveTarget(petId) {
    ipcRenderer.send('pet:move-target-suspend', petId ? { petId } : undefined);
  },
  setMoveTargetSleeping(sleeping, petId) {
    ipcRenderer.send('pet:move-target-sleeping', petId ? { sleeping: !!sleeping, petId } : !!sleeping);
  },
  setMoveTargetWorking(working, petId) {
    ipcRenderer.send('pet:move-target-working', petId ? { working: !!working, petId } : !!working);
  },
  requestMoveTargets() {
    ipcRenderer.send('pet:move-target-request');
  },
  onGroupCenterOverride(cb) {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('pet:group-center-override', listener);
    return () => ipcRenderer.removeListener('pet:group-center-override', listener);
  },
  onGroupingGather(cb) {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('pet:grouping-gather', listener);
    return () => ipcRenderer.removeListener('pet:grouping-gather', listener);
  },
  onMoveTargets(cb) {
    const listener = (_event, targets) => cb(targets);
    ipcRenderer.on('pet:move-target-snapshot', listener);
    return () => ipcRenderer.removeListener('pet:move-target-snapshot', listener);
  },
  // 显示器热更新：分辨率/缩放变化、插拔屏、旋转后主进程重算并推来桌面几何（屏幕坐标），
  // 渲染端就地重挂视口与边界。
  onDisplays(cb) {
    ipcRenderer.on('pet:displays', (e, geo) => cb(geo));
  },
  onTopologyPending(cb) {
    ipcRenderer.on('pet:topology-pending', (_e, pending) => cb(Boolean(pending)));
  },
  onExternalMove(cb) {
    ipcRenderer.on('pet:external-move', (_e, bounds) => cb(bounds));
  },
  onConfineToScreenChanged(cb) {
    ipcRenderer.on('pet:confine-to-screen-changed', (_e, enabled) => cb(Boolean(enabled)));
  },
  // 主进程兜底：宠物自己走开、或窗口被别的窗口接走时，渲染端收不到 mousemove，悬浮提示会一直亮着；
  // 主进程按光标轮询判定「刚离开身体」后通知这里收起。
  onPointerLeft(cb) {
    ipcRenderer.on('pet:pointer-left', () => cb());
  },
});
