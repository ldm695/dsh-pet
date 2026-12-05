import type { GroupingCenterRuntimeSnapshot, GroupingCenterSurfaceState } from './types.ts';

/** 只对现有规划器确认合法的候选落点做群体分布评分。 */
export interface GroupPoint {
  x: number;
  y: number;
  size: number;
  eligible?: boolean;
  suspended?: boolean;
  /** 睡眠中的宠物不参与中心、扇区或半径统计，但仍作为视觉重叠障碍。 */
  sleeping?: boolean;
  /** 处于非终态工作状态中的宠物仍作为视觉重叠障碍保留。 */
  working?: boolean;
  /** object-fit: contain 后的素材画面矩形；不含桌宠透明窗口留白。 */
  artRect?: { x: number; y: number; width: number; height: number };
}

export interface GroupCandidate<T> {
  value: T;
  point: GroupPoint;
}

/** 虚拟中心更新间隔下限与默认值。 */
export const MIN_GROUP_CENTER_INTERVAL_SEC = 1_800;
export const DEFAULT_GROUP_CENTER_INTERVAL_SEC = 3_600;
export const MAX_GROUP_CENTER_INTERVAL_SEC = 2_147_483;
/** 持久化中心即使仍有剩余时间，墙上时间超过一周也必须重建。 */
export const GROUP_CENTER_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** 默认虚拟中心时间片，给多次普通移动留出真正靠近并形成群体的时间。 */
export const GROUP_CENTER_INTERVAL_MS = DEFAULT_GROUP_CENTER_INTERVAL_SEC * 1000;

/** 素材画面水平/垂直方向允许重叠上限（分别按较窄宽度、较矮高度的比例）。 */
export const GROUP_ARTWORK_OVERLAP_X_LIMIT = 0.3;
export const GROUP_ARTWORK_OVERLAP_Y_LIMIT = 0.18;

/** 到达各方向重叠上限该比例时开始撤掉向心偏好，避免宠物一路贴到明显的重叠区。 */
export const GROUP_APPROACH_OVERLAP_RATIO = 0.75;

const NEAR_CENTER_RADIUS_FACTOR = 1.25;
const APPROACH_DISTANCE_WEIGHT = 12;

export interface GroupHeading {
  facing: 'left' | 'right';
  facingY: 'up' | 'down';
}

/**
 * 桌面显示器拓扑签名：先把每块屏相对外接矩形归一化，再固定精度拼接。
 * 物理像素/页面 zoom 不同的消费端会得到同一签名，但分辨率、相对位置或尺寸变化会失效。
 */
export function groupingTopologySignature(
  bounds: readonly { x: number; y: number; width: number; height: number }[],
): string {
  if (bounds.length === 0) return 'empty';
  const minX = Math.min(...bounds.map((area) => area.x));
  const minY = Math.min(...bounds.map((area) => area.y));
  const maxX = Math.max(...bounds.map((area) => area.x + area.width));
  const maxY = Math.max(...bounds.map((area) => area.y + area.height));
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const round = (value: number): number => Math.round(value * 10_000) / 10_000;
  return bounds
    .map((area) =>
      [
        round((area.x - minX) / width),
        round((area.y - minY) / height),
        round(area.width / width),
        round(area.height / height),
      ].join(','),
    )
    .sort()
    .join(';');
}

const isFiniteNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function validRuntimeSurface(value: unknown): value is GroupingCenterSurfaceState {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  const center = item.center;
  const centerObject = center && typeof center === 'object' ? (center as Record<string, unknown>) : null;
  const centerValid =
    center === null ||
    (centerObject !== null &&
      isFiniteNum(centerObject.x) &&
      centerObject.x >= 0 &&
      centerObject.x <= 1 &&
      isFiniteNum(centerObject.y) &&
      centerObject.y >= 0 &&
      centerObject.y <= 1);
  return (
    centerValid &&
    isFiniteNum(item.centerCreatedAt) &&
    isFiniteNum(item.remainingMs) &&
    isFiniteNum(item.intervalSec) &&
    (item.topology === null || typeof item.topology === 'string') &&
    isFiniteNum(item.generation) &&
    isFiniteNum(item.generationAt) &&
    isFiniteNum(item.updatedAt)
  );
}

/** 校验 GET /grouping-center 或 sections.grouping 的数据形状。 */
export function readGroupingCenterRuntime(value: unknown): GroupingCenterRuntimeSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  return validRuntimeSurface(item.desktop) && validRuntimeSurface(item.web)
    ? { desktop: item.desktop, web: item.web }
    : null;
}

/** 判断一个屏幕内的中心点是否落在允许区域；没有限制时视为始终允许。 */
export function groupCenterWithinArea(
  point: Pick<GroupPoint, 'x' | 'y'>,
  area?: { x: number; y: number; width: number; height: number } | null,
): boolean {
  if (!area) return true;
  return point.x >= area.x && point.x < area.x + area.width && point.y >= area.y && point.y < area.y + area.height;
}

/** 聚集模式不继承当前朝向约束，四个方向象限都允许成为下一次普通移动。 */
export function groupingHeadings(facing: 'left' | 'right', facingY: 'up' | 'down' = 'down'): GroupHeading[] {
  const oppositeFacing: 'left' | 'right' = facing === 'left' ? 'right' : 'left';
  const oppositeFacingY: 'up' | 'down' = facingY === 'up' ? 'down' : 'up';
  return [
    { facing, facingY },
    { facing: oppositeFacing, facingY },
    { facing, facingY: oppositeFacingY },
    { facing: oppositeFacing, facingY: oppositeFacingY },
  ];
}

export function containArtworkRect(
  container: { x: number; y: number; width: number; height: number },
  naturalWidth: number,
  naturalHeight: number,
  petCenter: { x: number; y: number },
): { x: number; y: number; width: number; height: number } {
  const ratio =
    naturalWidth > 0 && naturalHeight > 0 ? naturalWidth / naturalHeight : container.width / container.height;
  const containerRatio = container.width / container.height;
  const width = containerRatio > ratio ? container.height * ratio : container.width;
  const height = containerRatio > ratio ? container.height : container.width / ratio;
  return {
    x: petCenter.x + container.x + (container.width - width) / 2 - container.width / 2,
    y: petCenter.y + container.y + (container.height - height) / 2 - container.height / 2,
    width,
    height,
  };
}

const SECTORS = 8;

function sector(point: GroupPoint, center: Pick<GroupPoint, 'x' | 'y'>): number {
  const angle = Math.atan2(point.y - center.y, point.x - center.x);
  return (Math.round(((angle + Math.PI) / (Math.PI * 2)) * SECTORS) + SECTORS) % SECTORS;
}

interface ArtworkOverlapStats {
  /** 按 X/Y 各轴允许上限归一化后的负载（0 无重叠，>=1 超出对应轴容限）。 */
  load: number;
  /** 超出容限后沿分离轴的物理重叠深度余量，用于二次方重罚。 */
  excess: number;
}

function groupArtworkOverlapStats(
  candidate: Pick<GroupPoint, 'artRect'>,
  peers: readonly GroupPoint[],
): ArtworkOverlapStats {
  const own = candidate.artRect;
  if (!own) return { load: 0, excess: 0 };
  let maxLoad = 0;
  let maxExcess = 0;
  for (const peer of peers) {
    // 睡眠或工作中的宠物仍占据空间；即使同时启用了横向限制/固定，
    // 也必须在素材重叠评分中作为障碍保留。
    if ((peer.eligible === false && !peer.sleeping && !peer.working) || peer.suspended || !peer.artRect) continue;
    const overlapX = Math.max(
      0,
      Math.min(own.x + own.width, peer.artRect.x + peer.artRect.width) - Math.max(own.x, peer.artRect.x),
    );
    const overlapY = Math.max(
      0,
      Math.min(own.y + own.height, peer.artRect.y + peer.artRect.height) - Math.max(own.y, peer.artRect.y),
    );
    const minWidth = Math.min(own.width, peer.artRect.width);
    const minHeight = Math.min(own.height, peer.artRect.height);
    if (overlapX <= 0 || overlapY <= 0 || minWidth <= 0 || minHeight <= 0) continue;
    const ratioX = overlapX / minWidth;
    const ratioY = overlapY / minHeight;
    // X/Y 各自按本轴边长与容限归一化后取较易分离的一轴，允许宽素材左右更贴近同时避免纵向叠压。
    const load = Math.min(ratioX / GROUP_ARTWORK_OVERLAP_X_LIMIT, ratioY / GROUP_ARTWORK_OVERLAP_Y_LIMIT);
    if (load > maxLoad) maxLoad = load;
    if (load > 1) {
      const excess = Math.min(ratioX - GROUP_ARTWORK_OVERLAP_X_LIMIT, ratioY - GROUP_ARTWORK_OVERLAP_Y_LIMIT);
      if (excess > maxExcess) maxExcess = excess;
    }
  }
  return { load: maxLoad, excess: maxExcess };
}

/**
 * 当前候选素材画面与群体中任一只宠物的最大归一化重叠负载（1.0 表示到达该分离轴允许上限）。
 * 没有素材几何时返回 0，让调用方保留原有可达性判断。
 */
export function groupArtworkOverlapRatio(candidate: Pick<GroupPoint, 'artRect'>, peers: readonly GroupPoint[]): number {
  return groupArtworkOverlapStats(candidate, peers).load;
}

/**
 * 是否仍应优先缩小与虚拟中心的距离。
 *
 * 远离中心时允许强向心偏置；只有候选已经进入中心附近，并且素材画面重叠开始
 * 接近明显阈值时，才撤掉这种偏好，交回扇区均衡与重叠惩罚。
 */
export function shouldApproachGroupCenter(
  candidate: Pick<GroupPoint, 'x' | 'y' | 'artRect'>,
  center: Pick<GroupPoint, 'x' | 'y'>,
  peers: readonly GroupPoint[],
  desiredRadius: number,
  precomputedLoad?: number,
): boolean {
  const radial = Math.hypot(candidate.x - center.x, candidate.y - center.y);
  const nearCenter = radial <= Math.max(1, desiredRadius) * NEAR_CENTER_RADIUS_FACTOR;
  const overlapLoad = precomputedLoad ?? groupArtworkOverlapRatio(candidate, peers);
  return !(nearCenter && overlapLoad >= GROUP_APPROACH_OVERLAP_RATIO);
}

/** 每个配置时间片选一个共同漫游点；显示区数组在同一运行环境内一致。 */
export function movingGroupCenter(
  peers: readonly GroupPoint[],
  bounds: readonly { x: number; y: number; width: number; height: number }[] = [],
  now = Date.now(),
  intervalSec = DEFAULT_GROUP_CENTER_INTERVAL_SEC,
): GroupPoint | undefined {
  const active = peers.filter((peer) => peer.eligible !== false && !peer.suspended && !peer.sleeping);
  if (active.length === 0) return undefined;
  const x = active.reduce((sum, peer) => sum + peer.x, 0) / active.length;
  const y = active.reduce((sum, peer) => sum + peer.y, 0) / active.length;
  const size = active.reduce((sum, peer) => sum + peer.size, 0) / active.length;
  const safeIntervalSec = Number.isFinite(intervalSec)
    ? Math.max(MIN_GROUP_CENTER_INTERVAL_SEC, intervalSec)
    : DEFAULT_GROUP_CENTER_INTERVAL_SEC;
  const epoch = Math.floor(now / (safeIntervalSec * 1000));
  let seed = epoch >>> 0;
  const random = (): number => {
    seed = (seed + 0x9e3779b9) >>> 0;
    seed = Math.imul(seed ^ (seed >>> 16), 0x21f0aaad) >>> 0;
    seed = Math.imul(seed ^ (seed >>> 15), 0x735a2d97) >>> 0;
    seed = (seed ^ (seed >>> 15)) >>> 0;
    return (seed >>> 0) / 0x1_0000_0000;
  };
  if (bounds.length === 0) return { x, y, size };
  const sleepers = peers.filter((peer) => peer.sleeping && !peer.suspended);
  if (sleepers.length === 0) {
    const area = bounds[Math.floor(random() * bounds.length)]!;
    return {
      x: area.x + random() * area.width,
      y: area.y + random() * area.height,
      size,
    };
  }

  // 中心点仍只由清醒宠物决定，但自动取点应尽量避开睡眠宠物。
  // 采样与时间片种子绑定，保证同一时间片内所有窗口得到同一个中心。
  let best = { x: 0, y: 0, size };
  let bestClearance = -Infinity;
  for (let sample = 0; sample < 24; sample += 1) {
    const area = bounds[Math.floor(random() * bounds.length)]!;
    const candidate = {
      x: area.x + random() * area.width,
      y: area.y + random() * area.height,
      size,
    };
    const clearance = Math.min(
      ...sleepers.map(
        (sleeper) => Math.hypot(candidate.x - sleeper.x, candidate.y - sleeper.y) / Math.max(1, size, sleeper.size),
      ),
    );
    if (clearance > bestClearance) {
      best = candidate;
      bestClearance = clearance;
    }
  }
  return best;
}

export interface GroupCenterResolution {
  override?: { x: number; y: number; expiresAt: number } | null;
  fixedCenter?: { x: number; y: number } | null;
  /** 宿主持久化的自动中心；优先级低于固定点，高于当前时间片自动选点。 */
  storedCenter?: { x: number; y: number } | null;
  peers: readonly GroupPoint[];
  bounds: readonly { x: number; y: number; width: number; height: number }[];
  wanderArea?: { x: number; y: number; width: number; height: number } | null;
  now?: number;
  intervalSec?: number;
  size: number;
}

/** 手动覆盖优先于固定点，固定点优先于时间片自动中心；无效坐标逐级回落。 */
export function resolveGroupCenter({
  override,
  fixedCenter,
  storedCenter,
  peers,
  bounds,
  wanderArea,
  now = Date.now(),
  intervalSec = DEFAULT_GROUP_CENTER_INTERVAL_SEC,
  size,
}: GroupCenterResolution): GroupPoint | undefined {
  if (
    override &&
    override.expiresAt > now &&
    Number.isFinite(override.x) &&
    Number.isFinite(override.y) &&
    groupCenterWithinArea(override, wanderArea)
  ) {
    return { x: override.x, y: override.y, size };
  }
  if (
    fixedCenter &&
    Number.isFinite(fixedCenter.x) &&
    Number.isFinite(fixedCenter.y) &&
    bounds.some((area) => groupCenterWithinArea(fixedCenter, area)) &&
    groupCenterWithinArea(fixedCenter, wanderArea)
  ) {
    return { x: fixedCenter.x, y: fixedCenter.y, size };
  }
  if (
    storedCenter &&
    Number.isFinite(storedCenter.x) &&
    Number.isFinite(storedCenter.y) &&
    bounds.some((area) => groupCenterWithinArea(storedCenter, area)) &&
    groupCenterWithinArea(storedCenter, wanderArea)
  ) {
    return { x: storedCenter.x, y: storedCenter.y, size };
  }
  return movingGroupCenter(peers, bounds, now, intervalSec);
}

/**
 * 依据候选中实际存在的角扇区均衡群体落点。候选由调用方的正规移动规划器生成，
 * 因而没有合法终点的区域不会进入可达扇区集合或占用率分母。
 */
export function chooseBalancedGroupCandidate<T>(
  candidates: readonly GroupCandidate<T>[],
  peers: readonly GroupPoint[],
  center: Pick<GroupPoint, 'x' | 'y'>,
): T | undefined {
  if (candidates.length === 0) return undefined;
  const reachable = new Set(candidates.map(({ point }) => sector(point, center)));
  const counts = new Map([...reachable].map((index) => [index, 0]));
  for (const peer of peers) {
    // 睡眠或工作中的宠物不主动聚集，但中心点若落在它附近，空闲宠物要围绕它一起分散，
    // 因而把它作为已占用扇区计算；固定但非睡眠/工作状态的宠物仍不参与分布。
    if ((peer.eligible === false && !peer.sleeping && !peer.working) || peer.suspended) continue;
    const index = sector(peer, center);
    if (reachable.has(index)) counts.set(index, (counts.get(index) ?? 0) + 1);
  }

  const distributionPeers = peers.filter(
    (peer) => !peer.suspended && (peer.eligible !== false || peer.sleeping || peer.working),
  );
  const meanSize =
    distributionPeers.length > 0
      ? distributionPeers.reduce((sum, peer) => sum + peer.size, 0) / distributionPeers.length
      : candidates[0]!.point.size;
  const desiredRadius = Math.max(candidates[0]!.point.size, meanSize * 1.5);
  let best: GroupCandidate<T> | undefined;
  let bestScore = Infinity;
  for (const candidate of candidates) {
    const radial = Math.hypot(candidate.point.x - center.x, candidate.point.y - center.y);
    const { load: overlapLoad, excess: overlapExcess } = groupArtworkOverlapStats(candidate.point, peers);
    const approaching = shouldApproachGroupCenter(candidate.point, center, peers, desiredRadius, overlapLoad);
    const occupancy = counts.get(sector(candidate.point, center)) ?? 0;
    const sectorPenalty = occupancy * desiredRadius * (approaching ? 1 : 3);
    let overlapPenalty = 0;
    if (overlapLoad > GROUP_APPROACH_OVERLAP_RATIO) {
      const soft = (Math.min(overlapLoad, 1) - GROUP_APPROACH_OVERLAP_RATIO) / (1 - GROUP_APPROACH_OVERLAP_RATIO);
      overlapPenalty += soft * soft * desiredRadius * 4;
    }
    if (overlapExcess > 0) {
      overlapPenalty += overlapExcess * overlapExcess * desiredRadius * 30;
    }
    const score = approaching
      ? radial * APPROACH_DISTANCE_WEIGHT + sectorPenalty + overlapPenalty
      : sectorPenalty + Math.abs(radial - desiredRadius) + overlapPenalty;
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best?.value;
}
