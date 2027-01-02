import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BuildInfo } from './src/version';

/**
 * Which version is being built: the number from the main package.json and the commit from git.
 * Without git (e.g. a zip download) the commit is left out. This must never make a build fail.
 */
export function readBuildInfo(root: string): BuildInfo {
  return { version: readVersion(root), ...readCommit(root) };
}

function readVersion(root: string): string | undefined {
  try {
    return (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version?: string }).version;
  } catch {
    return undefined;
  }
}

function readCommit(root: string): Pick<BuildInfo, 'commit' | 'date'> {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim();
  try {
    // Not empty when the code sits inside some other repository, whose commits say nothing about it.
    if (git('rev-parse', '--show-cdup') !== '') return {};
    const [commit, date] = git('log', '-1', '--abbrev=7', '--format=%h %cs').split(' ');
    return commit && date ? { commit, date } : {};
  } catch {
    return {};
  }
}
