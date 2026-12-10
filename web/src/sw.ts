/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { parseDoseKey, type PushMessage } from '@medtrack/shared';
import { CHANGE_CHANNEL, getDeviceId, getSettings, setLog } from './db';

declare const self: ServiceWorkerGlobalScope;

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html')));

self.addEventListener('install', () => void self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let msg: PushMessage;
  try {
    msg = event.data?.json() as PushMessage;
  } catch {
    msg = { kind: 'due', doseKey: '', medId: '', level: 0, title: 'MedTrack', body: event.data?.text() ?? '' };
  }
  const isDose = Boolean(parseDoseKey(msg.doseKey));
  const escalation = msg.kind === 'escalation';
  const options: NotificationOptions & {
    actions?: { action: string; title: string }[];
    renotify?: boolean;
    vibrate?: number[];
  } = {
    body: msg.body,
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: msg.doseKey || 'medtrack',
    renotify: true,
    // Escalations stay on screen until handled and use a long, insistent vibration (Android).
    requireInteraction: escalation,
    vibrate: escalation ? [600, 200, 600, 200, 600, 200, 1200] : [200, 100, 200],
    data: msg,
    actions: isDose ? [{ action: 'taken', title: 'Mark as taken' }, { action: 'open', title: 'Open' }] : [],
  };
  event.waitUntil(self.registration.showNotification(msg.title, options));
});

self.addEventListener('notificationclick', (event) => {
  const msg = event.notification.data as PushMessage | undefined;
  event.notification.close();
  event.waitUntil(
    (async () => {
      if (event.action === 'taken' && msg) {
        await markTaken(msg.doseKey);
        return;
      }
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = all[0] as WindowClient | undefined;
      if (existing) await existing.focus();
      else await self.clients.openWindow(self.registration.scope);
    })(),
  );
});

async function markTaken(key: string) {
  const parsed = parseDoseKey(key);
  if (!parsed) return;
  await setLog(key, parsed.medId, parsed.date, parsed.time, 'taken');
  new BroadcastChannel(CHANGE_CHANNEL).postMessage({ type: 'logs-changed' });
  const settings = await getSettings();
  if (!settings.serverUrl) return;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.accessToken) headers.Authorization = `Bearer ${settings.accessToken}`;
  const id = await getDeviceId();
  await fetch(`${settings.serverUrl.replace(/\/+$/, '')}/api/devices/${id}/logs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ key, logged: true }),
  }).catch(() => undefined); // The next app sync will catch up.
}
