import {
  dosesBetween,
  lookbackMs,
  nextAction,
  type PushMessage,
} from '@medtrack/shared';
import type { DeviceRecord } from './store';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** Escalations mention the silence once the phone hasn't reached the server for this long. */
export const DEFAULT_SILENT_NOTE_MS = 6 * HOUR;
/** A separate "can't reach your phone" alert goes out after this long, at most once a day. */
export const DEFAULT_SILENT_ALERT_MS = 24 * HOUR;

export interface Outgoing {
  device: DeviceRecord;
  message: PushMessage;
}

/** Work out which notifications are due for one device and update its state in place. */
export function collectDue(
  device: DeviceRecord,
  now: number,
  silentAfterMs: number = DEFAULT_SILENT_NOTE_MS,
  /** Doses logged on any device; this device's own logs always count. */
  loggedElsewhere: ReadonlySet<string> = new Set(),
): Outgoing[] {
  const out: Outgoing[] = [];
  const seen = lastSeen(device);
  // One line only: the body also fills a WhatsApp template variable.
  const silentNote =
    seen !== undefined && now - seen > silentAfterMs
      ? ` MedTrack hasn't heard from your phone since ${formatWhen(seen, device.timezone)}. If you already took it, check Tailscale is on and open MedTrack.`
      : '';
  const maxGrace = Math.max(0, ...device.schedule.map((s) => s.graceMinutes ?? 0));
  const from = now - Math.min(DAY, lookbackMs(device.settings, maxGrace));
  const byId = new Map(device.schedule.map((s) => [s.id, s]));

  for (const dose of dosesBetween(device.schedule, from, now, device.timezone)) {
    const item = byId.get(dose.medId)!;
    const state = device.notified[dose.key];
    const logged = dose.key in device.logged || loggedElsewhere.has(dose.key);
    const action = nextAction(dose, item, device.settings, state, now, logged);
    if (!action) continue;

    const name = item.label ?? 'your medication';
    const next = state ?? { escalations: 0, dueReminderSent: false };
    if (action.type === 'due') {
      next.dueReminderSent = true;
      out.push({
        device,
        message: {
          kind: 'due',
          doseKey: dose.key,
          medId: dose.medId,
          level: 0,
          title: 'Time for your medication',
          body: `${capitalise(name)} is scheduled for ${dose.time}.`,
        },
      });
    } else {
      next.escalations = action.level;
      const late = Math.round((now - dose.dueAt) / 60_000);
      out.push({
        device,
        message: {
          kind: 'escalation',
          doseKey: dose.key,
          medId: dose.medId,
          level: action.level,
          title: `Not logged yet: ${name}`,
          body: `Scheduled for ${dose.time} (${formatLate(late)} ago). Tap to log it.${silentNote}`,
        },
      });
    }
    next.lastSentAt = now;
    device.notified[dose.key] = next;
  }
  return out;
}

/**
 * The phone hasn't reached the server for a long time, so logged doses can't stop alerts.
 * Returns an alert at most once every 24 h (and records it on the device), else undefined.
 */
export function silentPhoneAlert(
  device: DeviceRecord,
  now: number,
  afterMs: number = DEFAULT_SILENT_ALERT_MS,
): PushMessage | undefined {
  const seen = lastSeen(device);
  if (seen === undefined || now - seen <= afterMs) return undefined;
  const last = device.silentAlertAt ? Date.parse(device.silentAlertAt) : NaN;
  if (!Number.isNaN(last) && now - last < DAY) return undefined;
  device.silentAlertAt = new Date(now).toISOString();
  return {
    kind: 'connection',
    doseKey: 'connection',
    medId: '',
    level: 0,
    title: "MedTrack can't reach your phone",
    body: `No contact from your phone since ${formatWhen(seen, device.timezone)}. Logged doses won't stop alerts until it reconnects: check Tailscale is on and open MedTrack.`,
  };
}

/** When the phone last reached the server, in ms (older records only have updatedAt). */
export function lastSeen(device: DeviceRecord): number | undefined {
  const t = Date.parse(device.lastSeenAt ?? device.updatedAt);
  return Number.isNaN(t) ? undefined : t;
}

/** e.g. "Sat 13 Dec 22:05" in the device's time zone. */
export function formatWhen(ms: number, timeZone: string): string {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(ms);
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }
  const p = (t: Intl.DateTimeFormatPartTypes) => parts.find((x) => x.type === t)?.value ?? '';
  return `${p('weekday')} ${p('day')} ${p('month')} ${p('hour')}:${p('minute')}`;
}

/** Drop log/notification entries older than a few days so the store stays small. */
export function prune(device: DeviceRecord, now: number): void {
  const cutoff = new Date(now - 3 * DAY).toISOString().slice(0, 10);
  for (const map of [device.logged, device.notified]) {
    for (const key of Object.keys(map)) {
      const date = key.split('|')[1];
      if (!date || date < cutoff) delete (map as Record<string, unknown>)[key];
    }
  }
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatLate(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
