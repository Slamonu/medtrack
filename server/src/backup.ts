import { createHash } from 'node:crypto';
import { mkdir, open, readdir, rename, stat, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { isValidDate } from '@medtrack/shared';

/**
 * Dated copies of the phone's full export on another drive (e.g. a USB stick on the Pi).
 *
 * Kept per phone: one file a day for the last 7 days with a backup, plus the last file of
 * each of the previous 4 weeks and of each of the previous 12 months. Old files are only
 * deleted right after a new one is safely written, so a phone that stops sending loses nothing.
 */
export const KEEP = { days: 7, weeks: 4, months: 12 };

export class BackupError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface BackupOptions {
  /** Folder on the backup drive. It must already exist: it's never created, see checkDrive(). */
  dir: string;
  /** Files whose disk must not be used for backups (the server's own data). */
  dataFile: string;
  /** Allow `dir` on the same disk as the server's data. */
  allowSameDisk?: boolean;
  /** Which disk a path is on. Replaceable for tests. */
  deviceOf?: (path: string) => Promise<number>;
}

export interface BackupResult {
  file: string;
  kept: number;
}

const FILE = /^medtrack-(\d{4}-\d{2}-\d{2})\.json$/;
const fileName = (date: string) => `medtrack-${date}.json`;

export class Backups {
  private busy = false;

  constructor(private opts: BackupOptions) {}

  /**
   * Write today's backup for one phone, replacing an earlier one from the same day.
   * One at a time, refusing rather than queueing: if a failing drive hangs, at most one
   * operation is stuck and the rest of the server (reminders) carries on.
   */
  async save(deviceId: string, date: string, data: unknown): Promise<BackupResult> {
    const problem = checkExport(data);
    if (problem) throw new BackupError(400, problem);
    if (this.busy) throw new BackupError(503, 'the last backup is still being written, try again later');
    this.busy = true;
    try {
      await this.checkDrive();
      // A folder per phone, so an old or empty phone can't replace or push out another's backups.
      const dir = join(this.opts.dir, phoneFolder(deviceId));
      await mkdir(dir, { recursive: true });
      await writeSafely(join(dir, fileName(date)), JSON.stringify(data, null, 2));
      return { file: `${phoneFolder(deviceId)}/${fileName(date)}`, kept: await rotate(dir) };
    } catch (err) {
      if (err instanceof BackupError) throw err;
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOSPC') throw new BackupError(503, 'the backup drive is full');
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS')
        throw new BackupError(503, 'the server isn’t allowed to write to the backup drive');
      throw new BackupError(503, `couldn’t write to the backup drive${code ? ` (${code})` : ''}`);
    } finally {
      this.busy = false;
    }
  }

  /**
   * An unplugged drive leaves either no folder or an empty folder on the system disk.
   * Refuse both, so backups never land on the SD card while looking fine.
   */
  private async checkDrive(): Promise<void> {
    const deviceOf = this.opts.deviceOf ?? (async (p: string) => (await stat(p)).dev);
    const disconnected = new BackupError(503, 'the backup drive isn’t connected');
    let backupDisk: number;
    try {
      backupDisk = await deviceOf(this.opts.dir);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      throw code === 'EACCES' || code === 'EPERM' ? err : disconnected;
    }
    if (this.opts.allowSameDisk) return;
    const dataDir = dirname(resolve(this.opts.dataFile));
    // The data folder doesn't exist until the first phone registers.
    const systemDisks = await Promise.all([deviceOf('/'), deviceOf(dataDir).catch(() => undefined)]);
    if (systemDisks.includes(backupDisk)) throw disconnected;
  }
}

/** Short and stable, without revealing the device id. */
export function phoneFolder(deviceId: string): string {
  return `phone-${createHash('sha256').update(deviceId).digest('hex').slice(0, 8)}`;
}

/** Returns what's wrong with an export, or undefined if it's worth keeping. */
export function checkExport(data: unknown): string | undefined {
  const d = data as { app?: unknown; medications?: unknown; logs?: unknown } | null;
  if (typeof d !== 'object' || d === null || d.app !== 'medtrack') return 'not a MedTrack export';
  if (!Array.isArray(d.medications) || !Array.isArray(d.logs)) return 'not a MedTrack export';
  if (d.medications.length === 0 && d.logs.length === 0) return 'nothing to back up yet';
  return undefined;
}

/** Which backup dates to keep. Counts periods that have a backup, so gaps never cost old files. */
export function datesToKeep(dates: string[]): Set<string> {
  const newestFirst = [...new Set(dates)].sort().reverse();
  const keep = new Set(newestFirst.slice(0, KEEP.days));
  const lastOfEach = (periodOf: (date: string) => string, count: number) => {
    const seen = new Set<string>();
    for (const date of newestFirst) {
      const period = periodOf(date);
      if (seen.has(period)) continue;
      if (seen.size === count) break;
      seen.add(period);
      keep.add(date);
    }
  };
  // +1: the current week and month aren't finished, so they don't use up one of the kept ones.
  lastOfEach(mondayOf, KEEP.weeks + 1);
  lastOfEach((date) => date.slice(0, 7), KEEP.months + 1);
  return keep;
}

function mondayOf(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Delete this phone's expired backups. Anything not named like one of ours is left alone. */
async function rotate(dir: string): Promise<number> {
  const dates = (await readdir(dir)).map((f) => FILE.exec(f)?.[1]).filter((d): d is string => !!d && isValidDate(d));
  const keep = datesToKeep(dates);
  for (const date of dates) {
    if (keep.has(date)) continue;
    // The new backup is already saved: failing to tidy up isn't a failed backup.
    await unlink(join(dir, fileName(date))).catch((e) => console.warn('Could not delete an old backup', e.code ?? e));
  }
  return keep.size;
}

/** Write to a temp file, flush it to the drive, then rename, so a cut-off write never replaces a good file. */
async function writeSafely(file: string, text: string): Promise<void> {
  const tmp = `${file}.tmp`;
  const handle = await open(tmp, 'w', 0o600);
  try {
    await handle.writeFile(text);
    await handle.sync();
  } catch (err) {
    await handle.close().catch(() => undefined);
    await unlink(tmp).catch(() => undefined);
    throw err;
  }
  await handle.close();
  await rename(tmp, file);
}
