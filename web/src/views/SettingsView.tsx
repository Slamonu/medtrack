import { useState } from 'react';
import { normalizeWhatsAppNumber } from '@medtrack/shared';
import { backupNow } from '../backup';
import { exportAll, importAll, importedReminderSettings, saveSettings, wipeAll, type AppSettings } from '../db';
import { disablePush, enablePush, pushSupport, sendTest, sendWhatsAppTest } from '../push';
import { reminderHealth } from '../registration';
import { useAppData } from '../store';

/** The version in the main package.json, filled in at build time (see vite.config.ts). */
declare const __APP_VERSION__: string;

export function SettingsView() {
  const { settings, syncStatus, backupStatus, refresh } = useAppData();
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const support = pushSupport();
  const health = reminderHealth(syncStatus);

  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => setDraft({ ...draft, [k]: v });

  async function run(fn: () => Promise<string | void>, ok: string) {
    setBusy(true);
    setMsg(null);
    try {
      // A message from fn replaces the usual one.
      setMsg({ kind: 'ok', text: (await fn()) ?? ok });
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  /** The draft with a clean WhatsApp number. Throws if it isn't valid, before anything is saved or sent. */
  function checkedDraft(): AppSettings {
    const whatsAppNumber = normalizeWhatsAppNumber(draft.whatsAppNumber);
    if (whatsAppNumber === undefined) {
      throw new Error('The WhatsApp number must start with + and the country code, with 8 to 15 digits in total.');
    }
    return { ...draft, whatsAppNumber };
  }

  const save = () =>
    run(async () => {
      const next = checkedDraft();
      await saveSettings(next);
      setDraft(next);
      await refresh({ sync: true });
    }, 'Settings saved.');

  const turnOn = () =>
    run(async () => {
      const next = { ...checkedDraft(), pushEnabled: true };
      await enablePush(next);
      await saveSettings(next);
      setDraft(next);
      await refresh();
    }, 'Reminders are on for this device.');

  const turnOff = () =>
    run(async () => {
      await disablePush(draft);
      // An invalid number mustn't stop reminders from being turned off, or be saved.
      const whatsAppNumber = normalizeWhatsAppNumber(draft.whatsAppNumber) ?? settings.whatsAppNumber;
      const next = { ...draft, whatsAppNumber, pushEnabled: false };
      await saveSettings(next);
      setDraft(next);
      await refresh();
    }, 'Reminders are off. The server has forgotten this device.');

  // Only turned on once a first backup has worked, so problems show up right away.
  const backupOn = () =>
    run(async () => {
      const next = { ...checkedDraft(), autoBackup: true };
      await backupNow(next);
      await saveSettings(next);
      setDraft(next);
      await refresh({ sync: true });
    }, 'Backup saved. From now on there will be one a day.');

  const backupOff = () =>
    run(async () => {
      await saveSettings({ ...settings, autoBackup: false });
      setDraft({ ...draft, autoBackup: false });
      await refresh();
    }, 'Daily backups are off. Existing backups were not deleted.');

  const testWhatsApp = () =>
    run(async () => {
      if (normalizeWhatsAppNumber(draft.whatsAppNumber) !== settings.whatsAppNumber) {
        throw new Error('Save settings first, so the test uses the number you entered.');
      }
      const { ownNumber } = await sendWhatsAppTest();
      return ownNumber
        ? 'WhatsApp test sent to this phone’s number. If it doesn’t arrive in a minute, check the number.'
        : 'WhatsApp test sent to the server owner’s number, because this phone has no number of its own.';
    }, 'WhatsApp test sent.');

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
      const data = JSON.parse(await file.text());
      await importAll(data);
      const s = importedReminderSettings(data);
      if (
        s &&
        confirm(
          `Also use the reminder settings from this backup?\n\nGrace period: ${s.graceMinutes} min\n` +
            `Repeat every: ${s.repeatMinutes} min\nMaximum alerts per dose: ${s.maxEscalations}\n` +
            `Remind at the scheduled time: ${s.remindAtDueTime ? 'yes' : 'no'}\n` +
            `Medication names in notifications: ${s.shareNames ? 'yes' : 'no'}`,
        )
      ) {
        await saveSettings({ ...settings, ...s });
        setDraft({ ...draft, ...s });
      }
      await refresh({ sync: true });
    }, 'Import complete.');
  }

  const doWipe = () => {
    if (!confirm('Delete all medications, history and settings from this device? This cannot be undone.')) return;
    void run(async () => {
      if (settings.pushEnabled) await disablePush(settings).catch(() => undefined);
      await wipeAll();
      await refresh();
      setDraft({ ...settings, pushEnabled: false, autoBackup: false, whatsAppNumber: '' });
    }, 'All data deleted from this device.');
  };

  return (
    <section className="form">
      <header className="page-header">
        <div className="page-title">
          <h1>Settings</h1>
          <p className="muted small">Version {__APP_VERSION__}</p>
        </div>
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
      <label>
        WhatsApp number for this phone's alerts (optional)
        <input type="tel" value={draft.whatsAppNumber} placeholder="+351 900 000 000" autoComplete="tel"
          aria-describedby="whatsapp-help" onChange={(e) => set('whatsAppNumber', e.target.value)} />
      </label>
      <p id="whatsapp-help" className="muted small">
        Only used if the server sends WhatsApp alerts and reminders are on. Include the country code. If it's empty,
        this phone's alerts go to the server owner's number. With a Meta test number, this number must first be on the
        Meta app's list of allowed recipients.
      </p>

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
        <div className="form-actions wrap">
          {settings.pushEnabled ? (
            <>
              {health === 'ok' ? (
                <span className="ok">● Reminders on</span>
              ) : (
                <span className="error">
                  ● {health === 'registration' ? 'Reminders not working' : 'Reminders may be out of date'}
                </span>
              )}
              <span className="spacer" />
              <button className="btn ghost" disabled={busy} onClick={() => run(() => sendTest(settings), 'Test sent. It should show up as a notification shortly.')}>
                Send test
              </button>
              <button className="btn ghost" disabled={busy} onClick={testWhatsApp}>Send WhatsApp test</button>
              <button className="btn ghost" disabled={busy} onClick={turnOff}>Turn off</button>
            </>
          ) : (
            <button className="btn primary" disabled={busy || !draft.serverUrl} onClick={turnOn}>
              Turn on reminders
            </button>
          )}
        </div>
      )}

      {support === 'supported' && settings.pushEnabled && health !== 'ok' && (
        <p className="notice notice-error" role="alert">
          {health === 'registration' ? syncStatus.registration?.message : syncStatus.lastError}
        </p>
      )}

      {msg && <p className={msg.kind === 'ok' ? 'success' : 'error'} role="status">{msg.text}</p>}

      <h2>Your data</h2>
      <p className="muted small">
        {settings.autoBackup
          ? 'Medications and history are stored in this browser, with a daily copy on your server’s backup drive.'
          : 'Medications and history are stored only in this browser. Export a backup now and then, or turn on daily backups.'}
      </p>

      <h3>Daily backup</h3>
      <p className="muted small">
        Once a day, sends a full copy to your server, including medication names and history. The server saves it on its
        backup drive and keeps 7 days, 4 weeks and 12 months. It runs when you open MedTrack or a reminder arrives.
      </p>
      {settings.autoBackup && (
        <p className={backupStatus.lastError ? 'notice' : 'small'}>
          Last backup: {backupStatus.lastOkAt ? new Date(backupStatus.lastOkAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'none yet'}.
          {backupStatus.lastError && ` The latest try failed. ${backupStatus.lastError}`}
        </p>
      )}
      <div className="form-actions wrap">
        {settings.autoBackup ? (
          <>
            <button className="btn ghost" disabled={busy} onClick={() => run(() => backupNow(settings), 'Backup saved.')}>
              Back up now
            </button>
            <button className="btn ghost" disabled={busy} onClick={backupOff}>Turn off</button>
          </>
        ) : (
          <button className="btn primary" disabled={busy || !draft.serverUrl} onClick={backupOn}>
            Turn on daily backup
          </button>
        )}
      </div>

      <h3>Manual copy</h3>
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
