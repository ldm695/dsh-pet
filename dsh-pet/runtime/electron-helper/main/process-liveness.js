'use strict';

/** 判断当前进程是否仍可访问指定的正整数 PID。 */
function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

module.exports = { isPidAlive };
