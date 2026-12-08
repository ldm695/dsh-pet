/**
 * 宠物运行记忆：独立于用户配置保存姿态与稳定睡眠状态。
 *
 * 文件损坏或不可写不会阻断宿主启动；desktop/web 姿态分开存，睡眠状态按宠物共享。
 * @module dsh-pet/src/host/runtime-memory
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { PetFacing, PetFacingY, StateSurface } from '../shared/state-types.ts';

/** 连续姿态上报的异步落盘节流间隔（ms）。 */
const POSE_FLUSH_INTERVAL_MS = 3000;

export type RuntimeSurface = StateSurface;
export interface RuntimePose {
  x: number;
  y: number;
  facing: PetFacing;
  facingY?: PetFacingY;
  updatedAt: number;
}
export interface RuntimePetMemory {
  poses?: Partial<Record<RuntimeSurface, RuntimePose>>;
  sleeping?: boolean;
}
type RuntimeDocument = { version: 1; pets: Record<string, RuntimePetMemory> };

function emptyDocument(): RuntimeDocument {
  return { version: 1, pets: {} };
}

function validPose(value: unknown): value is RuntimePose {
  if (!value || typeof value !== 'object') return false;
  const pose = value as Record<string, unknown>;
  return (
    typeof pose.x === 'number' &&
    Number.isFinite(pose.x) &&
    typeof pose.y === 'number' &&
    Number.isFinite(pose.y) &&
    (pose.facing === 'left' || pose.facing === 'right') &&
    (pose.facingY === undefined || pose.facingY === 'up' || pose.facingY === 'down') &&
    typeof pose.updatedAt === 'number' &&
    Number.isFinite(pose.updatedAt)
  );
}

function readDocument(file: string): RuntimeDocument {
  try {
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return emptyDocument();
    const root = raw as Record<string, unknown>;
    if (root.version !== 1 || !root.pets || typeof root.pets !== 'object' || Array.isArray(root.pets)) {
      return emptyDocument();
    }
    const pets: RuntimeDocument['pets'] = {};
    for (const [id, item] of Object.entries(root.pets as Record<string, unknown>)) {
      if (!item || typeof item !== 'object' || !id) continue;
      const entry = item as Record<string, unknown>;
      const poses: RuntimePetMemory['poses'] = {};
      if (entry.poses && typeof entry.poses === 'object') {
        const source = entry.poses as Record<string, unknown>;
        for (const surface of ['desktop', 'web'] as const) {
          if (validPose(source[surface])) poses[surface] = source[surface];
        }
      }
      if (Object.keys(poses).length || typeof entry.sleeping === 'boolean') {
        pets[id] = {
          ...(Object.keys(poses).length ? { poses } : {}),
          ...(typeof entry.sleeping === 'boolean' ? { sleeping: entry.sleeping } : {}),
        };
      }
    }
    return { version: 1, pets };
  } catch {
    return emptyDocument();
  }
}

/** 持久化存储。每次变更都原子替换文件，写入错误仅告警，不影响宠物运行。 */
export class RuntimeMemoryStore {
  declare private readonly file: string;
  declare private readonly warn: (message: string) => void;
  declare private document: RuntimeDocument;
  declare private lastWriteAt: number;
  declare private poseFlushTimer: ReturnType<typeof setTimeout> | null;
  declare private writing: boolean;
  declare private pendingAsyncWrite: boolean;
  declare private writeGeneration: number;

  constructor(opts: { userRoot: string; warn?: (message: string) => void }) {
    this.file = join(opts.userRoot, 'runtime-memory.json');
    this.warn = opts.warn ?? (() => undefined);
    this.document = readDocument(this.file);
    this.lastWriteAt = 0;
    this.poseFlushTimer = null;
    this.writing = false;
    this.pendingAsyncWrite = false;
    this.writeGeneration = 0;
  }

  get(petId: string): RuntimePetMemory | undefined {
    return this.document.pets[petId];
  }

  setPose(petId: string, surface: RuntimeSurface, pose: RuntimePose): void {
    const current = this.document.pets[petId] ?? {};
    const poses = { ...current.poses, [surface]: pose };
    this.document.pets[petId] = { ...current, poses };
    this.schedulePoseFlush();
  }

  setSleeping(petId: string, sleeping: boolean): void {
    this.document.pets[petId] = { ...this.document.pets[petId], sleeping };
    this.flush();
  }

  /** 将最近一次状态同步写盘（显式睡眠变化或进程收尾使用，优先级高于进行中的异步落盘）。 */
  flush(): void {
    if (this.poseFlushTimer !== null) clearTimeout(this.poseFlushTimer);
    this.poseFlushTimer = null;
    this.pendingAsyncWrite = false;
    this.writeGeneration += 1;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const temp = this.file + '.tmp';
      writeFileSync(temp, JSON.stringify(this.document), 'utf8');
      renameSync(temp, this.file);
      this.lastWriteAt = Date.now();
    } catch (error) {
      this.warn('运行记忆写入失败：' + (error instanceof Error ? error.message : String(error)));
    }
  }

  /** 连续姿态变更的异步串行落盘：不阻塞主进程事件循环，若期间发生更新的同步 flush 则放弃覆盖。 */
  private async flushAsync(): Promise<void> {
    if (this.writing) {
      this.pendingAsyncWrite = true;
      return;
    }
    this.writing = true;
    this.pendingAsyncWrite = false;
    const generation = ++this.writeGeneration;
    const payload = JSON.stringify(this.document);
    const temp = `${this.file}.${process.pid}.${generation}.tmp`;
    try {
      await mkdir(dirname(this.file), { recursive: true });
      await writeFile(temp, payload, 'utf8');
      if (this.writeGeneration === generation) {
        await rename(temp, this.file);
        this.lastWriteAt = Date.now();
      } else {
        await unlink(temp).catch(() => undefined);
      }
    } catch (error) {
      await unlink(temp).catch(() => undefined);
      this.warn('运行记忆写入失败：' + (error instanceof Error ? error.message : String(error)));
    } finally {
      this.writing = false;
      if (this.pendingAsyncWrite) {
        this.pendingAsyncWrite = false;
        void this.flushAsync();
      }
    }
  }

  private schedulePoseFlush(): void {
    if (this.poseFlushTimer !== null) return;
    const remaining = Math.max(0, POSE_FLUSH_INTERVAL_MS - (Date.now() - this.lastWriteAt));
    this.poseFlushTimer = setTimeout(() => {
      this.poseFlushTimer = null;
      void this.flushAsync();
    }, remaining);
    if (process.env.NODE_TEST_CONTEXT === undefined) this.poseFlushTimer.unref?.();
  }
}
