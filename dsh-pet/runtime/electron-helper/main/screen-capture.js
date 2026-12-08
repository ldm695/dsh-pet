'use strict';
/** 将单帧桌面截图限定在请求窗口所在显示器，并返回 JPEG 数据。 */
const { liveSenderWindow } = require('./ipc-sender-window.js');

/** 注册桌面截图 IPC；仅允许注册过的桌宠窗口调用。 */
function registerScreenCaptureIpc({ ipcMain, BrowserWindow, desktopCapturer, screen, isPetSender }) {
  ipcMain.handle('pet:capture-screen', async (event) => {
    if (!isPetSender(event)) return null;
    const win = liveSenderWindow(BrowserWindow, event);
    const display = win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
    const scale = display.scaleFactor || 1;
    const size = {
      width: Math.max(1, Math.min(4096, Math.round(display.size.width * scale))),
      height: Math.max(1, Math.min(4096, Math.round(display.size.height * scale))),
    };
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    // Electron 的 display_id 为字符串；屏幕匹配失败时退回首个来源，避免点击无响应。
    const source = sources.find((item) => String(item.display_id) === String(display.id)) ?? sources[0];
    if (!source || source.thumbnail.isEmpty()) return null;
    const thumbnail = source.thumbnail;
    const { width, height } = thumbnail.getSize();
    const data = thumbnail.toJPEG(85).toString('base64');
    return { mediaType: 'image/jpeg', data, width, height, bytes: Math.floor((data.length * 3) / 4) };
  });
}

module.exports = { registerScreenCaptureIpc };
