import { formatDate } from './dates';

export interface BuildInfo {
  version?: string;
  /** Short hash and date (YYYY-MM-DD) of the commit it was built from. Missing if git wasn't available. */
  commit?: string;
  date?: string;
}

/** Filled in at build time (see vite.config.ts), so it describes the code this device is running. */
declare const __BUILD_INFO__: BuildInfo;

/** e.g. "Version 1.2.0 · 2 Jan 2027 · abc1234" */
export function versionLabel(info: BuildInfo = __BUILD_INFO__): string {
  const date = info.date && formatDate(info.date, { day: 'numeric', month: 'short', year: 'numeric' });
  return [`Version ${info.version ?? 'unknown'}`, date, info.commit].filter(Boolean).join(' · ');
}
