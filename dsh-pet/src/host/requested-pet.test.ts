import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookupRequestedPet, parseRequestedPetId, resolveRequestedPet } from './requested-pet.ts';

const cfg = {
  entry: {
    pets: [{ id: 'pet-a', name: 'A' }],
  },
};

test('指定宠物必填且错误分类保持一致', () => {
  assert.deepEqual(resolveRequestedPet(cfg, ''), {
    ok: false,
    reason: 'pet-required',
    message: 'pet 必填：要指定操作哪只桌宠',
  });
  assert.deepEqual(resolveRequestedPet(cfg, 'missing'), {
    ok: false,
    reason: 'unknown-pet',
    message: '没有这只桌宠：missing',
  });
});

test('找到实例时同时返回宠物和素材所属条目', () => {
  assert.deepEqual(resolveRequestedPet(cfg, ' pet-a '), {
    ok: true,
    petId: 'pet-a',
    entry: 'entry',
    conf: cfg.entry,
    pet: cfg.entry.pets[0],
  });
});

test('ID 解析不读取配置，供需要保持校验顺序的路由分阶段调用', () => {
  assert.deepEqual(parseRequestedPetId('  pet-a  '), { ok: true, petId: 'pet-a' });
  assert.deepEqual(parseRequestedPetId('  '), {
    ok: false,
    reason: 'pet-required',
    message: 'pet 必填：要指定操作哪只桌宠',
  });
  assert.equal(lookupRequestedPet(cfg, 'missing').ok, false);
});
