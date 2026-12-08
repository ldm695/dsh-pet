/**
 * Standalone 设置窗口在控制权回切到新进程后，必须加载新地址并重新显示。
 * @module dsh-pet/src/host/settings-window-handoff.test
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);

class FakeWebContents extends EventEmitter {
  url = '';
  loading = false;
  zoomFactor = 1;
  scripts: string[] = [];

  getURL(): string {
    return this.url;
  }

  isLoading(): boolean {
    return this.loading;
  }

  isDestroyed(): boolean {
    return false;
  }

  setZoomFactor(value: number): void {
    this.zoomFactor = value;
  }

  executeJavaScript(source: string): Promise<unknown> {
    this.scripts.push(source);
    if (source.includes('themeReady:')) return Promise.resolve({ themeReady: true, aiReadinessChecked: true });
    if (source.includes("document.getElementById('save-status')")) return Promise.resolve(false);
    return Promise.resolve(true);
  }
}

class FakeWindow extends EventEmitter {
  webContents = new FakeWebContents();
  visible = false;
  bounds = { x: 0, y: 0, width: 1040, height: 900 };
  closed = false;
  minimized = false;
  nextLoadGate: Promise<void> | null = null;

  pauseNextLoad(): () => void {
    let release!: () => void;
    this.nextLoadGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return release;
  }

  async loadURL(url: string): Promise<void> {
    this.webContents.emit('did-start-navigation', {}, url, false, true);
    this.webContents.url = url;
    this.webContents.loading = true;
    const gate = this.nextLoadGate;
    this.nextLoadGate = null;
    if (gate) await gate;
    await new Promise((resolve) => setTimeout(resolve, 0));
    this.webContents.loading = false;
    this.webContents.emit('did-finish-load');
    this.emit('ready-to-show');
  }

  isDestroyed(): boolean {
    return this.closed;
  }

  isMinimized(): boolean {
    return this.minimized;
  }

  restore(): void {
    this.minimized = false;
  }

  getBounds(): typeof this.bounds {
    return this.bounds;
  }

  setBounds(bounds: typeof this.bounds): void {
    this.bounds = bounds;
  }

  setAlwaysOnTop(): void {}

  show(): void {
    this.visible = true;
  }

  hide(): void {
    this.visible = false;
  }

  moveTop(): void {}

  focus(): void {}

  setMenuBarVisibility(): void {}

  removeMenu(): void {}

  close(): void {
    this.closed = true;
    this.emit('closed');
  }
}

test('切换到重启后的 Standalone 地址会重新加载并显示设置窗口', async () => {
  const originalLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
  let window: FakeWindow | undefined;
  function createWindow(options: Record<string, unknown>): FakeWindow {
    assert.equal(options.show, false);
    window = new FakeWindow();
    return window;
  }
  const fakeElectron = {
    BrowserWindow: Object.assign(createWindow, { fromWebContents: () => window }),
  };
  (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function patched(
    request: unknown,
    ...rest: unknown[]
  ) {
    if (request === 'electron') return fakeElectron;
    if (request === './standalone-ai-readiness.js') {
      return { fetchStandaloneAiReady: async () => true };
    }
    return originalLoad.call(this, request, ...rest);
  };

  const settingsWindowPath = require.resolve('../../runtime/electron-helper/main/settings-window.js');
  delete require.cache[settingsWindowPath];
  try {
    const { createStandaloneSettingsWindowController } = require(settingsWindowPath) as {
      createStandaloneSettingsWindowController(deps: Record<string, unknown>): {
        open(url: string, intent: { tab: string }, authenticatedUrl: string): void;
        hide(): void;
        getWindow(): FakeWindow | null;
      };
    };
    const screen = {
      getPrimaryDisplay: () => ({ scaleFactor: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
      getAllDisplays: () => [
        { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
      ],
    };
    const controller = createStandaloneSettingsWindowController({
      app: new EventEmitter(),
      screen,
      settingsDpiScale: 1,
    });
    const firstAuth = 'http://127.0.0.1:32001/standalone-ai/#token=first';
    controller.open(firstAuth, { tab: 'config' }, firstAuth);
    const created = controller.getWindow();
    assert.ok(created);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(created.visible, true);

    controller.hide();
    assert.equal(created.visible, false);
    const secondAuth = 'http://127.0.0.1:32002/standalone-ai/#token=second';
    controller.open(secondAuth, { tab: 'config' }, secondAuth);
    await new Promise((resolve) => setTimeout(resolve, 10));

    const loadedUrl = new URL(created.webContents.url);
    assert.equal(loadedUrl.origin, 'http://127.0.0.1:32002');
    assert.equal(loadedUrl.searchParams.get('dshPetTab'), 'config');
    assert.equal(loadedUrl.hash, '#token=second');
    assert.equal(created.visible, true);
    assert.ok(created.webContents.scripts.some((source) => source.includes('__dshPetApplyOpenIntent')));
  } finally {
    delete require.cache[settingsWindowPath];
    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = originalLoad;
  }
});

test('导航尚未完成时隐藏设置窗口，旧导航回调不会重新显示窗口', async () => {
  const originalLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
  let window: FakeWindow | undefined;
  function createWindow(): FakeWindow {
    window = new FakeWindow();
    return window;
  }
  const fakeElectron = {
    BrowserWindow: Object.assign(createWindow, { fromWebContents: () => window }),
  };
  (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function patched(
    request: unknown,
    ...rest: unknown[]
  ) {
    if (request === 'electron') return fakeElectron;
    if (request === './standalone-ai-readiness.js') {
      return { fetchStandaloneAiReady: async () => true };
    }
    return originalLoad.call(this, request, ...rest);
  };

  const settingsWindowPath = require.resolve('../../runtime/electron-helper/main/settings-window.js');
  delete require.cache[settingsWindowPath];
  try {
    const { createStandaloneSettingsWindowController } = require(settingsWindowPath) as {
      createStandaloneSettingsWindowController(deps: Record<string, unknown>): {
        open(url: string, intent: { tab: string }, authenticatedUrl: string): void;
        hide(): void;
        getWindow(): FakeWindow | null;
      };
    };
    const screen = {
      getPrimaryDisplay: () => ({ scaleFactor: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
      getAllDisplays: () => [
        { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
      ],
    };
    const controller = createStandaloneSettingsWindowController({
      app: new EventEmitter(),
      screen,
      settingsDpiScale: 1,
    });
    const firstAuth = 'http://127.0.0.1:32001/standalone-ai/#token=first';
    controller.open(firstAuth, { tab: 'config' }, firstAuth);
    const created = controller.getWindow();
    assert.ok(created);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(created.visible, true);

    const releaseNavigation = created.pauseNextLoad();
    const secondAuth = 'http://127.0.0.1:32002/standalone-ai/#token=second';
    controller.open(secondAuth, { tab: 'config' }, secondAuth);
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.hide();
    releaseNavigation();
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(created.visible, false);
    assert.equal(new URL(created.webContents.url).origin, 'http://127.0.0.1:32002');
  } finally {
    delete require.cache[settingsWindowPath];
    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = originalLoad;
  }
});

test('同端口重启后鉴权令牌变化会重载设置页', async () => {
  const originalLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
  let window: FakeWindow | undefined;
  function createWindow(): FakeWindow {
    window = new FakeWindow();
    return window;
  }
  const fakeElectron = {
    BrowserWindow: Object.assign(createWindow, { fromWebContents: () => window }),
  };
  (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function patched(
    request: unknown,
    ...rest: unknown[]
  ) {
    if (request === 'electron') return fakeElectron;
    if (request === './standalone-ai-readiness.js') {
      return { fetchStandaloneAiReady: async () => true };
    }
    return originalLoad.call(this, request, ...rest);
  };

  const settingsWindowPath = require.resolve('../../runtime/electron-helper/main/settings-window.js');
  delete require.cache[settingsWindowPath];
  try {
    const { createStandaloneSettingsWindowController } = require(settingsWindowPath) as {
      createStandaloneSettingsWindowController(deps: Record<string, unknown>): {
        open(url: string, intent: { tab: string }, authenticatedUrl: string): void;
        getWindow(): FakeWindow | null;
      };
    };
    const screen = {
      getPrimaryDisplay: () => ({ scaleFactor: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
      getAllDisplays: () => [
        { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
      ],
    };
    const controller = createStandaloneSettingsWindowController({
      app: new EventEmitter(),
      screen,
      settingsDpiScale: 1,
    });
    const firstAuth = 'http://127.0.0.1:32001/standalone-ai/#token=first';
    controller.open(firstAuth, { tab: 'config' }, firstAuth);
    const created = controller.getWindow();
    assert.ok(created);
    await new Promise((resolve) => setTimeout(resolve, 10));

    const secondAuth = 'http://127.0.0.1:32001/standalone-ai/#token=rotated';
    controller.open(secondAuth, { tab: 'config' }, secondAuth);
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(new URL(created.webContents.url).hash, '#token=rotated');
    assert.equal(created.visible, true);
  } finally {
    delete require.cache[settingsWindowPath];
    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = originalLoad;
  }
});

test('首次页面加载期间再次打开设置，最新打开请求仍会显示窗口', async () => {
  const originalLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
  let window: FakeWindow | undefined;
  function createWindow(): FakeWindow {
    window = new FakeWindow();
    return window;
  }
  const fakeElectron = {
    BrowserWindow: Object.assign(createWindow, { fromWebContents: () => window }),
  };
  (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function patched(
    request: unknown,
    ...rest: unknown[]
  ) {
    if (request === 'electron') return fakeElectron;
    if (request === './standalone-ai-readiness.js') {
      return { fetchStandaloneAiReady: async () => true };
    }
    return originalLoad.call(this, request, ...rest);
  };

  const settingsWindowPath = require.resolve('../../runtime/electron-helper/main/settings-window.js');
  delete require.cache[settingsWindowPath];
  try {
    const { createStandaloneSettingsWindowController } = require(settingsWindowPath) as {
      createStandaloneSettingsWindowController(deps: Record<string, unknown>): {
        open(url: string, intent: { tab: string }, authenticatedUrl: string): void;
        getWindow(): FakeWindow | null;
      };
    };
    const screen = {
      getPrimaryDisplay: () => ({ scaleFactor: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
      getAllDisplays: () => [
        { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
      ],
    };
    const controller = createStandaloneSettingsWindowController({
      app: new EventEmitter(),
      screen,
      settingsDpiScale: 1,
    });
    const authUrl = 'http://127.0.0.1:32001/standalone-ai/#token=first';
    controller.open(authUrl, { tab: 'config' }, authUrl);
    const created = controller.getWindow();
    assert.ok(created);
    assert.equal(created.visible, false);

    controller.open(authUrl, { tab: 'config' }, authUrl);
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(created.visible, true);
  } finally {
    delete require.cache[settingsWindowPath];
    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = originalLoad;
  }
});
