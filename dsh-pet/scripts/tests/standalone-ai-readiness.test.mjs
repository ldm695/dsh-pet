import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { fetchStandaloneAiReady } = require('../../runtime/electron-helper/main/standalone-ai-readiness.js');
const token = 'A'.repeat(43);
const authUrl = `http://127.0.0.1:3080/standalone-ai/#token=${token}`;

function response(body, status = 200) {
  return { ok: status >= 200 && status < 300, json: async () => body };
}

function stubFetch(t, handler) {
  const original = globalThis.fetch;
  const set = (next) => {
    globalThis.fetch = next;
  };
  globalThis.fetch = handler;
  t.after(() => {
    globalThis.fetch = original;
  });
  return set;
}

test('invalid settings URLs or tokens never make a request', async (t) => {
  let calls = 0;
  stubFetch(t, async () => {
    calls += 1;
    return response({ ready: true });
  });

  for (const url of [
    '',
    'https://127.0.0.1:3080/standalone-ai/#token=' + token,
    'http://example.invalid:3080/standalone-ai/#token=' + token,
    'http://127.0.0.1:3080/standalone-ai/#token=invalid',
  ]) {
    assert.equal(await fetchStandaloneAiReady({ authUrl: url }), false);
  }
  assert.equal(calls, 0);
});

test('ready status returns immediately with the launch token', async (t) => {
  const calls = [];
  stubFetch(t, async (url, init) => {
    calls.push({ url: String(url), init });
    return response({ ready: true });
  });

  assert.equal(await fetchStandaloneAiReady({ authUrl }), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:3080/standalone-ai/status');
  assert.equal(calls[0].init.headers['X-DSH-Pet-Token'], token);
  assert.equal(calls[0].init.cache, 'no-store');
});

test('settings window can disable model fallback when readiness is unknown', async (t) => {
  let calls = 0;
  stubFetch(t, async () => {
    calls += 1;
    return response({ ready: false });
  });

  assert.equal(await fetchStandaloneAiReady({ authUrl, fallbackToModels: false }), false);
  assert.equal(calls, 1);
});

test('pet readiness can fall back to a model request after the status endpoint reports false', async (t) => {
  const calls = [];
  stubFetch(t, async (url, init) => {
    calls.push({ url: String(url), init });
    return calls.length === 1 ? response({ ready: false }) : response({ ready: true });
  });

  assert.equal(await fetchStandaloneAiReady({ authUrl }), true);
  assert.deepEqual(
    calls.map((call) => [call.url, call.init.method ?? 'GET']),
    [
      ['http://127.0.0.1:3080/standalone-ai/status', 'GET'],
      ['http://127.0.0.1:3080/standalone-ai/models', 'POST'],
    ],
  );
  assert.equal(calls[1].init.headers['X-DSH-Pet-Token'], token);
  assert.equal(calls[1].init.headers['Content-Type'], 'application/json');
  assert.equal(calls[1].init.body, '{}');
});

test('network and response failures fail closed', async (t) => {
  const setFetch = stubFetch(t, async () => {
    throw new Error('connection refused');
  });
  assert.equal(await fetchStandaloneAiReady({ authUrl }), false);

  setFetch(async () => response({}, 403));
  assert.equal(await fetchStandaloneAiReady({ authUrl }), false);
});
