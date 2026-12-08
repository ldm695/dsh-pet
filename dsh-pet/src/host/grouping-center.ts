/**
 * 聚集中心运行状态：持久结构保留桌面/网页两个槽位以兼容已有数据，当前仅桌面端使用聚集中心。
 *
 * 应用关闭期间不消耗剩余时间；中心墙上时间超过一周、拓扑变化或用户手动换点时重建。
 * 中心清空后由渲染端用 generationAt 启动确定性选点，并把结果回报到这里落盘。
 * @module dsh-pet/src/host/grouping-center
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  DEFAULT_GROUP_CENTER_INTERVAL_SEC,
  GROUP_CENTER_MAX_AGE_MS,
  MAX_GROUP_CENTER_INTERVAL_SEC,
  MIN_GROUP_CENTER_INTERVAL_SEC,
} from '../shared/pet-grouping.ts';
import type { StateSurface } from '../shared/state-types.ts';
import type { GroupingCenterRuntimeSnapshot, GroupingCenterSurfaceState } from '../shared/types.ts';

export type GroupingSurface = StateSurface;

interface GroupingCenterDocument {
  version: 1;
  surfaces: Partial<Record<GroupingSurface, GroupingCenterSurfaceState>>;
}

const SURFACES: readonly GroupingSurface[] = ['desktop', 'web'];
const CHECKPOINT_MS = 30_000;
const TICK_MS = 1_000;
const ACTIVE_REFRESH_MS = 5_000;

function clampIntervalSec(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_GROUP_CENTER_INTERVAL_SEC;
  return Math.max(MIN_GROUP_CENTER_INTERVAL_SEC, Math.min(MAX_GROUP_CENTER_INTERVAL_SEC, Math.round(n)));
}

function nextGeneration(now: number, previous: number): number {
  return Math.max(now, previous + 1);
}

function validCenter(value: unknown): value is { x: number; y: number } {
  if (!value || typeof value !== 'object') return false;
  const point = value as Record<string, unknown>;
  return (
    typeof point.x === 'number' &&
    Number.isFinite(point.x) &&
    point.x >= 0 &&
    point.x <= 1 &&
    typeof point.y === 'number' &&
    Number.isFinite(point.y) &&
    point.y >= 0 &&
    point.y <= 1
  );
}

function freshState(now: number, intervalSec: number, generation = now): GroupingCenterSurfaceState {
  return {
    center: null,
    centerCreatedAt: now,
    remainingMs: intervalSec * 1000,
    intervalSec,
    topology: null,
    anchorCenter: null,
    anchorTopology: null,
    generation,
    generationAt: now,
    updatedAt: now,
  };
}

function validState(value: unknown): value is GroupingCenterSurfaceState {
  if (!value || typeof value !== 'object') return false;
  const state = value as Record<string, unknown>;
  return (
    (state.center === null || validCenter(state.center)) &&
    typeof state.centerCreatedAt === 'number' &&
    Number.isFinite(state.centerCreatedAt) &&
    typeof state.remainingMs === 'number' &&
    Number.isFinite(state.remainingMs) &&
    state.remainingMs >= 0 &&
    typeof state.intervalSec === 'number' &&
    Number.isFinite(state.intervalSec) &&
    (state.topology === null || typeof state.topology === 'string') &&
    (state.anchorCenter === undefined || state.anchorCenter === null || validCenter(state.anchorCenter)) &&
    (state.anchorTopology === undefined || state.anchorTopology === null || typeof state.anchorTopology === 'string') &&
    typeof state.generation === 'number' &&
    Number.isFinite(state.generation) &&
    typeof state.generationAt === 'number' &&
    Number.isFinite(state.generationAt) &&
    typeof state.updatedAt === 'number' &&
    Number.isFinite(state.updatedAt)
  );
}

function readDocument(file: string, warn: (message: string) => void): GroupingCenterDocument {
  try {
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return { version: 1, surfaces: {} };
    const root = raw as Record<string, unknown>;
    if (root.version !== 1 || !root.surfaces || typeof root.surfaces !== 'object') {
      return { version: 1, surfaces: {} };
    }
    const source = root.surfaces as Record<string, unknown>;
    const surfaces: GroupingCenterDocument['surfaces'] = {};
    for (const surface of SURFACES) {
      if (validState(source[surface])) surfaces[surface] = source[surface];
    }
    return { version: 1, surfaces };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      warn('聚集中心状态不可用，已从空状态开始');
    }
    return { version: 1, surfaces: {} };
  }
}

export interface GroupingCenterRuntimeOptions {
  readonly file: string;
  readonly intervalSec: () => number;
  readonly isActive: (surface: GroupingSurface) => boolean;
  readonly onChange: (snapshot: GroupingCenterRuntimeSnapshot) => void;
  readonly warn?: (message: string) => void;
  readonly now?: () => number;
}

/** 宿主唯一的聚集中心状态机；桌面和网页分别计时、分别失效。 */
export class GroupingCenterRuntime {
  declare private readonly file: string;
  declare private readonly intervalSec: () => number;
  declare private readonly isActive: (surface: GroupingSurface) => boolean;
  declare private readonly onChange: (snapshot: GroupingCenterRuntimeSnapshot) => void;
  declare private readonly warn: (message: string) => void;
  declare private readonly now: () => number;
  declare private document: GroupingCenterDocument;
  declare private timer: ReturnType<typeof setInterval> | null;
  declare private lastTickAt: number;
  declare private lastFlushAt: number;
  declare private lastActivityAt: number;
  declare private active: Record<GroupingSurface, boolean>;
  declare private dirty: boolean;

  constructor(options: GroupingCenterRuntimeOptions) {
    this.file = options.file;
    this.intervalSec = options.intervalSec;
    this.isActive = options.isActive;
    this.onChange = options.onChange;
    this.warn = options.warn ?? (() => undefined);
    this.now = options.now ?? Date.now;
    this.document = readDocument(this.file, this.warn);
    this.timer = null;
    this.lastTickAt = this.now();
    this.lastFlushAt = this.lastTickAt;
    this.lastActivityAt = 0;
    this.active = { desktop: false, web: false };
    this.dirty = false;
    for (const surface of SURFACES) this.ensure(surface, this.lastTickAt);
  }

  start(): void {
    if (this.timer !== null) return;
    this.lastTickAt = this.now();
    this.refreshActivity(this.lastTickAt, true);
    this.onChange(this.snapshot());
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  dispose(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.flush();
  }

  snapshot(): GroupingCenterRuntimeSnapshot {
    const now = this.now();
    return {
      desktop: this.cloneState(this.ensure('desktop', now)),
      web: this.cloneState(this.ensure('web', now)),
    };
  }

  /** 用户主动刷新/选点：立即换点并从完整周期重新计时。 */
  setCenter(
    surface: GroupingSurface,
    center: { x: number; y: number },
    topology: string | null,
  ): GroupingCenterSurfaceState {
    if (!validCenter(center)) throw new Error('invalid grouping center');
    const now = this.now();
    const current = this.ensure(surface, now);
    return this.commitCenter(surface, center, topology, nextGeneration(now, current.generation), now);
  }

  /**
   * 渲染端在 center=null 或拓扑失配后回报自动中心。
   * 同一 generation/topology 的并发回报只接受第一份，避免多个桌面窗口互相覆盖。
   */
  reportCenter(
    surface: GroupingSurface,
    center: { x: number; y: number },
    topology: string,
    generation: number,
  ): GroupingCenterSurfaceState {
    if (!validCenter(center) || !topology || !Number.isFinite(generation)) {
      throw new Error('invalid grouping center report');
    }
    const now = this.now();
    this.tick(now);
    const current = this.ensure(surface, now);
    const topologyChanged = current.topology !== null && current.topology !== topology;
    if (!topologyChanged && (current.center || current.generation !== generation)) {
      return this.cloneState(current);
    }
    const nextGen = topologyChanged ? nextGeneration(now, current.generation) : current.generation;
    return this.commitCenter(surface, center, topology, nextGen, now);
  }

  tick(now = this.now()): void {
    const elapsedMs = Math.max(0, now - this.lastTickAt);
    this.lastTickAt = now;
    this.refreshActivity(now, false);
    let signal = false;
    for (const surface of SURFACES) {
      const state = this.ensure(surface, now);
      const intervalSec = this.currentIntervalSec();
      let changed = false;
      if (state.intervalSec !== intervalSec) {
        state.intervalSec = intervalSec;
        state.remainingMs = Math.min(state.remainingMs, intervalSec * 1000);
        changed = true;
      }
      if (state.center && now - state.centerCreatedAt >= GROUP_CENTER_MAX_AGE_MS) {
        this.reset(surface, state, now, intervalSec);
        signal = true;
        this.dirty = true;
        continue;
      }
      if (state.center && this.active[surface] && elapsedMs > 0) {
        state.remainingMs = Math.max(0, state.remainingMs - elapsedMs);
        state.updatedAt = now;
        this.dirty = true;
        if (state.remainingMs <= 0) {
          this.reset(surface, state, now, intervalSec);
          signal = true;
        }
      } else if (changed) {
        state.updatedAt = now;
        this.dirty = true;
      }
    }
    if (signal) {
      this.signal();
      this.flush();
    }
    if (this.dirty && now - this.lastFlushAt >= CHECKPOINT_MS) this.flush();
  }

  flush(): void {
    this.lastFlushAt = this.now();
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const temp = this.file + '.tmp';
      writeFileSync(temp, JSON.stringify(this.document), 'utf8');
      renameSync(temp, this.file);
      this.dirty = false;
    } catch (error) {
      this.warn('聚集中心状态写入失败：' + (error instanceof Error ? error.message : String(error)));
    }
  }

  private ensure(surface: GroupingSurface, now: number): GroupingCenterSurfaceState {
    let state = this.document.surfaces[surface];
    if (!state) {
      state = freshState(now, this.currentIntervalSec());
      this.document.surfaces[surface] = state;
      this.dirty = true;
    }
    return state;
  }

  private reset(surface: GroupingSurface, current: GroupingCenterSurfaceState, now: number, intervalSec: number): void {
    const generation = nextGeneration(now, current.generation);
    const next = freshState(now, intervalSec, generation);
    next.topology = current.topology;
    next.anchorCenter = current.center ?? current.anchorCenter ?? null;
    next.anchorTopology = current.topology ?? current.anchorTopology ?? null;
    this.document.surfaces[surface] = next;
  }

  private refreshActivity(now: number, force: boolean): void {
    if (!force && now - this.lastActivityAt < ACTIVE_REFRESH_MS) return;
    this.lastActivityAt = now;
    for (const surface of SURFACES) {
      try {
        this.active[surface] = this.isActive(surface);
      } catch {
        this.active[surface] = false;
      }
    }
  }

  private currentIntervalSec(): number {
    try {
      return clampIntervalSec(this.intervalSec());
    } catch {
      return DEFAULT_GROUP_CENTER_INTERVAL_SEC;
    }
  }

  private commitCenter(
    surface: GroupingSurface,
    center: { x: number; y: number },
    topology: string | null,
    generation: number,
    now: number,
  ): GroupingCenterSurfaceState {
    const intervalSec = this.currentIntervalSec();
    const next: GroupingCenterSurfaceState = {
      center: { x: center.x, y: center.y },
      centerCreatedAt: now,
      remainingMs: intervalSec * 1000,
      intervalSec,
      topology,
      anchorCenter: { x: center.x, y: center.y },
      anchorTopology: topology,
      generation,
      generationAt: now,
      updatedAt: now,
    };
    this.document.surfaces[surface] = next;
    this.dirty = true;
    this.signal();
    this.flush();
    return this.cloneState(next);
  }

  private signal(): void {
    this.onChange(this.snapshot());
  }

  private cloneState(state: GroupingCenterSurfaceState): GroupingCenterSurfaceState {
    return {
      ...state,
      center: state.center ? { ...state.center } : null,
      anchorCenter: state.anchorCenter ? { ...state.anchorCenter } : null,
    };
  }
}
