/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { parseDoseKey, type PushMessage } from '@medtrack/shared';
import { backupIfDue } from './backup';
import { CHANGE_CHANNEL, getLog, setLog } from './db';
import { syncNow } from './push';
import { flushLogReports, pingServer, reportLog } from './report';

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
  // Best effort and in parallel with the notification: send any queued logs and tell the
  // server this phone can reach it, so it can warn when the phone goes quiet (Tailscale off).
  event.waitUntil(checkIn());
  // Reminders arrive most days, so this keeps daily backups going while the app stays closed.
  event.waitUntil(backupIfDue());
  event.waitUntil(
    (async () => {
      // Already logged on this device (e.g. taken early) but the server didn't know yet:
      // don't alarm, tell the server now so the escalations (and WhatsApp alerts) stop.
      const log = isDose ? await getLog(msg.doseKey).catch(() => undefined) : undefined;
      if (log) {
        const delivered = await reportLog(msg.doseKey, true);
        // Chrome requires a visible notification for every push, so show a quiet one.
        await self.registration.showNotification('Dose already logged', {
          body: delivered
            ? `MedTrack had a reminder for a dose you already logged at ${new Date(log.loggedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. The reminder server is now up to date.`
            : 'You already logged this dose, but the reminder server can’t be reached, so you may get more reminders. Open MedTrack when you’re connected (check Tailscale).',
          icon: 'icons/icon-192.png',
          badge: 'icons/icon-192.png',
          tag: msg.doseKey,
          silent: true,
        });
        return;
      }
      await self.registration.showNotification(msg.title, options);
    })(),
  );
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

// The browser replaced or dropped the registration: sync, which renews it and tells the server.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(syncNow().catch((e) => console.warn('Could not renew the push registration', e)));
});

async function checkIn(): Promise<void> {
  const signal = AbortSignal.timeout(8_000);
  try {
    await Promise.race([
      flushLogReports(),
      new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true })),
    ]);
    await pingServer(signal);
  } catch {
    // Never let this affect the notification.
  }
}

async function markTaken(key: string) {
  const parsed = parseDoseKey(key);
  if (!parsed) return;
  await setLog(key, parsed.medId, parsed.date, parsed.time, 'taken');
  new BroadcastChannel(CHANGE_CHANNEL).postMessage({ type: 'logs-changed' });
  // Queued and retried if the server can't be reached right now.
  await reportLog(key, true);
}
