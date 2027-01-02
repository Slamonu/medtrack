import type { Medication, ServerScheduleItem } from './types';

export interface DoseInstance {
  key: string;
  medId: string;
  date: string; // YYYY-MM-DD local
  time: string; // HH:MM local
  /** Absolute instant of the scheduled dose (ms since epoch). */
  dueAt: number;
}

export function doseKey(medId: string, date: string, time: string): string {
  return `${medId}|${date}|${time}`;
}

export function parseDoseKey(key: string): { medId: string; date: string; time: string } | null {
  const parts = key.split('|');
  if (parts.length !== 3) return null;
  return { medId: parts[0], date: parts[1], time: parts[2] };
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidTime(t: string): boolean {
  return TIME_RE.test(t);
}
export function isValidDate(d: string): boolean {
  return DATE_RE.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));
}

/** Offset (ms) of `timeZone` from UTC at the given instant. */
function tzOffset(instant: number, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const p: Record<string, number> = {};
  for (const part of dtf.formatToParts(new Date(instant))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** Convert a wall-clock date + time in `timeZone` to an absolute instant (ms). */
export function zonedToInstant(date: string, time: string, timeZone: string): number {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  // Two passes handle DST transitions well enough for daily schedules.
  let instant = naive - tzOffset(naive, timeZone);
  instant = naive - tzOffset(instant, timeZone);
  return instant;
}

/** Local calendar date (YYYY-MM-DD) of an instant in `timeZone`. */
export function localDate(instant: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(instant));
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

function weekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Calendar days from one date to another. Uses UTC days, which are always 24 h, so clock changes don't matter. */
function daysBetween(from: string, to: string): number {
  const utc = (date: string) => {
    const [y, m, d] = date.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return (utc(to) - utc(from)) / 86_400_000;
}

/** Is this a usable `intervalDays`? Every day (1) is what an empty `days` is for. */
export function isValidInterval(n: unknown): n is number {
  return Number.isInteger(n) && (n as number) >= 2 && (n as number) <= 365;
}

type DayRule = Pick<Medication, 'days' | 'intervalDays' | 'startDate' | 'endDate'> & { active?: boolean };
type Schedulable = DayRule & Pick<Medication, 'id' | 'times'>;

/** The one place that decides whether a medication is due on a date, for the app and the server. */
export function isScheduledOn(item: DayRule, date: string): boolean {
  if (item.active === false) return false;
  if (date < item.startDate) return false;
  if (item.endDate && date > item.endDate) return false;
  // Fixed to the calendar: a missed or late dose doesn't move the next ones.
  if (item.intervalDays !== undefined) return daysBetween(item.startDate, date) % item.intervalDays === 0;
  return item.days.length === 0 || item.days.includes(weekday(date));
}

/** The first `count` dose dates on or after `from`. */
export function nextDoseDates(item: DayRule, from: string, count: number): string[] {
  const out: string[] = [];
  let date = from > item.startDate ? from : item.startDate;
  // Long enough for any rule: a week for weekdays, else the interval.
  for (let i = count * Math.max(7, item.intervalDays ?? 0); i > 0 && out.length < count; i--) {
    if (isScheduledOn(item, date)) out.push(date);
    date = addDays(date, 1);
  }
  return out;
}

/** All dose instances for one local date, sorted by time. */
export function dosesOn(items: Schedulable[], date: string, timeZone: string): DoseInstance[] {
  const out: DoseInstance[] = [];
  for (const item of items) {
    if (!isScheduledOn(item, date)) continue;
    for (const time of new Set(item.times)) {
      if (!isValidTime(time)) continue;
      out.push({
        key: doseKey(item.id, date, time),
        medId: item.id,
        date,
        time,
        dueAt: zonedToInstant(date, time, timeZone),
      });
    }
  }
  return out.sort((a, b) => a.dueAt - b.dueAt || a.medId.localeCompare(b.medId));
}

/** Dose instances whose due time falls inside [from, to]. */
export function dosesBetween(
  items: Schedulable[],
  from: number,
  to: number,
  timeZone: string,
): DoseInstance[] {
  const out: DoseInstance[] = [];
  let date = addDays(localDate(from, timeZone), -1);
  const last = addDays(localDate(to, timeZone), 1);
  while (date <= last) {
    for (const d of dosesOn(items, date, timeZone)) {
      if (d.dueAt >= from && d.dueAt <= to) out.push(d);
    }
    date = addDays(date, 1);
  }
  return out;
}

export function toServerSchedule(meds: Medication[], includeNames: boolean): ServerScheduleItem[] {
  return meds
    .filter((m) => m.active)
    .map((m) => ({
      id: m.id,
      label: includeNames ? m.name : undefined,
      times: m.times,
      days: m.days,
      intervalDays: m.intervalDays,
      startDate: m.startDate,
      endDate: m.endDate,
      graceMinutes: m.graceMinutes,
    }));
}
