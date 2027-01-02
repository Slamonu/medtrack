import { localDate, type Medication } from '@medtrack/shared';

export const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export const today = () => localDate(Date.now(), deviceTimeZone());

export function formatTime(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function formatDate(date: string, opts: Intl.DateTimeFormatOptions = { weekday: 'long', month: 'long', day: 'numeric' }) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], opts);
}

export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6].map((d) =>
  new Date(2024, 0, 7 + d).toLocaleDateString([], { weekday: 'short' }),
);

/** Which days a medication is taken, e.g. "Every other day" or "Mon, Thu". */
export function formatDays(m: Pick<Medication, 'days' | 'intervalDays'>): string {
  if (m.intervalDays !== undefined) return m.intervalDays === 2 ? 'Every other day' : `Every ${m.intervalDays} days`;
  return m.days.length === 0 || m.days.length === 7 ? 'Every day' : m.days.map((d) => WEEKDAYS[d]).join(', ');
}
