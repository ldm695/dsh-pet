/** 验证 DSH Web 宿主登记只共享 origin，且生命周期结束会撤销登记。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerDshWebHost } from './dsh-web-host.ts';

test('publishes only the local origin and removes its registration on cleanup', () => {
  const userRoot = mkdtempSync(join(tmpdir(), 'dsh-web-host-'));
  let setup: (() => (() => void) | void) | undefined;
  let label = '';
  let cleanup: (() => void) | undefined;

  try {
    registerDshWebHost(
      {
        webServer: { port: 43123, getOrigin: () => 'http://127.0.0.1:43123/?token=private#fragment' },
        effect: (callback, effectLabel) => {
          setup = callback;
          label = effectLabel;
        },
      },
      userRoot,
    );

    assert.equal(label, 'dsh-pet: DSH Web host registration');
    cleanup = setup?.() ?? undefined;
    const registration = join(userRoot, 'dsh-web-hosts', `${process.pid}.json`);
    const record = JSON.parse(readFileSync(registration, 'utf8')) as Record<string, unknown>;
    assert.equal(record.pid, process.pid);
    assert.equal(record.url, 'http://127.0.0.1:43123');
    assert.equal(typeof record.updatedAt, 'string');
    assert.equal(JSON.stringify(record).includes('private'), false);

    cleanup?.();
    cleanup = undefined;
    assert.equal(existsSync(registration), false);
  } finally {
    cleanup?.();
    rmSync(userRoot, { recursive: true, force: true });
  }
});
