'use strict';

const { StringDecoder } = require('node:string_decoder');

const MAX_FRAME_BYTES = 64 * 1024 * 1024;

/** 将控制协议消息编码为受大小限制的换行 JSON 帧。 */
function encodeJsonLineFrame(message) {
  const frame = `${JSON.stringify(message)}\n`;
  return Buffer.byteLength(frame) > MAX_FRAME_BYTES ? null : frame;
}

/** 为单个套接字创建 UTF-8 换行 JSON 解码器；帧无效或超限时抛错，由套接字所有者断开连接。 */
function createJsonLineDecoder() {
  const decoder = new StringDecoder('utf8');
  let buffer = '';

  return (chunk, onMessage) => {
    buffer += decoder.write(chunk);
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      if (Buffer.byteLength(line) > MAX_FRAME_BYTES) throw new RangeError('control frame exceeds size limit');
      onMessage(JSON.parse(line));
    }
    if (Buffer.byteLength(buffer) > MAX_FRAME_BYTES) throw new RangeError('control frame exceeds size limit');
  };
}

module.exports = { createJsonLineDecoder, encodeJsonLineFrame };
