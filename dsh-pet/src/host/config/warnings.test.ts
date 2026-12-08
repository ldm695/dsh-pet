/** 配置告警去重策略的单元测试。 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createWarnOnce } from './warnings.ts';

describe('createWarnOnce', () => {
  test('同一 key 只记录一次，不同 key 各记录一次', () => {
    const messages: string[] = [];
    const warnOnce = createWarnOnce((message) => messages.push(message));

    warnOnce('main:pets', '缺少宠物列表');
    warnOnce('main:pets', '缺少宠物列表');
    warnOnce('pack:pets', '缺少宠物列表');

    assert.deepEqual(messages, ['缺少宠物列表', '缺少宠物列表']);
  });
});
