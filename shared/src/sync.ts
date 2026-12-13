/**
 * Dose logs the app has saved on the device but the reminder server has not confirmed yet.
 * doseKey -> true (logged as taken/skipped) or false (log was undone).
 *
 * Until the server confirms a log it keeps sending reminders and escalations for that dose,
 * so the app keeps these and retries until they get through.
 */
export type PendingLogs = Record<string, boolean>;

/** Remember a log (or an undo) that still has to reach the server. The latest action wins. */
export function queueLog(pending: PendingLogs, key: string, logged: boolean): PendingLogs {
  return { ...pending, [key]: logged };
}

/**
 * Forget the entries the server has confirmed. An entry that changed after it was sent
 * (e.g. the dose was undone while the request was in flight) stays pending.
 */
export function ackLogs(pending: PendingLogs, confirmed: PendingLogs): PendingLogs {
  const out: PendingLogs = {};
  for (const [key, logged] of Object.entries(pending)) {
    if (confirmed[key] !== logged) out[key] = logged;
  }
  return out;
}
