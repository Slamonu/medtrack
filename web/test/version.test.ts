import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readBuildInfo } from '../build-info';
import { versionLabel } from '../src/version';

describe('version label', () => {
  it('shows the version, date and commit', () => {
    expect(versionLabel({ version: '1.2.0', date: '2027-01-02', commit: 'abc1234' })).toMatch(/^Version 1\.2\.0 · .*2027.* · abc1234$/);
  });
  it('shows only the version without a commit', () => {
    expect(versionLabel({ version: '1.2.0' })).toBe('Version 1.2.0');
  });
});

describe('readBuildInfo', () => {
  let dir: string;
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'medtrack-version-'))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('leaves the commit out when the folder isn’t a git repository', () => {
    writeFileSync(join(dir, 'package.json'), '{"version":"1.2.0"}');
    expect(readBuildInfo(dir)).toEqual({ version: '1.2.0' });
  });
  it('never fails', () => {
    expect(versionLabel(readBuildInfo(join(dir, 'missing')))).toBe('Version unknown');
  });
});
