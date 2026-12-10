import type { ReminderSettings, ServerScheduleItem } from './types';
import type { DoseInstance } from './schedule';

export interface NotifyState {
  /** Number of escalations already sent (not counting the due-time reminder). */
  escalations: number;
  dueReminderSent: boolean;
  lastSentAt?: number;
}

export type Action =
  | { type: 'due' }
  | { type: 'escalation'; level: number }
  | null;

const MIN = 60_000;

/**
 * Decide what (if anything) to send for one dose right now.
 * Pure function so it can be unit tested and reused on client and server.
 */
export function nextAction(
  dose: DoseInstance,
  item: Pick<ServerScheduleItem, 'graceMinutes'>,
  settings: ReminderSettings,
  state: NotifyState | undefined,
  now: number,
  logged: boolean,
): Action {
  if (logged) return null;
  const s = state ?? { escalations: 0, dueReminderSent: false };
  const grace = (item.graceMinutes ?? settings.graceMinutes) * MIN;
  const escalateAt = dose.dueAt + grace;

  if (now < dose.dueAt) return null;

  if (now < escalateAt) {
    // Only send the due-time reminder close to the due time (not hours late after a server restart).
    if (settings.remindAtDueTime && !s.dueReminderSent && now - dose.dueAt < 15 * MIN) {
      return { type: 'due' };
    }
    return null;
  }

  if (s.escalations >= settings.maxEscalations) return null;
  if (s.escalations === 0) return { type: 'escalation', level: 1 };

  const repeat = Math.max(1, settings.repeatMinutes) * MIN;
  const nextAt = escalateAt + s.escalations * repeat;
  if (now >= nextAt) return { type: 'escalation', level: s.escalations + 1 };
  return null;
}

/** How far back the server looks for unlogged doses. */
export function lookbackMs(settings: ReminderSettings, maxGraceMinutes: number): number {
  return (
    (Math.max(settings.graceMinutes, maxGraceMinutes) +
      settings.repeatMinutes * Math.max(0, settings.maxEscalations)) *
      MIN +
    5 * MIN
  );
}
