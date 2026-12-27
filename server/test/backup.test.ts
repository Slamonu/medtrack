import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Backups, datesToKeep, phoneFolder } from '../src/backup';

const OLD_PHONE = 'old_0123456789abcdef';
const NEW_PHONE = 'new_0123456789abcdef';
const exportOf = (...names: string[]) => ({
  app: 'medtrack',
  version: 1,
  medications: names.map((name) => ({ id: name, name })),
  logs: [],
});
/** `count` consecutive dates ending at `last`. */
function days(last: string, count: number): string[] {
  const end = Date.parse(`${last}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => new Date(end - i * 86_400_000).toISOString().slice(0, 10)).reverse();
}

describe('datesToKeep', () => {
  it('keeps 7 days, the end of 4 past weeks and the end of 12 past months', () => {
    // Rotate every day for two years, as the server does.
    let files: string[] = [];
    for (const d of days('2026-12-27', 730)) files = [...datesToKeep([...files, d])];
    expect(files.sort()).toEqual([
      '2025-12-31', '2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31',
      '2026-06-30', '2026-07-31', '2026-08-31', '2026-09-30', '2026-10-31',
      '2026-11-29', // Sunday, 4 weeks back
      '2026-11-30',
      '2026-12-06', '2026-12-13', '2026-12-20', // Sundays
      '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27',
    ]);
  });

  it('keeps old backups when the phone has been away for a long time', () => {
    const before = days('2026-03-31', 3);
    expect([...datesToKeep([...before, '2026-12-27'])].sort()).toEqual([...before, '2026-12-27']);
  });
});

describe('Backups', () => {
  let root: string;
  let dir: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'medtrack-backup-'));
    dir = join(root, 'usb');
    await mkdir(dir);
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  const onDisk = (backupDisk: number) =>
    new Backups({ dir, dataFile: join(root, 'store.json'), deviceOf: async (p) => (p === dir ? backupDisk : 1) });

  it('writes a dated file, replaces it the same day and leaves no temp files', async () => {
    const b = onDisk(2);
    await b.save(NEW_PHONE, '2026-12-27', exportOf('A'));
    const { file } = await b.save(NEW_PHONE, '2026-12-27', exportOf('A', 'B'));
    expect(await readdir(join(dir, phoneFolder(NEW_PHONE)))).toEqual(['medtrack-2026-12-27.json']);
    expect(JSON.parse(await readFile(join(dir, file), 'utf8')).medications).toHaveLength(2);
  });

  it('deletes expired backups but nothing else in the folder', async () => {
    const phone = join(dir, phoneFolder(NEW_PHONE));
    await mkdir(phone);
    for (const d of days('2026-12-26', 40)) await writeFile(join(phone, `medtrack-${d}.json`), '{}');
    await writeFile(join(phone, 'medtrack-export-2020-01-01.json'), 'mine');
    await onDisk(2).save(NEW_PHONE, '2026-12-27', exportOf('A'));
    const files = await readdir(phone);
    expect(files).toContain('medtrack-export-2020-01-01.json');
    expect(files).toContain('medtrack-2026-12-20.json');
    expect(files).not.toContain('medtrack-2026-12-19.json');
  });

  it('refuses when the drive is not mounted (the folder is on the system disk) and writes nothing', async () => {
    await expect(onDisk(1).save(NEW_PHONE, '2026-12-27', exportOf('A'))).rejects.toThrow('isn’t connected');
    expect(await readdir(dir)).toEqual([]);
  });

  it('refuses when the folder is missing and does not create it', async () => {
    await rm(dir, { recursive: true });
    const b = new Backups({ dir, dataFile: join(root, 'store.json') });
    await expect(b.save(NEW_PHONE, '2026-12-27', exportOf('A'))).rejects.toThrow('isn’t connected');
    expect(await readdir(root)).toEqual([]);
  });

  it('refuses the real system disk unless told otherwise', async () => {
    const opts = { dir, dataFile: join(root, 'store.json') };
    await expect(new Backups(opts).save(NEW_PHONE, '2026-12-27', exportOf('A'))).rejects.toThrow('isn’t connected');
    await expect(
      new Backups({ ...opts, allowSameDisk: true }).save(NEW_PHONE, '2026-12-27', exportOf('A')),
    ).resolves.toMatchObject({ kept: 1 });
  });

  it('keeps each phone apart and refuses an empty phone', async () => {
    const b = onDisk(2);
    const { file } = await b.save(NEW_PHONE, '2026-12-27', exportOf('A'));
    await b.save(OLD_PHONE, '2026-12-27', exportOf('Old'));
    await expect(b.save(NEW_PHONE, '2026-12-27', exportOf())).rejects.toThrow('nothing to back up');
    expect(JSON.parse(await readFile(join(dir, file), 'utf8')).medications[0].name).toBe('A');
  });

  it('does not queue behind a drive that hangs', async () => {
    let release = (_: number) => {};
    const hung = new Promise<number>((r) => (release = r));
    const b = new Backups({ dir, dataFile: join(root, 'store.json'), deviceOf: (p) => (p === dir ? hung : Promise.resolve(1)) });
    const first = b.save(NEW_PHONE, '2026-12-27', exportOf('A'));
    await expect(b.save(NEW_PHONE, '2026-12-27', exportOf('A'))).rejects.toThrow('still being written');
    release(2);
    await expect(first).resolves.toMatchObject({ kept: 1 });
  });
});
