import { useState } from 'react';
import type { Medication } from '@medtrack/shared';
import { deleteMed, putMed } from '../db';
import { formatTime, WEEKDAYS } from '../dates';
import { useAppData } from '../store';
import { MedicationForm } from './MedicationForm';

export function MedicationsView() {
  const { meds, refresh } = useAppData();
  const [editing, setEditing] = useState<Medication | 'new' | null>(null);

  if (editing) {
    return (
      <MedicationForm
        initial={editing === 'new' ? undefined : editing}
        onCancel={() => setEditing(null)}
        onSave={async (m) => {
          await putMed(m);
          await refresh({ sync: true });
          setEditing(null);
        }}
        onDelete={
          editing === 'new'
            ? undefined
            : async () => {
                if (!confirm(`Delete ${editing.name}? Its history stays in your log.`)) return;
                await deleteMed(editing.id);
                await refresh({ sync: true });
                setEditing(null);
              }
        }
      />
    );
  }

  return (
    <section>
      <header className="page-header">
        <div className="page-title"><h1>Medications</h1></div>
        <button className="btn primary" onClick={() => setEditing('new')}>Add</button>
      </header>
      {meds.length === 0 ? (
        <div className="empty">
          <p>Add a medication with its dose and the times you take it.</p>
          <p className="muted small">Everything you enter stays on this device unless you turn on reminders.</p>
        </div>
      ) : (
        <ul className="card-list">
          {meds.map((m) => (
            <li key={m.id}>
              <button className={`card ${m.active ? '' : 'inactive'}`} onClick={() => setEditing(m)}>
                <div className="card-title">
                  {m.name}
                  {!m.active && <span className="tag">Paused</span>}
                </div>
                <div className="muted small">{m.dosage}</div>
                <div className="small">
                  {m.times.map(formatTime).join(', ')} ·{' '}
                  {m.days.length === 0 || m.days.length === 7 ? 'Every day' : m.days.map((d) => WEEKDAYS[d]).join(', ')}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
