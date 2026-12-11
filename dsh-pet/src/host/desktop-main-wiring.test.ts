/**
 * 主进程装配的冒烟测试：给定一只宠物，必须真的建出窗口并加载 index.html。
 *
 * 为什么要这一条：runtime 下的模块不在类型检查里，装配错了（参数没解构、路径写错）只会表现成
 * 「桌面上什么都没有」，而按文本断言的守卫看不出这种错。这里用替身 electron 把 main.js 真跑一遍。
 * 不启动真实 Electron、不开窗口：只断言窗口对象被创建、加载的是存在的页面。
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import Module from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);

/** 替身 electron：任意未实现的方法都当空函数，避免逐个补齐。 */
interface LoadCall {
  file: string;
  options?: { query?: Record<string, string> };
}

function createFakeElectron(created: Array<{ loaded?: LoadCall }>, willQuit: Array<() => void>): unknown {
  const noop = (): void => {};
  const makeWindow = (): unknown => {
    const win = {
      id: created.length + 1,
      loadFile: async (file: string, options?: LoadCall['options']) => {
        record.loaded = { file, options };
      },
      isDestroyed: () => false,
      isVisible: () => false,
      getBounds: () => ({ x: 0, y: 0, width: 924, height: 700 }),
      getContentBounds: () => ({ x: 0, y: 0, width: 640, height: 360 }),
      webContents: new Proxy({ executeJavaScript: async () => ({}) }, { get: () => noop }),
    };
    const record = win as unknown as { loaded?: LoadCall };
    created.push(record);
    return new Proxy(win, { get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : noop) });
  };
  const display = {
    id: 1,
    scaleFactor: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  };
  const plain = {
    app: {
      whenReady: () => Promise.resolve(),
      on: (event: string, listener: () => void) => {
        if (event === 'will-quit') willQuit.push(listener);
      },
      getPath: () => tmpdir(),
      getAppPath: () => process.cwd(),
      requestSingleInstanceLock: () => true,
      isPackaged: false,
      commandLine: { appendSwitch: noop, hasSwitch: () => false },
      dock: { hide: noop },
    },
    BrowserWindow: Object.assign(
      function BrowserWindow() {
        return makeWindow();
      },
      { fromWebContents: () => null, getAllWindows: () => [] },
    ),
    Menu: { buildFromTemplate: () => ({}) },
    Tray: function Tray() {
      return new Proxy({}, { get: () => noop });
    },
    nativeImage: {
      createFromPath: () => ({ isEmpty: () => false, resize: () => ({ setTemplateImage: noop }) }),
    },
    screen: {
      getPrimaryDisplay: () => display,
      getAllDisplays: () => [display],
      on: noop,
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    },
  };
  const fallback = (obj: object): unknown =>
    new Proxy(obj, { get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : noop) });
  const wrapped = Object.fromEntries(Object.entries(plain).map(([key, value]) => [key, fallback(value as object)]));
  return new Proxy(wrapped, {
    get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : fallback({})),
  });
}

test('给定一只宠物：主进程会建窗，并加载存在的 index.html', async () => {
  const created: Array<{ loaded?: LoadCall }> = [];
  const willQuit: Array<() => void> = [];
  const testHome = mkdtempSync(join(tmpdir(), 'dsh-pet-main-wiring-'));
  const originalLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
  const originalSetInterval = globalThis.setInterval;
  const originalEnv = { ...process.env };
  // 建窗后每个窗口会起两条常驻定时器：测试里换成空函数，否则进程不退出
  globalThis.setInterval = (() => 0) as unknown as typeof setInterval;
  (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function patched(
    request: unknown,
    ...rest: unknown[]
  ) {
    if (request === 'electron') return createFakeElectron(created, willQuit);
    return originalLoad.call(this, request, ...rest);
  };
  process.env.DSH_PET_PETS = JSON.stringify([{ id: 'main', size: 462 }]);
  process.env.DSH_PET_STAGE_MODE = 'per-pet';
  process.env.DSH_PET_ELECTRON_PATH = process.execPath;
  process.env.DSH_HOME = testHome;
  process.env.DSH_PET_NOTIFICATION_IDENTITY = '0';
  delete process.env.DSH_PET_BRIDGE;
  delete process.env.DSH_PET_APP_MODE;

  const mainPath = fileURLToPath(new URL('../../runtime/electron-helper/main.js', import.meta.url));
  delete require.cache[mainPath];
  try {
    require(mainPath);
    // whenReady 的回调是微任务链：等一拍宏任务让它跑完
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    willQuit.forEach((listener) => listener());
    await new Promise((resolve) => setTimeout(resolve, 25));
    delete require.cache[mainPath];
    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = originalLoad;
    globalThis.setInterval = originalSetInterval;
    process.env = originalEnv;
    rmSync(testHome, { recursive: true, force: true });
  }

  assert.equal(created.length, 1, '一只宠物必须建出一个窗口（0 个就是桌面上什么都没有）');
  const loaded = created[0]?.loaded;
  assert.ok(loaded, '窗口必须调用 loadFile（否则窗口是空的）');
  assert.match(loaded.file, /index\.html$/, '加载的必须是渲染端页面');
  assert.equal(loaded.options?.query?.petId, 'main', '窗口必须按稳定宠物 ID 绑定，而不是依赖会重排的数组索引');
  assert.ok(existsSync(loaded.file), '页面文件必须真实存在');
});

test('未指定窗口模式时沿用每宠独立窗口', async () => {
  const created: Array<{ loaded?: LoadCall }> = [];
  const willQuit: Array<() => void> = [];
  const testHome = mkdtempSync(join(tmpdir(), 'dsh-pet-main-wiring-'));
  const originalLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
  const originalSetInterval = globalThis.setInterval;
  const originalEnv = { ...process.env };
  globalThis.setInterval = (() => 0) as unknown as typeof setInterval;
  (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function patched(
    request: unknown,
    ...rest: unknown[]
  ) {
    if (request === 'electron') return createFakeElectron(created, willQuit);
    return originalLoad.call(this, request, ...rest);
  };
  process.env.DSH_PET_PETS = JSON.stringify([{ id: 'main', size: 462 }]);
  delete process.env.DSH_PET_STAGE_MODE;
  process.env.DSH_PET_ELECTRON_PATH = process.execPath;
  process.env.DSH_HOME = testHome;
  process.env.DSH_PET_NOTIFICATION_IDENTITY = '0';
  delete process.env.DSH_PET_BRIDGE;
  delete process.env.DSH_PET_APP_MODE;

  const mainPath = fileURLToPath(new URL('../../runtime/electron-helper/main.js', import.meta.url));
  delete require.cache[mainPath];
  try {
    require(mainPath);
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    willQuit.forEach((listener) => listener());
    await new Promise((resolve) => setTimeout(resolve, 25));
    delete require.cache[mainPath];
    (Module as unknown as { _load: (...args: unknown[]) => unknown })._load = originalLoad;
    globalThis.setInterval = originalSetInterval;
    process.env = originalEnv;
    rmSync(testHome, { recursive: true, force: true });
  }

  assert.equal(created.length, 1, '单只宠物应建出 1 个独立窗口');
  const loaded = created[0]?.loaded;
  assert.ok(loaded, '独立窗口必须调用 loadFile');
  assert.equal(loaded.options?.query?.petId, 'main');
  assert.equal(loaded.options?.query?.stageMode, undefined);
});

test('渲染端优先按 petId 选择宠物', () => {
  const source = readFileSync(new URL('../../runtime/electron-helper/renderer.js', import.meta.url), 'utf8');
  assert.match(source, /CONFIG\.petId/);
  assert.match(source, /pets\.find\(\(candidate\) => String\(candidate\.id\) === CONFIG\.petId\)/);
});
