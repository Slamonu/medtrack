/** A medication the user has added. Nothing here is ever hardcoded: all data is user-entered. */
export interface Medication {
  id: string;
  name: string;
  /** Free text, e.g. "1 tablet" or "5 ml". */
  dosage: string;
  notes?: string;
  /** Local times of day in "HH:MM" (24h) format. */
  times: string[];
  /** Days of week the medication is taken (0 = Sunday … 6 = Saturday). Empty = every day. */
  days: number[];
  /**
   * Take it every N days (2 = every other day), counted from startDate, which is a dose day.
   * Replaces `days`. Missing = by weekday.
   */
  intervalDays?: number;
  /** First day (YYYY-MM-DD, local) the schedule applies. */
  startDate: string;
  /** Optional last day (YYYY-MM-DD, local), inclusive. */
  endDate?: string;
  /** Per-medication grace period override, in minutes. */
  graceMinutes?: number;
  active: boolean;
  createdAt: string;
}

export type DoseStatus = 'taken' | 'skipped';

export interface DoseLog {
  /** See doseKey(). */
  key: string;
  medId: string;
  /** Local date YYYY-MM-DD of the scheduled dose. */
  date: string;
  /** Scheduled local time HH:MM. */
  time: string;
  status: DoseStatus;
  /** ISO timestamp of when the user logged it. */
  loggedAt: string;
}

export interface ReminderSettings {
  /** Minutes after the scheduled time before the first escalation is sent. */
  graceMinutes: number;
  /** Minutes between repeated escalations. */
  repeatMinutes: number;
  /** Maximum number of escalation notifications per dose (0 = none). */
  maxEscalations: number;
  /** Also send a gentle reminder exactly at the scheduled time. */
  remindAtDueTime: boolean;
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  graceMinutes: 60,
  repeatMinutes: 30,
  maxEscalations: 3,
  remindAtDueTime: true,
};

/** The minimal schedule the reminder server needs. Names are only included if the user opts in. */
export interface ServerScheduleItem {
  id: string;
  label?: string;
  times: string[];
  days: number[];
  intervalDays?: number;
  startDate: string;
  endDate?: string;
  graceMinutes?: number;
}

export interface SyncPayload {
  deviceId: string;
  subscription: PushSubscriptionJSONLike;
  timezone: string;
  settings: ReminderSettings;
  schedule: ServerScheduleItem[];
  /** Dose keys already logged (taken or skipped) in the recent past. */
  loggedKeys: string[];
  /**
   * This device's own WhatsApp number for alerts (+ and digits), or '' to use the server owner's.
   * Older apps don't send it; the server then keeps the number it has.
   */
  whatsAppTo?: string;
}

export interface PushSubscriptionJSONLike {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
}

export interface PushMessage {
  /** 'connection': the server hasn't heard from the phone for a long time (not about one dose). */
  kind: 'due' | 'escalation' | 'connection';
  doseKey: string;
  medId: string;
  title: string;
  body: string;
  /** 1-based escalation number (0 for the due-time reminder). */
  level: number;
}
