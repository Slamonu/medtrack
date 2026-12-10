import { useState } from 'react';
import { addDays, dosesOn, type DoseInstance, type DoseStatus } from '@medtrack/shared';
import { clearLog, setLog } from '../db';
import { deviceTimeZone, formatDate, formatTime, today } from '../dates';
import { useAppData, useNow } from '../store';

type DoseState = DoseStatus | 'upcoming' | 'due' | 'overdue';

export function TodayView() {
  const { meds, logs, settings, refresh } = useAppData();
  const now = useNow();
  const [date, setDate] = useState(today());
  const isToday = date === today();
  const medById = new Map(meds.map((m) => [m.id, m]));
  const doses = dosesOn(meds, date, deviceTimeZone());

  function stateOf(d: DoseInstance): DoseState {
    const log = logs.get(d.key);
    if (log) return log.status;
    if (now < d.dueAt) return 'upcoming';
    const grace = (medById.get(d.medId)?.graceMinutes ?? settings.graceMinutes) * 60_000;
    return now < d.dueAt + grace ? 'due' : 'overdue';
  }

  async function mark(d: DoseInstance, status: DoseStatus | null) {
    if (status) await setLog(d.key, d.medId, d.date, d.time, status);
    else await clearLog(d.key);
    await refresh({ sync: true });
  }

  const done = doses.filter((d) => logs.get(d.key)?.status === 'taken').length;

  return (
    <section>
      <header className="page-header">
        <button className="icon-btn" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day">‹</button>
        <div className="page-title">
          <h1>{isToday ? 'Today' : formatDate(date, { weekday: 'long' })}</h1>
          <p className="muted">{formatDate(date)}</p>
        </div>
        <button className="icon-btn" onClick={() => setDate(addDays(date, 1))} aria-label="Next day">›</button>
      </header>
      {!isToday && (
        <button className="link-btn" onClick={() => setDate(today())}>Back to today</button>
      )}

      {meds.length === 0 ? (
        <div className="empty">
          <p>No medications yet.</p>
          <a className="btn primary" href="#/meds">Add your first medication</a>
        </div>
      ) : doses.length === 0 ? (
        <div className="empty"><p>Nothing scheduled for this day.</p></div>
      ) : (
        <>
          <div className="progress" role="status">
            <div className="progress-bar" style={{ width: `${(done / doses.length) * 100}%` }} />
            <span>{done} of {doses.length} taken</span>
          </div>
          {!settings.pushEnabled && isToday && (
            <a className="notice" href="#/settings">
              Reminders are off. Turn them on in Settings to be alerted when a dose is missed.
            </a>
          )}
          <ul className="dose-list">
            {doses.map((d) => {
              const med = medById.get(d.medId)!;
              const s = stateOf(d);
              const log = logs.get(d.key);
              return (
                <li key={d.key} className={`dose dose-${s}`}>
                  <div className="dose-time">{formatTime(d.time)}</div>
                  <div className="dose-main">
                    <div className="dose-name">{med.name}</div>
                    <div className="muted small">
                      {med.dosage}
                      {log && ` · ${s === 'taken' ? 'Taken' : 'Skipped'} at ${new Date(log.loggedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}
                      {!log && s === 'due' && ' · Due now'}
                      {!log && s === 'overdue' && ' · Overdue'}
                    </div>
                  </div>
                  <div className="dose-actions">
                    {log ? (
                      <button className="btn ghost" onClick={() => mark(d, null)}>Undo</button>
                    ) : (
                      <>
                        <button className="btn ghost" onClick={() => mark(d, 'skipped')}>Skip</button>
                        <button className="btn primary" onClick={() => mark(d, 'taken')}>Take</button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
