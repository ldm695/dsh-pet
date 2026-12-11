import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const {
  NOTIFICATION_ONLY_FLAG,
  buildAppUserModelIdRegistryArgs,
  buildNotificationShortcutDetails,
  ensureWindowsNotificationIdentity,
  installWindowsNotificationIdentity,
  materializeNotificationIcon,
  notificationShortcutPathFor,
  removeDefaultElectronShortcut,
  resolveNotificationIconSource,
  resolveProductName,
} = require('../../runtime/electron-helper/main/notification-identity.js');

function tempRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pet-identity-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function createPackageTree(t) {
  const root = tempRoot(t);
  const helperDir = join(root, 'runtime', 'electron-helper');
  mkdirSync(helperDir, { recursive: true });
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ icon: 'assets/logo.png' }));
  writeFileSync(join(root, 'assets', 'logo.png'), 'png');
  writeFileSync(join(root, 'assets', 'tray.ico'), 'ico');
  return { root, helperDir };
}

test('显式通知图标优先于托盘解析', (t) => {
  const { root, helperDir } = createPackageTree(t);
  const explicit = join(root, 'explicit.ico');
  writeFileSync(explicit, 'explicit');

  assert.equal(
    resolveNotificationIconSource({
      helperDir,
      env: { DSH_PET_NOTIFICATION_ICON: explicit },
      platform: 'win32',
    }),
    explicit,
  );
  assert.equal(
    resolveNotificationIconSource({ helperDir, env: {}, platform: 'win32' }),
    join(root, 'assets', 'tray.ico'),
  );
});

test('通知图标优先使用高分辨率应用图标', (t) => {
  const { root, helperDir } = createPackageTree(t);
  const appIcon = join(root, 'assets', 'logo.png');
  assert.equal(
    resolveNotificationIconSource({ helperDir, env: { DSH_PET_APP_ICON: appIcon }, platform: 'win32' }),
    appIcon,
  );
});

test('物化图标使用内容哈希且可重复调用', (t) => {
  const root = tempRoot(t);
  const source = join(root, 'tray.ico');
  writeFileSync(source, 'icon-bytes');
  const destDir = join(root, 'out');

  const first = materializeNotificationIcon({ sourcePath: source, destDir });
  const second = materializeNotificationIcon({ sourcePath: source, destDir });

  assert.equal(first, second);
  assert.match(first, /notification-[0-9a-f]{16}\.ico$/);
  assert.equal(readFileSync(first, 'utf8'), 'icon-bytes');
});

test('注册表参数包含 DisplayName 与 IconUri', () => {
  const args = buildAppUserModelIdRegistryArgs({
    aumid: 'cloud.pc2005.dsh-pet.desktop-helper',
    displayName: 'DSH Pet',
    iconUri: 'C:\\icons\\notification.ico',
  });

  assert.equal(args.length, 2);
  assert.deepEqual(args[0].slice(0, 5), [
    'add',
    'HKCU\\Software\\Classes\\AppUserModelId\\cloud.pc2005.dsh-pet.desktop-helper',
    '/v',
    'DisplayName',
    '/t',
  ]);
  assert.ok(args[0].includes('DSH Pet'));
  assert.ok(args[1].includes('IconUri'));
  assert.ok(args[1].includes('C:\\icons\\notification.ico'));
});

test('快捷方式详情带通知专用早退参数', () => {
  const details = buildNotificationShortcutDetails({
    execPath: 'C:\\electron.exe',
    helperMain: 'C:\\helper\\main.js',
    iconPath: 'C:\\icons\\notification.ico',
    aumid: 'cloud.pc2005.dsh-pet.desktop-helper',
  });

  assert.equal(details.target, 'C:\\electron.exe');
  assert.ok(details.args.includes(NOTIFICATION_ONLY_FLAG));
  assert.equal(details.appUserModelId, 'cloud.pc2005.dsh-pet.desktop-helper');
  assert.equal(details.icon, 'C:\\icons\\notification.ico');
  assert.match(notificationShortcutPathFor('C:\\appdata'), /DSH Pet Notifications\.lnk$/);
});

test('产品名按显式注入、私有包字段、EXE 名、默认值依次回退', () => {
  assert.equal(
    resolveProductName({
      env: { DSH_PET_PRODUCT_NAME: 'EnvName' },
      packageMetadata: { dshPetProductName: 'PackageName' },
      appMode: true,
      execPath: 'C:\\ExeName.exe',
    }),
    'EnvName',
  );
  assert.equal(
    resolveProductName({
      env: {},
      packageMetadata: { dshPetProductName: 'PackageName' },
      appMode: true,
      execPath: 'C:\\ExeName.exe',
    }),
    'PackageName',
  );
  assert.equal(
    resolveProductName({ env: {}, packageMetadata: {}, appMode: true, execPath: 'C:\\ExeName.exe' }),
    'ExeName',
  );
  assert.equal(
    resolveProductName({ env: {}, packageMetadata: {}, appMode: true, execPath: 'C:\\electron.exe' }),
    'DSH Pet',
  );
  assert.equal(
    resolveProductName({ env: {}, packageMetadata: {}, appMode: false, execPath: 'C:\\ExeName.exe' }),
    'DSH Pet',
  );
});

test('通知专用早退参数在三个入口保持一致', () => {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const files = [
    join(here, '../../runtime/electron-helper/main/notification-identity.js'),
    join(here, '../../runtime/electron-helper/main.js'),
    join(here, '../../src/app/main.ts'),
  ];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    assert.ok(
      source.includes('--dsh-pet-notification-only'),
      `${file} 必须包含通知专用早退参数（由 NOTIFICATION_ONLY_FLAG 定义）`,
    );
  }
});

test('非 Windows 平台跳过通知身份注册', () => {
  assert.deepEqual(
    ensureWindowsNotificationIdentity({
      platform: 'linux',
      aumid: 'x',
      displayName: 'x',
      iconSource: 'x',
      home: 'x',
    }),
    { applied: 'none', status: 'skipped' },
  );
});

test('安装器在非 Windows 上不注册身份、不启动清理', () => {
  let intervalCalls = 0;
  const installed = installWindowsNotificationIdentity({
    platform: 'linux',
    aumid: 'x',
    displayName: 'x',
    iconSource: 'x',
    home: 'x',
    setIntervalImpl: () => {
      intervalCalls += 1;
      return { unref() {} };
    },
    logger: { warn() {} },
  });
  assert.equal(installed.status, 'skipped');
  assert.equal(intervalCalls, 0);
  installed.dispose();
});

test('Windows 下写入注册表 AUMID 身份', (t) => {
  const root = tempRoot(t);
  const icon = join(root, 'tray.ico');
  writeFileSync(icon, 'ico');
  const calls = [];

  const result = ensureWindowsNotificationIdentity({
    platform: 'win32',
    aumid: 'cloud.pc2005.dsh-pet.desktop-helper',
    displayName: 'DSH Pet',
    iconSource: icon,
    home: root,
    appData: root,
    execFileSyncImpl: (file, args, options) => {
      calls.push({ file, args, options });
    },
    logger: { warn() {} },
  });

  assert.equal(result.applied, 'registry');
  assert.equal(calls.length, 2);
  assert.ok(calls[0].args.includes('DisplayName'));
  assert.ok(calls[1].args.includes('IconUri'));
  assert.ok(result.iconPath.startsWith(join(root, 'dsh-pet', 'notification-icons')));
});

test('注册表失败时可回退到隐藏快捷方式', (t) => {
  const root = tempRoot(t);
  const icon = join(root, 'tray.ico');
  writeFileSync(icon, 'ico');
  const calls = [];
  const shortcuts = [];

  const result = ensureWindowsNotificationIdentity({
    platform: 'win32',
    aumid: 'cloud.pc2005.dsh-pet.desktop-helper',
    displayName: 'DSH Pet',
    iconSource: icon,
    home: root,
    appData: root,
    execPath: 'C:\\electron.exe',
    helperMain: 'C:\\helper\\main.js',
    enableShortcutFallback: true,
    shell: {
      writeShortcutLink(path, operation, details) {
        shortcuts.push({ path, operation, details });
        return true;
      },
    },
    execFileSyncImpl: (file, args) => {
      calls.push({ file, args });
      if (String(file).toLowerCase().endsWith('reg.exe')) throw new Error('reg failed');
    },
    logger: { warn() {} },
  });

  assert.equal(result.applied, 'shortcut');
  assert.equal(shortcuts.length, 1);
  assert.match(shortcuts[0].details.args, /--dsh-pet-notification-only/);
  assert.ok(calls.some((call) => String(call.file).toLowerCase().includes('attrib')));
});

test('只清理指向本机 Electron 的默认快捷方式', async (t) => {
  const root = tempRoot(t);
  const shortcutPath = join(root, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Electron.lnk');
  mkdirSync(dirname(shortcutPath), { recursive: true });
  writeFileSync(shortcutPath, 'lnk');
  const trashed = [];
  const shell = {
    readShortcutLink: () => ({
      target: 'C:\\dsh\\electron\\electron.exe',
      args: '',
      description: 'Electron',
    }),
    trashItem: async (item) => trashed.push(item),
  };

  assert.equal(
    await removeDefaultElectronShortcut({
      appData: root,
      electronPath: 'C:\\dsh\\electron\\electron.exe',
      shell,
      platform: 'win32',
    }),
    true,
  );
  assert.deepEqual(trashed, [shortcutPath]);
});

test('不清理其它 Electron 应用的快捷方式', async (t) => {
  const root = tempRoot(t);
  const shortcutPath = join(root, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Electron.lnk');
  mkdirSync(dirname(shortcutPath), { recursive: true });
  writeFileSync(shortcutPath, 'lnk');
  let trashed = false;
  const shell = {
    readShortcutLink: () => ({
      target: 'C:\\other\\electron.exe',
      args: '',
      description: 'Electron',
    }),
    trashItem: async () => {
      trashed = true;
    },
  };

  assert.equal(
    await removeDefaultElectronShortcut({
      appData: root,
      electronPath: 'C:\\dsh\\electron\\electron.exe',
      shell,
      platform: 'win32',
    }),
    false,
  );
  assert.equal(trashed, false);
});
