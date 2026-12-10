import { useState } from 'react';
import { exportAll, importAll, saveSettings, wipeAll, type AppSettings } from '../db';
import { disablePush, enablePush, pushSupport, sendTest } from '../push';
import { useAppData } from '../store';

export function SettingsView() {
  const { settings, refresh } = useAppData();
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const support = pushSupport();

  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => setDraft({ ...draft, [k]: v });

  async function run(fn: () => Promise<void>, ok: string) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'ok', text: ok });
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(async () => {
      await saveSettings(draft);
      await refresh({ sync: true });
    }, 'Settings saved.');

  const turnOn = () =>
    run(async () => {
      await enablePush(draft);
      const next = { ...draft, pushEnabled: true };
      await saveSettings(next);
      setDraft(next);
      await refresh();
    }, 'Reminders are on for this device.');

  const turnOff = () =>
    run(async () => {
      await disablePush(draft);
      const next = { ...draft, pushEnabled: false };
      await saveSettings(next);
      setDraft(next);
      await refresh();
    }, 'Reminders are off. The server has forgotten this device.');

  async function doExport() {
    const blob = new Blob([JSON.stringify(await exportAll(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `medtrack-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function doImport(file: File) {
    void run(async () => {
      await importAll(JSON.parse(await file.text()));
      await refresh({ sync: true });
    }, 'Import complete.');
  }

  const doWipe = () => {
    if (!confirm('Delete all medications, history and settings from this device? This cannot be undone.')) return;
    void run(async () => {
      if (settings.pushEnabled) await disablePush(settings).catch(() => undefined);
      await wipeAll();
      await refresh();
      setDraft({ ...settings, pushEnabled: false });
    }, 'All data deleted from this device.');
  };

  return (
    <section className="form">
      <header className="page-header">
        <div className="page-title"><h1>Settings</h1></div>
      </header>

      <h2>Escalation reminders</h2>
      <p className="muted small">
        If a dose isn't marked as taken or skipped within the grace period, you get an alert. It repeats until you log
        the dose or the maximum is reached.
      </p>
      <div className="grid-2">
        <label>
          Grace period (minutes)
          <input type="number" min={0} max={1440} value={draft.graceMinutes}
            onChange={(e) => set('graceMinutes', Number(e.target.value))} />
        </label>
        <label>
          Repeat every (minutes)
          <input type="number" min={1} max={1440} value={draft.repeatMinutes}
            onChange={(e) => set('repeatMinutes', Number(e.target.value))} />
        </label>
        <label>
          Maximum alerts per dose
          <input type="number" min={0} max={20} value={draft.maxEscalations}
            onChange={(e) => set('maxEscalations', Number(e.target.value))} />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={draft.remindAtDueTime} onChange={(e) => set('remindAtDueTime', e.target.checked)} />
        Also remind me at the scheduled time
      </label>

      <h2>Reminder server</h2>
      <p className="muted small">
        Notifications are sent by a small server you host, so they arrive even when the app is closed. See the README.
      </p>
      <label>
        Server URL
        <input type="url" value={draft.serverUrl} placeholder="https://reminders.example.com"
          onChange={(e) => set('serverUrl', e.target.value.trim())} />
      </label>
      <label>
        Access token (only if the server requires one)
        <input type="password" value={draft.accessToken} autoComplete="off"
          onChange={(e) => set('accessToken', e.target.value)} />
      </label>
      <label className="check">
        <input type="checkbox" checked={draft.shareNames} onChange={(e) => set('shareNames', e.target.checked)} />
        Show medication names in notifications (sends names to the server)
      </label>

      <div className="form-actions">
        <button className="btn primary" disabled={busy} onClick={save}>Save settings</button>
      </div>

      <h2>This device</h2>
      {support === 'needs-install' && (
        <p className="notice">
          On iPhone and iPad, notifications only work after adding MedTrack to the Home Screen: tap Share, then
          “Add to Home Screen”, and open it from there.
        </p>
      )}
      {support === 'unsupported' && <p className="notice">This browser doesn't support push notifications.</p>}
      {support === 'supported' && (
        <div className="form-actions">
          {settings.pushEnabled ? (
            <>
              <span className="ok">● Reminders on</span>
              <span className="spacer" />
              <button className="btn ghost" disabled={busy} onClick={() => run(() => sendTest(settings), 'Test sent.')}>
                Send test
              </button>
              <button className="btn ghost" disabled={busy} onClick={turnOff}>Turn off</button>
            </>
          ) : (
            <button className="btn primary" disabled={busy || !draft.serverUrl} onClick={turnOn}>
              Turn on reminders
            </button>
          )}
        </div>
      )}

      {msg && <p className={msg.kind === 'ok' ? 'success' : 'error'} role="status">{msg.text}</p>}

      <h2>Your data</h2>
      <p className="muted small">Medications and history are stored only in this browser. Export a backup now and then.</p>
      <div className="form-actions wrap">
        <button className="btn ghost" onClick={doExport}>Export backup</button>
        <label className="btn ghost file-btn">
          Import backup
          <input type="file" accept="application/json" onChange={(e) => e.target.files?.[0] && doImport(e.target.files[0])} />
        </label>
        <button className="btn danger" onClick={doWipe}>Delete all data</button>
      </div>

      <p className="muted small disclaimer">
        MedTrack is a personal reminder tool, not a medical device. Always follow your clinician's instructions.
      </p>
    </section>
  );
}
