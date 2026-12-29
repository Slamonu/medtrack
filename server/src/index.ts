import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import webpush from 'web-push';
import { localDate, type PushMessage } from '@medtrack/shared';
import { BackupError, Backups } from './backup';
import { alertKey, claimAlert, clearLogged, isRetired, loggedAnywhere, undoneBySync } from './devices';
import { collectDue, prune, silentPhoneAlert } from './scheduler';
import { pushFailure, pushGoneAfterSync, testResponse, type PushResult } from './registration';
import { Store, type DeviceRecord } from './store';
import { isDeviceId, isTimeZone, parseSync } from './validate';
import { sendWhatsApp, wantsWhatsApp, whatsAppConfigFromEnv, whatsAppText } from './whatsapp';

const {
  VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY,
  VAPID_SUBJECT = 'mailto:admin@example.com',
  PORT = '8787',
  ALLOWED_ORIGINS = 'http://localhost:5173',
  DATA_FILE = './data/store.json',
  ACCESS_TOKEN = '',
  TICK_SECONDS = '60',
  HEARTBEAT_URL = '',
  SILENT_NOTE_HOURS = '6',
  PHONE_SILENT_HOURS = '24',
  STATIC_DIR = '../web/dist',
  BACKUP_DIR = '',
  BACKUP_ALLOW_SAME_DISK = 'false',
} = process.env;

if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
  console.error('Missing VAPID keys. Run `npm run vapid` and put them in server/.env');
  process.exit(1);
}
webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

const HOUR_MS = 60 * 60_000;
const hours = (v: string, fallback: number) => (Number(v) > 0 ? Number(v) : fallback) * HOUR_MS;
const silentNoteMs = hours(SILENT_NOTE_HOURS, 6);
const silentAlertMs = hours(PHONE_SILENT_HOURS, 24);

const whatsApp = whatsAppConfigFromEnv(process.env);
if (whatsApp.provider !== 'none') console.log(`WhatsApp backup alerts on (${whatsApp.provider}).`);

const store = new Store(DATA_FILE);
await store.load();

// Backups hold medication names and history, so they need the access token to be set.
// Nothing touches the drive until a backup arrives: a missing drive can't affect startup or reminders.
const backups =
  BACKUP_DIR && ACCESS_TOKEN
    ? new Backups({ dir: BACKUP_DIR, dataFile: DATA_FILE, allowSameDisk: BACKUP_ALLOW_SAME_DISK === 'true' })
    : undefined;
if (backups) console.log(`Phone backups go to ${BACKUP_DIR}`);
else if (BACKUP_DIR) console.warn('BACKUP_DIR is ignored: set ACCESS_TOKEN too, backups contain health data.');

const app = express();
app.disable('x-powered-by');
app.use(
  cors({
    origin: ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    allowedHeaders: ['Content-Type', 'Authorization'],
  }),
);
function auth(req: Request, res: Response, next: NextFunction) {
  if (!ACCESS_TOKEN) return next();
  if (req.get('Authorization') === `Bearer ${ACCESS_TOKEN}`) return next();
  res.status(401).json({ error: 'unauthorised' });
}

/** Save the phone's full export as today's backup. Before the 200 kB body limit: years of history are bigger. */
app.put('/api/devices/:id/backup', auth, express.json({ limit: '20mb' }), async (req, res) => {
  const { id } = req.params;
  if (!isDeviceId(id)) return res.status(400).json({ error: 'invalid deviceId' });
  if (!backups) return res.status(501).json({ error: 'backups aren’t set up on the server yet' });
  const { timezone, data } = req.body ?? {};
  if (!isTimeZone(timezone)) return res.status(400).json({ error: 'invalid timezone' });
  try {
    res.json({ ok: true, ...(await backups.save(id, localDate(Date.now(), timezone), data)) });
  } catch (err) {
    const status = err instanceof BackupError ? err.status : 500;
    const error = err instanceof Error ? err.message : 'backup failed';
    console.warn(`Backup failed: ${error}`);
    res.status(status).json({ error });
  }
});

app.use(express.json({ limit: '200kb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, tokenRequired: Boolean(ACCESS_TOKEN) });
});

app.get('/api/vapid-public-key', (_req, res) => {
  res.json({ publicKey: VAPID_PUBLIC_KEY });
});

/** Register or update a device: its push subscription, schedule and recent logs. */
app.put('/api/devices', auth, async (req, res) => {
  const parsed = parseSync(req.body);
  if (typeof parsed === 'string') return res.status(400).json({ error: parsed });
  const prev = store.get(parsed.deviceId);
  // The app is the source of truth for its logs: replace the server's set with the app's. One that's
  // gone since its last sync was undone, which counts for every device.
  clearLogged(store.all(), undoneBySync(prev, parsed.loggedKeys));
  const now = new Date().toISOString();
  const logged: Record<string, string> = {};
  for (const k of parsed.loggedKeys) logged[k] = prev?.logged[k] ?? now;
  const record: DeviceRecord = {
    deviceId: parsed.deviceId,
    subscription: parsed.subscription,
    timezone: parsed.timezone,
    settings: parsed.settings,
    schedule: parsed.schedule,
    logged,
    notified: prev?.notified ?? {},
    updatedAt: now,
    lastSeenAt: now,
    silentAlertAt: prev?.silentAlertAt,
    pushGone: pushGoneAfterSync(prev, parsed.subscription.endpoint) || undefined,
  };
  prune(record, Date.now());
  await store.put(record);
  // pushGone tells the app to replace its registration (older apps ignore it).
  res.json({ ok: true, pushGone: Boolean(record.pushGone) });
});

/** Mark a dose as logged (taken or skipped) so alerts stop on every device, or undo that. */
app.post('/api/devices/:id/logs', auth, async (req, res) => {
  const device = isDeviceId(req.params.id) ? store.get(req.params.id) : undefined;
  if (!device) return res.status(404).json({ error: 'unknown device' });
  const { key, logged } = req.body ?? {};
  if (typeof key !== 'string' || key.length > 100) return res.status(400).json({ error: 'invalid key' });
  if (logged === false) clearLogged(store.all(), [key]);
  else device.logged[key] = new Date().toISOString();
  device.lastSeenAt = new Date().toISOString();
  await store.save();
  res.json({ ok: true });
});

/** The phone checking in (its service worker calls this when a push arrives). */
app.post('/api/devices/:id/seen', auth, async (req, res) => {
  const device = isDeviceId(req.params.id) ? store.get(req.params.id) : undefined;
  if (!device) return res.status(404).json({ error: 'unknown device' });
  device.lastSeenAt = new Date().toISOString();
  await store.save();
  res.json({ ok: true });
});

/** Forget a device completely. */
app.delete('/api/devices/:id', auth, async (req, res) => {
  if (isDeviceId(req.params.id)) await store.remove(req.params.id);
  res.status(204).end();
});

/** Send a test notification. */
app.post('/api/devices/:id/test', auth, async (req, res) => {
  const device = isDeviceId(req.params.id) ? store.get(req.params.id) : undefined;
  if (!device) return res.status(404).json({ code: 'unknown-device', error: 'unknown device' });
  const result = await send(device, {
    kind: 'due',
    doseKey: 'test',
    medId: 'test',
    level: 0,
    title: 'Test notification',
    body: 'Reminders are working on this device.',
  });
  const { status, body } = testResponse(result);
  res.status(status).json(body);
});

// Serve the built web app from the same server (handy on a Raspberry Pi: one URL, no CORS setup).
const staticDir = resolve(STATIC_DIR);
if (STATIC_DIR && existsSync(resolve(staticDir, 'index.html'))) {
  app.use(express.static(staticDir, { index: 'index.html' }));
  console.log(`Serving the web app from ${staticDir}`);
}

async function send(device: DeviceRecord, message: unknown): Promise<PushResult> {
  if (device.pushGone) return { ok: false, reason: 'gone' };
  const { endpoint } = device.subscription;
  try {
    await webpush.sendNotification(device.subscription, JSON.stringify(message), {
      TTL: 60 * 60,
      urgency: 'high',
    });
    return { ok: true };
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    const failure = pushFailure(status);
    if (!failure.ok && failure.reason === 'gone') {
      // Keep the device: the app has to be told its registration is dead when it next syncs, and
      // reminders can still go to WhatsApp until then.
      console.warn(`Subscription for ${device.deviceId.slice(0, 6)}… expired; waiting for the app to renew it.`);
      device.pushGone = true;
      // A sync may have replaced the record while the push was in flight.
      const current = store.get(device.deviceId);
      if (current?.subscription.endpoint === endpoint) current.pushGone = true;
      await store.save();
    } else {
      console.error('Push failed', status ?? err);
    }
    return failure;
  }
}

let lastHeartbeat = 0;
/** Optional dead-man's switch: ping a monitor (e.g. healthchecks.io) so you're told if the server stops. */
async function heartbeat(now: number) {
  if (!HEARTBEAT_URL || now - lastHeartbeat < 5 * 60_000) return;
  lastHeartbeat = now;
  await fetch(HEARTBEAT_URL, { signal: AbortSignal.timeout(10_000) }).catch((e) =>
    console.warn('Heartbeat failed', e instanceof Error ? e.message : e),
  );
}

/** Replaced phones that are being kept quiet, to log each change once. */
const retired = new Set<string>();

function checkRetired(device: DeviceRecord): boolean {
  const now = isRetired(device, store.all());
  if (now !== retired.has(device.deviceId)) {
    const id = device.deviceId.slice(0, 6);
    console.log(now ? `${id}… was replaced by a newer device; sending nothing for it.` : `${id}… is active again.`);
    if (now) retired.add(device.deviceId);
    else retired.delete(device.deviceId);
  }
  return now;
}

/** Send a dose alert to WhatsApp, once in total even if several devices have the dose. */
async function alertOnWhatsApp(message: PushMessage, now: number) {
  const sent = store.whatsAppSent();
  const key = alertKey(message);
  if (!claimAlert(sent, key, now)) return;
  // Before sending, so a restart in between can't send it twice.
  await store.save();
  try {
    await sendWhatsApp(whatsApp, whatsAppText(message));
  } catch (e) {
    // Let another device with this dose try.
    delete sent[key];
    console.error('WhatsApp alert failed', e instanceof Error ? e.message : e);
  }
}

let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const now = Date.now();
    let changed = false;
    for (const device of store.all()) {
      if (checkRetired(device)) continue;
      const silent = silentPhoneAlert(device, now, silentAlertMs);
      if (silent) {
        changed = true;
        console.warn(`No contact from ${device.deviceId.slice(0, 6)}… for a long time; sending a connection alert.`);
        await send(device, silent);
        // Always on WhatsApp too: if the phone can't reach the server, push may not get through either.
        await sendWhatsApp(whatsApp, whatsAppText(silent)).catch((e) =>
          console.error('WhatsApp alert failed', e instanceof Error ? e.message : e),
        );
      }
      const outgoing = collectDue(device, now, silentNoteMs, loggedAnywhere(store.all()));
      // Save before sending, so a restart in between can't send a due reminder twice.
      if (outgoing.some((o) => o.message.kind === 'due')) await store.save();
      for (const { message } of outgoing) {
        changed = true;
        const pushed = (await send(device, message)).ok;
        if (wantsWhatsApp(whatsApp, message, !pushed)) await alertOnWhatsApp(message, now);
      }
    }
    if (changed) await store.save();
    await heartbeat(now);
  } finally {
    ticking = false;
  }
}

setInterval(() => void tick().catch((e) => console.error('tick failed', e)), Number(TICK_SECONDS) * 1000);
void tick();

app.listen(Number(PORT), () => {
  console.log(`MedTrack reminder server listening on http://localhost:${PORT}`);
});
