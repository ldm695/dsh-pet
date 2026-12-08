/** 桌面配置写入路由的控制权隔离回归测试。 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { test } from 'node:test';

import { ROUTE_SEGMENT } from '../../shared/constants.ts';
import { createHttpRoute, registerHttpRoute, type HttpRouteHandler } from './http-route.ts';

class TestResponse extends EventEmitter {
  destroyed = false;
  writableEnded = false;
  status = 0;
  body = '';

  writeHead(status: number): void {
    this.status = status;
  }

  end(body = ''): void {
    this.body = body;
    this.writableEnded = true;
  }
}

function makeRoute(isActiveController: () => boolean, handlePetRoute: HttpRouteHandler) {
  let handler: ((request: unknown, response: unknown) => Promise<void>) | undefined;
  const ctx = {
    effect: (effect: () => () => void) => effect(),
    webServer: {
      register: (route: { handler: (request: unknown, response: unknown) => Promise<void> }) => {
        handler = route.handler;
        return () => {};
      },
    },
  };
  registerHttpRoute(ctx, handlePetRoute, isActiveController);
  assert.ok(handler);
  return handler;
}

async function requestRoute(
  handler: (request: unknown, response: unknown) => Promise<void>,
  method: string,
  route: string,
): Promise<TestResponse> {
  const request = Readable.from(method === 'GET' || method === 'DELETE' ? [] : [Buffer.from('{}')]) as Readable & {
    method: string;
    url: string;
  };
  request.method = method;
  request.url = `${ROUTE_SEGMENT}/${route}`;
  const response = new TestResponse();
  await handler(request, response);
  return response;
}

test('低优先级控制端不能修改桌面配置或执行桌面控制动作', async () => {
  const { handlePetRoute } = createHttpRoute({} as never);
  const handler = makeRoute(() => false, handlePetRoute);
  const writes = [
    ['PUT', 'config'],
    ['POST', 'config'],
    ['PATCH', 'config'],
    ['POST', 'pet-display'],
    ['POST', 'pet-display/bulk'],
    ['POST', 'pet-config'],
    ['POST', 'grouping-center'],
    ['POST', 'reload'],
    ['POST', 'quit'],
  ] as const;

  for (const [method, route] of writes) {
    const response = await requestRoute(handler, method, route);
    assert.equal(response.status, 409, `${method} ${route}`);
    assert.match(response.body, /control-priority/);
  }
});

test('HTTP 适配层把当前控制权状态传给业务路由', async () => {
  let active = false;
  const observed: boolean[] = [];
  const handler = makeRoute(
    () => active,
    async (_url, _method, _body, _signal, isActiveController) => {
      observed.push(isActiveController?.() ?? true);
      return { kind: 'json', status: 200, obj: { ok: true } };
    },
  );

  assert.equal((await requestRoute(handler, 'GET', 'config')).status, 200);
  active = true;
  assert.equal((await requestRoute(handler, 'PUT', 'config')).status, 200);
  assert.deepEqual(observed, [false, true]);
});

test('低优先级控制端仍可读取配置路径与运行环境元信息', async () => {
  const { handlePetRoute } = createHttpRoute({
    log: { file: 'test.log' },
    memesUserRoot: 'memes',
    thumbUserRoot: 'animations',
    userConfigPath: 'config.json',
    userRoot: 'user',
  } as never);

  for (const writable of [true, false]) {
    const result = await handlePetRoute(`${ROUTE_SEGMENT}/config/meta`, 'GET', undefined, undefined, () => writable);
    assert.equal(result.kind, 'json');
    if (result.kind !== 'json') continue;
    assert.equal(result.status, 200);
    const meta = result.obj as { user?: string; runtimeDesktop?: Record<string, unknown> };
    assert.equal(meta.user, 'config.json');
    assert.deepEqual(Object.keys(meta.runtimeDesktop ?? {}).sort(), [
      'canRestart',
      'hardwareAcceleration',
      'isWindows',
      'windowMode',
    ]);
  }
});

test('配置写入排队期间控制权被撤销时，执行前会再次拒绝请求', async () => {
  let active = true;
  const { handlePetRoute } = createHttpRoute({} as never);
  const pending = handlePetRoute(`${ROUTE_SEGMENT}/config`, 'PUT', '{}', undefined, () => active);
  active = false;

  const result = await pending;
  assert.equal(result.kind, 'json');
  if (result.kind !== 'json') return;
  assert.equal(result.status, 409);
  assert.deepEqual(result.obj, {
    ok: false,
    reason: 'control-priority',
    message: '桌面控制权已切换，请在当前控制端修改设置。',
  });
});
