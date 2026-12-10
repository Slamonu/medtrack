import {
  dosesBetween,
  lookbackMs,
  nextAction,
  type PushMessage,
} from '@medtrack/shared';
import type { DeviceRecord } from './store';

const DAY = 24 * 60 * 60_000;

export interface Outgoing {
  device: DeviceRecord;
  message: PushMessage;
}

/** Work out which notifications are due for one device and update its state in place. */
export function collectDue(device: DeviceRecord, now: number): Outgoing[] {
  const out: Outgoing[] = [];
  const maxGrace = Math.max(0, ...device.schedule.map((s) => s.graceMinutes ?? 0));
  const from = now - Math.min(DAY, lookbackMs(device.settings, maxGrace));
  const byId = new Map(device.schedule.map((s) => [s.id, s]));

  for (const dose of dosesBetween(device.schedule, from, now, device.timezone)) {
    const item = byId.get(dose.medId)!;
    const state = device.notified[dose.key];
    const action = nextAction(dose, item, device.settings, state, now, dose.key in device.logged);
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
          body: `Scheduled for ${dose.time} (${formatLate(late)} ago). Tap to log it.`,
        },
      });
    }
    next.lastSentAt = now;
    device.notified[dose.key] = next;
  }
  return out;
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
