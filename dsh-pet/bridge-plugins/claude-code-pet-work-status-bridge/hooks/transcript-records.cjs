'use strict';

/** 解析 transcript 记录时间；无效时使用调用方给定的当前时间。 */
function transcriptTimestamp(record, fallback = Date.now()) {
  const parsed = Date.parse(record?.timestamp);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function textValues(value, output = []) {
  if (typeof value === 'string') {
    output.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) textValues(item, output);
  } else if (value && typeof value === 'object') {
    if (value.type === 'text' && typeof value.text === 'string') output.push(value.text);
    else if (value.type !== 'tool_result') {
      for (const [key, item] of Object.entries(value)) {
        if (key !== 'tool_use' && key !== 'tool_input') textValues(item, output);
      }
    }
  }
  return output;
}

/** 判断 transcript 记录是否为 Claude Code 的用户中断标记。 */
function isInterruptTranscriptRecord(record) {
  if (record?.type !== 'user') return false;
  const message = record.message;
  if (!message || typeof message !== 'object') return false;
  const values = textValues(message.content);
  return values.some((value) => /^\[Request interrupted by user(?: for tool use)?\]$/.test(value.trim()));
}

/** 判断记录是否表示中断后的新用户输入。 */
function isSubsequentUserPromptRecord(record) {
  if (record?.type !== 'user' || record?.message?.role !== 'user') return false;
  const content = record.message.content;
  if (typeof content === 'string') return true;
  return Array.isArray(content) && content.some((item) => item?.type === 'text' && typeof item.text === 'string');
}

module.exports = { transcriptTimestamp, isInterruptTranscriptRecord, isSubsequentUserPromptRecord };
