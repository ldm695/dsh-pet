import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ROUTE_PATH } from '../../shared/constants.ts';
import { saveFixedGroupingCenter } from './grouping-commands.ts';

test('保存固定聚集中心会发送局部配置写入', async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl = '';
  let requestInit: RequestInit | undefined;
  globalThis.fetch = async (input, init) => {
    requestUrl = String(input);
    requestInit = init;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  try {
    await saveFixedGroupingCenter({ x: 0.25, y: 0.75 });
    assert.equal(requestUrl, ROUTE_PATH + '/config?field=groupingFixedCenter&deferRestart=1');
    assert.equal(requestInit?.method, 'PUT');
    assert.deepEqual(JSON.parse(String(requestInit?.body)), { groupingFixedCenter: { x: 0.25, y: 0.75 } });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('固定聚集中心写入在 HTTP 或业务失败时拒绝', async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const response of [
      new Response(JSON.stringify({ ok: true }), { status: 503 }),
      new Response(JSON.stringify({ ok: false }), { status: 200 }),
    ]) {
      globalThis.fetch = async () => response;
      await assert.rejects(saveFixedGroupingCenter({ x: 0.5, y: 0.5 }));
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
