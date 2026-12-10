import { addDays, toServerSchedule, type SyncPayload } from '@medtrack/shared';
import { getDeviceId, getLogsBetween, getMeds, getSettings, type AppSettings } from './db';
import { deviceTimeZone, today } from './dates';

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

function api(settings: AppSettings, path: string, init: RequestInit = {}) {
  const base = settings.serverUrl.replace(/\/+$/, '');
  if (!base) throw new Error('No reminder server URL set.');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.accessToken) headers.Authorization = `Bearer ${settings.accessToken}`;
  return fetch(base + path, { ...init, headers: { ...headers, ...(init.headers as object) } }).then(async (r) => {
    if (!r.ok) {
      const body = await r.json().catch(() => ({}));
      throw new Error(body.error ? `Server: ${body.error}` : `Server responded ${r.status}`);
    }
    return r;
  });
}

function urlBase64ToUint8Array(base64: string) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Ask permission, subscribe to push, and register this device with the server. */
export async function enablePush(settings: AppSettings): Promise<void> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notification permission was not granted.');
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await (await api(settings, '/api/vapid-public-key')).json();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }
  await syncNow({ ...settings, pushEnabled: true });
}

export async function disablePush(settings: AppSettings): Promise<void> {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  await sub?.unsubscribe();
  const id = await getDeviceId();
  await api(settings, `/api/devices/${id}`, { method: 'DELETE' }).catch(() => undefined);
}

export async function sendTest(settings: AppSettings) {
  const id = await getDeviceId();
  await api(settings, `/api/devices/${id}/test`, { method: 'POST' });
}

/** Push the current schedule, settings and recent logs to the reminder server. */
export async function syncNow(override?: AppSettings): Promise<void> {
  const settings = override ?? (await getSettings());
  if (!settings.pushEnabled || !settings.serverUrl) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) throw new Error('This device is not subscribed to notifications.');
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
  };
  await api(settings, '/api/devices', { method: 'PUT', body: JSON.stringify(payload) });
}

let timer: ReturnType<typeof setTimeout> | undefined;
let pending = false;

/** Debounced sync; remembers failures and retries when the app comes back online or into view. */
export function scheduleSync() {
  pending = true;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try {
      await syncNow();
      pending = false;
    } catch (e) {
      console.warn('Sync failed, will retry', e);
    }
  }, 800);
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => pending && scheduleSync());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') scheduleSync();
  });
}
