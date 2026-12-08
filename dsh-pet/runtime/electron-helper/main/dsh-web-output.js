'use strict';

const { validHttpUrl } = require('./dsh-web-target.js');

const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;

function cleanOutput(value) {
  return String(value || '')
    .replace(ANSI_RE, '')
    .replace(/\r/g, '');
}

function redactTokens(value) {
  return String(value || '').replace(/([?&#]token=)[^\s&"'<>]+/gi, '$1[redacted]');
}

function trimUrl(value) {
  return String(value || '').replace(/[),.;\]}'"]+$/g, '');
}

function extractDshWebUrl(text) {
  const clean = cleanOutput(text);
  const patterns = [/\bDSH_WEB_URL\s*=\s*(https?:\/\/[^\s"'<>]+)/i, /\bdsh web:\s*(https?:\/\/[^\s"'<>]+)/i];
  for (const pattern of patterns) {
    const match = pattern.exec(clean);
    if (!match) continue;
    const url = trimUrl(match[1]);
    if (validHttpUrl(url)) return url;
  }
  return null;
}

module.exports = { cleanOutput, extractDshWebUrl, redactTokens };
