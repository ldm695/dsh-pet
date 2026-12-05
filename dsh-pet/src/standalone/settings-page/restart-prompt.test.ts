/**
 * 独立模式设置页「桌面性能与兼容」保存前重启提示弹窗的契约测试。
 *
 * 覆盖三条主分支与两条免打扰规则：
 *   1. 「取消更改」：不落盘，只回退 desktopWindowMode / desktopHardwareAcceleration，保留其它未保存修改；
 *   2. 「保存，稍后手动重启」：落盘保存，不触发 restartApp；
 *   3. 「保存并立即重启」：落盘保存，置位 __dshPetAllowUnload 并调用 window.dshPetSettings.restartApp()；
 *   4. 仅修改普通项或改回与当前运行一致的项时不弹重启提示。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';

import { coreScript } from './script/core.ts';
import { petsScript } from './script/pets.ts';
import { bootScript } from './script/boot.ts';

interface FakeStatusNode {
  textContent: string;
  title: string;
  dataset: Record<string, string>;
}

interface Probe {
  state: {
    config: Record<string, unknown>;
    meta: Record<string, unknown> | null;
    globals: Record<string, unknown>;
    pets: Record<string, unknown[]>;
    configDirty: boolean;
    aiDirty: boolean;
  };
  window: Record<string, unknown>;
  initDrafts(config: Record<string, unknown>): void;
  markDirty(value?: boolean): void;
  saveAllSettings(): Promise<boolean>;
  dialogCalls: Array<Record<string, unknown>>;
  apiCalls: Array<{ method: string; path: string; body: unknown }>;
  restartCount: () => number;
  renderCount: () => number;
  statusNode: FakeStatusNode;
}

function createProbe(options: {
  dialogChoice: 'restart' | 'save-later' | 'cancel-changes';
  canRestart?: boolean;
  runtimeDesktop?: {
    windowMode: 'per-display' | 'per-pet';
    hardwareAcceleration: boolean;
    canRestart: boolean;
    isWindows: boolean;
  };
}): Probe {
  const statusNode: FakeStatusNode = { textContent: '', title: '', dataset: {} };
  const dialogCalls: Array<Record<string, unknown>> = [];
  const apiCalls: Array<{ method: string; path: string; body: unknown }> = [];
  let restartCalls = 0;
  let renders = 0;

  const win: Record<string, unknown> = {
    __dshPetAllowUnload: false,
    dshPetSettings: {
      configSaved() {},
      applyConfig: async () => ({ ok: true, needsRestart: true }),
      ...(options.canRestart !== false
        ? {
            restartApp: async () => {
              restartCalls += 1;
              return { ok: true };
            },
          }
        : {}),
    },
  };

  const document = {
    documentElement: {
      style: { setProperty() {}, removeProperty() {} },
      dataset: {},
    },
    getElementById: (id: string) => (id === 'save-status' ? statusNode : null),
    querySelectorAll: () => [],
    addEventListener() {},
  };

  const script = [
    coreScript('/dsh-pet-7340', {
      voices: [],
      defaultVoice: 'edge/zh-CN-XiaoyiNeural',
      fonts: [],
      fontStacks: [],
      uiTheme: 'system',
      displays: ['desktop'],
      minGroupCenterIntervalSec: 1800,
      defaultGroupCenterIntervalSec: 3600,
      corners: ['bottom-right'],
      physics: {},
      font: {},
      weights: { idle: 10, turn: 5, move: 5 },
    }),
    petsScript(),
    bootScript(),
    `
    renderPetsPanel = () => { __onRender(); };
    callApi = async (method, path, body) => {
      __apiCalls.push({ method, path, body: body ? JSON.parse(JSON.stringify(body)) : undefined });
      return { ok: true, main: body || state.config.main };
    };
    globalThis.__probe = { state, window, initDrafts, markDirty, saveAllSettings };
    `,
  ].join('\n');

  const context: Record<string, unknown> = {
    document,
    window: win,
    location: { hash: '', pathname: '/standalone-ai/' },
    history: { replaceState() {} },
    URLSearchParams,
    __apiCalls: apiCalls,
    __onRender: () => {
      renders += 1;
    },
    restartRequiredDialog: async (opts: Record<string, unknown>) => {
      dialogCalls.push(opts);
      return options.dialogChoice;
    },
    saveAiSettings: async () => true,
  };

  runInNewContext(script, context);
  const probe = context.__probe as Probe;
  probe.state.meta = {
    runtimeDesktop: options.runtimeDesktop ?? {
      windowMode: 'per-display',
      hardwareAcceleration: true,
      canRestart: options.canRestart !== false,
      isWindows: true,
    },
  };
  probe.initDrafts({
    main: {
      pets: [{ id: 'pet-1', display: 'desktop' }],
      desktopWindowMode: 'per-display',
      desktopHardwareAcceleration: true,
      voiceVolume: 1,
    },
  });
  return Object.assign(probe, {
    dialogCalls,
    apiCalls,
    restartCount: () => restartCalls,
    renderCount: () => renders,
    statusNode,
  });
}

describe('桌面性能与兼容 保存前重启提示弹窗', () => {
  test('选择「取消更改」时不写盘，仅回退重启项并保留其它未保存修改', async () => {
    const api = createProbe({ dialogChoice: 'cancel-changes' });
    api.state.globals.desktopWindowMode = 'per-pet';
    api.state.globals.desktopHardwareAcceleration = false;
    api.state.globals.voiceVolume = 0.45;
    api.markDirty(true);

    const saved = await api.saveAllSettings();
    assert.equal(saved, false);
    assert.equal(api.dialogCalls.length, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(api.dialogCalls[0])), {
      canRestart: true,
      changedItems: ['多宠窗口模式', '硬件加速渲染（Windows）'],
    });
    assert.equal(api.apiCalls.length, 0, '取消更改不能落盘');
    assert.equal(api.restartCount(), 0);
    assert.equal(api.state.globals.desktopWindowMode, 'per-display');
    assert.equal(api.state.globals.desktopHardwareAcceleration, true);
    assert.equal(api.state.globals.voiceVolume, 0.45, '其它普通项修改必须保留');
    assert.equal(api.state.configDirty, true, '仍有未保存的普通项修改');
    assert.ok(api.renderCount() >= 1);
  });

  test('选择「保存，稍后手动重启」时正常落盘且不触发自动重启', async () => {
    const api = createProbe({ dialogChoice: 'save-later' });
    api.state.globals.desktopWindowMode = 'per-pet';
    api.markDirty(true);

    const saved = await api.saveAllSettings();
    assert.equal(saved, true);
    assert.equal(api.dialogCalls.length, 1);
    assert.equal(api.apiCalls.length, 1);
    assert.equal(api.apiCalls[0].method, 'PUT');
    assert.equal(api.restartCount(), 0);
    assert.equal(api.window.__dshPetAllowUnload, false);
  });

  test('选择「保存并立即重启」时先落盘再放行卸载并调用 restartApp', async () => {
    const api = createProbe({ dialogChoice: 'restart' });
    api.state.globals.desktopHardwareAcceleration = false;
    api.markDirty(true);

    const saved = await api.saveAllSettings();
    assert.equal(saved, true);
    assert.equal(api.dialogCalls.length, 1);
    assert.equal(api.apiCalls.length, 1);
    assert.equal(api.window.__dshPetAllowUnload, true);
    assert.equal(api.restartCount(), 1);
  });

  test('普通项保存或改回与当前运行状态一致时不弹重启提示', async () => {
    const api = createProbe({
      dialogChoice: 'restart',
      runtimeDesktop: {
        windowMode: 'per-display',
        hardwareAcceleration: true,
        canRestart: true,
        isWindows: true,
      },
    });
    // 1. 仅修改普通项
    api.state.globals.voiceVolume = 0.6;
    api.markDirty(true);
    assert.equal(await api.saveAllSettings(), true);
    assert.equal(api.dialogCalls.length, 0);

    // 2. 已保存为 per-pet（运行仍为 per-display），此时改回 per-display 无需重启
    api.initDrafts({
      main: {
        pets: [{ id: 'pet-1', display: 'desktop' }],
        desktopWindowMode: 'per-pet',
        desktopHardwareAcceleration: true,
        voiceVolume: 0.6,
      },
    });
    api.state.globals.desktopWindowMode = 'per-display';
    api.markDirty(true);
    assert.equal(await api.saveAllSettings(), true);
    assert.equal(api.dialogCalls.length, 0);
    assert.equal(api.restartCount(), 0);
  });
});
