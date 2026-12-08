/** 判断移动候选是否优于当前最佳候选，统一安全性、转向和间距的优先级。 */
export function prefersMoveCandidate(
  candidate: { clearance: number; headingChanges: number },
  current: { clearance: number; headingChanges: number } | null,
): boolean {
  const safe = candidate.clearance >= 0;
  const currentSafe = current !== null && current.clearance >= 0;
  return (
    current === null ||
    (safe && !currentSafe) ||
    (safe === currentSafe && safe && candidate.headingChanges < current.headingChanges) ||
    (safe === currentSafe &&
      (!safe || candidate.headingChanges === current.headingChanges) &&
      candidate.clearance > current.clearance)
  );
}
