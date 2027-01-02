import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type {
  NotifyState,
  PushSubscriptionJSONLike,
  ReminderSettings,
  ServerScheduleItem,
} from '@medtrack/shared';

export interface DeviceRecord {
  deviceId: string;
  subscription: PushSubscriptionJSONLike;
  timezone: string;
  settings: ReminderSettings;
  schedule: ServerScheduleItem[];
  /** doseKey -> ISO time logged. Pruned after a few days. */
  logged: Record<string, string>;
  /** doseKey -> notification state. Pruned after a few days. */
  notified: Record<string, NotifyState>;
  updatedAt: string;
  /** This device's own WhatsApp number for alerts. Missing: alerts go to the number in server/.env. */
  whatsAppTo?: string;
  /** Push subscription was rejected as expired; only WhatsApp alerts are sent until the app syncs a new one. */
  pushGone?: boolean;
  /** Last time the phone reached the server (sync, log or ping). Missing on older records: use updatedAt. */
  lastSeenAt?: string;
  /** When the last "can't reach your phone" alert went out. */
  silentAlertAt?: string;
}

interface StoreShape {
  version: 1;
  devices: Record<string, DeviceRecord>;
  /** WhatsApp alerts already sent (see alertKey) and when, so two devices don't both send one. Missing in older files. */
  whatsAppSent?: Record<string, number>;
}

/**
 * Tiny JSON-file store. Good enough for a personal, self-hosted server.
 * Writes are serialised and atomic (write temp file, then rename).
 */
export class Store {
  private data: StoreShape = { version: 1, devices: {} };
  private writing: Promise<void> = Promise.resolve();

  constructor(private file: string) {}

  async load(): Promise<void> {
    try {
      this.data = JSON.parse(await readFile(this.file, 'utf8')) as StoreShape;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }

  get(deviceId: string): DeviceRecord | undefined {
    return this.data.devices[deviceId];
  }

  all(): DeviceRecord[] {
    return Object.values(this.data.devices);
  }

  whatsAppSent(): Record<string, number> {
    return (this.data.whatsAppSent ??= {});
  }

  put(record: DeviceRecord): Promise<void> {
    this.data.devices[record.deviceId] = record;
    return this.save();
  }

  remove(deviceId: string): Promise<void> {
    delete this.data.devices[deviceId];
    return this.save();
  }

  save(): Promise<void> {
    const snapshot = JSON.stringify(this.data);
    this.writing = this.writing.then(async () => {
      await mkdir(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, snapshot, { mode: 0o600 });
      await rename(tmp, this.file);
    });
    return this.writing;
  }
}
