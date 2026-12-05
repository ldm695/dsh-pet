/** 运行记忆存储契约：文件隔离、表面隔离、损坏回退与跨实例恢复。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RuntimeMemoryStore } from './runtime-memory.ts';

test('RuntimeMemoryStore persists each surface separately and tolerates malformed data', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pet-runtime-memory-'));
  try {
    const store = new RuntimeMemoryStore({ userRoot: join(root, 'user') });
    store.setPose('main', 'desktop', { x: 0.2, y: 0.3, facing: 'right', updatedAt: 1 });
    store.setPose('main', 'web', { x: 0.7, y: 0.8, facing: 'left', updatedAt: 2 });
    store.setSleeping('main', true);

    const restored = new RuntimeMemoryStore({ userRoot: join(root, 'user') });
    assert.deepEqual(restored.get('main'), {
      poses: {
        desktop: { x: 0.2, y: 0.3, facing: 'right', updatedAt: 1 },
        web: { x: 0.7, y: 0.8, facing: 'left', updatedAt: 2 },
      },
      sleeping: true,
    });

    const corruptRoot = join(root, 'corrupt');
    mkdirSync(corruptRoot);
    writeFileSync(join(corruptRoot, 'runtime-memory.json'), '{ invalid', 'utf8');
    assert.equal(new RuntimeMemoryStore({ userRoot: corruptRoot }).get('main'), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
