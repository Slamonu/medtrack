import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  ackLogs,
  DEFAULT_REMINDER_SETTINGS,
  isValidInterval,
  queueLog,
  type PendingLogs,
  type DoseLog,
  type DoseStatus,
  type Medication,
  type ReminderSettings,
} from '@medtrack/shared';
import { today } from './dates';
import { nextSyncStatus, type SyncEvent, type SyncStatus } from './registration';

/** Everything is stored on the device in IndexedDB. Used by both the app and the service worker. */

export interface AppSettings extends ReminderSettings {
  /** Push reminders via the reminder server are turned on for this device. */
  pushEnabled: boolean;
  /** Base URL of the reminder server, e.g. https://reminders.example.com */
  serverUrl: string;
  /** Optional shared secret configured on the server. */
  accessToken: string;
  /** Send medication names to the server so notifications can name them. Off by default. */
  shareNames: boolean;
  /** Send a full copy of the data to the server once a day. Off by default: it includes names and history. */
  autoBackup: boolean;
  /**
   * This device's own WhatsApp number for alerts, or '' for the server owner's. Left out of exports:
   * importing one person's data must not redirect another's alerts.
   */
  whatsAppNumber: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  ...DEFAULT_REMINDER_SETTINGS,
  pushEnabled: false,
  // Defaults to the site's own address, which is right when the reminder server also serves the app.
  serverUrl: import.meta.env.VITE_REMINDER_SERVER_URL || (typeof location !== 'undefined' ? location.origin : ''),
  accessToken: '',
  shareNames: false,
  autoBackup: false,
  whatsAppNumber: '',
};

interface MedDB extends DBSchema {
  meds: { key: string; value: Medication };
  logs: { key: string; value: DoseLog; indexes: { byDate: string } };
  kv: { key: string; value: unknown };
}

let dbPromise: Promise<IDBPDatabase<MedDB>> | undefined;

export function db() {
  dbPromise ??= openDB<MedDB>('medtrack', 1, {
    upgrade(d) {
      d.createObjectStore('meds', { keyPath: 'id' });
      d.createObjectStore('logs', { keyPath: 'key' }).createIndex('byDate', 'date');
      d.createObjectStore('kv');
    },
  });
  return dbPromise;
}

export async function getMeds(): Promise<Medication[]> {
  const meds = await (await db()).getAll('meds');
  return meds.sort((a, b) => a.name.localeCompare(b.name));
}
export async function putMed(med: Medication) {
  await (await db()).put('meds', med);
}
export async function deleteMed(id: string) {
  await (await db()).delete('meds', id);
}

export async function getLogsBetween(fromDate: string, toDate: string): Promise<DoseLog[]> {
  return (await db()).getAllFromIndex('logs', 'byDate', IDBKeyRange.bound(fromDate, toDate));
}
export async function getAllLogs(): Promise<DoseLog[]> {
  return (await db()).getAll('logs');
}
export async function setLog(key: string, medId: string, date: string, time: string, status: DoseStatus) {
  const log: DoseLog = { key, medId, date, time, status, loggedAt: new Date().toISOString() };
  await (await db()).put('logs', log);
  return log;
}
export async function getLog(key: string): Promise<DoseLog | undefined> {
  return (await db()).get('logs', key);
}
export async function clearLog(key: string) {
  await (await db()).delete('logs', key);
}

export async function getSettings(): Promise<AppSettings> {
  const stored = (await (await db()).get('kv', 'settings')) as Partial<AppSettings> | undefined;
  return { ...DEFAULT_SETTINGS, ...stored };
}
export async function saveSettings(s: AppSettings) {
  await (await db()).put('kv', s, 'settings');
}

/** Logs saved here that the reminder server hasn't confirmed yet (see shared/src/sync.ts). */
export async function getPendingLogs(): Promise<PendingLogs> {
  return ((await (await db()).get('kv', 'pendingLogs')) as PendingLogs | undefined) ?? {};
}
async function updatePendingLogs(fn: (p: PendingLogs) => PendingLogs) {
  const tx = (await db()).transaction('kv', 'readwrite');
  const current = ((await tx.store.get('pendingLogs')) as PendingLogs | undefined) ?? {};
  await tx.store.put(fn(current), 'pendingLogs');
  await tx.done;
}
export const queueLogReport = (key: string, logged: boolean) =>
  updatePendingLogs((p) => queueLog(p, key, logged));
export const ackLogReports = (confirmed: PendingLogs) => updatePendingLogs((p) => ackLogs(p, confirmed));

/** Outcome of the last contact with the reminder server, and the state of the push registration. */
export async function getSyncStatus(): Promise<SyncStatus> {
  return ((await (await db()).get('kv', 'syncStatus')) as SyncStatus | undefined) ?? {};
}
export async function recordSyncEvent(event: SyncEvent) {
  const tx = (await db()).transaction('kv', 'readwrite');
  const prev = ((await tx.store.get('syncStatus')) as SyncStatus | undefined) ?? {};
  await tx.store.put(nextSyncStatus(prev, event, new Date().toISOString()), 'syncStatus');
  await tx.done;
  notifyStatusChanged();
}
/** Outcome of one request to the reminder server. Doesn't change what's known about the registration. */
export const recordSync = (error?: unknown) =>
  recordSyncEvent(
    error === undefined
      ? { type: 'contact' }
      : { type: 'contact-failed', message: error instanceof Error ? error.message : String(error) },
  );

/** Tell open windows (and the app itself) to redraw the status, without triggering another sync. */
function notifyStatusChanged() {
  const ch = new BroadcastChannel(CHANGE_CHANNEL);
  ch.postMessage({ type: 'sync-status' });
  ch.close();
}

/** Outcome of the daily backups to the server. */
export interface BackupStatus {
  /** Local date (YYYY-MM-DD) and time of the last backup the server confirmed. */
  lastOkDate?: string;
  lastOkAt?: string;
  /** Cleared by the next successful backup. */
  lastErrorAt?: string;
  lastError?: string;
}
export async function getBackupStatus(): Promise<BackupStatus> {
  return ((await (await db()).get('kv', 'backupStatus')) as BackupStatus | undefined) ?? {};
}
export async function recordBackup(error?: unknown) {
  const now = new Date().toISOString();
  const next: BackupStatus = error === undefined
    ? { lastOkDate: today(), lastOkAt: now }
    : { ...(await getBackupStatus()), lastErrorAt: now, lastError: error instanceof Error ? error.message : String(error) };
  await (await db()).put('kv', next, 'backupStatus');
  notifyStatusChanged();
}

/** Random, unguessable id for this install. Acts as the device's identity on the reminder server. */
export async function getDeviceId(): Promise<string> {
  const d = await db();
  let id = (await d.get('kv', 'deviceId')) as string | undefined;
  if (!id) {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    id = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    await d.put('kv', id, 'deviceId');
  }
  return id;
}

export interface ExportFile {
  app: 'medtrack';
  version: 1;
  exportedAt: string;
  medications: Medication[];
  logs: DoseLog[];
  /** Missing in older exports. Never includes the access token or the WhatsApp number. */
  settings?: ExportedSettings;
}

export type ExportedSettings = ReminderSettings & Pick<AppSettings, 'serverUrl' | 'shareNames'>;

export async function exportAll(): Promise<ExportFile> {
  const { graceMinutes, repeatMinutes, maxEscalations, remindAtDueTime, serverUrl, shareNames } = await getSettings();
  return {
    app: 'medtrack',
    version: 1,
    exportedAt: new Date().toISOString(),
    medications: await getMeds(),
    logs: await getAllLogs(),
    settings: { graceMinutes, repeatMinutes, maxEscalations, remindAtDueTime, serverUrl, shareNames },
  };
}

/** Throws if a file can't be imported, before anything is changed. */
export function checkImport(data: ExportFile): void {
  if (data?.app !== 'medtrack' || !Array.isArray(data.medications) || !Array.isArray(data.logs)) {
    throw new Error('This file is not a MedTrack export.');
  }
  // Importing it anyway would show and remind on the wrong days.
  if (data.medications.some((m) => m.intervalDays !== undefined && !isValidInterval(m.intervalDays))) {
    throw new Error('This file has a medication with an invalid “every … days” schedule, so nothing was imported.');
  }
}

export async function importAll(data: ExportFile) {
  checkImport(data);
  const d = await db();
  const tx = d.transaction(['meds', 'logs'], 'readwrite');
  for (const m of data.medications) await tx.objectStore('meds').put(m);
  for (const l of data.logs) await tx.objectStore('logs').put(l);
  await tx.done;
}

/**
 * The reminder settings in an export, or undefined if there are none or they aren't valid.
 * The server URL is left out: it's only in the file for reference, since restoring an old one
 * could cut this device off from its reminders.
 */
export function importedReminderSettings(data: ExportFile): (ReminderSettings & { shareNames: boolean }) | undefined {
  const s = data.settings;
  const int = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
  if (!s || !int(s.graceMinutes, 0, 1440) || !int(s.repeatMinutes, 1, 1440) || !int(s.maxEscalations, 0, 20)) return undefined;
  if (typeof s.remindAtDueTime !== 'boolean') return undefined;
  return {
    graceMinutes: s.graceMinutes,
    repeatMinutes: s.repeatMinutes,
    maxEscalations: s.maxEscalations,
    remindAtDueTime: s.remindAtDueTime,
    shareNames: s.shareNames === true,
  };
}

export async function wipeAll() {
  const d = await db();
  const tx = d.transaction(['meds', 'logs', 'kv'], 'readwrite');
  await Promise.all([tx.objectStore('meds').clear(), tx.objectStore('logs').clear(), tx.objectStore('kv').clear()]);
  await tx.done;
}

/** Lets the service worker tell open app windows that data changed. */
export const CHANGE_CHANNEL = 'medtrack-changes';
