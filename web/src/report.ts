import { getDeviceId, getPendingLogs, getSettings, ackLogReports, queueLogReport, recordSync } from './db';

/**
 * Tell the reminder server about dose logs straight away, so it stops reminders and escalations.
 * Used by both the app and the service worker (no window APIs here).
 *
 * A log that can't be delivered (offline, Tailscale off, server down) stays queued on the
 * device and is retried; until then the server will keep reminding, and the app says so.
 */
export async function reportLog(key: string, logged: boolean): Promise<boolean> {
  const settings = await getSettings();
  if (!settings.pushEnabled || !settings.serverUrl) return true;
  await queueLogReport(key, logged);
  return flushLogReports();
}

/** Send every queued log. Returns true when nothing is left waiting. */
export async function flushLogReports(): Promise<boolean> {
  const settings = await getSettings();
  // Without reminders on, the server doesn't know this device and sends nothing.
  if (!settings.pushEnabled || !settings.serverUrl) return true;
  const pending = await getPendingLogs();
  const entries = Object.entries(pending);
  if (entries.length === 0) return true;

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.accessToken) headers.Authorization = `Bearer ${settings.accessToken}`;
  const url = `${settings.serverUrl.replace(/\/+$/, '')}/api/devices/${await getDeviceId()}/logs`;
  const confirmed: Record<string, boolean> = {};
  try {
    for (const [key, logged] of entries) {
      const r = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ key, logged }),
        signal: AbortSignal.timeout(10_000),
      });
      if (r.status === 404) throw new Error('The reminder server doesn’t know this device. Turn reminders off and on again in Settings.');
      if (r.status === 401) throw new Error('The reminder server rejected the access token. Check it in Settings.');
      if (!r.ok) throw new Error(`The reminder server responded ${r.status}.`);
      confirmed[key] = logged;
    }
    await ackLogReports(confirmed);
    await recordSync();
    return true;
  } catch (e) {
    await ackLogReports(confirmed);
    await recordSync(e instanceof TypeError || (e instanceof DOMException && e.name === 'TimeoutError')
      ? new Error('Couldn’t reach the reminder server. Check your connection and that Tailscale is on.')
      : e);
    return false;
  }
}

/**
 * Tell the reminder server this phone can reach it (best effort, never throws).
 * Lets the server notice when the phone has gone quiet, e.g. Tailscale switched off.
 */
export async function pingServer(signal?: AbortSignal): Promise<boolean> {
  try {
    const settings = await getSettings();
    if (!settings.pushEnabled || !settings.serverUrl) return false;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (settings.accessToken) headers.Authorization = `Bearer ${settings.accessToken}`;
    const url = `${settings.serverUrl.replace(/\/+$/, '')}/api/devices/${await getDeviceId()}/seen`;
    const r = await fetch(url, { method: 'POST', headers, body: '{}', signal: signal ?? AbortSignal.timeout(8_000) });
    return r.ok;
  } catch {
    return false;
  }
}
