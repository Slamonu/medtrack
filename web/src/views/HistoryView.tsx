import { addDays, dosesOn } from '@medtrack/shared';
import { deviceTimeZone, formatDate, formatTime, today } from '../dates';
import { HISTORY_DAYS, useAppData } from '../store';

/**
 * Note: past days are reconstructed from the *current* schedule plus the dose log, so
 * editing a medication's times, days or first dose day changes how earlier days are displayed. Logged doses are never lost.
 */
export function HistoryView() {
  const { meds, logs } = useAppData();
  const tz = deviceTimeZone();
  const now = Date.now();
  const medName = new Map(meds.map((m) => [m.id, m.name]));
  const t = today();

  const days = Array.from({ length: HISTORY_DAYS }, (_, i) => addDays(t, -i)).map((date) => {
    const scheduled = dosesOn(meds, date, tz).filter((d) => d.dueAt <= now);
    const keys = new Set(scheduled.map((d) => d.key));
    // Include logs for doses no longer in the schedule (e.g. deleted medications).
    const extra = [...logs.values()].filter((l) => l.date === date && !keys.has(l.key));
    const rows = [
      ...scheduled.map((d) => ({ key: d.key, medId: d.medId, time: d.time, status: logs.get(d.key)?.status ?? 'missed' })),
      ...extra.map((l) => ({ key: l.key, medId: l.medId, time: l.time, status: l.status })),
    ].sort((a, b) => a.time.localeCompare(b.time));
    const taken = rows.filter((r) => r.status === 'taken').length;
    return { date, rows, taken };
  }).filter((d) => d.rows.length > 0);

  const total = days.reduce((n, d) => n + d.rows.length, 0);
  const taken = days.reduce((n, d) => n + d.taken, 0);

  return (
    <section>
      <header className="page-header">
        <div className="page-title">
          <h1>History</h1>
          <p className="muted">Last {HISTORY_DAYS} days</p>
        </div>
      </header>
      {total === 0 ? (
        <div className="empty"><p>No doses recorded yet.</p></div>
      ) : (
        <>
          <div className="stat">
            <strong>{Math.round((taken / total) * 100)}%</strong>
            <span className="muted"> of {total} scheduled doses taken</span>
          </div>
          {days.map((d) => (
            <details key={d.date} className="day" open={d.date === t}>
              <summary>
                <span>{formatDate(d.date, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
                <span className={d.taken === d.rows.length ? 'ok' : 'warn'}>{d.taken}/{d.rows.length}</span>
              </summary>
              <ul>
                {d.rows.map((r) => (
                  <li key={r.key} className={`hist hist-${r.status}`}>
                    <span>{formatTime(r.time)}</span>
                    <span>{medName.get(r.medId) ?? 'Deleted medication'}</span>
                    <span className="hist-status">{r.status}</span>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </>
      )}
    </section>
  );
}
