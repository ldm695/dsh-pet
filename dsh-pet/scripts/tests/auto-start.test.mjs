import assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const {
  autoStartTaskName,
  buildAutoStartTaskXml,
  createAutoStartController,
  decodeProcessBuffer,
  parseAutoStartTaskEnabled,
  resolveAutoStartDisplayName,
  resolveAutoStartLaunchSpec,
} = require('../../runtime/electron-helper/main/auto-start.js');

function loadIpcWithFakeElectron(fakeElectron) {
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return fakeElectron;
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const ipcPath = require.resolve('../../runtime/electron-helper/main/ipc.js');
    delete require.cache[ipcPath];
    return require(ipcPath);
  } finally {
    Module._load = originalLoad;
  }
}

test('non-win32 or non-APP_MODE reports unsupported and refuses modifications', async () => {
  const nonWin = createAutoStartController({ platform: 'darwin', appMode: true, isPackaged: true });
  assert.deepEqual(await nonWin.getStatus(), { supported: false, available: false, enabled: false });
  assert.equal((await nonWin.setEnabled(true)).ok, false);

  const pluginMode = createAutoStartController({ platform: 'win32', appMode: false, isPackaged: true });
  assert.deepEqual(await pluginMode.getStatus(), { supported: false, available: false, enabled: false });
  assert.equal((await pluginMode.setEnabled(true)).ok, false);

  const unpackaged = createAutoStartController({
    platform: 'win32',
    appMode: true,
    isPackaged: false,
    execPath: 'D:\\Tools\\electron.exe',
  });
  assert.deepEqual(await unpackaged.getStatus(), { supported: true, available: false, enabled: false });
  const unpackagedRes = await unpackaged.setEnabled(true);
  assert.equal(unpackagedRes.ok, false);
  assert.match(unpackagedRes.message, /仅已打包的桌面应用/);
});

test('autoStartTaskName and resolveAutoStartDisplayName use the public application name', () => {
  assert.equal(autoStartTaskName(), 'DSHPet-AutoStart');
  assert.equal(resolveAutoStartDisplayName(), 'DSH Pet');
  assert.equal(resolveAutoStartDisplayName('DSH Pet'), 'DSH Pet');
});

test('resolveAutoStartLaunchSpec only accepts packaged .exe paths', () => {
  assert.deepEqual(
    resolveAutoStartLaunchSpec({
      execPath: 'C:\\Program Files\\DSH Pet\\DSH Pet.exe',
      isPackaged: true,
    }),
    {
      ok: true,
      command: 'C:\\Program Files\\DSH Pet\\DSH Pet.exe',
      workingDirectory: 'C:\\Program Files\\DSH Pet',
    },
  );

  assert.equal(
    resolveAutoStartLaunchSpec({
      execPath: 'D:\\Tools\\electron.exe',
      isPackaged: false,
    }).ok,
    false,
  );

  assert.equal(
    resolveAutoStartLaunchSpec({
      execPath: 'C:\\Program Files\\DSH Pet\\dsh-pet',
      isPackaged: true,
    }).ok,
    false,
  );
});

test('buildAutoStartTaskXml escapes entities, uses pure exe Command, and disables battery/time kills', () => {
  const xml = buildAutoStartTaskXml({
    userId: 'PC\\User&One',
    description: 'DSH Pet 开机自动启动',
    command: 'C:\\Apps\\R&D\\DSH Pet.exe',
    workingDirectory: 'C:\\Apps\\R&D',
  });
  assert.match(xml, /<Description>DSH Pet 开机自动启动<\/Description>/);
  assert.match(xml, /<UserId>PC\\User&amp;One<\/UserId>/);
  assert.match(xml, /<Command>C:\\Apps\\R&amp;D\\DSH Pet\.exe<\/Command>/);
  assert.doesNotMatch(xml, /<Arguments>/);
  assert.match(xml, /<WorkingDirectory>C:\\Apps\\R&amp;D<\/WorkingDirectory>/);
  assert.match(xml, /<LogonType>InteractiveToken<\/LogonType>/);
  assert.match(xml, /<RunLevel>LeastPrivilege<\/RunLevel>/);
  assert.match(xml, /<DisallowStartIfOnBatteries>false<\/DisallowStartIfOnBatteries>/);
  assert.match(xml, /<StopIfGoingOnBatteries>false<\/StopIfGoingOnBatteries>/);
  assert.match(xml, /<ExecutionTimeLimit>PT0S<\/ExecutionTimeLimit>/);
});

test('parseAutoStartTaskEnabled and decodeProcessBuffer handle UTF-16LE XML and disabled flags', () => {
  const enabledXml =
    '<Task><Triggers><LogonTrigger><Enabled>true</Enabled></LogonTrigger></Triggers><Settings><Enabled>true</Enabled></Settings></Task>';
  const utf16Bom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(enabledXml, 'utf16le')]);
  assert.equal(parseAutoStartTaskEnabled(decodeProcessBuffer(utf16Bom)), true);

  const settingsDisabled =
    '<Task><Triggers><LogonTrigger><Enabled>true</Enabled></LogonTrigger></Triggers><Settings><Enabled>false</Enabled></Settings></Task>';
  assert.equal(parseAutoStartTaskEnabled(settingsDisabled), false);

  const triggerDisabled =
    '<Task><Triggers><LogonTrigger><Enabled>false</Enabled></LogonTrigger></Triggers><Settings><Enabled>true</Enabled></Settings></Task>';
  assert.equal(parseAutoStartTaskEnabled(triggerDisabled), false);
});

test('createAutoStartController registers the public task and handles failures', async () => {
  const calls = [];
  const written = [];
  const unlinked = [];
  let queryXml = '';
  let queryExit = 1;
  let createExit = 0;
  let deleteExit = 0;

  const controller = createAutoStartController({
    platform: 'win32',
    appMode: true,
    isPackaged: true,
    execPath: 'C:\\Users\\Demo\\DSH Pet\\DSH Pet.exe',
    userId: 'HOST\\Demo',
    tmpDir: 'Z:\\tmp',
    writeFileSync: (file, data) => written.push({ file, data }),
    unlinkSync: (file) => unlinked.push(file),
    runSchtasks: async (args) => {
      calls.push(args);
      if (args[0] === '/Query') return { code: queryExit, stdout: queryXml, stderr: '' };
      if (args[0] === '/Create') return { code: createExit, stdout: '', stderr: createExit ? 'access denied' : '' };
      if (args[0] === '/Delete') return { code: deleteExit, stdout: '', stderr: deleteExit ? 'delete failed' : '' };
      return { code: 1, stdout: '', stderr: 'unknown' };
    },
  });

  assert.deepEqual(await controller.getStatus(), { supported: true, available: true, enabled: false });

  assert.deepEqual(await controller.setEnabled(true), { ok: true, enabled: true });
  assert.equal(written.length, 1);
  assert.equal(written[0].data[0], 0xff);
  assert.equal(written[0].data[1], 0xfe);
  const publicXml = written[0].data.subarray(2).toString('utf16le');
  assert.match(publicXml, /<Description>DSH Pet 开机自动启动<\/Description>/);
  assert.match(publicXml, /<Command>C:\\Users\\Demo\\DSH Pet\\DSH Pet\.exe<\/Command>/);
  assert.doesNotMatch(publicXml, /<Arguments>/);
  assert.equal(unlinked.length, 1);
  assert.deepEqual(calls.at(-1), ['/Create', '/TN', 'DSHPet-AutoStart', '/XML', written[0].file, '/F']);

  createExit = 5;
  const failedCreate = await controller.setEnabled(true);
  assert.equal(failedCreate.ok, false);
  assert.equal(failedCreate.enabled, false);
  assert.match(failedCreate.message, /退出码 5/);
  assert.equal(unlinked.length, 3);
  createExit = 0;

  queryExit = 0;
  queryXml =
    '<Task><Triggers><LogonTrigger><Enabled>true</Enabled></LogonTrigger></Triggers><Settings><Enabled>true</Enabled></Settings></Task>';
  assert.deepEqual(await controller.getStatus(), { supported: true, available: true, enabled: true });

  assert.deepEqual(await controller.setEnabled(false), { ok: true, enabled: false });
  assert.deepEqual(calls.at(-1), ['/Delete', '/TN', 'DSHPet-AutoStart', '/F']);

  queryExit = 1;
  const callCountBefore = calls.length;
  assert.deepEqual(await controller.setEnabled(false), { ok: true, enabled: false });
  assert.equal(calls.length, callCountBefore + 1);
  assert.equal(calls.at(-1)[0], '/Query');

  queryExit = 0;
  deleteExit = 5;
  const failedDelete = await controller.setEnabled(false);
  assert.equal(failedDelete.ok, false);
  assert.equal(failedDelete.enabled, true);
  assert.match(failedDelete.message, /退出码 5/);
});

test('registerIpc guards auto-start IPC by settings sender and boolean validation', async () => {
  const createdWindows = [];
  const fakeWindowFor = (id) => {
    const noop = () => {};
    const webContents = new Proxy(
      { id, isLoading: () => false, isDestroyed: () => false, executeJavaScript: async () => ({}) },
      { get: (target, prop) => (prop in target ? target[prop] : noop) },
    );
    const win = new Proxy(
      {
        id,
        webContents,
        getBounds: () => ({ x: 0, y: 0, width: 924, height: 700 }),
        isMinimized: () => false,
        isDestroyed: () => false,
        loadURL: async () => {},
      },
      { get: (target, prop) => (prop in target ? target[prop] : noop) },
    );
    createdWindows.push(win);
    return win;
  };
  const fakeBrowserWindow = Object.assign(
    function BrowserWindow() {
      return fakeWindowFor(createdWindows.length + 1);
    },
    {
      fromWebContents: (contents) => createdWindows.find((win) => win.webContents === contents) ?? null,
    },
  );
  const { registerIpc } = loadIpcWithFakeElectron({
    BrowserWindow: fakeBrowserWindow,
    desktopCapturer: {},
  });

  const handles = new Map();
  const events = new Map();
  let autoState = false;

  const ipcMain = {
    handle: (ch, fn) => handles.set(ch, fn),
    on: (ch, fn) => events.set(ch, fn),
  };
  const petWindows = {
    state: { windows: new Map(), lastRequestedBounds: new Map() },
    setExternalMoveSuppressor: () => {},
    setMenuExpandedChecker: () => {},
  };

  const prevSiteUrl = process.env.DSH_PET_SITE_URL;
  process.env.DSH_PET_SITE_URL = 'http://127.0.0.1:3080/standalone-ai/#token=test';
  try {
    const controller = registerIpc({
      app: { on: () => {} },
      ipcMain,
      petWindows,
      shell: {},
      screen: {
        getAllDisplays: () => [],
        getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
      },
      settingsDpiScale: 1,
      openTarget: 'standalone',
      autoStart: {
        getStatus: async () => ({ supported: true, available: true, enabled: autoState }),
        setEnabled: async (enabled) => {
          autoState = enabled;
          return { ok: true, enabled };
        },
      },
    });

    const getHandler = handles.get('pet:settings-get-auto-start');
    const setHandler = handles.get('pet:settings-set-auto-start');
    assert.equal(typeof getHandler, 'function');
    assert.equal(typeof setHandler, 'function');

    const alienEvent = { sender: { id: 999 } };
    assert.deepEqual(await getHandler(alienEvent), { supported: false, available: false, enabled: false });
    assert.deepEqual(await setHandler(alienEvent, true), { ok: false, enabled: false, message: 'forbidden' });

    controller.openSettings('http://127.0.0.1:3080/standalone-ai/');
    const settingsWin = createdWindows[0];
    assert.ok(settingsWin, 'settings window should be created');
    const authorizedEvent = { sender: settingsWin.webContents };
    assert.deepEqual(await getHandler(authorizedEvent), { supported: true, available: true, enabled: false });
    assert.deepEqual(await setHandler(authorizedEvent, 'yes'), {
      ok: false,
      enabled: false,
      message: 'invalid auto-start value',
    });
    assert.deepEqual(await setHandler(authorizedEvent, true), { ok: true, enabled: true });
    assert.deepEqual(await getHandler(authorizedEvent), { supported: true, available: true, enabled: true });
  } finally {
    if (prevSiteUrl === undefined) delete process.env.DSH_PET_SITE_URL;
    else process.env.DSH_PET_SITE_URL = prevSiteUrl;
  }
});
