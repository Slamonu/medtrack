import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_REMINDER_SETTINGS, type PushMessage } from '@medtrack/shared';
import { WhatsAppAlerts } from '../src/alerts';
import { alertKey, whatsAppToAfterSync } from '../src/devices';
import { parseSync } from '../src/validate';
import { whatsAppConfigFromEnv } from '../src/whatsapp';

// Made-up numbers: +999 isn't an assigned country code.
const OWNER = '999000000001';
const OTHER = '999000000002';
const meta = whatsAppConfigFromEnv({
  WHATSAPP_PROVIDER: 'meta', META_WA_TOKEN: 't', META_WA_PHONE_NUMBER_ID: '123', META_WA_TO: OWNER, META_WA_TEMPLATE: 'dose_alert',
});
const callmebot = whatsAppConfigFromEnv({ WHATSAPP_PROVIDER: 'callmebot', CALLMEBOT_PHONE: `+${OWNER}`, CALLMEBOT_APIKEY: 'k' });

const escalation: PushMessage = {
  kind: 'escalation', doseKey: 'm|2026-01-01|08:00', medId: 'm', level: 1, title: 'Not logged yet: your medication', body: 'Scheduled for 08:00.',
};
const due: PushMessage = { ...escalation, kind: 'due', level: 0 };
const silent: PushMessage = { ...due, kind: 'connection', doseKey: 'connection' };

const ownerPhone = { deviceId: 'owner-phone-00001' };
const otherPhone = { deviceId: 'other-phone-00001', whatsAppTo: `+${OTHER}` };

function setup(cfg = meta, answer: () => Response | Promise<Response> = () => new Response('{}')) {
  const sent: Record<string, number> = {};
  const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) => answer());
  const store = { get: vi.fn((_id: string): any => undefined), save: vi.fn(async () => undefined), whatsAppSent: () => sent };
  const alerts = new WhatsAppAlerts(cfg, store, fetchImpl as unknown as typeof fetch);
  const recipients = () => fetchImpl.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).to);
  return { alerts, sent, store, fetchImpl, recipients };
}
const metaFailure = (code: number, message = 'nope') => () =>
  new Response(JSON.stringify({ error: { code, message } }), { status: 400 });

let logs: string[];
beforeEach(() => {
  logs = [];
  for (const m of ['error', 'warn'] as const) vi.spyOn(console, m).mockImplementation((...a) => void logs.push(a.join(' ')));
});
afterEach(() => vi.restoreAllMocks());

describe('who gets an alert', () => {
  it('uses the phone’s own number for every kind of alert', async () => {
    const { alerts, recipients } = setup();
    await alerts.dose(otherPhone, due, 0);
    await alerts.dose(otherPhone, escalation, 0);
    await alerts.silentPhone(otherPhone, silent);
    expect(recipients()).toEqual([OTHER, OTHER, OTHER]);
  });
  it('uses the number in .env for a phone without one', async () => {
    const { alerts, recipients } = setup();
    await alerts.dose(ownerPhone, due, 0);
    await alerts.dose({ ...ownerPhone, whatsAppTo: '' }, escalation, 0);
    await alerts.silentPhone(ownerPhone, silent);
    expect(recipients()).toEqual([OWNER, OWNER, OWNER]);
  });
  it('uses a number that was saved while the alert was on its way', async () => {
    const { alerts, store, recipients } = setup();
    store.get.mockReturnValue(otherPhone);
    await alerts.dose({ deviceId: otherPhone.deviceId }, escalation, 0);
    expect(recipients()).toEqual([OTHER]);
  });
  it('never falls back to the number in .env when sending fails', async () => {
    const { alerts, sent, recipients } = setup(meta, metaFailure(131030, `(#131030) ${OTHER} not in allowed list`));
    await alerts.dose(otherPhone, escalation, 0);
    await alerts.silentPhone(otherPhone, silent);
    expect(recipients()).toEqual([OTHER, OTHER]);
    // Another device with the same number may still try.
    expect(sent).toEqual({});
    expect(logs).toHaveLength(2);
    expect(logs.join()).toContain('131030');
    expect(logs.join()).not.toContain(OTHER);
  });
});

describe('one alert per recipient', () => {
  it('sends the same dose to both people, once each', async () => {
    const { alerts, recipients } = setup();
    for (const phone of [ownerPhone, otherPhone, { ...ownerPhone, deviceId: 'owner-tablet-0001' }, { ...otherPhone, deviceId: 'other-tablet-0001' }]) {
      await alerts.dose(phone, escalation, 0);
    }
    expect(recipients()).toEqual([OWNER, OTHER]);
  });
  it('counts a phone that has the .env number as the same recipient', async () => {
    const { alerts, recipients } = setup();
    await alerts.dose(ownerPhone, escalation, 0);
    await alerts.dose({ deviceId: 'owner-tablet-0001', whatsAppTo: `+${OWNER}` }, escalation, 0);
    expect(recipients()).toEqual([OWNER]);
  });
  it('keeps the key of phones without a number, and the number out of the others', () => {
    expect(alertKey(escalation)).toBe('escalation:1:m|2026-01-01|08:00');
    expect(alertKey(escalation, OTHER)).not.toBe(alertKey(escalation));
    expect(alertKey(escalation, OTHER)).not.toContain(OTHER);
  });
});

describe('CallMeBot', () => {
  it('skips a phone with another number, and says so', async () => {
    const { alerts, sent, fetchImpl } = setup(callmebot);
    await alerts.dose(otherPhone, escalation, 0);
    await alerts.silentPhone(otherPhone, silent);
    expect((await alerts.test(otherPhone)).status).toBe(409);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(sent).toEqual({});
    expect(logs[0]).toMatch(/skipped.*CallMeBot/);
    expect(logs.join()).not.toContain(OTHER);
  });
  it('still sends for phones without a number, or with the registered one', async () => {
    const { alerts, fetchImpl } = setup(callmebot);
    await alerts.dose(ownerPhone, escalation, 0);
    await alerts.dose({ ...ownerPhone, whatsAppTo: `+${OWNER}` }, due, 0);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe('the WhatsApp test', () => {
  it('sends one message to the number the server holds', async () => {
    const { alerts, recipients } = setup();
    expect(await alerts.test(otherPhone)).toEqual({ status: 200, body: { ok: true, ownNumber: true } });
    expect(await alerts.test(ownerPhone)).toEqual({ status: 200, body: { ok: true, ownNumber: false } });
    expect(recipients()).toEqual([OTHER, OWNER]);
  });
  it('explains a Meta error without its full answer or the number', async () => {
    const { alerts } = setup(meta, metaFailure(131030, `secret detail about ${OTHER}`));
    const { status, body } = await alerts.test(otherPhone);
    expect(status).toBe(502);
    expect(body.error).toMatch(/allowed recipient list.*131030/);
    expect(JSON.stringify(body)).not.toMatch(new RegExp(`secret detail|${OTHER}`));
  });
  it('says when WhatsApp is off or out of reach', async () => {
    expect((await setup({ provider: 'none' }).alerts.test(otherPhone)).body.code).toBe('whatsapp-off');
    const { alerts } = setup(meta, () => Promise.reject(new TypeError('fetch failed')));
    expect((await alerts.test(otherPhone)).body.error).toMatch(/couldn’t reach WhatsApp/);
  });
});

describe('the number in a sync', () => {
  const payload = (over: object = {}) => ({
    deviceId: 'other-phone-00001',
    subscription: { endpoint: 'https://push.example/x', keys: { p256dh: 'p', auth: 'a' } },
    timezone: 'Europe/Lisbon', settings: DEFAULT_REMINDER_SETTINGS, schedule: [], loggedKeys: [], ...over,
  });
  it('accepts older apps that don’t send it, and keeps the stored number', () => {
    const parsed = parseSync(payload());
    if (typeof parsed === 'string') throw new Error(parsed);
    expect(parsed.whatsAppTo).toBeUndefined();
    expect(whatsAppToAfterSync(undefined, parsed)).toBeUndefined();
    expect(whatsAppToAfterSync(otherPhone, parsed)).toBe(`+${OTHER}`);
  });
  it('cleans up, replaces and clears it', () => {
    expect(parseSync(payload({ whatsAppTo: '+999 (000) 000-002' }))).toMatchObject({ whatsAppTo: `+${OTHER}` });
    expect(parseSync(payload({ whatsAppTo: '' }))).toMatchObject({ whatsAppTo: '' });
    expect(whatsAppToAfterSync(otherPhone, { whatsAppTo: `+${OWNER}` })).toBe(`+${OWNER}`);
    expect(whatsAppToAfterSync(otherPhone, { whatsAppTo: '' })).toBeUndefined();
  });
  it('rejects invalid numbers', () => {
    for (const whatsAppTo of ['999000000002', '+123', 5, {}, '+999000000002; x']) {
      expect(parseSync(payload({ whatsAppTo }))).toBe('invalid WhatsApp number');
    }
  });
});
