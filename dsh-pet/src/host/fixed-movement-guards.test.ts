import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { MoveTargets } from '../shared/move-targets.ts';

const readSource = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('固定宠物不参与 Fork 移动算法', () => {
  test('固定宠物登记为不可让位障碍，但没有 needsMove', () => {
    const targets = new MoveTargets();
    targets.update('fixed', { x: 100, y: 100, size: 100, fixed: true, groupEligible: false });
    targets.update('mobile', { x: 110, y: 100, size: 100, groupEligible: true });
    const snapshot = targets.snapshot();
    const fixed = snapshot.find((entry) => entry.petId === 'fixed');
    const mobile = snapshot.find((entry) => entry.petId === 'mobile');
    assert.equal(fixed?.fixed, true);
    assert.equal(fixed?.needsMove, false);
    assert.equal(fixed?.needsMoveImmediately, false);
    assert.equal(mobile?.needsMove, true, '可移动宠物应自行让开固定障碍');
  });

  test('浏览器和 Electron 的聚集目标登记都排除固定宠物', () => {
    const browser = readSource('../client/pet/card/motion.ts');
    const desktop = readSource('../../runtime/electron-helper/sprite/move-targets.js');
    assert.ok(
      /groupEligible:\s*cfgRef\.current\.webHorizontalOnly\s*!==\s*true\s*&&\s*cfgRef\.current\.webFixedEnabled\s*!==\s*true/.test(
        browser,
      ),
      '浏览器端 groupEligible 必须排除 webFixedEnabled',
    );
    assert.ok(
      /groupEligible:\s*(?:this\.confineToScreen\s*!==\s*true\s*&&\s*)?this\.pet\.desktopHorizontalOnly\s*!==\s*true\s*&&\s*this\.pet\.desktopFixedEnabled\s*!==\s*true/.test(
        desktop,
      ),
      'Electron 端 groupEligible 必须排除 desktopFixedEnabled',
    );
  });

  test('屏幕连接处/外沿回归在固定宠物入口直接退出', () => {
    const sprite = readSource('../../runtime/electron-helper/sprite/display-containment.js');
    const block =
      /startDisplayContainmentMove[\s\S]*?if \(this\.pet\.desktopFixedEnabled\) \{([\s\S]*?)return false;/.exec(sprite);
    assert.ok(block, '必须能定位固定宠物回归门禁');
    assert.match(block[1], /displayReturnReason = null/);
    assert.match(block[1], /displayCorrectionPending = false/);
  });
});
