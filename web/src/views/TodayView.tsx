import { useState } from 'react';
import { addDays, dosesOn, type DoseInstance, type DoseStatus } from '@medtrack/shared';
import { clearLog, setLog } from '../db';
import { reportLog } from '../report';
import { deviceTimeZone, formatDate, formatTime, today } from '../dates';
import { useAppData, useNow } from '../store';
import { syncNow } from '../push';
import { reminderHealth } from '../registration';

/** Warn on the Today screen when no backup has worked for this long. */
const BACKUP_WARN_MS = 3 * 24 * 60 * 60_000;

type DoseState = DoseStatus | 'upcoming' | 'due' | 'overdue';

export function TodayView() {
  const { meds, logs, settings, pendingLogs, syncStatus, backupStatus, refresh } = useAppData();
  const [retrying, setRetrying] = useState(false);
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
    await refresh();
    // Tell the server right away (not just in the debounced full sync), so it stops reminding.
    await reportLog(d.key, status !== null);
    await refresh({ sync: true });
  }

  async function retry() {
    setRetrying(true);
    try {
      await syncNow().catch(() => undefined);
      await refresh();
    } finally {
      setRetrying(false);
    }
  }

  const unsent = Object.keys(pendingLogs).length;
  const health = reminderHealth(syncStatus);
  const showRegistrationWarning = settings.pushEnabled && health === 'registration';
  const showSyncWarning = settings.pushEnabled && (unsent > 0 || health === 'server');

  // A day or two without a backup is normal (app not opened, phone away from home).
  const showBackupWarning =
    settings.autoBackup && Boolean(backupStatus.lastError) &&
    now - Date.parse(backupStatus.lastOkAt ?? '') > BACKUP_WARN_MS;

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

      {showRegistrationWarning && (
        <div className="notice notice-error" role="alert">
          <strong>Reminders not working.</strong> {syncStatus.registration?.message}{' '}
          <button className="link-btn" onClick={retry} disabled={retrying}>
            {retrying ? 'Checking…' : 'Check again'}
          </button>{' '}
          <a href="#/settings">Open Settings</a>
        </div>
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
          {showBackupWarning && (
            <p className="notice">
              No backup since {new Date(backupStatus.lastOkAt!).toLocaleDateString()}. {backupStatus.lastError}{' '}
              <a href="#/settings">Open Settings</a>
            </p>
          )}
          {showSyncWarning && (
            <div className="notice notice-error" role="alert">
              <strong>
                {unsent > 0
                  ? 'The reminder server hasn’t received your latest log yet, so you may still get reminders for it.'
                  : 'The reminder server can’t be reached, so reminders may be out of date.'}
              </strong>{' '}
              {syncStatus.lastError ?? ''} Retrying every minute while MedTrack is open.{' '}
              <button className="link-btn" onClick={retry} disabled={retrying}>
                {retrying ? 'Retrying…' : 'Retry now'}
              </button>
            </div>
          )}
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
