import { describe, expect, it } from 'vitest';
import { DEFAULT_REMINDER_SETTINGS, type ServerScheduleItem } from '@medtrack/shared';
import { collectDue } from '../src/scheduler';
import type { DeviceRecord } from '../src/store';
import { parseSync } from '../src/validate';

// Every alert time in these tests falls on one of these steps.
const STEP = 10 * 60_000;
const payload = (item: object) => ({
  deviceId: 'dev_0123456789abcdef',
  subscription: { endpoint: 'https://push.example/x', keys: { p256dh: 'p', auth: 'a' } },
  timezone: 'Europe/Lisbon',
  settings: { ...DEFAULT_REMINDER_SETTINGS, graceMinutes: 60, repeatMinutes: 30, maxEscalations: 2 },
  schedule: [{ id: 'm1', times: ['08:00'], days: [], startDate: '2026-01-05', ...item }],
  loggedKeys: [],
});
/** A device as the server stores it, from what the app sends. */
function device(item: Partial<ServerScheduleItem>): DeviceRecord {
  const parsed = parseSync(payload(item));
  if (typeof parsed === 'string') throw new Error(parsed);
  return { ...parsed, logged: {}, notified: {}, updatedAt: '' };
}
/** Runs the server's check over a period and lists what it sends. */
function run(d: DeviceRecord, from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += STEP) {
    for (const { message: m } of collectDue(d, t)) out.push(`${new Date(t).toISOString().slice(0, 16)} ${m.kind}:${m.level} ${m.doseKey.split('|')[1]}`);
  }
  return out;
}

describe('reminders for a medication taken every other day', () => {
  it('alerts on dose days only, and a missed dose doesn’t move the next one', () => {
    // Nothing is ever logged, so every dose is missed.
    expect(run(device({ intervalDays: 2 }), '2026-01-04T00:00Z', '2026-01-08T23:59Z')).toEqual([
      '2026-01-05T08:00 due:0 2026-01-05',
      '2026-01-05T09:00 escalation:1 2026-01-05',
      '2026-01-05T09:30 escalation:2 2026-01-05',
      '2026-01-07T08:00 due:0 2026-01-07',
      '2026-01-07T09:00 escalation:1 2026-01-07',
      '2026-01-07T09:30 escalation:2 2026-01-07',
    ]);
  });
  it('follows a late dose into the next day, which has no dose of its own', () => {
    expect(run(device({ intervalDays: 2, times: ['23:50'] }), '2026-01-05T12:00Z', '2026-01-07T12:00Z')).toEqual([
      '2026-01-05T23:50 due:0 2026-01-05',
      '2026-01-06T00:50 escalation:1 2026-01-05',
      '2026-01-06T01:20 escalation:2 2026-01-05',
    ]);
  });
  it('still uses weekdays when there is no interval, as older apps send it', () => {
    const d = device({ days: [2] }); // Tuesday
    expect(d.schedule[0].intervalDays).toBeUndefined();
    expect(run(d, '2026-01-05T00:00Z', '2026-01-07T23:59Z').map((l) => l.slice(0, 23))).toEqual([
      '2026-01-06T08:00 due:0 ', '2026-01-06T09:00 escala', '2026-01-06T09:30 escala',
    ]);
  });
  it('rejects an invalid interval', () => {
    for (const intervalDays of [0, 1, -2, 2.5, 366, '2', null]) expect(parseSync(payload({ intervalDays }))).toBe('invalid schedule item');
  });
});
