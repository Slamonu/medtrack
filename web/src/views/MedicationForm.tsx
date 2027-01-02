import { useState, type FormEvent } from 'react';
import { isValidDate, isValidInterval, isValidTime, nextDoseDates, type Medication } from '@medtrack/shared';
import { formatDate, today, WEEKDAYS } from '../dates';

type Repeat = 'weekdays' | 'other-day' | 'interval';
const REPEATS: [Repeat, string][] = [
  ['weekdays', 'Certain weekdays'],
  ['other-day', 'Every other day'],
  ['interval', 'Every few days'],
];

interface Props {
  initial?: Medication;
  onSave: (m: Medication) => void;
  onCancel: () => void;
  onDelete?: () => void;
}

export function MedicationForm({ initial, onSave, onCancel, onDelete }: Props) {
  const [name, setName] = useState(initial?.name ?? '');
  const [dosage, setDosage] = useState(initial?.dosage ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [times, setTimes] = useState<string[]>(initial?.times ?? ['08:00']);
  const [days, setDays] = useState<number[]>(initial?.days ?? []);
  const [repeat, setRepeat] = useState<Repeat>(
    initial?.intervalDays === undefined ? 'weekdays' : initial.intervalDays === 2 ? 'other-day' : 'interval',
  );
  const [every, setEvery] = useState(String(initial?.intervalDays ?? 3));
  const [startDate, setStartDate] = useState(initial?.startDate ?? today());
  const [endDate, setEndDate] = useState(initial?.endDate ?? '');
  const [grace, setGrace] = useState(initial?.graceMinutes?.toString() ?? '');
  const [active, setActive] = useState(initial?.active ?? true);
  const [error, setError] = useState('');

  const intervalDays = repeat === 'weekdays' ? undefined : repeat === 'other-day' ? 2 : Number(every);
  const intervalOk = intervalDays === undefined || isValidInterval(intervalDays);
  // The date is empty or incomplete while it's being typed.
  const preview =
    intervalDays !== undefined && intervalOk && isValidDate(startDate)
      ? nextDoseDates({ days: [], intervalDays, startDate, endDate: endDate || undefined }, today(), 4)
      : undefined;

  function submit(e: FormEvent) {
    e.preventDefault();
    const cleanTimes = [...new Set(times.filter(Boolean))].sort();
    if (!name.trim()) return setError('Give the medication a name.');
    if (cleanTimes.length === 0 || !cleanTimes.every(isValidTime)) return setError('Add at least one valid time.');
    if (endDate && endDate < startDate) return setError('End date is before the start date.');
    if (!intervalOk) return setError('“Every … days” must be a whole number from 2 to 365.');
    const g = grace.trim() === '' ? undefined : Number(grace);
    if (g !== undefined && (!Number.isInteger(g) || g < 0 || g > 1440)) return setError('Grace period must be 0–1440 minutes.');
    onSave({
      id: initial?.id ?? crypto.randomUUID(),
      createdAt: initial?.createdAt ?? new Date().toISOString(),
      name: name.trim(),
      dosage: dosage.trim(),
      notes: notes.trim() || undefined,
      times: cleanTimes,
      days: intervalDays !== undefined || days.length === 7 ? [] : [...days].sort(),
      intervalDays,
      startDate,
      endDate: endDate || undefined,
      graceMinutes: g,
      active,
    });
  }

  const toggleDay = (d: number) => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d]);

  return (
    <form className="form" onSubmit={submit}>
      <header className="page-header">
        <div className="page-title"><h1>{initial ? 'Edit medication' : 'New medication'}</h1></div>
      </header>

      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" required maxLength={100} />
      </label>
      <label>
        Dose
        <input value={dosage} onChange={(e) => setDosage(e.target.value)} placeholder="e.g. 1 tablet" maxLength={100} />
      </label>

      <fieldset>
        <legend>Times</legend>
        {times.map((t, i) => (
          <div className="row" key={i}>
            <input
              type="time"
              value={t}
              required
              onChange={(e) => setTimes(times.map((x, j) => (j === i ? e.target.value : x)))}
              aria-label={`Time ${i + 1}`}
            />
            {times.length > 1 && (
              <button type="button" className="btn ghost" onClick={() => setTimes(times.filter((_, j) => j !== i))}>
                Remove
              </button>
            )}
          </div>
        ))}
        <button type="button" className="link-btn" onClick={() => setTimes([...times, '20:00'])}>+ Add a time</button>
      </fieldset>

      <fieldset>
        <legend>Days</legend>
        <div className="chips">
          {REPEATS.map(([value, label]) => (
            <button type="button" key={value} className={`chip ${repeat === value ? 'on' : ''}`}
              aria-pressed={repeat === value} onClick={() => setRepeat(value)}>
              {label}
            </button>
          ))}
        </div>
        {repeat === 'interval' && (
          <label>
            Days from one dose to the next
            <input type="number" inputMode="numeric" min={2} max={365} value={every} onChange={(e) => setEvery(e.target.value)} />
          </label>
        )}
        {repeat === 'weekdays' ? (<>
        <div className="chips">
          {WEEKDAYS.map((label, d) => (
            <button
              type="button"
              key={d}
              className={`chip ${days.length === 0 || days.includes(d) ? 'on' : ''}`}
              aria-pressed={days.length === 0 || days.includes(d)}
              onClick={() => (days.length === 0 ? setDays([0, 1, 2, 3, 4, 5, 6].filter((x) => x !== d)) : toggleDay(d))}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="muted small">{days.length === 0 || days.length === 7 ? 'Every day' : 'Only on the selected days'}</p>
        </>) : (
          <p className="muted small" role="status">
            {!preview
              ? 'Counted from the first dose day below.'
              : preview.length === 0
                ? 'No doses left before the end date.'
                : `Next dose days: ${preview.map((d) => formatDate(d, { weekday: 'short', month: 'short', day: 'numeric' })).join(' · ')}. Wrong days? Change the first dose day below. A missed dose doesn’t move the next ones.`}
          </p>
        )}
      </fieldset>

      <div className="grid-2">
        <label>
          {repeat === 'weekdays' ? 'Start date' : 'First dose day'}
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
        </label>
        <label>
          End date (optional)
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </label>
      </div>

      <label>
        Grace period override (minutes, optional)
        <input inputMode="numeric" value={grace} onChange={(e) => setGrace(e.target.value)} placeholder="Use default from Settings" />
      </label>

      <label>
        Notes
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={500} />
      </label>

      <label className="check">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
        Active (uncheck to pause without deleting)
      </label>

      {error && <p className="error" role="alert">{error}</p>}

      <div className="form-actions">
        {onDelete && <button type="button" className="btn danger" onClick={onDelete}>Delete</button>}
        <span className="spacer" />
        <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn primary">Save</button>
      </div>
    </form>
  );
}
