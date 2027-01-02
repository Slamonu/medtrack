import { describe, expect, it } from 'vitest';
import { addDays, dosesBetween, isScheduledOn, isValidInterval, nextDoseDates, toServerSchedule, type Medication } from '../src';

const every = (intervalDays: number, startDate: string, endDate?: string) => ({
  id: 'm1', times: ['08:00'], days: [], intervalDays, startDate, endDate,
});
/** Checks a run of days one by one: due on the first, then every `n`. */
function expectPattern(start: string, n: number, length: number) {
  for (let i = 0; i < length; i++) {
    const date = addDays(start, i);
    expect([date, isScheduledOn(every(n, start), date)]).toEqual([date, i % n === 0]);
  }
}

describe('every N days', () => {
  it('is due on the first day and every other day after it', () => {
    expect(nextDoseDates(every(2, '2026-01-05'), '2026-01-01', 4)).toEqual(['2026-01-05', '2026-01-07', '2026-01-09', '2026-01-11']);
    expect(isScheduledOn(every(2, '2026-01-05'), '2026-01-06')).toBe(false);
  });
  it('keeps the pattern over month ends, 29 February, New Year and clock changes', () => {
    expectPattern('2026-01-30', 2, 10);
    expectPattern('2028-02-27', 2, 10);
    expectPattern('2026-02-27', 2, 10);
    expectPattern('2026-12-29', 2, 10);
    expectPattern('2026-01-01', 2, 800);
    expectPattern('2026-01-01', 3, 400);
  });
  it.each(['Europe/Lisbon', 'America/New_York', 'Pacific/Auckland'])('gives one dose every two days all year in %s', (tz) => {
    for (const time of ['00:30', '08:00', '23:55']) {
      const doses = dosesBetween([{ ...every(2, '2026-01-01'), times: [time] }], Date.UTC(2026, 0, 3), Date.UTC(2026, 11, 29), tz);
      expect(doses.length).toBeGreaterThan(175);
      doses.forEach((d, i) => i && expect(d.date).toBe(addDays(doses[i - 1].date, 2)));
    }
  });
  it('is not due before the first day or after the end date', () => {
    const item = every(2, '2026-01-05', '2026-01-09');
    expect(isScheduledOn(item, '2026-01-03')).toBe(false);
    expect(isScheduledOn(item, '2026-01-09')).toBe(true);
    expect(isScheduledOn(item, '2026-01-11')).toBe(false);
    expect(nextDoseDates(item, '2026-01-06', 4)).toEqual(['2026-01-07', '2026-01-09']);
    expect(nextDoseDates(item, '2026-01-10', 4)).toEqual([]);
    expect(isScheduledOn({ ...item, active: false }, '2026-01-05')).toBe(false);
  });
  it('replaces the weekdays', () => {
    expect(isScheduledOn({ ...every(2, '2026-01-05'), days: [2] }, '2026-01-05')).toBe(true); // a Monday
    expect(isScheduledOn({ ...every(2, '2026-01-05'), days: [2] }, '2026-01-06')).toBe(false);
  });
  it('finds the next days for weekday medications and long intervals too', () => {
    expect(nextDoseDates({ days: [1], startDate: '2026-01-01' }, '2026-01-06', 2)).toEqual(['2026-01-12', '2026-01-19']);
    expect(nextDoseDates(every(365, '2026-01-01'), '2026-01-02', 2)).toEqual(['2027-01-01', '2028-01-01']);
  });
  it('only allows whole numbers from 2 to 365', () => {
    expect([2, 3, 365].every(isValidInterval)).toBe(true);
    for (const bad of [0, 1, -2, 2.5, 366, NaN, '2', null, undefined]) expect(isValidInterval(bad)).toBe(false);
  });
  it('is sent to the server', () => {
    const med: Medication = { ...every(2, '2026-01-05'), name: 'Example med', dosage: '', active: true, createdAt: '' };
    expect(toServerSchedule([med], false)[0].intervalDays).toBe(2);
    expect(toServerSchedule([{ ...med, intervalDays: undefined }], false)[0].intervalDays).toBeUndefined();
  });
});
