/**
 * 独立模式设置页「动作频率」卡的契约测试。
 *
 * 三条契约：
 *   1. 成品配置里的 animationWeights 被读进草稿，缺项回落内置默认；
 *   2. 改一项时另两项不动、超上限被夹住，只读的随机动作同步更新；
 *   3. 保存体带上 animationWeights。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';

import { coreScript } from './script/core.ts';
import { globalsScript } from './script/globals.ts';
import { petsScript } from './script/pets.ts';
import { widgetsScript } from './script/widgets.ts';

interface FakeNode {
  nodeType: number;
  attrs: Record<string, string>;
  children: FakeNode[];
  listeners: Record<string, (...args: unknown[]) => unknown>;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  setAttribute(name: string, value: string): void;
  addEventListener(name: string, fn: (...args: unknown[]) => unknown): void;
  append(...kids: FakeNode[]): void;
}

interface Probe {
  state: {
    globals: {
      animationWeights: { idle: number; turn: number; move: number };
      groupingEnabled?: boolean;
      confineToScreen?: boolean;
      [key: string]: unknown;
    };
    pets: Record<string, unknown[]>;
  };
  motionCard(): FakeNode;
  groupingCard(): FakeNode;
  globalFlagsCard(): FakeNode;
  pickGlobals(main: Record<string, unknown>): {
    animationWeights: { idle: number; turn: number; move: number };
    groupingEnabled?: boolean;
    confineToScreen?: boolean;
    [key: string]: unknown;
  };
  petsBody(): { animationWeights: { idle: number; turn: number; move: number } };
  confirmCalls: Array<Record<string, unknown>>;
}

/** 最小假 DOM：只够脚本渲染卡片并触发一次 input。 */
function probe(confirmResults: boolean[] = []): Probe {
  const byId = new Map<string, FakeNode>();
  const confirmCalls: Array<Record<string, unknown>> = [];
  let confirmIndex = 0;
  const node = (): FakeNode => {
    const el: FakeNode = {
      nodeType: 1,
      attrs: {},
      children: [],
      listeners: {},
      value: '',
      setAttribute(name, value) {
        el.attrs[name] = String(value);
        if (name === 'id') byId.set(String(value), el);
      },
      addEventListener(name, fn) {
        el.listeners[name] = fn;
      },
      append(...kids) {
        el.children.push(...kids);
      },
    };
    return el;
  };
  const document = {
    createElement: node,
    createTextNode: (text: string) => ({ nodeType: 3, textContent: text }),
    getElementById: (id: string) => byId.get(id) ?? null,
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
      displays: [],
      minGroupCenterIntervalSec: 1800,
      defaultGroupCenterIntervalSec: 3600,
      corners: [],
      physics: {},
      font: {},
      weights: { idle: 10, turn: 5, move: 5 },
    }),
    widgetsScript(),
    globalsScript(),
    petsScript(),
    'globalThis.__probe = { state, motionCard, groupingCard, globalFlagsCard, pickGlobals, petsBody, confirmCalls };',
  ].join('\n');
  const context: Record<string, unknown> = {
    document,
    window: {},
    location: { hash: '' },
    history: { replaceState() {} },
    URLSearchParams,
    confirmCalls,
    confirmDialog: async (options: Record<string, unknown>) => {
      confirmCalls.push(options);
      return confirmResults[confirmIndex++] === true;
    },
  };
  runInNewContext(script, context);
  return context.__probe as Probe;
}

/** 深度遍历渲染树里的输入框；文本节点没有 attrs，直接跳过。 */
function inputs(node: FakeNode, out: FakeNode[] = []): FakeNode[] {
  if (!node || !node.attrs) return out;
  if (node.attrs.id) out.push(node);
  for (const kid of node.children ?? []) inputs(kid, out);
  return out;
}

const weightsOf = (node: FakeNode) => node.attrs.id;

describe('独立模式 动作频率卡', () => {
  test('读取：三项原样带出，缺项回落内置默认', () => {
    const api = probe();
    assert.deepEqual(
      { ...api.pickGlobals({ animationWeights: { idle: 30, turn: 5, move: 5 } }).animationWeights },
      { idle: 30, turn: 5, move: 5 },
    );
    assert.deepEqual({ ...api.pickGlobals({}).animationWeights }, { idle: 10, turn: 5, move: 5 });
  });

  test('四个框顺序固定；改待机时夹取并同步只读的随机动作', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({ animationWeights: { idle: 10, turn: 5, move: 5 } });
    const fields = inputs(api.motionCard()).filter((node) => weightsOf(node).startsWith('g-motion-'));
    assert.deepEqual(
      fields.map((node) => weightsOf(node)),
      ['g-motion-idle', 'g-motion-turn', 'g-motion-move', 'g-motion-action'],
    );
    assert.equal(fields[3].value, '80');
    fields[0].value = '95';
    fields[0].listeners.input();
    assert.deepEqual({ ...api.state.globals.animationWeights }, { idle: 90, turn: 5, move: 5 });
    assert.equal(fields[3].value, '0', '随机动作应随三项重算');
  });

  test('保存体带上 animationWeights', () => {
    const api = probe();
    api.state.globals = api.pickGlobals({});
    api.state.pets = { main: [] };
    assert.deepEqual({ ...api.petsBody().animationWeights }, { idle: 10, turn: 5, move: 5 });
  });
});

describe('独立模式 聚集模式卡', () => {
  test('虚拟中心周期以分钟显示并按分钟回写为秒', () => {
    const api = probe();
    const globals = api.pickGlobals({
      groupingEnabled: true,
      groupingCenterIntervalSec: 3600,
      groupingFixedCenterEnabled: false,
      groupingFixedCenter: { x: 0.5, y: 0.5 },
    }) as unknown as {
      groupingCenterIntervalSec: number;
    };
    api.state.globals = globals as never;
    const input = inputs(api.groupingCard()).find((node) => node.attrs.id === 'g-grouping-center-interval');
    assert.ok(input);
    assert.equal(input.value, '60');
    assert.equal((input as FakeNode & { min?: string }).min, '30');
    input.value = '45';
    input.listeners.input();
    assert.equal(globals.groupingCenterIntervalSec, 2_700);
  });
});

describe('独立模式 锁定屏幕与聚集互斥', () => {
  const confineBox = (api: Probe): FakeNode => {
    const box = inputs(api.globalFlagsCard()).find((node) => node.attrs.id === 'g-confine');
    assert.ok(box);
    return box;
  };
  const groupingBox = (api: Probe): FakeNode => {
    api.state.pets = { main: [{ display: 'desktop' }, { display: 'desktop' }] };
    const box = inputs(api.groupingCard()).find((node) => node.attrs.id === 'g-grouping');
    assert.ok(box);
    return box;
  };

  test('取消时两个开关都不变', async () => {
    const api = probe([false]);
    api.state.globals = api.pickGlobals({ confineToScreen: false, groupingEnabled: true });
    const box = confineBox(api);
    box.checked = true;
    await box.listeners.change();

    assert.equal(api.state.globals.confineToScreen, false);
    assert.equal(api.state.globals.groupingEnabled, true);
    assert.equal(box.checked, false);
  });

  test('确认后开启锁屏并关闭聚集', async () => {
    const api = probe([true]);
    api.state.globals = api.pickGlobals({ confineToScreen: false, groupingEnabled: true });
    const box = confineBox(api);
    box.checked = true;
    await box.listeners.change();

    assert.equal(api.state.globals.confineToScreen, true);
    assert.equal(api.state.globals.groupingEnabled, false);
    assert.deepEqual(JSON.parse(JSON.stringify(api.confirmCalls)), [
      {
        title: '开启锁定在当前屏幕',
        text: '开启后会关闭聚集模式。',
        confirmLabel: '开启',
      },
    ]);
  });

  test('聚集未开启时直接切换，不弹确认', async () => {
    const api = probe();
    api.state.globals = api.pickGlobals({ confineToScreen: false, groupingEnabled: false });
    const box = confineBox(api);
    box.checked = true;
    await box.listeners.change();

    assert.equal(api.state.globals.confineToScreen, true);
    assert.deepEqual(api.confirmCalls, []);
  });

  test('开启聚集但取消时，锁屏保持开启且聚集保持关闭', async () => {
    const api = probe([false]);
    api.state.globals = api.pickGlobals({ confineToScreen: true, groupingEnabled: false });
    const box = groupingBox(api);
    box.checked = true;
    await box.listeners.change();

    assert.equal(api.state.globals.confineToScreen, true);
    assert.equal(api.state.globals.groupingEnabled, false);
    assert.equal(box.checked, false);
  });

  test('确认开启聚集后关闭锁屏', async () => {
    const api = probe([true]);
    api.state.globals = api.pickGlobals({ confineToScreen: true, groupingEnabled: false });
    const box = groupingBox(api);
    box.checked = true;
    await box.listeners.change();

    assert.equal(api.state.globals.confineToScreen, false);
    assert.equal(api.state.globals.groupingEnabled, true);
    assert.deepEqual(JSON.parse(JSON.stringify(api.confirmCalls)), [
      {
        title: '开启聚集模式',
        text: '开启后会关闭锁定在当前屏幕。',
        confirmLabel: '开启',
      },
    ]);
  });

  test('锁屏未开启时直接开启聚集，不弹确认', async () => {
    const api = probe();
    api.state.globals = api.pickGlobals({ confineToScreen: false, groupingEnabled: false });
    const box = groupingBox(api);
    box.checked = true;
    await box.listeners.change();

    assert.equal(api.state.globals.groupingEnabled, true);
    assert.deepEqual(api.confirmCalls, []);
  });
});
