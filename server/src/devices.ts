import { createHash } from 'node:crypto';
import type { PushMessage, SyncPayload } from '@medtrack/shared';
import { lastSeen } from './scheduler';
import type { DeviceRecord } from './store';

/**
 * Rules for a person with more than one device (a phone and a tablet, or a new phone whose
 * medications were imported from the old one, so both have the same medication ids and dose keys).
 */

/** Every dose logged on any device. */
export function loggedAnywhere(devices: Pick<DeviceRecord, 'logged'>[]): Set<string> {
  return new Set(devices.flatMap((d) => Object.keys(d.logged)));
}

/** A log was undone: forget it on every device, so alerts for the dose come back everywhere. */
export function clearLogged(devices: Pick<DeviceRecord, 'logged'>[], keys: string[]): void {
  for (const d of devices) for (const key of keys) delete d.logged[key];
}

/**
 * Logs undone since a device's last sync: the ones it had and no longer sends. A dose it never had
 * isn't one of them, so a device that doesn't know about a log can't undo another device's.
 */
export function undoneBySync(prev: Pick<DeviceRecord, 'logged'> | undefined, loggedKeys: string[]): string[] {
  const kept = new Set(loggedKeys);
  return Object.keys(prev?.logged ?? {}).filter((key) => !kept.has(key));
}

/**
 * A replaced phone: its push registration is dead and another device with one of the same
 * medications was seen more recently. It sends nothing until it registers again or is the latest
 * one seen. When the times are equal, missing or invalid it isn't retired: better one alert too many.
 */
export function isRetired(device: DeviceRecord, devices: DeviceRecord[]): boolean {
  if (!device.pushGone) return false;
  const seen = lastSeen(device);
  if (seen === undefined) return false;
  const meds = new Set(device.schedule.map((s) => s.id));
  return devices.some((other) => {
    if (other.deviceId === device.deviceId || !other.schedule.some((s) => meds.has(s.id))) return false;
    const otherSeen = lastSeen(other);
    return otherSeen !== undefined && otherSeen > seen;
  });
}

/**
 * The device's own WhatsApp number after a sync. An app too old to send the field can't have cleared
 * it, so the number stays: dropping it would send this person's alerts to the server owner.
 */
export function whatsAppToAfterSync(
  prev: Pick<DeviceRecord, 'whatsAppTo'> | undefined,
  payload: Pick<SyncPayload, 'whatsAppTo'>,
): string | undefined {
  return (payload.whatsAppTo ?? prev?.whatsAppTo) || undefined;
}

const CLAIM_MS = 3 * 24 * 60 * 60_000;

/**
 * Identifies one WhatsApp alert, whichever device it's about: the due reminder or one escalation level.
 * `to` is a device's own number, so two people with the same dose each get theirs. It's hashed, to
 * keep numbers out of the list of sent alerts.
 */
export function alertKey(message: Pick<PushMessage, 'kind' | 'doseKey' | 'level'>, to?: string): string {
  const key = `${message.kind}:${message.level}:${message.doseKey}`;
  return to ? `${key}:${createHash('sha256').update(to).digest('hex').slice(0, 16)}` : key;
}

/** Records the alert and returns true, or returns false if it was already sent. Forgets old ones. */
export function claimAlert(sent: Record<string, number>, key: string, now: number): boolean {
  for (const [k, at] of Object.entries(sent)) if (now - at > CLAIM_MS) delete sent[k];
  if (key in sent) return false;
  sent[key] = now;
  return true;
}
