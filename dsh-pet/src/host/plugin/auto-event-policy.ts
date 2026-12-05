/** 自动事件的选择策略：只决定下一只响应者，不负责定时、生成或配置读取。 */

export function selectNextEnabledBalancePet<T extends { balanceEnabled?: unknown }>(
  pets: readonly T[],
  lastPetId: string | undefined,
  petId: (pet: T) => string,
  isSleeping: (id: string) => boolean,
): T | undefined {
  const lastIndex = pets.findIndex((pet) => petId(pet) === lastPetId);
  for (let offset = 1; offset <= pets.length; offset += 1) {
    const candidate = pets[(lastIndex + offset) % pets.length];
    if (!candidate || candidate.balanceEnabled !== true) continue;
    const id = petId(candidate);
    if (id && !isSleeping(id)) return candidate;
  }
  return undefined;
}

export function selectNextDuePetId(
  pets: readonly { id?: unknown }[],
  duePetIds: readonly string[],
  lastPetId: string | undefined,
): string | undefined {
  const due = new Set(duePetIds);
  const lastIndex = pets.findIndex((pet) => String(pet.id ?? '') === lastPetId);
  for (let offset = 1; offset <= pets.length; offset += 1) {
    const candidateId = String(pets[(lastIndex + offset) % pets.length]?.id ?? '');
    if (candidateId && due.has(candidateId)) return candidateId;
  }
  return undefined;
}
