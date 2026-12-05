import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { selectNextDuePetId, selectNextEnabledBalancePet } from './auto-event-policy.ts';

const pets = [
  { id: 'main', balanceEnabled: true, sleeping: false },
  { id: 'pet-2', balanceEnabled: true, sleeping: true },
  { id: 'pet-3', balanceEnabled: false, sleeping: false },
  { id: 'pet-4', balanceEnabled: true, sleeping: false },
];

describe('自动事件轮转策略', () => {
  test('余额响应者从上一只之后轮转，并跳过睡眠和未启用宠物', () => {
    const isSleeping = (id: string) => pets.find((pet) => pet.id === id)?.sleeping === true;
    assert.equal(selectNextEnabledBalancePet(pets, 'main', (pet) => pet.id, isSleeping)?.id, 'pet-4');
    assert.equal(selectNextEnabledBalancePet(pets, 'pet-4', (pet) => pet.id, isSleeping)?.id, 'main');
  });

  test('碎碎念从到期集合中按配置顺序轮转', () => {
    assert.equal(selectNextDuePetId(pets, ['main', 'pet-2', 'pet-3'], 'main'), 'pet-2');
    assert.equal(selectNextDuePetId(pets, ['main', 'pet-2'], 'pet-2'), 'main');
    assert.equal(selectNextDuePetId(pets, ['pet-4'], 'main'), 'pet-4');
  });
});
