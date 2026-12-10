import { describe, expect, it } from 'vitest';
import { DEFAULT_REMINDER_SETTINGS, dosesBetween, dosesOn, nextAction, zonedToInstant, type DoseInstance } from '../src';

const med = { id: 'm1', times: ['08:00', '20:00'], days: [], startDate: '2026-01-01', active: true };

describe('schedule', () => {
  it('converts wall-clock times across DST in Lisbon', () => {
    expect(new Date(zonedToInstant('2026-01-15', '08:00', 'Europe/Lisbon')).toISOString()).toBe('2026-01-15T08:00:00.000Z');
    expect(new Date(zonedToInstant('2026-07-15', '08:00', 'Europe/Lisbon')).toISOString()).toBe('2026-07-15T07:00:00.000Z');
    expect(new Date(zonedToInstant('2026-07-15', '08:00', 'America/New_York')).toISOString()).toBe('2026-07-15T12:00:00.000Z');
  });

  it('lists doses for a day, respecting weekdays and date range', () => {
    expect(dosesOn([med], '2026-03-02', 'UTC').map((d) => d.time)).toEqual(['08:00', '20:00']);
    expect(dosesOn([{ ...med, days: [1] }], '2026-03-02', 'UTC')).toHaveLength(1 * 2); // Monday
    expect(dosesOn([{ ...med, days: [2] }], '2026-03-02', 'UTC')).toHaveLength(0);
    expect(dosesOn([med], '2025-12-31', 'UTC')).toHaveLength(0);
    expect(dosesOn([{ ...med, endDate: '2026-03-01' }], '2026-03-02', 'UTC')).toHaveLength(0);
    expect(dosesOn([{ ...med, active: false }], '2026-03-02', 'UTC')).toHaveLength(0);
  });

  it('finds doses in a time window spanning midnight', () => {
    const from = Date.parse('2026-03-02T19:00:00Z');
    const to = Date.parse('2026-03-03T09:00:00Z');
    expect(dosesBetween([med], from, to, 'UTC').map((d) => d.key)).toEqual(['m1|2026-03-02|20:00', 'm1|2026-03-03|08:00']);
  });
});

describe('escalation', () => {
  const MIN = 60_000;
  const dose: DoseInstance = { key: 'k', medId: 'm1', date: '2026-03-02', time: '08:00', dueAt: 1_000_000_000_000 };
  const s = { ...DEFAULT_REMINDER_SETTINGS, graceMinutes: 60, repeatMinutes: 30, maxEscalations: 3 };

  it('does nothing before the due time or once logged', () => {
    expect(nextAction(dose, {}, s, undefined, dose.dueAt - MIN, false)).toBeNull();
    expect(nextAction(dose, {}, s, undefined, dose.dueAt + 120 * MIN, true)).toBeNull();
  });

  it('sends a due reminder, then escalates after the grace period and repeats up to the max', () => {
    expect(nextAction(dose, {}, s, undefined, dose.dueAt, false)).toEqual({ type: 'due' });
    const afterDue = { escalations: 0, dueReminderSent: true };
    expect(nextAction(dose, {}, s, afterDue, dose.dueAt + 30 * MIN, false)).toBeNull();
    expect(nextAction(dose, {}, s, afterDue, dose.dueAt + 60 * MIN, false)).toEqual({ type: 'escalation', level: 1 });
    const one = { escalations: 1, dueReminderSent: true };
    expect(nextAction(dose, {}, s, one, dose.dueAt + 80 * MIN, false)).toBeNull();
    expect(nextAction(dose, {}, s, one, dose.dueAt + 90 * MIN, false)).toEqual({ type: 'escalation', level: 2 });
    const three = { escalations: 3, dueReminderSent: true };
    expect(nextAction(dose, {}, s, three, dose.dueAt + 600 * MIN, false)).toBeNull();
  });

  it('uses the per-medication grace override', () => {
    expect(nextAction(dose, { graceMinutes: 15 }, s, { escalations: 0, dueReminderSent: true }, dose.dueAt + 15 * MIN, false))
      .toEqual({ type: 'escalation', level: 1 });
  });

  it('skips a stale due reminder after a server restart but still escalates', () => {
    expect(nextAction(dose, {}, s, undefined, dose.dueAt + 30 * MIN, false)).toBeNull();
    expect(nextAction(dose, {}, s, undefined, dose.dueAt + 61 * MIN, false)).toEqual({ type: 'escalation', level: 1 });
  });
});
