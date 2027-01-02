import type { PushMessage } from '@medtrack/shared';
import { alertKey, claimAlert } from './devices';
import type { DeviceRecord, Store } from './store';
import { ownRecipient, sendWhatsApp, whatsAppText, WhatsAppError, type WhatsAppConfig } from './whatsapp';

type AlertStore = Pick<Store, 'get' | 'save' | 'whatsAppSent'>;
type AlertDevice = Pick<DeviceRecord, 'deviceId' | 'whatsAppTo'>;

/**
 * Sends WhatsApp alerts to the right person: a phone's own number if it has one, else the
 * number in server/.env. An alert for a phone with its own number never goes to the other one,
 * not even when sending fails, because it would show someone's health information to someone else.
 */
export class WhatsAppAlerts {
  constructor(
    private cfg: WhatsAppConfig,
    private store: AlertStore,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  /** Send a dose alert, once per recipient even if several devices have the dose. */
  async dose(device: AlertDevice, message: PushMessage, now: number): Promise<void> {
    if (this.cfg.provider === 'none') return;
    const to = this.recipient(device);
    if (this.skips(device, to)) return;
    const sent = this.store.whatsAppSent();
    const key = alertKey(message, to);
    if (!claimAlert(sent, key, now)) return;
    // Before sending, so a restart in between can't send it twice.
    await this.store.save();
    try {
      await sendWhatsApp(this.cfg, whatsAppText(message), this.fetchImpl, to);
    } catch (e) {
      // Let another device with this dose try.
      delete sent[key];
      logFailure(e);
    }
  }

  /** Send the "can't reach your phone" alert. The caller makes sure it's at most once a day. */
  async silentPhone(device: AlertDevice, message: PushMessage): Promise<void> {
    if (this.cfg.provider === 'none') return;
    const to = this.recipient(device);
    if (this.skips(device, to)) return;
    await sendWhatsApp(this.cfg, whatsAppText(message), this.fetchImpl, to).catch(logFailure);
  }

  /** Send one test alert. The answer is for the app: never the number or the provider's full response. */
  async test(device: AlertDevice): Promise<{ status: number; body: Record<string, unknown> }> {
    const fail = (status: number, code: string, error: string) => ({ status, body: { ok: false, code, error } });
    if (this.cfg.provider === 'none') {
      return fail(501, 'whatsapp-off', 'WhatsApp alerts aren’t set up on the server');
    }
    const to = this.recipient(device);
    if (this.cfg.provider === 'callmebot' && to) {
      return fail(
        409,
        'whatsapp-one-number',
        'it uses CallMeBot, which can only message the server owner’s number, so this phone’s WhatsApp alerts are not sent',
      );
    }
    try {
      await sendWhatsApp(
        this.cfg,
        'MedTrack: test message. WhatsApp alerts for this phone are working.',
        this.fetchImpl,
        to,
      );
      return { status: 200, body: { ok: true, ownNumber: Boolean(device.whatsAppTo) } };
    } catch (e) {
      logFailure(e);
      return fail(502, 'whatsapp-failed', e instanceof WhatsAppError ? e.userMessage : 'the server couldn’t reach WhatsApp');
    }
  }

  private recipient(device: AlertDevice): string | undefined {
    // A sync may have replaced the record, and its number, while a push was in flight.
    return ownRecipient(this.cfg, (this.store.get(device.deviceId) ?? device).whatsAppTo);
  }

  private skips(device: AlertDevice, to: string | undefined): boolean {
    if (this.cfg.provider !== 'callmebot' || !to) return false;
    console.warn(
      `WhatsApp alert for ${device.deviceId.slice(0, 6)}… skipped: it has its own number, and CallMeBot can only message CALLMEBOT_PHONE.`,
    );
    return true;
  }
}

function logFailure(e: unknown): void {
  console.error('WhatsApp alert failed', e instanceof Error ? e.message : e);
}
