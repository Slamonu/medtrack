import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { addDays, type DoseLog, type Medication } from '@medtrack/shared';
import { CHANGE_CHANNEL, DEFAULT_SETTINGS, getLogsBetween, getMeds, getSettings, type AppSettings } from './db';
import { today } from './dates';
import { scheduleSync } from './push';

export const HISTORY_DAYS = 30;

interface AppData {
  ready: boolean;
  meds: Medication[];
  logs: Map<string, DoseLog>;
  settings: AppSettings;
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
  });

  const refresh = useCallback(async (opts?: { sync?: boolean }) => {
    const t = today();
    const [meds, logs, settings] = await Promise.all([
      getMeds(),
      getLogsBetween(addDays(t, -HISTORY_DAYS), addDays(t, 1)),
      getSettings(),
    ]);
    setState({ ready: true, meds, logs: new Map(logs.map((l) => [l.key, l])), settings });
    if (opts?.sync) scheduleSync();
  }, []);

  useEffect(() => {
    void refresh();
    const ch = new BroadcastChannel(CHANGE_CHANNEL);
    ch.onmessage = () => void refresh({ sync: true });
    return () => ch.close();
  }, [refresh]);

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
