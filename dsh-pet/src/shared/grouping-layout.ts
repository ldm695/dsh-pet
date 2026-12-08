/** 桌面立即聚集的碰撞盒落点规划。 */
import { bodyPixelBox, rectsOverlap } from './physics.ts';

export interface GroupingLayoutArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GroupingLayoutPet {
  id: string;
  size: number;
}

export interface GroupingLayoutPoint {
  id: string;
  x: number;
  y: number;
  size: number;
  bottomPad?: number;
}

function bodyAt(point: GroupingLayoutPoint) {
  return bodyPixelBox({
    x: point.x - point.size / 2,
    y: point.y - (point.size * 9) / 32,
    size: point.size,
    bottomPad: point.bottomPad ?? (point.size * 9 * (360 - 330)) / (16 * 360),
  });
}

function fitsArea(point: GroupingLayoutPoint, area: GroupingLayoutArea): boolean {
  const body = bodyAt(point);
  return (
    body.left >= area.x &&
    body.top >= area.y &&
    body.right <= area.x + area.width &&
    body.bottom <= area.y + area.height
  );
}

/** 在中心周围均匀排位；仅返回整批通过边界与碰撞检查的方案。 */
export function planGroupingLayout(
  area: GroupingLayoutArea,
  center: { x: number; y: number },
  pets: readonly GroupingLayoutPet[],
  blocked: readonly GroupingLayoutPoint[] = [],
  random: () => number = Math.random,
): GroupingLayoutPoint[] | undefined {
  if (
    ![area.x, area.y, area.width, area.height, center.x, center.y].every(Number.isFinite) ||
    area.width <= 0 ||
    area.height <= 0 ||
    pets.some((pet) => !pet.id || !Number.isFinite(pet.size) || pet.size <= 0)
  ) {
    return undefined;
  }
  if (pets.length === 0) return [];

  const ordered = [...pets].sort((left, right) => right.size - left.size || left.id.localeCompare(right.id));
  const maxSize = ordered[0]!.size;
  const minRadius = maxSize * 0.7;
  const maxRadius = Math.hypot(area.width, area.height);
  const radiusStep = Math.max(8, maxSize / 5);
  const phase = random() * Math.PI * 2;
  const angleCount = 96;
  const offsets = Array.from({ length: angleCount }, (_, index) => (Math.PI * 2 * index) / angleCount);

  for (let radius = minRadius; radius <= maxRadius; radius += radiusStep) {
    const placed: GroupingLayoutPoint[] = [];
    let complete = true;
    for (let index = 0; index < ordered.length; index += 1) {
      const pet = ordered[index]!;
      const nominalAngle = phase + (Math.PI * 2 * index) / ordered.length;
      const candidates = offsets
        .map((offset) => ({ angle: nominalAngle + offset, distance: Math.min(offset, Math.PI * 2 - offset) }))
        .sort((left, right) => left.distance - right.distance)
        .map(({ angle }) => ({
          id: pet.id,
          size: pet.size,
          x: center.x + Math.cos(angle) * radius,
          y: center.y + Math.sin(angle) * radius,
        }));
      const point = candidates.find((candidate) => {
        if (!fitsArea(candidate, area)) return false;
        const body = bodyAt(candidate);
        return ![...blocked, ...placed].some((other) => rectsOverlap(body, bodyAt(other)));
      });
      if (!point) {
        complete = false;
        break;
      }
      placed.push(point);
    }
    if (complete) return placed;
  }
  return undefined;
}
