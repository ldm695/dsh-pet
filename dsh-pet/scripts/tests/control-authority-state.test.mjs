import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const {
  AUTHORITY_STATE_VERSION,
  authorityStatePathFor,
  normalizeAuthorityState,
  readAuthorityState,
  writeAuthorityState,
} = require('../../runtime/electron-helper/main/control-authority-state.js');

function tempHome(t) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pet-authority-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

test('状态文件路径位于 dsh-pet 目录', () => {
  assert.equal(authorityStatePathFor('C:/dsh'), join('C:/dsh', 'dsh-pet', 'control-authority.json'));
});

test('文件缺失、损坏或版本不符时返回 null', (t) => {
  const home = tempHome(t);
  const statePath = authorityStatePathFor(home);
  assert.equal(readAuthorityState(statePath), null);

  mkdirSync(join(home, 'dsh-pet'), { recursive: true });
  writeFileSync(statePath, '{not json');
  assert.equal(readAuthorityState(statePath), null);

  writeFileSync(statePath, JSON.stringify({ version: 99, activeSurface: 'web' }));
  assert.equal(readAuthorityState(statePath), null);
});

test('原子写入后可读回完整状态', (t) => {
  const home = tempHome(t);
  const statePath = authorityStatePathFor(home);
  const state = {
    version: AUTHORITY_STATE_VERSION,
    activeSurface: 'standalone',
    lastNonEmptySurface: 'standalone',
    activeDisplayName: 'DSH Pet',
    updatedAt: 123,
    lastHandoff: { from: 'web', to: 'standalone', at: 120 },
    pendingHandoff: null,
  };

  assert.equal(writeAuthorityState(statePath, state), true);
  assert.deepEqual(readAuthorityState(statePath), state);

  const leftovers = readdirSync(join(home, 'dsh-pet')).filter((name) => name.endsWith('.tmp'));
  assert.deepEqual(leftovers, []);
});

test('活动端为空时保留最近的非空端', (t) => {
  const home = tempHome(t);
  const statePath = authorityStatePathFor(home);

  writeAuthorityState(statePath, {
    version: AUTHORITY_STATE_VERSION,
    activeSurface: 'web',
    lastNonEmptySurface: 'web',
    activeDisplayName: 'DSH Web',
    updatedAt: 1,
    lastHandoff: null,
  });
  writeAuthorityState(statePath, {
    version: AUTHORITY_STATE_VERSION,
    activeSurface: null,
    lastNonEmptySurface: 'web',
    activeDisplayName: '',
    updatedAt: 2,
    lastHandoff: null,
  });

  const state = readAuthorityState(statePath);
  assert.equal(state.activeSurface, null);
  assert.equal(state.lastNonEmptySurface, 'web');
});

test('归一化拒绝未知 surface 与非法握手记录', () => {
  assert.equal(
    normalizeAuthorityState({ version: AUTHORITY_STATE_VERSION, activeSurface: 'bogus' }).activeSurface,
    null,
  );
  const state = normalizeAuthorityState({
    version: AUTHORITY_STATE_VERSION,
    activeSurface: 'web',
    lastHandoff: { from: 'web', to: 'bogus', at: 1 },
    pendingHandoff: { from: 'web', to: 'standalone', at: 2 },
  });
  assert.equal(state.lastHandoff, null);
  assert.deepEqual(state.pendingHandoff, { from: 'web', to: 'standalone', at: 2 });
});

test('写入后文件内容是合法 JSON', (t) => {
  const home = tempHome(t);
  const statePath = authorityStatePathFor(home);
  writeAuthorityState(statePath, {
    version: AUTHORITY_STATE_VERSION,
    activeSurface: 'desktop',
    lastNonEmptySurface: 'desktop',
    updatedAt: 7,
    lastHandoff: null,
  });
  assert.doesNotThrow(() => JSON.parse(readFileSync(statePath, 'utf8')));
});
