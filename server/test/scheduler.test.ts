import { describe, expect, it } from 'vitest';
import { DEFAULT_REMINDER_SETTINGS } from '@medtrack/shared';
import { collectDue, prune } from '../src/scheduler';
import type { DeviceRecord } from '../src/store';

function device(over: Partial<DeviceRecord> = {}): DeviceRecord {
  return {
    deviceId: 'dev_0123456789abcdef',
    subscription: { endpoint: 'https://push.example/x', keys: { p256dh: 'p', auth: 'a' } },
    timezone: 'Europe/Lisbon',
    settings: { ...DEFAULT_REMINDER_SETTINGS, graceMinutes: 60, repeatMinutes: 30, maxEscalations: 2 },
    schedule: [{ id: 'm1', times: ['08:00'], days: [], startDate: '2026-01-01' }],
    logged: {},
    notified: {},
    updatedAt: '',
    ...over,
  };
}
const at = (iso: string) => Date.parse(iso);

describe('collectDue', () => {
  it('runs the full due → escalate → repeat → stop sequence', () => {
    const d = device();
    const kinds = (iso: string) => collectDue(d, at(iso)).map((o) => `${o.message.kind}:${o.message.level}`);
    expect(kinds('2026-01-15T07:59:00Z')).toEqual([]);
    expect(kinds('2026-01-15T08:00:30Z')).toEqual(['due:0']);
    expect(kinds('2026-01-15T08:01:00Z')).toEqual([]);
    expect(kinds('2026-01-15T09:00:00Z')).toEqual(['escalation:1']);
    expect(kinds('2026-01-15T09:15:00Z')).toEqual([]);
    expect(kinds('2026-01-15T09:30:00Z')).toEqual(['escalation:2']);
    expect(kinds('2026-01-15T10:30:00Z')).toEqual([]);
  });

  it('stays silent once the dose is logged', () => {
    const d = device({ logged: { 'm1|2026-01-15|08:00': 'x' } });
    expect(collectDue(d, at('2026-01-15T09:00:00Z'))).toEqual([]);
  });

  it('sends nothing for a dose logged before its scheduled time', () => {
    // Taken early at 07:30 Lisbon time for the 08:00 dose (Lisbon = UTC in January).
    const d = device({ logged: { 'm1|2026-01-15|08:00': '2026-01-15T07:30:00.000Z' } });
    for (const iso of ['2026-01-15T07:30:00Z', '2026-01-15T08:00:00Z', '2026-01-15T09:00:00Z', '2026-01-15T09:30:00Z']) {
      expect(collectDue(d, at(iso))).toEqual([]);
    }
  });

  it('stops escalating as soon as a log arrives mid-sequence', () => {
    const d = device();
    expect(collectDue(d, at('2026-01-15T09:00:00Z')).map((o) => o.message.kind)).toEqual(['escalation']);
    d.logged['m1|2026-01-15|08:00'] = '2026-01-15T09:10:00.000Z';
    expect(collectDue(d, at('2026-01-15T09:30:00Z'))).toEqual([]);
  });

  it('does not reveal names unless the user shared them', () => {
    const [anon] = collectDue(device(), at('2026-01-15T08:00:00Z'));
    expect(anon.message.body).not.toMatch(/undefined/);
    const named = device({ schedule: [{ id: 'm1', label: 'Example med', times: ['08:00'], days: [], startDate: '2026-01-01' }] });
    expect(collectDue(named, at('2026-01-15T08:00:00Z'))[0].message.body).toContain('Example med');
  });

  it('prunes old entries', () => {
    const d = device({ logged: { 'm1|2026-01-01|08:00': 'x', 'm1|2026-01-15|08:00': 'x' } });
    prune(d, at('2026-01-15T12:00:00Z'));
    expect(Object.keys(d.logged)).toEqual(['m1|2026-01-15|08:00']);
  });
});
