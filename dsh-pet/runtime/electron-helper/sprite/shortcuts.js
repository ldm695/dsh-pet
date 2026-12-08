/**
 * 桌面宠物呼出快捷键：集中提供鼠标修饰键判定与菜单展示文案。
 *
 * 作为经典 script 在调用它的 sprite/input.js 与 sprite/menu.js 之前加载。
 * @module dsh-pet/runtime/electron-helper/sprite-shortcuts
 */
'use strict';

// macOS 上 Ctrl+左键会触发系统右键菜单，故使用 Cmd；其他平台使用 Ctrl。
const OPEN_SHORTCUT_HINT = /Mac/i.test(navigator.platform || navigator.userAgent) ? 'Cmd+左键' : 'Ctrl+左键';

/** 判断本次鼠标事件是否按住用于呼出 DSH 的修饰键。 */
const isOpenShortcut = (event) => !!(event && (event.ctrlKey || event.metaKey));
