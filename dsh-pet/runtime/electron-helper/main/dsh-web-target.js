'use strict';

const { readdirSync, readFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');

function validHttpUrl(value) {
  if (typeof value !== 'string' || !/^https?:[/][/]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function registeredDshWebUrl(env = process.env, pidAlive = isPidAlive) {
  const dshHome = env.DSH_HOME || join(homedir(), '.dsh');
  const registryDir = join(dshHome, 'dsh-pet', 'dsh-web-hosts');
  let files;
  try {
    files = readdirSync(registryDir);
  } catch {
    return null;
  }

  const records = [];
  for (const file of files) {
    if (!/^\d+\.json$/.test(file)) continue;
    try {
      const record = JSON.parse(readFileSync(join(registryDir, file), 'utf8'));
      const pid = Number(record?.pid);
      const url = String(record?.url || '');
      if (Number.isInteger(pid) && pid > 0 && pidAlive(pid) && validHttpUrl(url)) {
        records.push({ pid, url, updatedAt: Date.parse(record.updatedAt) || 0 });
      }
    } catch {
      // 正在原子更新或异常退出留下的记录不参与解析。
    }
  }
  records.sort((a, b) => b.updatedAt - a.updatedAt || b.pid - a.pid);
  return records[0]?.url || null;
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function resolveDshWebUrl({ openTarget, env = process.env } = {}) {
  const explicit = String(env.DSH_WEB_URL || '');
  if (validHttpUrl(explicit)) return explicit;
  const hostSite = String(env.DSH_PET_SITE_URL || '');
  if (openTarget === 'web' && validHttpUrl(hostSite)) return hostSite;
  const registered = registeredDshWebUrl(env);
  if (registered) return registered;
  return null;
}

module.exports = { registeredDshWebUrl, resolveDshWebUrl, validHttpUrl };
