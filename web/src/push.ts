import { addDays, toServerSchedule, type SyncPayload } from '@medtrack/shared';
import {
  ackLogReports,
  getDeviceId,
  getLogsBetween,
  getMeds,
  getPendingLogs,
  getSettings,
  recordSyncEvent,
  saveSettings,
  type AppSettings,
} from './db';
import { deviceTimeZone, today } from './dates';
import { RegistrationError, ServerError, serverError, syncRegistration, testWithRepair } from './registration';

export type PushSupport = 'supported' | 'needs-install' | 'unsupported';

/** iOS only allows Web Push for apps added to the Home Screen. */
export function pushSupport(): PushSupport {
  const hasApis = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (isIOS && !standalone) return 'needs-install';
  return hasApis ? 'supported' : 'unsupported';
}

/** Calls the reminder server. Every failure is a ServerError with a message for the user. */
async function api(settings: AppSettings, path: string, init: RequestInit = {}): Promise<Response> {
  const base = settings.serverUrl.replace(/\/+$/, '');
  if (!base) throw new ServerError('No reminder server URL set.');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.accessToken) headers.Authorization = `Bearer ${settings.accessToken}`;
  let r: Response;
  try {
    r = await fetch(base + path, {
      ...init,
      headers: { ...headers, ...(init.headers as object) },
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ServerError('Couldn’t reach the reminder server. Check your connection and that Tailscale is on.');
  }
  if (!r.ok) throw serverError(r.status, await r.json().catch(() => null));
  return r;
}

function urlBase64ToUint8Array(base64: string) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Works in the app and in the service worker. */
function registration(): Promise<ServiceWorkerRegistration> {
  return typeof window === 'undefined'
    ? Promise.resolve((self as unknown as ServiceWorkerGlobalScope).registration)
    : Promise.race([
        navigator.serviceWorker.ready,
        // `ready` never settles if the service worker can't start, which would hide the problem.
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new RegistrationError('not-started', 'The part of MedTrack that shows notifications didn’t start. Close MedTrack and open it again.', true)),
            20_000,
          ),
        ),
      ]);
}

/**
 * One at a time across the app and the service worker: otherwise a sync that started with the old
 * registration could overwrite the one another sync has just renewed.
 */
function withSyncLock<T>(fn: () => Promise<T>): Promise<T> {
  return navigator.locks.request('medtrack-sync', fn) as Promise<T>;
}

async function subscribe(reg: ServiceWorkerRegistration, old: PushSubscription | null, settings: AppSettings) {
  // Get the key first, so nothing is thrown away while the server is out of reach.
  const { publicKey } = await (await api(settings, '/api/vapid-public-key')).json();
  await old?.unsubscribe();
  return reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  });
}

/** Ask permission, subscribe to push, and register this device with the server. Call it from a tap. */
export async function enablePush(settings: AppSettings): Promise<void> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notification permission was not granted.');
  await syncNow({ ...settings, pushEnabled: true });
  await recordSyncEvent({ type: 'push-ok' });
}

export async function disablePush(settings: AppSettings): Promise<void> {
  const reg = await registration();
  await withSyncLock(async () => {
    // First, so a sync waiting for its turn doesn't subscribe this device again.
    await saveSettings({ ...(await getSettings()), pushEnabled: false });
    const sub = await reg.pushManager.getSubscription();
    await sub?.unsubscribe();
    const id = await getDeviceId();
    await api(settings, `/api/devices/${id}`, { method: 'DELETE' }).catch(() => undefined);
  });
}

/** Resolves once the push service has accepted a test, renewing this device's registration if needed. */
export async function sendTest(settings: AppSettings): Promise<void> {
  const id = await getDeviceId();
  try {
    await testWithRepair(
      async () => void (await api(settings, `/api/devices/${id}/test`, { method: 'POST' })),
      () => syncNow(),
    );
  } catch (e) {
    const code = e instanceof ServerError ? e.code : undefined;
    if (code === 'push-gone' || code === 'push-refused') {
      await recordSyncEvent({
        type: 'registration-failed',
        problem: code === 'push-gone' ? 'expired' : 'refused',
        message: `The last test notification failed. ${(e as Error).message}. Try again, or turn reminders off and on.`,
      });
    }
    throw e;
  }
  await recordSyncEvent({ type: 'push-ok' });
}

/** Resolves to whether the test went to this device's own number (else to the server owner's). */
export async function sendWhatsAppTest(): Promise<{ ownNumber: boolean }> {
  // First, so the server has the number that was just saved.
  await syncNow();
  const r = await api(await getSettings(), `/api/devices/${await getDeviceId()}/whatsapp-test`, { method: 'POST' });
  const body = (await r.json().catch(() => null)) as { ownNumber?: boolean } | null;
  return { ownNumber: body?.ownNumber === true };
}

/**
 * Push the current schedule, settings and recent logs to the reminder server, and renew this
 * device's push registration if it's missing or the server says it's dead. Never asks for permission.
 */
export async function syncNow(override?: AppSettings): Promise<void> {
  const enabled = (s: AppSettings) => s.pushEnabled && Boolean(s.serverUrl);
  if (!enabled(override ?? (await getSettings()))) return;
  const reg = await registration().catch(async (e) => {
    await recordFailure(e);
    throw e;
  });
  await withSyncLock(async () => {
    const settings = override ?? (await getSettings());
    if (!enabled(settings)) return;
    try {
      const renewed = await syncRegistration<PushSubscription>({
        permission: () => Notification.permission,
        getSubscription: () => reg.pushManager.getSubscription(),
        send: (sub) => sendState(settings, sub),
        renew: (old) => subscribe(reg, old, settings),
      });
      await recordSyncEvent({ type: 'registered', renewed });
    } catch (e) {
      await recordFailure(e);
      throw e;
    }
  });
}

function recordFailure(e: unknown): Promise<void> {
  const message = e instanceof Error ? e.message : String(e);
  return recordSyncEvent(
    e instanceof RegistrationError
      ? { type: 'registration-failed', problem: e.problem, message }
      : { type: 'contact-failed', message },
  );
}

async function sendState(settings: AppSettings, sub: PushSubscription): Promise<{ gone: boolean }> {
  // Everything queued now is covered by this full sync (the server replaces its logs with ours).
  const pending = await getPendingLogs();
  const t = today();
  const logs = await getLogsBetween(addDays(t, -2), addDays(t, 1));
  const payload: SyncPayload = {
    deviceId: await getDeviceId(),
    subscription: sub.toJSON() as SyncPayload['subscription'],
    timezone: deviceTimeZone(),
    settings: {
      graceMinutes: settings.graceMinutes,
      repeatMinutes: settings.repeatMinutes,
      maxEscalations: settings.maxEscalations,
      remindAtDueTime: settings.remindAtDueTime,
    },
    schedule: toServerSchedule(await getMeds(), settings.shareNames),
    loggedKeys: logs.map((l) => l.key),
    whatsAppTo: settings.whatsAppNumber,
  };
  const r = await api(settings, '/api/devices', { method: 'PUT', body: JSON.stringify(payload) });
  const body = (await r.json().catch(() => null)) as { pushGone?: boolean } | null;
  await ackLogReports(pending);
  await recordSyncEvent({ type: 'contact' });
  return { gone: body?.pushGone === true };
}

let timer: ReturnType<typeof setTimeout> | undefined;
let pending = false;
const RETRY_MS = 60_000;

/**
 * Debounced sync. On failure it keeps retrying every minute while the app is open, and again
 * when the app comes back online or into view, because the server keeps reminding until it hears.
 */
export function scheduleSync(delay = 800) {
  pending = true;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try {
      await syncNow();
      pending = false;
    } catch (e) {
      if (e instanceof RegistrationError && !e.retryable) {
        // Retrying every minute would keep creating registrations. The next visit or tap tries again.
        console.warn('Reminders are not working', e);
        pending = false;
        return;
      }
      console.warn('Sync failed, will retry', e);
      scheduleSync(RETRY_MS);
    }
  }, delay);
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => pending && scheduleSync());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') scheduleSync();
  });
}
