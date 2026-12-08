/**
 * 桌面 Helper 的宿主存活判定与监测生命周期。
 *
 * Helper 的 stdout/stderr 是宿主给的管道，宿主一退出读端就消失，下一次写拿到 EPIPE；
 * 未挂监听的流错误会成为未捕获异常，而 Electron 的默认处理器只弹模态框、不退出。
 * 监测器通过注入的 app 和进程流接入 Electron，退出判定仍保持为无副作用纯函数。
 * @module dsh-pet/runtime/electron-helper/host-liveness
 */

'use strict';

/** 宿主存活探测间隔（ms）：宿主没了最多 2s 收敛，代价只是每 2s 一次 kill(pid, 0) */
const HOST_POLL_MS = 2000;

/**
 * 解析宿主 PID（DSH_PET_HOST_PID，宿主 spawn 时注入）。
 * 非法或未设返回 0，调用方据此不做探测——宁可留着一个桌宠等人来关，也不误退。
 */
function parseHostPid(raw) {
  const pid = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(pid) && pid > 0 ? pid : 0;
}

/**
 * 宿主进程是否确定已经不在了。
 *
 * `kill(pid, 0)` 只做存在性检查；只有 ESRCH 判「没了」，EPERM 等一律当存活，
 * pid 非法同样返回 false：这条判定必须宁可不退。
 *
 * @param hostPid - 宿主 PID（parseHostPid 的产物）。
 * @param kill - 可注入，便于单测。
 */
function hostIsGone(hostPid, kill = (pid, signal) => process.kill(pid, signal)) {
  if (!(hostPid > 0)) return false;
  try {
    kill(hostPid, 0);
    return false;
  } catch (error) {
    return Boolean(error) && error.code === 'ESRCH';
  }
}

/** 这次流错误是不是「管道对端没了」：EPIPE 与 ERR_STREAM_DESTROYED 都等于宿主已死。 */
function isBrokenPipeError(error) {
  const code = error && error.code;
  return code === 'EPIPE' || code === 'ERR_STREAM_DESTROYED';
}

/**
 * 注册宿主退出监测。管道错误与 PID 轮询共用单次退出门闩；DPI 探测子进程不参与 PID 轮询。
 *
 * @param {{ app: { exit(code: number): void }, hostPid?: unknown, dpiProbe?: boolean,
 *   streams?: NodeJS.EventEmitter[], setIntervalImpl?: typeof setInterval,
 *   clearIntervalImpl?: typeof clearInterval }} options
 */
function registerHostLiveness({
  app,
  hostPid: rawHostPid,
  dpiProbe = false,
  streams = [process.stdout, process.stderr],
  setIntervalImpl = setInterval,
  clearIntervalImpl = clearInterval,
}) {
  let hostGone = false;
  const exitForDeadHost = () => {
    if (hostGone) return;
    hostGone = true;
    app.exit(0);
  };
  const onStreamError = (error) => {
    if (isBrokenPipeError(error)) exitForDeadHost();
    // 其他流错误同样吞掉：Electron 默认处理会弹模态框。
  };
  for (const stream of streams) stream.on('error', onStreamError);

  const hostPid = parseHostPid(rawHostPid);
  const timer =
    !dpiProbe && hostPid > 0
      ? setIntervalImpl(() => {
          if (hostIsGone(hostPid)) exitForDeadHost();
        }, HOST_POLL_MS)
      : null;
  timer?.unref?.();

  return {
    dispose() {
      for (const stream of streams) stream.removeListener('error', onStreamError);
      if (timer !== null) clearIntervalImpl(timer);
    },
  };
}

module.exports = { HOST_POLL_MS, parseHostPid, hostIsGone, isBrokenPipeError, registerHostLiveness };
