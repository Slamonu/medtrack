import {
  isValidDate,
  isValidInterval,
  isValidTime,
  normalizeWhatsAppNumber,
  type ReminderSettings,
  type ServerScheduleItem,
  type SyncPayload,
} from '@medtrack/shared';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const str = (v: unknown, max = 500): v is string => typeof v === 'string' && v.length <= max;
const int = (v: unknown, min: number, max: number): v is number =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

export function isDeviceId(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(v);
}

export function isTimeZone(v: unknown): v is string {
  if (!str(v, 64)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: v });
    return true;
  } catch {
    return false;
  }
}

function parseSettings(v: unknown): ReminderSettings | null {
  if (!isObj(v)) return null;
  const { graceMinutes, repeatMinutes, maxEscalations, remindAtDueTime } = v;
  if (!int(graceMinutes, 0, 24 * 60)) return null;
  if (!int(repeatMinutes, 1, 24 * 60)) return null;
  if (!int(maxEscalations, 0, 20)) return null;
  if (typeof remindAtDueTime !== 'boolean') return null;
  return { graceMinutes, repeatMinutes, maxEscalations, remindAtDueTime };
}

function parseItem(v: unknown): ServerScheduleItem | null {
  if (!isObj(v)) return null;
  const { id, label, times, days, intervalDays, startDate, endDate, graceMinutes } = v;
  if (!str(id, 64) || !id) return null;
  if (label !== undefined && !str(label, 100)) return null;
  if (!Array.isArray(times) || times.length > 24 || !times.every((t) => str(t, 5) && isValidTime(t)))
    return null;
  if (!Array.isArray(days) || !days.every((d) => int(d, 0, 6))) return null;
  if (intervalDays !== undefined && !isValidInterval(intervalDays)) return null;
  if (!str(startDate, 10) || !isValidDate(startDate)) return null;
  if (endDate !== undefined && (!str(endDate, 10) || !isValidDate(endDate))) return null;
  if (graceMinutes !== undefined && !int(graceMinutes, 0, 24 * 60)) return null;
  return {
    id,
    label: label as string | undefined,
    times: times as string[],
    days: days as number[],
    intervalDays,
    startDate,
    endDate: endDate as string | undefined,
    graceMinutes: graceMinutes as number | undefined,
  };
}

export function parseSync(body: unknown): SyncPayload | string {
  if (!isObj(body)) return 'body must be an object';
  if (!isDeviceId(body.deviceId)) return 'invalid deviceId';
  const sub = body.subscription;
  if (
    !isObj(sub) ||
    !str(sub.endpoint, 2000) ||
    !/^https:\/\//.test(sub.endpoint) ||
    !isObj(sub.keys) ||
    !str(sub.keys.p256dh, 200) ||
    !str(sub.keys.auth, 200)
  )
    return 'invalid subscription';
  if (!isTimeZone(body.timezone)) return 'invalid timezone';
  const settings = parseSettings(body.settings);
  if (!settings) return 'invalid settings';
  if (!Array.isArray(body.schedule) || body.schedule.length > 200) return 'invalid schedule';
  const schedule: ServerScheduleItem[] = [];
  for (const raw of body.schedule) {
    const item = parseItem(raw);
    if (!item) return 'invalid schedule item';
    schedule.push(item);
  }
  if (!Array.isArray(body.loggedKeys) || body.loggedKeys.length > 5000) return 'invalid loggedKeys';
  if (!body.loggedKeys.every((k) => str(k, 100))) return 'invalid loggedKeys';
  let whatsAppTo: string | undefined;
  if (body.whatsAppTo !== undefined && body.whatsAppTo !== null) {
    whatsAppTo = str(body.whatsAppTo, 50) ? normalizeWhatsAppNumber(body.whatsAppTo) : undefined;
    if (whatsAppTo === undefined) return 'invalid WhatsApp number';
  }
  return {
    deviceId: body.deviceId,
    subscription: {
      endpoint: sub.endpoint,
      keys: { p256dh: sub.keys.p256dh as string, auth: sub.keys.auth as string },
    },
    timezone: body.timezone,
    settings,
    schedule,
    loggedKeys: body.loggedKeys as string[],
    whatsAppTo,
  };
}
