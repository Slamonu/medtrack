import { exportAll, getBackupStatus, getDeviceId, getSettings, recordBackup, type AppSettings } from './db';
import { deviceTimeZone, today } from './dates';

/**
 * Daily backup: this device sends its full export to the server, which writes it to a backup
 * drive and rotates old copies. A closed web app can't run on a timer, so it's attempted
 * whenever the app is opened and whenever a reminder arrives (from the service worker).
 */

const RETRY_MS = 15 * 60_000;

/** Send today's backup if it's turned on and hasn't been done yet. Never throws. */
export async function backupIfDue(): Promise<void> {
  try {
    const due = async () => {
      const settings = await getSettings();
      const status = await getBackupStatus();
      if (!settings.autoBackup || !settings.serverUrl || status.lastOkDate === today()) return undefined;
      if (status.lastErrorAt && Date.now() - Date.parse(status.lastErrorAt) < RETRY_MS) return undefined;
      return settings;
    };
    if (!(await due())) return;
    // The app and the service worker may both try at the same moment.
    await navigator.locks.request('medtrack-backup', { ifAvailable: true }, async (lock) => {
      const settings = lock && (await due());
      if (settings) await backupNow(settings);
    });
  } catch (e) {
    console.warn('Backup failed, will retry', e);
  }
}

/** Send a backup right away, replacing today's if there is one. */
export async function backupNow(settings: AppSettings): Promise<void> {
  try {
    await sendBackup(settings);
  } catch (e) {
    const err =
      e instanceof TypeError || (e instanceof DOMException && e.name === 'TimeoutError')
        ? new Error('Couldn’t reach the server. Check your connection and that Tailscale is on.')
        : e;
    await recordBackup(err);
    throw err;
  }
  await recordBackup();
}

async function sendBackup(settings: AppSettings): Promise<void> {
  const base = settings.serverUrl.replace(/\/+$/, '');
  if (!base) throw new Error('No reminder server URL set.');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.accessToken) headers.Authorization = `Bearer ${settings.accessToken}`;
  const r = await fetch(`${base}/api/devices/${await getDeviceId()}/backup`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ timezone: deviceTimeZone(), data: await exportAll() }),
    signal: AbortSignal.timeout(60_000),
  });
  if (r.ok) return;
  if (r.status === 401) throw new Error('The server rejected the access token. Check it in Settings.');
  const body = (await r.json().catch(() => ({}))) as { error?: string };
  throw new Error(body.error ? `Server: ${body.error}` : `Server responded ${r.status}`);
}
