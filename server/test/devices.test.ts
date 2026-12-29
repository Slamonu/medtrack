import { describe, expect, it } from 'vitest';
import { DEFAULT_REMINDER_SETTINGS } from '@medtrack/shared';
import { alertKey, claimAlert, clearLogged, isRetired, loggedAnywhere, undoneBySync } from '../src/devices';
import { collectDue } from '../src/scheduler';
import type { DeviceRecord } from '../src/store';

const KEY = 'm1|2026-01-15|08:00';
const at = (time: string) => Date.parse(`2026-01-15T${time}:00Z`);

function device(deviceId: string, over: Partial<DeviceRecord> = {}): DeviceRecord {
  return {
    deviceId,
    subscription: { endpoint: `https://push.example/${deviceId}`, keys: { p256dh: 'p', auth: 'a' } },
    timezone: 'Europe/Lisbon',
    settings: { ...DEFAULT_REMINDER_SETTINGS, graceMinutes: 60, repeatMinutes: 30, maxEscalations: 3 },
    schedule: [{ id: 'm1', times: ['08:00'], days: [], startDate: '2026-01-01' }],
    logged: {},
    notified: {},
    updatedAt: '2026-01-15T07:00:00.000Z',
    ...over,
  };
}
const kinds = (d: DeviceRecord, all: DeviceRecord[], time: string) =>
  collectDue(d, at(time), undefined, loggedAnywhere(all)).map((o) => `${o.message.kind}:${o.message.level}`);

describe('a dose logged on one device', () => {
  it('stops every alert for it on the others', () => {
    const old = device('old');
    const all = [old, device('new', { logged: { [KEY]: 'x' } })];
    for (const time of ['08:00', '09:00', '09:30', '10:00']) expect(kinds(old, all, time)).toEqual([]);
  });
  it('does not affect other doses', () => {
    const old = device('old');
    expect(kinds(old, [old, device('new', { logged: { 'm1|2026-01-14|08:00': 'x', 'm2|2026-01-15|08:00': 'x' } })], '08:00')).toEqual(['due:0']);
  });
  it('alerts everywhere again when undone directly', () => {
    const all = [device('old', { logged: { [KEY]: 'x' } }), device('new', { logged: { [KEY]: 'x' } })];
    clearLogged(all, [KEY]);
    for (const d of all) expect(kinds(d, all, '09:00')).toEqual(['escalation:1']);
  });
  it('alerts everywhere again when undone by a sync', () => {
    const [a, b] = [device('a', { logged: { [KEY]: 'x' } }), device('b', { logged: { [KEY]: 'x' } })];
    expect(undoneBySync(a, [])).toEqual([KEY]);
    clearLogged([a, b], undoneBySync(a, []));
    expect(kinds(b, [a, b], '09:00')).toEqual(['escalation:1']);
  });
  it('is not undone by a device that never had it, or a new one', () => {
    expect(undoneBySync(device('stale'), [])).toEqual([]);
    expect(undoneBySync(undefined, [])).toEqual([]);
    expect(undoneBySync(device('a', { logged: { [KEY]: 'x' } }), [KEY])).toEqual([]);
  });
});

describe('isRetired', () => {
  const older = { pushGone: true, lastSeenAt: '2026-01-14T10:00:00.000Z' };
  const current = device('new', { lastSeenAt: '2026-01-15T10:00:00.000Z' });
  it('retires a dead registration once a newer device has the same medication', () => {
    const old = device('old', older);
    expect(isRetired(old, [old, current])).toBe(true);
    expect(isRetired(current, [old, current])).toBe(false);
  });
  it('keeps a device whose push still works', () => {
    const old = device('old', { ...older, pushGone: undefined });
    expect(isRetired(old, [old, current])).toBe(false);
  });
  it('is active again with a new registration or when it is the latest one seen', () => {
    expect(isRetired(device('old', { ...older, pushGone: false }), [current])).toBe(false);
    expect(isRetired(device('old', { ...older, lastSeenAt: '2026-01-15T11:00:00.000Z' }), [current])).toBe(false);
  });
  it('never retires the latest device, even if its push is dead too', () => {
    const old = device('old', older);
    const dead = { ...current, pushGone: true };
    expect(isRetired(dead, [old, dead])).toBe(false);
    expect(isRetired(old, [old, dead])).toBe(true);
  });
  it('keeps alerting when times are equal, missing or invalid', () => {
    const same = device('old', { ...older, lastSeenAt: current.lastSeenAt });
    expect(isRetired(same, [same, current])).toBe(false);
    expect(isRetired(device('old', { ...older, lastSeenAt: undefined, updatedAt: '' }), [current])).toBe(false);
    expect(isRetired(device('old', { ...older, lastSeenAt: 'nonsense' }), [current])).toBe(false);
    expect(isRetired(device('old', older), [{ ...current, lastSeenAt: undefined, updatedAt: '' }])).toBe(false);
  });
  it('falls back to updatedAt on records stored by older versions', () => {
    const old = device('old', { pushGone: true, updatedAt: '2026-01-14T10:00:00.000Z' });
    expect(isRetired(old, [old, current])).toBe(true);
  });
  it('ignores devices without a shared medication', () => {
    const other = { ...current, schedule: [{ ...current.schedule[0], id: 'm2' }] };
    expect(isRetired(device('old', older), [other])).toBe(false);
    expect(isRetired(device('old', older), [{ ...current, schedule: [] }])).toBe(false);
  });
});

describe('claimAlert', () => {
  const alert = (kind: 'due' | 'escalation', level: number, doseKey = KEY) => alertKey({ kind, level, doseKey });
  it('allows the due reminder and each level once', () => {
    const sent = {};
    for (const key of [alert('due', 0), alert('escalation', 1), alert('escalation', 2), alert('escalation', 1, 'm2|2026-01-15|08:00')]) {
      expect(claimAlert(sent, key, 0)).toBe(true);
      expect(claimAlert(sent, key, 60_000)).toBe(false);
    }
  });
  it('forgets old ones', () => {
    const sent = {};
    claimAlert(sent, alert('due', 0), 0);
    claimAlert(sent, alert('escalation', 1), 4 * 24 * 60 * 60_000);
    expect(Object.keys(sent)).toEqual([alert('escalation', 1)]);
  });
});
