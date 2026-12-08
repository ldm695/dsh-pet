/** Filesystem transactions used only by the legacy Fork configuration migration. */
import {
  chmodSync,
  closeSync,
  copyFileSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

const MIGRATION_LOCK = 'legacy-fork-migration.lock';

export function timestamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:TZ.]/g, '')
    .slice(0, 14);
}

export function createBackupDir(userRoot: string, date: Date): string {
  const backups = join(userRoot, 'backups');
  mkdirSync(backups, { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 100; attempt++) {
    const suffix = attempt === 0 ? '' : `-${attempt}`;
    const path = join(backups, `legacy-fork-${timestamp(date)}${suffix}`);
    try {
      mkdirSync(path, { mode: 0o700 });
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new Error('Cannot allocate migration backup directory');
}

export function backupFile(source: string, destination: string): void {
  copyFileSync(source, destination);
  chmodSync(destination, 0o600);
}

export function atomicWriteText(path: string, value: string): void {
  const temporary = `${path}.${process.pid}.${randomUUID()}.migration.tmp`;
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    writeFileSync(fd, value, 'utf8');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(temporary, path);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
}

export function withMigrationLock<T>(userRoot: string, run: () => T): T {
  mkdirSync(userRoot, { recursive: true, mode: 0o700 });
  const directory = join(userRoot, '.migrations');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const lock = join(directory, MIGRATION_LOCK);
  let fd: number;
  try {
    fd = openSync(lock, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const ageMs = Date.now() - lstatSync(lock).mtimeMs;
    if (ageMs <= 60_000) {
      throw new Error('Another process is migrating DSH Pet data', { cause: error });
    }
    unlinkSync(lock);
    fd = openSync(lock, 'wx', 0o600);
  }
  try {
    writeFileSync(fd, String(process.pid), 'utf8');
    fsyncSync(fd);
    return run();
  } finally {
    closeSync(fd);
    unlinkSync(lock);
  }
}
