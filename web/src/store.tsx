import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { addDays, type DoseLog, type Medication, type PendingLogs } from '@medtrack/shared';
import {
  CHANGE_CHANNEL,
  DEFAULT_SETTINGS,
  getBackupStatus,
  getLogsBetween,
  getMeds,
  getPendingLogs,
  getSettings,
  getSyncStatus,
  type AppSettings,
  type BackupStatus,
} from './db';
import { backupIfDue } from './backup';
import { today } from './dates';
import { scheduleSync } from './push';
import type { SyncStatus } from './registration';

export const HISTORY_DAYS = 30;

interface AppData {
  ready: boolean;
  meds: Medication[];
  logs: Map<string, DoseLog>;
  settings: AppSettings;
  /** Logs the reminder server hasn't confirmed yet: it may still send reminders for these doses. */
  pendingLogs: PendingLogs;
  syncStatus: SyncStatus;
  backupStatus: BackupStatus;
  /** Reload from IndexedDB and (optionally) push changes to the reminder server. */
  refresh: (opts?: { sync?: boolean }) => Promise<void>;
}

const Ctx = createContext<AppData | null>(null);

export function AppDataProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Omit<AppData, 'refresh'>>({
    ready: false,
    meds: [],
    logs: new Map(),
    settings: DEFAULT_SETTINGS,
    pendingLogs: {},
    syncStatus: {},
    backupStatus: {},
  });

  const refresh = useCallback(async (opts?: { sync?: boolean }) => {
    const t = today();
    const [meds, logs, settings, pendingLogs, syncStatus, backupStatus] = await Promise.all([
      getMeds(),
      getLogsBetween(addDays(t, -HISTORY_DAYS), addDays(t, 1)),
      getSettings(),
      getPendingLogs(),
      getSyncStatus(),
      getBackupStatus(),
    ]);
    setState({ ready: true, meds, logs: new Map(logs.map((l) => [l.key, l])), settings, pendingLogs, syncStatus, backupStatus });
    if (opts?.sync) scheduleSync();
  }, []);

  useEffect(() => {
    // Sync on startup too: it checks that this device's push registration still works.
    void refresh({ sync: true });
    const ch = new BroadcastChannel(CHANGE_CHANNEL);
    // Data changed elsewhere (e.g. "Mark as taken" on a notification): reload and sync.
    // A sync-status message only needs a redraw; syncing on it would loop.
    ch.onmessage = (e: MessageEvent<{ type?: string }>) =>
      void refresh({ sync: e.data?.type !== 'sync-status' });
    return () => ch.close();
  }, [refresh]);

  // Today's backup, if it's on and not done yet: when the app opens or comes back into view.
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible') void backupIfDue();
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);

  return <Ctx.Provider value={{ ...state, refresh }}>{children}</Ctx.Provider>;
}

export function useAppData(): AppData {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppData outside provider');
  return v;
}

/** Re-render every `ms` so "due"/"overdue" states stay current. */
export function useNow(ms = 30_000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
