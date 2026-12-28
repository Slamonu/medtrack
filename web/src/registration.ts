/**
 * Keeping this device's push registration alive, and describing what's wrong when it isn't.
 * No browser APIs in here, so the rules can be unit tested.
 */

export type RegistrationProblem = 'blocked' | 'expired' | 'refused' | 'not-started';

export class RegistrationError extends Error {
  constructor(
    readonly problem: RegistrationProblem,
    message: string,
    /** Worth trying again by itself (e.g. the server was out of reach), without creating new registrations. */
    readonly retryable = false,
  ) {
    super(message);
  }
}

/** The reminder server answered with an error, or didn't answer (no status). */
export class ServerError extends Error {
  constructor(message: string, readonly status?: number, readonly code?: string) {
    super(message);
  }
}

export function serverError(status: number, body: { error?: unknown; code?: unknown } | null): ServerError {
  const code = typeof body?.code === 'string' ? body.code : undefined;
  if (typeof body?.error === 'string') return new ServerError(`Server: ${body.error}`, status, code);
  // A gateway error without our JSON comes from what's in front of the server (Tailscale, a proxy).
  if (status === 502 || status === 503 || status === 504) {
    return new ServerError(
      `The reminder server isn’t responding behind its address (${status}). Check that it’s running.`,
      status,
    );
  }
  return new ServerError(`Server responded ${status}`, status, code);
}

export type Step = 'ok' | 'renew' | 'blocked' | 'expired';

/** What to do about the registration. At most one renewal per sync, and never without permission. */
export function registrationStep(s: {
  permission: NotificationPermission;
  subscribed: boolean;
  gone: boolean;
  renewed: boolean;
}): Step {
  if (s.permission !== 'granted') return 'blocked';
  if (s.subscribed && !s.gone) return 'ok';
  return s.renewed ? 'expired' : 'renew';
}

export interface SyncDeps<Sub> {
  permission: () => NotificationPermission;
  getSubscription: () => Promise<Sub | null>;
  /** Send the full state to the server. Resolves to whether the server says this registration is dead. */
  send: (sub: Sub) => Promise<{ gone: boolean }>;
  /** Replace the registration, dropping the old one first if there is one. */
  renew: (old: Sub | null) => Promise<Sub>;
}

/** Sync, renewing the registration once if it's missing or dead. Resolves to whether it was renewed. */
export async function syncRegistration<Sub>(deps: SyncDeps<Sub>): Promise<boolean> {
  let sub = await deps.getSubscription();
  let renewed = false;
  try {
    for (;;) {
      const gone = sub ? (await deps.send(sub)).gone : false;
      const step = registrationStep({ permission: deps.permission(), subscribed: Boolean(sub), gone, renewed });
      if (step === 'ok') return renewed;
      if (step === 'blocked') {
        throw new RegistrationError(
          'blocked',
          'Notifications aren’t allowed for MedTrack. Allow them in your phone’s or browser’s settings, then turn reminders off and on again in Settings.',
        );
      }
      if (step === 'expired') {
        throw new RegistrationError(
          'expired',
          'This device’s notification registration has expired and a new one didn’t work. Turn reminders off and on again in Settings.',
        );
      }
      renewed = true;
      sub = await deps.renew(sub);
    }
  } catch (e) {
    // Once a renewal was needed, a failure means reminders don't work, whatever the cause.
    if (!renewed || e instanceof RegistrationError) throw e;
    throw new RegistrationError(
      'expired',
      `This device’s notification registration has expired and couldn’t be renewed. ${e instanceof Error ? e.message : String(e)}`,
      e instanceof ServerError,
    );
  }
}

/** Send a test, repairing the registration once if that's what's wrong. Rejects with the real outcome. */
export async function testWithRepair(test: () => Promise<void>, sync: () => Promise<void>): Promise<void> {
  const repaired = new Set<string>();
  for (;;) {
    try {
      return await test();
    } catch (e) {
      const code = e instanceof ServerError ? e.code : undefined;
      if ((code !== 'push-gone' && code !== 'unknown-device') || repaired.has(code)) throw e;
      repaired.add(code);
      await sync();
    }
  }
}

/** Last contact with the reminder server, and what's wrong with this device's push registration, if anything. */
export interface SyncStatus {
  lastOkAt?: string;
  lastErrorAt?: string;
  lastError?: string;
  /** Missing in data stored by older versions. */
  registration?: { problem: RegistrationProblem; message: string };
}

export type SyncEvent =
  /** The server answered. Says nothing about whether notifications get through. */
  | { type: 'contact' }
  | { type: 'contact-failed'; message: string }
  /** A full sync found the registration in order. */
  | { type: 'registered'; renewed: boolean }
  /** The push service accepted a test, or reminders were just turned on. */
  | { type: 'push-ok' }
  | { type: 'registration-failed'; problem: RegistrationProblem; message: string };

export function nextSyncStatus(prev: SyncStatus, event: SyncEvent, now: string): SyncStatus {
  switch (event.type) {
    case 'contact':
      return prev.registration ? { lastOkAt: now, registration: prev.registration } : { lastOkAt: now };
    case 'contact-failed':
      return { ...prev, lastErrorAt: now, lastError: event.message };
    case 'registered':
      // A sync can't tell whether the push service still refuses this registration; only a test can.
      if (prev.registration?.problem === 'refused' && !event.renewed) return prev;
      return { ...prev, registration: undefined };
    case 'push-ok':
      return { ...prev, registration: undefined };
    case 'registration-failed':
      return { ...prev, registration: { problem: event.problem, message: event.message } };
  }
}

export type ReminderHealth = 'ok' | 'registration' | 'server';

/** 'registration': notifications can't arrive. 'server': they may, but the server may be out of date. */
export function reminderHealth(s: SyncStatus): ReminderHealth {
  if (s.registration) return 'registration';
  return s.lastErrorAt && (!s.lastOkAt || s.lastErrorAt > s.lastOkAt) ? 'server' : 'ok';
}
