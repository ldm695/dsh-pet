'use strict';

/** 托盘初始化前也保留控制端最新下发的图标路径。 */
function createTrayIconState(initialPath = '') {
  let currentPath = initialPath;
  return {
    getPath: () => currentPath,
    setPath(nextPath) {
      if (typeof nextPath !== 'string' || !nextPath || nextPath === currentPath) return false;
      currentPath = nextPath;
      return true;
    },
  };
}

module.exports = { createTrayIconState };
