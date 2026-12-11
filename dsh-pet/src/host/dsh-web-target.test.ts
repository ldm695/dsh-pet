import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resolveDshWebUrl } = require('../../runtime/electron-helper/main/dsh-web-target.js') as {
  resolveDshWebUrl(options: { openTarget: string; env: Record<string, string | undefined> }): string | null;
};

describe('DSH Web 目标解析', () => {
  test('优先使用 DSH_WEB_URL', () => {
    assert.equal(
      resolveDshWebUrl({
        openTarget: 'standalone',
        env: { DSH_WEB_URL: 'http://127.0.0.1:4000/#token=x', DSH_PET_SITE_URL: 'http://127.0.0.1:3080/x' },
      }),
      'http://127.0.0.1:4000/#token=x',
    );
  });

  test('独立模式绝不回退到桌宠自身站点', () => {
    assert.equal(
      resolveDshWebUrl({
        openTarget: 'standalone',
        env: { DSH_PET_SITE_URL: 'http://127.0.0.1:3080/#token=x' },
      }),
      null,
    );
  });

  test('web 宿主可使用宿主站点地址', () => {
    assert.equal(
      resolveDshWebUrl({
        openTarget: 'web',
        env: { DSH_PET_SITE_URL: 'http://127.0.0.1:4000/#token=x' },
      }),
      'http://127.0.0.1:4000/#token=x',
    );
  });

  test('桌面宿主不回退到桌宠站点（打开的是应用主窗口，不是网页）', () => {
    assert.equal(
      resolveDshWebUrl({
        openTarget: 'desktop',
        env: { DSH_PET_SITE_URL: 'http://127.0.0.1:4000/#token=x' },
      }),
      null,
    );
  });
});
