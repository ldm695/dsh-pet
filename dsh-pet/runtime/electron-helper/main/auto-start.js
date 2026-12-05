'use strict';

const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { TextDecoder } = require('node:util');

const TASK_NAME = 'DSHPet-AutoStart';

function autoStartTaskName() {
  return TASK_NAME;
}

function resolveAutoStartDisplayName(displayName) {
  if (typeof displayName === 'string' && displayName.trim()) return displayName.trim();
  return 'DSH Pet';
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function defaultUserId() {
  const domain = typeof process.env.USERDOMAIN === 'string' ? process.env.USERDOMAIN.trim() : '';
  const user = typeof process.env.USERNAME === 'string' ? process.env.USERNAME.trim() : '';
  if (domain && user) return `${domain}\\${user}`;
  if (user) return user;
  try {
    return os.userInfo().username || '';
  } catch {
    return '';
  }
}

/**
 * 解析用于开机自启动的打包版 exe 路径与工作目录。
 * 不兼容未打包的开发态启动。
 */
function resolveAutoStartLaunchSpec({ execPath, isPackaged }) {
  if (isPackaged !== true) {
    return { ok: false, message: '仅已打包的桌面应用可用。' };
  }
  const trimmed = typeof execPath === 'string' ? execPath.trim() : '';
  if (!trimmed || !/\.exe$/i.test(trimmed)) {
    return { ok: false, message: '仅支持通过已打包的 .exe 可执行文件配置开机自启动。' };
  }
  return {
    ok: true,
    command: trimmed,
    workingDirectory: path.dirname(trimmed),
  };
}

/**
 * 构造 Task Scheduler 2.0 XML：
 * - LogonTrigger + InteractiveToken + LeastPrivilege，普通用户免 UAC 注册；
 * - 关闭电池拦截与 72 小时自动终止限制，避免笔记本拔电或长驻桌面被系统杀掉。
 */
function buildAutoStartTaskXml({ userId, description, command, workingDirectory }) {
  const userLine = userId ? `      <UserId>${escapeXml(userId)}</UserId>` : null;
  const cwdLine = workingDirectory ? `      <WorkingDirectory>${escapeXml(workingDirectory)}</WorkingDirectory>` : null;
  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <RegistrationInfo>',
    `    <Description>${escapeXml(description)}</Description>`,
    '  </RegistrationInfo>',
    '  <Triggers>',
    '    <LogonTrigger>',
    '      <Enabled>true</Enabled>',
    userLine,
    '    </LogonTrigger>',
    '  </Triggers>',
    '  <Principals>',
    '    <Principal id="Author">',
    userLine,
    '      <LogonType>InteractiveToken</LogonType>',
    '      <RunLevel>LeastPrivilege</RunLevel>',
    '    </Principal>',
    '  </Principals>',
    '  <Settings>',
    '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <AllowHardTerminate>false</AllowHardTerminate>',
    '    <StartWhenAvailable>true</StartWhenAvailable>',
    '    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>',
    '    <IdleSettings>',
    '      <StopOnIdleEnd>false</StopOnIdleEnd>',
    '      <RestartOnIdle>false</RestartOnIdle>',
    '    </IdleSettings>',
    '    <AllowStartOnDemand>true</AllowStartOnDemand>',
    '    <Enabled>true</Enabled>',
    '    <Hidden>false</Hidden>',
    '    <RunOnlyIfIdle>false</RunOnlyIfIdle>',
    '    <WakeToRun>false</WakeToRun>',
    '    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>',
    '    <Priority>7</Priority>',
    '  </Settings>',
    '  <Actions Context="Author">',
    '    <Exec>',
    `      <Command>${escapeXml(command)}</Command>`,
    cwdLine,
    '    </Exec>',
    '  </Actions>',
    '</Task>',
  ]
    .filter((line) => line !== null)
    .join('\r\n');
}

function decodeProcessBuffer(buf) {
  if (!buf || buf.length === 0) return '';
  if (Buffer.isBuffer(buf)) {
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
      return buf
        .subarray(2)
        .toString('utf16le')
        .replace(/^\uFEFF/, '')
        .trim();
    }
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      return buf.subarray(3).toString('utf8').trim();
    }
    try {
      const utf8Text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
      return utf8Text.replace(/^\uFEFF/, '').trim();
    } catch {
      try {
        return new TextDecoder('gb18030', { fatal: false }).decode(buf).trim();
      } catch {
        return buf.toString('utf8').trim();
      }
    }
  }
  return String(buf)
    .replace(/^\uFEFF/, '')
    .trim();
}

function parseAutoStartTaskEnabled(xmlText) {
  const normalized = String(xmlText || '');
  const settingsMatch = normalized.match(/<Settings\b[^>]*>([\s\S]*?)<\/Settings>/i);
  if (settingsMatch && /<Enabled>\s*false\s*<\/Enabled>/i.test(settingsMatch[1])) {
    return false;
  }
  const triggerMatch = normalized.match(/<LogonTrigger\b[^>]*>([\s\S]*?)<\/LogonTrigger>/i);
  if (triggerMatch && /<Enabled>\s*false\s*<\/Enabled>/i.test(triggerMatch[1])) {
    return false;
  }
  return true;
}

function defaultRunSchtasks(args) {
  return new Promise((resolve) => {
    execFile(
      'schtasks.exe',
      args,
      { windowsHide: true, encoding: 'buffer', maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error && typeof error.code === 'number' ? error.code : error ? 1 : 0;
        resolve({
          code,
          stdout: decodeProcessBuffer(stdout),
          stderr: decodeProcessBuffer(stderr),
        });
      },
    );
  });
}

function formatSchtasksError(prefix, code, detail) {
  const cleanDetail = String(detail || '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleanDetail ? `${prefix}（退出码 ${code}）：${cleanDetail}` : `${prefix}（退出码 ${code}）。`;
}

function encodeUtf16LeXml(xml) {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]);
}

function createAutoStartController({
  platform = process.platform,
  appMode = false,
  displayName,
  isPackaged = false,
  execPath = process.execPath,
  userId = defaultUserId(),
  runSchtasks = defaultRunSchtasks,
  writeFileSync = require('node:fs').writeFileSync,
  unlinkSync = require('node:fs').unlinkSync,
  tmpDir = os.tmpdir(),
} = {}) {
  const supported = platform === 'win32' && appMode === true;
  const launchCheck = resolveAutoStartLaunchSpec({ execPath, isPackaged });
  const available = supported && launchCheck.ok;
  const taskName = autoStartTaskName();
  const resolvedDisplayName = resolveAutoStartDisplayName(displayName);

  async function getStatus() {
    if (!supported) return { supported: false, available: false, enabled: false };
    if (!available) return { supported: true, available: false, enabled: false };
    const result = await runSchtasks(['/Query', '/TN', taskName, '/XML']);
    if (result.code !== 0) return { supported: true, available: true, enabled: false };
    return { supported: true, available: true, enabled: parseAutoStartTaskEnabled(result.stdout) };
  }

  async function setEnabled(enabled) {
    if (!supported) {
      return { ok: false, enabled: false, message: '仅支持 Windows 独立桌面应用配置开机自启动。' };
    }
    if (!available) {
      return { ok: false, enabled: false, message: launchCheck.message };
    }
    if (enabled !== true) {
      const existing = await runSchtasks(['/Query', '/TN', taskName]);
      if (existing.code !== 0) return { ok: true, enabled: false };
      const deleted = await runSchtasks(['/Delete', '/TN', taskName, '/F']);
      if (deleted.code !== 0) {
        return {
          ok: false,
          enabled: true,
          message: formatSchtasksError('关闭开机自启动失败', deleted.code, deleted.stderr || deleted.stdout),
        };
      }
      return { ok: true, enabled: false };
    }

    const xml = buildAutoStartTaskXml({
      userId,
      description: `${resolvedDisplayName} 开机自动启动`,
      command: launchCheck.command,
      workingDirectory: launchCheck.workingDirectory,
    });
    const xmlFile = path.join(tmpDir, `dsh-pet-autostart-${process.pid}-${Date.now()}.xml`);
    try {
      writeFileSync(xmlFile, encodeUtf16LeXml(xml));
      const created = await runSchtasks(['/Create', '/TN', taskName, '/XML', xmlFile, '/F']);
      if (created.code !== 0) {
        return {
          ok: false,
          enabled: false,
          message: formatSchtasksError('创建开机自启动任务计划失败', created.code, created.stderr || created.stdout),
        };
      }
      return { ok: true, enabled: true };
    } finally {
      try {
        unlinkSync(xmlFile);
      } catch {
        /* ignore temp cleanup errors */
      }
    }
  }

  return { getStatus, setEnabled };
}

module.exports = {
  autoStartTaskName,
  buildAutoStartTaskXml,
  createAutoStartController,
  decodeProcessBuffer,
  parseAutoStartTaskEnabled,
  resolveAutoStartDisplayName,
  resolveAutoStartLaunchSpec,
};
