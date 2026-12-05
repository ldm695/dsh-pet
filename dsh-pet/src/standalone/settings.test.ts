import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { validateSettings, publicSettings } from './settings.ts';
import { settingsPage, settingsScript, settingsStyle } from './settings-page.ts';

/** 记录到的一条请求。 */
type RecordedRequest = {
  url: string;
  options: { method: string; body?: string; headers: Record<string, string> };
};

test('语义相近的上游文案保持不变，避免无意义扩写', () => {
  assert.match(settingsScript, /'已保存到本机。'/);
  assert.match(settingsScript, /'已用内置默认覆盖用户配置。'/);
  assert.match(settingsScript, /这个条目来自文件宠物，只保存它自己的实例；全局开关与语音外观在「默认条目」里改。/);
});

/** getElementById 的替身：只实现页面脚本用到的那几个属性。 */
type FakeElement = {
  value: string;
  checked: boolean;
  disabled: boolean;
  hidden: boolean;
  textContent: string;
  dataset: Record<string, string>;
  parentElement?: { hidden: boolean };
  children: unknown[];
  listeners: Record<string, (event?: unknown) => Promise<void> | void>;
  addEventListener: (name: string, fn: (event?: unknown) => Promise<void> | void) => void;
  append: (...kids: unknown[]) => void;
  querySelectorAll: () => unknown[];
  setAttribute: () => void;
  reportValidity: () => boolean;
  getBoundingClientRect: () => {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  };
};

/** createElement 的替身：能追加、能设属性、能点、能被读值。 */
type FakeNode = {
  nodeType: number;
  isConnected: boolean;
  hidden: boolean;
  value: string;
  checked: boolean;
  disabled: boolean;
  textContent: string;
  className: string;
  style: Record<string, string>;
  dataset: Record<string, string>;
  children: FakeNode[];
  listeners: Record<string, () => void>;
  classList: { toggle(): void; add?(): void };
  append(...kids: unknown[]): void;
  querySelectorAll(): unknown[];
  setAttribute(): void;
  addEventListener(name: string, fn: () => void): void;
  removeEventListener(): void;
  remove(): void;
  focus(): void;
  scrollIntoView(): void;
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number; width: number; height: number };
  readonly firstElementChild: FakeNode | null;
};

/** 一次页面启动后的句柄：各 test 自己起一份，互不共享状态。 */
interface Page {
  /** 按 id 取到启动时被脚本访问过的元素。 */
  element(id: string): FakeElement;
  /** 脚本发出的全部请求，按发出顺序。 */
  requests: RecordedRequest[];
  /** createElement 造出来的节点都会挂到 body 上（菜单、弹窗）。 */
  body: FakeNode;
  /** 地址片段是否已被清掉，清成什么。 */
  stripped(): string;
  /** 打到 AI 设置端点的请求。 */
  aiRequests(): RecordedRequest[];
  /** 最后一次 AI 设置请求的请求体。 */
  lastAiBody(): Record<string, unknown>;
  /** 最近一次确认框的两个按钮；没弹过就是空数组。 */
  lastDialogActions(): FakeNode[];
}

/**
 * 起一份页面：假 DOM + 真脚本。
 *
 * 每个 test 都新建，避免用例之间互相污染——脚本在启动时会发请求、改元素状态。
 */
async function setupPage(): Promise<Page> {
  const elements = new Map<string, FakeElement>();
  const element = (id: string): FakeElement => {
    if (!elements.has(id))
      elements.set(id, {
        value: '',
        checked: false,
        disabled: false,
        hidden: false,
        textContent: '',
        dataset: {},
        parentElement: { hidden: false },
        children: [],
        listeners: {},
        addEventListener(name, fn) {
          this.listeners[name] = fn;
        },
        append(...kids) {
          this.children.push(...kids);
          for (const kid of kids) {
            if (kid && typeof kid === 'object') (kid as { parentElement?: FakeElement }).parentElement = this;
          }
        },
        querySelectorAll() {
          return [];
        },
        setAttribute() {},
        reportValidity: () => true,
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 200, bottom: 36, width: 200, height: 36 }),
      });
    return elements.get(id)!;
  };
  const node = (): FakeNode => {
    const el: Record<string, unknown> = {
      nodeType: 1,
      isConnected: true,
      hidden: false,
      value: '',
      checked: false,
      disabled: false,
      textContent: '',
      className: '',
      style: {} as Record<string, string>,
      dataset: {} as Record<string, string>,
      children: [] as unknown[],
      listeners: {} as Record<string, () => void>,
      classList: { toggle() {} },
      append(...kids: unknown[]) {
        (el.children as unknown[]).push(...kids);
        for (const kid of kids) {
          if (kid && typeof kid === 'object') (kid as { parentElement?: unknown }).parentElement = el;
        }
      },
      querySelectorAll() {
        return [];
      },
      setAttribute() {},
      addEventListener(name: string, fn: () => void) {
        (el.listeners as Record<string, () => void>)[name] = fn;
      },
      removeEventListener() {},
      remove() {
        el.isConnected = false;
      },
      focus() {},
      scrollIntoView() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 200, bottom: 36, width: 200, height: 36 }),
      get firstElementChild() {
        return (el.children as Array<{ nodeType?: number }>).find((kid) => kid && kid.nodeType === 1) ?? null;
      },
    };
    return el as unknown as FakeNode;
  };

  const body = node();
  const requests: RecordedRequest[] = [];
  let stripped = '';
  runInNewContext(settingsScript, {
    URLSearchParams,
    CustomEvent: class {
      type: string;
      detail: unknown;
      constructor(type: string, init?: { detail?: unknown }) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    setTimeout,
    clearTimeout,
    console,
    window: {
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {},
      innerHeight: 800,
      confirm: () => false,
    },
    document: {
      documentElement: { dataset: {}, style: { setProperty() {}, removeProperty() {} } },
      getElementById: element,
      createElement: node,
      createElementNS: node,
      createTextNode: (text: string) => ({ nodeType: 3, textContent: text }),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
      body,
    },
    location: { hash: '#token=process-capability', pathname: '/standalone-ai/' },
    history: {
      replaceState: (_a: unknown, _b: unknown, path: string) => {
        stripped = path;
      },
    },
    fetch: async (url: string, options: RecordedRequest['options']) => {
      requests.push({ url, options });
      if (url === '/standalone-ai/models') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            ready: true,
            models: [
              { id: 'm-one', name: 'M One' },
              { id: 'm-two', name: 'm-two' },
              { id: 'x', name: 'X' },
            ],
          }),
        };
      }
      if (url === '/standalone-ai/balance') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            provider: 'deepseek-official',
            shape: 'money',
            data: { wallets: [{ currency: 'CNY', total: '12.34', granted: '0.00', toppedUp: '12.34' }] },
          }),
        };
      }
      const clearing =
        url === '/standalone-ai/settings' && options.body ? JSON.parse(options.body).clearApiKey === true : false;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          protocol: 'anthropic',
          baseUrl: 'https://example.test',
          model: 'x',
          balanceProvider: 'deepseek-official',
          hasKey: !clearing,
          automaticWhispers: false,
          whisperIntervalSec: 300,
          maxTokens: 1024,
        }),
      };
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  const aiRequests = () => requests.filter(({ url }) => url === '/standalone-ai/settings');
  return {
    element,
    requests,
    body,
    stripped: () => stripped,
    aiRequests,
    lastAiBody: () => {
      const list = aiRequests();
      return JSON.parse(list[list.length - 1].options.body ?? '{}');
    },
    lastDialogActions: () => {
      const masks = body.children.filter((kid) => kid.className === 'dialogMask');
      const panel = masks[masks.length - 1]?.children[0];
      return panel ? panel.children[2].children : [];
    },
  };
}

/** 等两轮事件循环，让脚本里的 await 链落定。 */
async function settle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

test('settings validation accepts explicit costs and write-only blank/clear key semantics', () => {
  const input = {
    protocol: 'openai-compatible',
    baseUrl: 'https://example.test/v1',
    model: 'model',
    apiKey: '',
    automaticWhispers: false,
    whisperIntervalSec: 300,
    maxTokens: 512,
  };
  assert.deepEqual(validateSettings(input), input);
  assert.deepEqual(validateSettings({ clearApiKey: true }), { clearApiKey: true });
  for (const input of [
    null,
    [],
    { protocol: 'other' },
    { clearApiKey: 'yes' },
    { whisperIntervalSec: 59 },
    { whisperIntervalSec: 1.5 },
    { maxTokens: 99999 },
    { apiKey: 123 },
    { hasKey: true },
    { enabled: true },
    { baseUrl: 'file:///a' },
    { baseUrl: 'https://user:secret@example.test/v1' },
    { baseUrl: 'https://example.test/?key=secret' },
  ]) {
    assert.throws(() => validateSettings(input), Error, JSON.stringify(input));
  }
});

test('public settings are an allowlist even if backend accidentally includes credentials', () => {
  const actual = publicSettings({
    protocol: 'anthropic',
    apiKey: 'never expose',
    token: 'never expose',
    hasKey: true,
    model: 'x',
    enabled: false,
  });
  assert.deepEqual(actual, { protocol: 'anthropic', hasKey: true, model: 'x' });
  assert.equal(JSON.stringify(actual).includes('never expose'), false);
});

test('settings shell is accessible, self contained, and never saves browser secrets', () => {
  assert.match(settingsPage, /lang="zh-CN"/);
  assert.match(settingsPage, /type="password"/);
  assert.match(settingsPage, /aria-live="polite"/);
  assert.match(settingsPage, /data-tab="config"/);
  assert.match(settingsPage, /data-tab="chat"/);
  assert.match(settingsPage, /id="panel-config"/);
  assert.match(settingsScript, /history\.replaceState/);
  assert.match(settingsScript, /X-DSH-Pet-Token/);
  assert.doesNotMatch(settingsScript, /localStorage|sessionStorage|document\.cookie|innerHTML/);
  assert.doesNotMatch(settingsPage, /https?:\/\/(?!example)/);
  assert.match(settingsStyle, /focus-visible/);
  assert.match(settingsPage, /setting-tab-grouping/);
  assert.match(settingsScript, /function groupingCard\(\)/);
  assert.match(settingsScript, /g-grouping-center-interval/);
  assert.match(settingsScript, /最低 30 分钟，默认 60 分钟。/);
  assert.match(settingsScript, /g-grouping-refresh/);
  assert.match(settingsScript, /g-grouping-pick/);
  assert.match(settingsScript, /g-grouping-show-center/);
  assert.match(settingsScript, /window\.dshPetGrouping/);
});

test('启动：地址片段被清掉，密钥框清空并显示已保存', async () => {
  const page = await setupPage();
  assert.equal(page.stripped(), '/standalone-ai/');
  assert.equal(page.element('apiKey').value, '');
  assert.equal(page.element('key-state').textContent, '已保存 · 不回显');
  assert.equal(page.element('test-result').textContent, '', '自动连接验证必须静默，不占用连接测试状态');
  assert.ok(
    page.aiRequests().every(({ options }) => options.headers['X-DSH-Pet-Token'] === 'process-capability'),
    'AI 请求必须带本次运行的访问令牌',
  );
});

test('保存：密钥只写不回显，且不再提交启用位', async () => {
  const page = await setupPage();
  page.element('apiKey').value = 'write-only-fake-key';
  page.element('apiKey').listeners.input();
  await page.element('settings').listeners.submit({ preventDefault() {} });
  assert.equal(page.element('apiKey').value, '');
  assert.equal(page.lastAiBody().apiKey, 'write-only-fake-key');
  assert.equal('enabled' in page.lastAiBody(), false, '页面不再提交启用位');
  assert.equal(page.lastAiBody().balanceProvider, 'deepseek-official', '余额服务商随设置一起提交');
});

test('查询余额：选了服务商才可点，结果拼成一行金额并带上访问令牌', async () => {
  const page = await setupPage();
  await settle();
  await new Promise((resolve) => setTimeout(resolve, 10));
  const button = page.element('balance-btn');
  const result = page.element('balance-result');
  assert.equal(button.disabled, false, '已保存 deepseek-official，按钮应可点');

  const balanceRequests = () => page.requests.filter(({ url }) => url === '/standalone-ai/balance');
  await button.listeners.click();
  await settle();

  assert.equal(balanceRequests().length, 1);
  assert.equal(balanceRequests()[0].options.headers['X-DSH-Pet-Token'], 'process-capability');
  assert.match(result.textContent, /CNY 12\.34/);
  assert.equal(result.dataset.ok, 'true');
  assert.equal(button.disabled, false, '查询结束后按钮恢复可点');
});

test('删除密钥：先弹确认框，取消不发请求，确认才提交 clearApiKey', async () => {
  const page = await setupPage();
  page.element('key-delete').listeners.click();
  await settle();
  assert.equal(page.lastDialogActions().length, 2, '删除前必须先弹确认框');

  const before = page.aiRequests().length;
  page.lastDialogActions()[0].listeners.click();
  await settle();
  assert.equal(page.aiRequests().length, before, '取消后不得发出删除请求');

  page.element('key-delete').listeners.click();
  await settle();
  page.lastDialogActions()[1].listeners.click();
  await settle();
  assert.equal(page.lastAiBody().clearApiKey, true);
  assert.equal(page.element('key-state').textContent, '尚未设置');
  assert.equal(page.element('key-actions').hidden, true, '没有密钥时不再显示删除入口');
});

test('拉取模型：用表单草稿请求端点，选中后写回输入框并标记未保存', async () => {
  const page = await setupPage();
  page.element('baseUrl').value = 'https://draft.test/v1';
  page.element('apiKey').value = 'draft-key';
  page.element('model-toggle').listeners.click();
  await settle();

  const draftModelRequests = () =>
    page.requests.filter(
      ({ url, options }) =>
        url === '/standalone-ai/models' && (options.body ?? '').trim() !== '' && options.body !== '{}',
    );
  assert.equal(draftModelRequests().length, 1);
  assert.deepEqual(JSON.parse(draftModelRequests()[0].options.body ?? '{}'), {
    protocol: 'anthropic',
    baseUrl: 'https://draft.test/v1',
    apiKey: 'draft-key',
  });
  assert.equal(draftModelRequests()[0].options.headers['X-DSH-Pet-Token'], 'process-capability');
  assert.match(page.element('model-result').textContent, /已拉取 3 个模型/);
  assert.equal(page.element('model').value, 'x', '拉取本身不得改动已填的模型');

  const menus = page.body.children.filter((kid) => kid.className === 'selectMenu');
  const menu = menus[menus.length - 1];
  assert.ok(menu, '拉到模型后必须直接弹出候选菜单');
  menu.children[0].listeners.click();
  assert.equal(page.element('model').value, 'm-one');
  assert.equal(page.element('dirty').hidden, false);
});

test('还原修改后自动消除未保存提示（AI 面板）', async () => {
  const page = await setupPage();
  await settle();
  assert.equal(page.element('dirty').hidden, true);

  page.element('baseUrl').value = 'https://changed.test/v1';
  page.element('baseUrl').listeners.input();
  assert.equal(page.element('dirty').hidden, false);

  page.element('baseUrl').value = 'https://example.test';
  page.element('baseUrl').listeners.input();
  assert.equal(page.element('dirty').hidden, true, '地址改回原值后应消除未保存提示');

  page.element('apiKey').value = 'temp-secret';
  page.element('apiKey').listeners.input();
  assert.equal(page.element('dirty').hidden, false);

  page.element('apiKey').value = '';
  page.element('apiKey').listeners.input();
  assert.equal(page.element('dirty').hidden, true, '空密钥框清空还原后应消除未保存提示');
});

test('桌宠配置：还原消除未保存提示、拦截非法占屏宽度、跨条目不丢草稿', async () => {
  const hostMerged: Record<string, unknown> = {
    main: {
      whisperValleyOnly: false,
      eventsRefreshSec: { whisper: 300, balance: 1800, sleepTalk: 60 },
      voiceEnabled: false,
      voiceWhisperEnabled: false,
      voiceTodoEnabled: false,
      voiceNotifyEnabled: false,
      pets: [
        {
          id: 'main',
          name: '主宠',
          size: 462,
          balanceEnabled: true,
          whisperEnabled: true,
          workStatusEnabled: true,
          webFixedEnabled: false,
          desktopFixedEnabled: false,
          webHorizontalOnly: true,
          desktopHorizontalOnly: false,
          muteVoiceWhenHidden: true,
          desktopVisible: true,
          webVisible: true,
          display: 'both',
          position: { corner: 'top-right', marginX: 24, marginY: 100 },
        },
      ],
    },
    pack1: {
      pets: [
        {
          id: 'p1',
          name: '文件宠',
          size: 462,
          balanceEnabled: true,
          whisperEnabled: true,
          workStatusEnabled: true,
          webFixedEnabled: false,
          desktopFixedEnabled: false,
          webHorizontalOnly: true,
          desktopHorizontalOnly: false,
          muteVoiceWhenHidden: true,
          desktopVisible: true,
          webVisible: false,
          display: 'desktop',
          position: { corner: 'bottom-right', marginX: 40, marginY: 40 },
        },
      ],
    },
  };

  const elements = new Map<string, FakeElement>();
  const element = (id: string): FakeElement => {
    if (!elements.has(id))
      elements.set(id, {
        value: '',
        checked: false,
        disabled: false,
        hidden: false,
        textContent: '',
        dataset: {},
        parentElement: { hidden: false },
        children: [],
        listeners: {},
        addEventListener(name, fn) {
          this.listeners[name] = fn;
        },
        append(...kids) {
          this.children.push(...kids);
          for (const kid of kids) {
            if (kid && typeof kid === 'object') (kid as { parentElement?: FakeElement }).parentElement = this;
          }
        },
        querySelectorAll() {
          return [];
        },
        setAttribute() {},
        reportValidity: () => true,
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 200, bottom: 36, width: 200, height: 36 }),
      });
    return elements.get(id)!;
  };
  const makeNode = (tag = 'div'): FakeNode => {
    const el: Record<string, unknown> = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      isConnected: true,
      hidden: false,
      value: '',
      checked: false,
      disabled: false,
      textContent: '',
      className: '',
      style: {} as Record<string, string>,
      dataset: {} as Record<string, string>,
      children: [] as unknown[],
      listeners: {} as Record<string, () => void>,
      classList: { toggle() {} },
      closest() {
        return null;
      },
      append(...kids: unknown[]) {
        (el.children as unknown[]).push(...kids);
        for (const kid of kids) {
          if (kid && typeof kid === 'object') (kid as { parentElement?: unknown }).parentElement = el;
        }
      },
      querySelectorAll() {
        return [];
      },
      setAttribute(name: string, val: string) {
        if (name === 'id') elements.set(String(val), el as unknown as FakeElement);
      },
      addEventListener(name: string, fn: () => void) {
        (el.listeners as Record<string, () => void>)[name] = fn;
      },
      removeEventListener() {},
      remove() {
        el.isConnected = false;
      },
      focus() {},
      scrollIntoView() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 200, bottom: 36, width: 200, height: 36 }),
      get firstElementChild() {
        return (el.children as Array<{ nodeType?: number }>).find((kid) => kid && kid.nodeType === 1) ?? null;
      },
    };
    Object.defineProperty(el, 'id', {
      get() {
        return el._id ?? '';
      },
      set(v: string) {
        el._id = String(v);
        elements.set(String(v), el as unknown as FakeElement);
      },
    });
    return el as unknown as FakeNode;
  };

  const requests: RecordedRequest[] = [];
  runInNewContext(settingsScript, {
    URLSearchParams,
    CustomEvent: class {
      type: string;
      detail: unknown;
      constructor(type: string, init?: { detail?: unknown }) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    setTimeout,
    clearTimeout,
    console,
    window: {
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {},
      matchMedia: () => ({ matches: false }),
      innerHeight: 800,
      confirm: () => false,
    },
    document: {
      documentElement: { dataset: {}, style: { setProperty() {}, removeProperty() {} } },
      getElementById: element,
      createElement: makeNode,
      createElementNS: makeNode,
      createTextNode: (text: string) => ({ nodeType: 3, textContent: text }),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
      body: makeNode(),
    },
    location: { hash: '#token=t', pathname: '/standalone-ai/' },
    history: { replaceState() {} },
    fetch: async (url: string, options: RecordedRequest['options']) => {
      requests.push({ url, options });
      if (url === '/dsh-pet-7340/config' && options.method === 'GET') {
        return { ok: true, status: 200, json: async () => structuredClone(hostMerged) };
      }
      if (url === '/dsh-pet-7340/config?deferRestart=1' && options.method === 'PUT') {
        const body = JSON.parse(options.body ?? '{}');
        hostMerged.main = body;
        return { ok: true, status: 200, json: async () => structuredClone(hostMerged) };
      }
      if (url === '/dsh-pet-7340/pet-config?deferRestart=1' && options.method === 'POST') {
        const body = JSON.parse(options.body ?? '{}');
        (hostMerged[body.entry] as { pets: unknown[] }).pets = body.pets;
        return { ok: true, status: 200, json: async () => structuredClone(hostMerged) };
      }
      if (url === '/standalone-ai/models') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, ready: true, models: [{ id: 'x', name: 'X' }] }),
        };
      }
      if (url === '/standalone-ai/settings') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            protocol: 'anthropic',
            baseUrl: 'https://example.test',
            model: 'x',
            balanceProvider: '',
            hasKey: true,
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  });
  await settle();
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(element('dirty').hidden, true);
  // 1) 改全局开关再改回原值 -> dirty 恢复隐藏
  element('g-whisper-valley').checked = true;
  element('g-whisper-valley').listeners.change();
  assert.equal(element('dirty').hidden, false);
  element('g-whisper-valley').checked = false;
  element('g-whisper-valley').listeners.change();
  assert.equal(element('dirty').hidden, true, '还原桌宠全局开关后应消除未保存提示');

  // 2) 开启语音开关应同步解锁 #pet-mute-voice-hidden
  assert.equal(element('pet-mute-voice-hidden').disabled, true);
  element('g-voice').checked = true;
  element('g-voice').listeners.change();
  assert.equal(element('pet-mute-voice-hidden').disabled, false, '开启全局语音后应同步解锁隐藏时静音');
  element('g-voice').checked = false;
  element('g-voice').listeners.change();
  assert.equal(element('pet-mute-voice-hidden').disabled, true);

  // 3) sizePercent 非法字符拦截（不发出 PUT，也不会写出 NaN/null）
  element('pet-size-percent').value = 'abc';
  element('pet-size-percent').listeners.input();
  assert.equal(element('dirty').hidden, false);
  await element('save-all').listeners.click();
  await settle();
  assert.match(element('save-status').textContent, /占屏宽度/);
  assert.equal(
    requests.some((r) => r.url.includes('/config?deferRestart=1') && r.options.method === 'PUT'),
    false,
    '非法占屏宽度不得发送 PUT 保存请求',
  );
  element('pet-size-percent').value = '';
  element('pet-size-percent').listeners.input();
  assert.equal(element('dirty').hidden, true, '清空非法占屏宽度还原后应取消脏标记');

  // 4) 修改 main 开关后切换到文件宠物条目点保存：同时落盘 main 与 pack
  element('g-whisper-valley').checked = true;
  element('g-whisper-valley').listeners.change();
  const petCardsHost = element('pet-cards');
  const entryToolbar = petCardsHost.children[0] as FakeNode;
  const tabsDiv = entryToolbar.children[0] as FakeNode;
  tabsDiv.children[1].listeners.click(); // 切换到 pack1
  element('pet-name').value = '文件宠新名';
  element('pet-name').listeners.input();
  await element('save-all').listeners.click();
  await settle();
  assert.equal(
    requests.some((r) => r.url === '/dsh-pet-7340/config?deferRestart=1' && r.options.method === 'PUT'),
    true,
    '切到文件宠物条目保存时应连带保存未提交的 main/全局更改',
  );
  assert.equal(
    requests.some((r) => r.url === '/dsh-pet-7340/pet-config?deferRestart=1' && r.options.method === 'POST'),
    true,
    '文件宠物自身也应写回',
  );
  assert.equal((hostMerged.main as { whisperValleyOnly: boolean }).whisperValleyOnly, true);
});

test('全局开机自启动仅在独立应用桥接支持时显示，支持快照消脏、独立保存与失败保脏', async () => {
  const hostMerged = {
    main: {
      pets: [
        {
          id: 'p1',
          name: '鱼1',
          size: 220,
          display: 'desktop',
          position: { corner: 'bottom-right', marginX: 20, marginY: 20 },
        },
      ],
      notificationsEnabled: true,
      notifyWhenFocused: false,
      clickSoundEnabled: true,
      whisperImageEnabled: false,
      whisperValleyOnly: false,
      eventsRefreshSec: { whisper: 300 },
      chatImageEnabled: false,
      chatAnimationEnabled: false,
      confineToScreen: false,
      groupingEnabled: false,
      groupingCenterIntervalSec: 3600,
      groupingFixedCenterEnabled: false,
      groupingFixedCenter: { x: 0.5, y: 0.5 },
      trayEnabled: true,
      petDisplayPriority: 'always-on-top',
      voiceEnabled: false,
      voiceVolume: 1,
      voiceWhisperEnabled: true,
      voiceTodoEnabled: true,
      voiceNotifyEnabled: false,
      chatMemoryRounds: 5,
      chatImageLimit: 10,
      uiTheme: 'system',
    },
  };

  async function bootWithAutoStart(dshPetSettings?: Record<string, unknown>) {
    const elements = new Map<string, FakeElement>();
    const element = (id: string): FakeElement => {
      if (!elements.has(id)) {
        elements.set(id, {
          value: '',
          checked: false,
          disabled: false,
          hidden: false,
          textContent: '',
          dataset: {},
          parentElement: { hidden: false },
          children: [],
          listeners: {},
          addEventListener(name, fn) {
            this.listeners[name] = fn;
          },
          append(...kids) {
            this.children.push(...kids);
          },
          querySelectorAll: () => [],
          setAttribute: () => {},
          reportValidity: () => true,
          getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 }),
        });
      }
      return elements.get(id)!;
    };
    const makeNode = (tag?: string): FakeNode => {
      const el: FakeNode & { _id?: string } = {
        nodeType: 1,
        isConnected: true,
        hidden: false,
        value: '',
        checked: false,
        disabled: false,
        textContent: '',
        className: tag ?? '',
        style: {},
        dataset: {},
        children: [],
        listeners: {},
        classList: { toggle() {}, add() {} },
        append(...kids) {
          this.children.push(...(kids as FakeNode[]));
        },
        querySelectorAll: () => [],
        setAttribute(name?: string, val?: string) {
          if (name === 'id' && val !== undefined) elements.set(String(val), el as unknown as FakeElement);
        },
        addEventListener(name, fn) {
          this.listeners[name] = fn;
        },
        removeEventListener() {},
        remove() {},
        focus() {},
        scrollIntoView() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 200, bottom: 36, width: 200, height: 36 }),
        get firstElementChild() {
          return el.children.find((kid) => kid && kid.nodeType === 1) ?? null;
        },
      };
      Object.defineProperty(el, 'id', {
        get() {
          return el._id ?? '';
        },
        set(v: string) {
          el._id = String(v);
          elements.set(String(v), el as unknown as FakeElement);
        },
      });
      return el as unknown as FakeNode;
    };
    const requests: RecordedRequest[] = [];
    runInNewContext(settingsScript, {
      URLSearchParams,
      CustomEvent: class {
        type: string;
        detail: unknown;
        constructor(type: string, init?: { detail?: unknown }) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
      setTimeout,
      clearTimeout,
      console,
      window: {
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() {},
        matchMedia: () => ({ matches: false }),
        innerHeight: 800,
        confirm: () => false,
        ...(dshPetSettings ? { dshPetSettings } : {}),
      },
      document: {
        documentElement: { dataset: {}, style: { setProperty() {}, removeProperty() {} } },
        getElementById: element,
        createElement: makeNode,
        createElementNS: makeNode,
        createTextNode: (text: string) => ({ nodeType: 3, textContent: text }),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
        removeEventListener() {},
        body: makeNode(),
      },
      location: { hash: '#token=t', pathname: '/standalone-ai/' },
      history: { replaceState() {} },
      fetch: async (url: string, options: RecordedRequest['options']) => {
        requests.push({ url, options });
        if (url === '/dsh-pet-7340/config' && options.method === 'GET') {
          return { ok: true, status: 200, json: async () => structuredClone(hostMerged) };
        }
        if (url === '/standalone-ai/models') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ ok: true, ready: true, models: [{ id: 'x', name: 'X' }] }),
          };
        }
        if (url === '/standalone-ai/settings') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              protocol: 'anthropic',
              baseUrl: 'https://example.test',
              model: 'x',
              balanceProvider: '',
              hasKey: true,
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    });
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { elements, element, requests };
  }

  // 1) 无桥接或 supported=false 时不渲染 g-auto-start
  const unsupported = await bootWithAutoStart({
    getAutoStartStatus: async () => ({ supported: false, available: false, enabled: false }),
  });
  assert.equal(unsupported.elements.has('g-auto-start'), false, '不支持的环境不应渲染开机自启动复选框');

  // 2) 未打包开发态（supported=true, available=false）：渲染为禁用状态且不触发脏标记
  const unpackaged = await bootWithAutoStart({
    getAutoStartStatus: async () => ({ supported: true, available: false, enabled: false }),
  });
  assert.equal(unpackaged.elements.has('g-auto-start'), true);
  assert.equal(unpackaged.element('g-auto-start').disabled, true, '未打包开发态应禁用开机自启动复选框');
  assert.equal(unpackaged.element('g-auto-start').checked, false);
  assert.equal(unpackaged.element('dirty').hidden, true);

  // 3) 支持且可用环境：首项渲染、快照消脏、单独保存不走 PUT /config、失败保脏
  let nextResult: { ok: boolean; enabled: boolean; message?: string } = { ok: true, enabled: true };
  const setCalls: boolean[] = [];
  const supported = await bootWithAutoStart({
    getAutoStartStatus: async () => ({ supported: true, available: true, enabled: false }),
    setAutoStartEnabled: async (enabled: boolean) => {
      setCalls.push(enabled);
      return nextResult;
    },
  });
  assert.equal(supported.elements.has('g-auto-start'), true);
  assert.equal(supported.element('g-auto-start').disabled, false);
  assert.equal(supported.element('g-auto-start').checked, false);
  assert.equal(supported.element('dirty').hidden, true);

  // 切换再还原 -> dirty 自动消除
  supported.element('g-auto-start').checked = true;
  supported.element('g-auto-start').listeners.change();
  assert.equal(supported.element('dirty').hidden, false);
  supported.element('g-auto-start').checked = false;
  supported.element('g-auto-start').listeners.change();
  assert.equal(supported.element('dirty').hidden, true, '将开机自启动改回原值应消除未保存提示');

  // 开启后点击保存 -> 调用 setAutoStartEnabled(true) 且不触发 PUT /config
  supported.element('g-auto-start').checked = true;
  supported.element('g-auto-start').listeners.change();
  await supported.element('save-all').listeners.click();
  await settle();
  assert.deepEqual(setCalls, [true]);
  assert.equal(
    supported.requests.some((r) => r.url.includes('/config') && r.options.method === 'PUT'),
    false,
    '仅修改开机自启动时不应触发 PUT /config',
  );
  assert.equal(supported.element('dirty').hidden, true);

  // 再次关闭但系统返回失败 -> 保留 dirty 状态并报错
  nextResult = { ok: false, enabled: true, message: '创建或删除失败' };
  supported.element('g-auto-start').checked = false;
  supported.element('g-auto-start').listeners.change();
  await supported.element('save-all').listeners.click();
  await settle();
  assert.deepEqual(setCalls, [true, false]);
  assert.equal(supported.element('dirty').hidden, false, '自启动更新失败时必须保留未保存标记');
  assert.match(supported.element('save-status').textContent, /创建或删除失败/);
});

test('独立设置页：固定桌宠按 Web/桌面拆分、排在隐藏静音之后与横向移动之前，并分作用域禁用横向移动', async () => {
  const mutePos = settingsScript.indexOf("'pet-mute-voice-hidden'");
  const fixedPos = settingsScript.indexOf('fixedScopeRow(pet)');
  const horizontalPos = settingsScript.indexOf('horizontalOnlyScopeRow(pet)');
  assert.ok(
    mutePos > 0 && fixedPos > mutePos && horizontalPos > fixedPos,
    '固定桌宠必须位于隐藏静音之后、横向移动之前',
  );

  const elements = new Map<string, FakeElement>();
  const makeNode = (id = ''): FakeElement & Record<string, unknown> => {
    const node: FakeElement & Record<string, unknown> = {
      nodeType: 1,
      isConnected: true,
      value: '',
      checked: false,
      disabled: false,
      hidden: false,
      textContent: '',
      className: '',
      style: {} as Record<string, string>,
      dataset: {},
      children: [],
      listeners: {},
      classList: {
        add() {},
        remove() {},
        toggle() {},
        contains: () => false,
      },
      closest: () => null,
      addEventListener(name: string, fn: (event?: unknown) => Promise<void> | void) {
        node.listeners[name] = fn;
      },
      removeEventListener() {},
      remove() {
        node.isConnected = false;
      },
      setAttribute(name?: string, value?: string) {
        if (name === 'id' && value) elements.set(value, node);
        if (name === 'disabled') node.disabled = value !== 'false';
      },
      getAttribute: () => null,
      append(...items: unknown[]) {
        node.children.push(...items);
      },
      replaceChildren(...items: unknown[]) {
        node.children = [...items];
      },
      focus() {},
      scrollIntoView() {},
      querySelectorAll: () => [],
      reportValidity: () => true,
      getBoundingClientRect: () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }),
      get firstElementChild() {
        return (node.children as Array<{ nodeType?: number }>).find((kid) => kid && kid.nodeType === 1) ?? null;
      },
    };
    Object.defineProperty(node, 'id', {
      get() {
        return node._id ?? '';
      },
      set(v: string) {
        node._id = String(v);
        elements.set(String(v), node);
      },
    });
    if (id) elements.set(id, node);
    return node;
  };
  const element = (id: string): FakeElement => elements.get(id) ?? makeNode(id);
  const hostMerged = {
    main: {
      voiceEnabled: false,
      voiceWhisperEnabled: false,
      voiceTodoEnabled: false,
      voiceNotifyEnabled: false,
      pets: [
        {
          id: 'main',
          name: '主宠',
          size: 462,
          balanceEnabled: true,
          whisperEnabled: true,
          workStatusEnabled: true,
          webFixedEnabled: false,
          desktopFixedEnabled: false,
          webHorizontalOnly: true,
          desktopHorizontalOnly: false,
          muteVoiceWhenHidden: true,
          desktopVisible: true,
          webVisible: true,
          display: 'both',
          position: { corner: 'top-right', marginX: 24, marginY: 100 },
        },
      ],
    },
  };
  runInNewContext(settingsScript, {
    console,
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    CustomEvent,
    window: {
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {},
    },
    document: {
      documentElement: { style: { setProperty() {}, removeProperty() {} }, dataset: {} },
      getElementById: (id: string) => element(id),
      createElement: () => makeNode(),
      createElementNS: () => makeNode(),
      createTextNode: (text: string) => ({ nodeType: 3, textContent: text }),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
      body: makeNode(),
    },
    location: { hash: '#token=t', pathname: '/standalone-ai/' },
    history: { replaceState() {} },
    fetch: async (url: string, options: RecordedRequest['options']) => {
      if (url === '/dsh-pet-7340/config' && options.method === 'GET') {
        return { ok: true, status: 200, json: async () => structuredClone(hostMerged) };
      }
      if (url === '/standalone-ai/models') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, ready: true, models: [{ id: 'x', name: 'X' }] }),
        };
      }
      if (url === '/standalone-ai/settings') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ protocol: 'anthropic', baseUrl: 'https://example.test', model: 'x', hasKey: true }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(elements.has('pet-web-fixed'), true);
  assert.equal(elements.has('pet-desktop-fixed'), true);
  assert.equal(element('pet-web-horizontal-only').disabled, false);
  assert.equal(element('pet-desktop-horizontal-only').disabled, false);

  element('pet-web-fixed').checked = true;
  element('pet-web-fixed').listeners.change();
  assert.equal(element('pet-web-horizontal-only').disabled, true, 'Web 固定开启时应禁用 Web 横向移动');
  assert.equal(element('pet-desktop-horizontal-only').disabled, false, 'Web 固定开启时不应禁用桌面横向移动');

  element('pet-desktop-fixed').checked = true;
  element('pet-desktop-fixed').listeners.change();
  assert.equal(element('pet-web-horizontal-only').disabled, true);
  assert.equal(element('pet-desktop-horizontal-only').disabled, true, '桌面固定开启时应禁用桌面横向移动');
});
