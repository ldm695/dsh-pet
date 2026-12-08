/** 校验物理配置中的四个数值字段，供设置表单与 Host 的完整配置校验共用。 */
export function physicsNumericFieldsValid(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const physics = value as Record<string, unknown>;
  const gravity = Number(physics.gravity);
  const restitution = Number(physics.restitution);
  const groundFriction = Number(physics.groundFriction);
  const throwPower = Number(physics.throwPower);
  return (
    Number.isFinite(gravity) &&
    gravity >= 0 &&
    Number.isFinite(restitution) &&
    restitution >= 0 &&
    restitution <= 1 &&
    Number.isFinite(groundFriction) &&
    groundFriction >= 0 &&
    Number.isFinite(throwPower) &&
    throwPower > 0
  );
}
