/** 设置页确认弹窗脚本片段。 @module dsh-pet/src/standalone/settings-page/script/dialog-overlay */
export function dialogOverlayScript(): string {
  return `
/**
 * 弹出确认框。
 * @param options - 标题、正文、按钮文案与是否危险操作。
 * @returns 返回 confirm、immediate 或 false，分别表示确认、立即执行和取消。
 */
function confirmDialog(options) {
  const config = options || {};
  return new Promise((resolve) => {
    const mask = make('div', { class: 'dialogMask' });
    const panel = make('div', { class: 'dialog' });
    panel.setAttribute('role', 'alertdialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', config.title || '确认');
    const text = make('p', { class: 'dialogText', text: config.text || '' });
    // cancelLabel 传 null 表示只提示、不给取消：用于「不能删除最后一只」这类纯说明。
    const cancel =
      config.cancelLabel === null
        ? null
        : make('button', { type: 'button', class: 'btn', text: config.cancelLabel || '取消' });
    const confirm = make('button', {
      type: 'button',
      class: 'btn ' + (config.danger ? 'danger' : 'primary'),
      text: config.confirmLabel || '确定',
    });
    const immediate = config.immediateLabel
      ? make('button', { type: 'button', class: 'btn', text: config.immediateLabel })
      : null;
    const actions = make('div', { class: 'dialogActions' }, cancel ? [cancel, ...(immediate ? [immediate] : []), confirm] : [confirm]);
    panel.append(make('h2', { class: 'dialogTitle', text: config.title || '确认' }), text, actions);
    mask.append(panel);
    document.body.append(mask);

    function close(result) {
      document.removeEventListener('keydown', onKey, true);
      mask.remove();
      resolve(result);
    }

    function onKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(false);
        return;
      }
      if (event.key !== 'Tab' || !cancel) return;
      event.preventDefault();
      const focusables = [cancel, immediate, confirm].filter(Boolean);
      const index = focusables.indexOf(document.activeElement);
      const offset = event.shiftKey ? focusables.length - 1 : 1;
      focusables[(index + offset) % focusables.length].focus();
    }

    if (cancel) cancel.addEventListener('click', () => close(false));
    confirm.addEventListener('click', () => close('confirm'));
    immediate?.addEventListener('click', () => close('immediate'));
    mask.addEventListener('pointerdown', (event) => {
      if (event.target === mask) close(false);
    });
    document.addEventListener('keydown', onKey, true);
    confirm.focus();
  });
}

/** 关闭设置页时为未保存草稿提供保存 / 取消 / 放弃三种选择。 */
function unsavedChangesDialog() {
  return new Promise((resolve) => {
    const mask = make('div', { class: 'dialogMask' });
    const panel = make('div', { class: 'dialog unsavedDialog' });
    panel.setAttribute('role', 'alertdialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'unsaved-dialog-title');
    const title = make('h2', { class: 'dialogTitle', text: '有未提交的更改' });
    title.id = 'unsaved-dialog-title';
    const text = make('p', { class: 'dialogText', text: '是否先保存再退出？' });
    const save = make('button', { type: 'button', class: 'btn primary', text: '保存' });
    const cancel = make('button', { type: 'button', class: 'btn', text: '取消' });
    const discard = make('button', { type: 'button', class: 'btn danger', text: '放弃并退出' });
    const actions = make('div', { class: 'dialogActions unsavedDialogActions' }, [save, cancel, discard]);
    panel.append(title, text, actions);
    mask.append(panel);
    document.body.append(mask);

    function close(result) {
      document.removeEventListener('keydown', onKey, true);
      mask.remove();
      resolve(result);
    }

    function onKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close('cancel');
        return;
      }
      if (event.key !== 'Tab') return;
      event.preventDefault();
      const buttons = [save, cancel, discard];
      const index = buttons.indexOf(document.activeElement);
      buttons[(index + (event.shiftKey ? buttons.length - 1 : 1)) % buttons.length].focus();
    }

    save.addEventListener('click', () => close('save'));
    cancel.addEventListener('click', () => close('cancel'));
    discard.addEventListener('click', () => close('discard'));
    mask.addEventListener('pointerdown', (event) => {
      if (event.target === mask) close('cancel');
    });
    document.addEventListener('keydown', onKey, true);
    save.focus();
  });
}

/** 保存「桌面性能与兼容」需重启项前，提供保存并立即重启 / 保存稍后手动重启 / 取消更改三种选择。 */
function restartRequiredDialog(options) {
  const config = options || {};
  const canRestart = config.canRestart !== false;
  const changedItems = Array.isArray(config.changedItems) ? config.changedItems : [];
  const itemText = changedItems.length > 0 ? '你修改了「' + changedItems.join('」「') + '」，' : '你修改了桌面性能与兼容设置，';
  return new Promise((resolve) => {
    const mask = make('div', { class: 'dialogMask' });
    const panel = make('div', { class: 'dialog unsavedDialog' });
    panel.setAttribute('role', 'alertdialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'restart-dialog-title');
    const title = make('h2', { class: 'dialogTitle', text: '需要重启应用以生效' });
    title.id = 'restart-dialog-title';
    const text = make('p', {
      class: 'dialogText',
      text:
        itemText +
        (canRestart
          ? '需要重启应用才会生效。请选择如何处理本次保存：'
          : '需要重启应用才会生效（当前环境不支持自动重启，需手动重启）。'),
    });
    const restartBtn = canRestart
      ? make('button', { type: 'button', class: 'btn primary', text: '保存并立即重启' })
      : null;
    const saveLaterBtn = make('button', {
      type: 'button',
      class: canRestart ? 'btn' : 'btn primary',
      text: '保存，稍后手动重启',
    });
    const cancelBtn = make('button', { type: 'button', class: 'btn', text: '取消更改' });
    const buttons = restartBtn ? [restartBtn, saveLaterBtn, cancelBtn] : [saveLaterBtn, cancelBtn];
    const actions = make('div', { class: 'dialogActions unsavedDialogActions' }, buttons);
    panel.append(title, text, actions);
    mask.append(panel);
    document.body.append(mask);

    function close(result) {
      document.removeEventListener('keydown', onKey, true);
      mask.remove();
      resolve(result);
    }

    function onKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close('cancel-changes');
        return;
      }
      if (event.key !== 'Tab') return;
      event.preventDefault();
      const index = buttons.indexOf(document.activeElement);
      buttons[(index + (event.shiftKey ? buttons.length - 1 : 1)) % buttons.length].focus();
    }

    if (restartBtn) restartBtn.addEventListener('click', () => close('restart'));
    saveLaterBtn.addEventListener('click', () => close('save-later'));
    cancelBtn.addEventListener('click', () => close('cancel-changes'));
    mask.addEventListener('pointerdown', (event) => {
      if (event.target === mask) close('cancel-changes');
    });
    document.addEventListener('keydown', onKey, true);
    buttons[0].focus();
  });
}
`;
}
