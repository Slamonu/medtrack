import { describe, expect, it, vi } from 'vitest';
import type { PushMessage } from '@medtrack/shared';
import { claimDue, metaTemplateParam, sendWhatsApp, wantsWhatsApp, whatsAppConfigFromEnv, whatsAppText } from '../src/whatsapp';

const esc = (level: number): PushMessage => ({
  kind: 'escalation', doseKey: 'm|2026-01-01|08:00', medId: 'm', level,
  title: 'Not logged yet: your medication', body: 'Scheduled for 08:00 (1 h ago). Tap to log it.',
});

describe('whatsapp config', () => {
  it('defaults to off', () => {
    expect(whatsAppConfigFromEnv({})).toEqual({ provider: 'none' });
  });
  it('requires credentials for a provider', () => {
    expect(() => whatsAppConfigFromEnv({ WHATSAPP_PROVIDER: 'callmebot' })).toThrow(/CALLMEBOT_PHONE/);
  });
  it('rejects unknown providers', () => {
    expect(() => whatsAppConfigFromEnv({ WHATSAPP_PROVIDER: 'pigeon' })).toThrow(/Unknown/);
  });
});

describe('when to send', () => {
  const cfg = whatsAppConfigFromEnv({ WHATSAPP_PROVIDER: 'callmebot', CALLMEBOT_PHONE: '+351000000000', CALLMEBOT_APIKEY: 'k', WHATSAPP_FROM_LEVEL: '2' });
  it('waits for the configured escalation level', () => {
    expect(wantsWhatsApp(cfg, esc(1), false)).toBe(false);
    expect(wantsWhatsApp(cfg, esc(2), false)).toBe(true);
  });
  it('falls back immediately if push failed', () => {
    expect(wantsWhatsApp(cfg, esc(1), true)).toBe(true);
  });
  it('sends the due-time reminder only if its push failed', () => {
    const due: PushMessage = { ...esc(0), kind: 'due' };
    expect(wantsWhatsApp(cfg, due, true)).toBe(true);
    expect(wantsWhatsApp(cfg, due, false)).toBe(false);
    expect(wantsWhatsApp({ provider: 'none' }, due, true)).toBe(false);
  });
  it('leaves connection alerts to their own path', () => {
    expect(wantsWhatsApp(cfg, { ...esc(0), kind: 'connection' }, true)).toBe(false);
  });
  it('sends the due-time reminder once per dose', () => {
    const sent = new Map<string, number>();
    expect(claimDue(sent, 'm|2026-01-01|08:00', 0)).toBe(true);
    expect(claimDue(sent, 'm|2026-01-01|08:00', 60_000)).toBe(false);
    expect(claimDue(sent, 'm|2026-01-01|20:00', 60_000)).toBe(true);
    claimDue(sent, 'm|2026-01-03|08:00', 48 * 60 * 60_000);
    expect(sent.size).toBe(1);
  });
});

describe('sending', () => {
  it('calls CallMeBot with an encoded message', async () => {
    const cfg = whatsAppConfigFromEnv({ WHATSAPP_PROVIDER: 'callmebot', CALLMEBOT_PHONE: '+351000000000', CALLMEBOT_APIKEY: 'k1' });
    const f = vi.fn(async () => new Response('<p>Message queued. You will receive it in a few seconds.</p>'));
    await sendWhatsApp(cfg, whatsAppText(esc(1)), f as unknown as typeof fetch);
    const url = new URL(String((f.mock.calls[0] as unknown[])[0]));
    expect(url.searchParams.get('phone')).toBe('+351000000000');
    expect(url.searchParams.get('text')).toContain('Not logged yet');
  });
  it('reports CallMeBot errors', async () => {
    const cfg = whatsAppConfigFromEnv({ WHATSAPP_PROVIDER: 'callmebot', CALLMEBOT_PHONE: '+351', CALLMEBOT_APIKEY: 'bad' });
    const f = vi.fn(async () => new Response('APIKey is invalid'));
    await expect(sendWhatsApp(cfg, 'x', f as unknown as typeof fetch)).rejects.toThrow(/CallMeBot failed/);
  });
  it('sends a template message through the Cloud API', async () => {
    const cfg = whatsAppConfigFromEnv({
      WHATSAPP_PROVIDER: 'meta', META_WA_TOKEN: 't', META_WA_PHONE_NUMBER_ID: '123', META_WA_TO: '351000000000', META_WA_TEMPLATE: 'dose_alert',
    });
    const f = vi.fn(async () => new Response('{}', { status: 200 }));
    await sendWhatsApp(cfg, 'hello', f as unknown as typeof fetch);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/123/messages');
    expect(JSON.parse(String(init.body)).template.components[0].parameters[0].text).toBe('hello');
  });
  it('fills the template with clean text, without the MedTrack prefix', () => {
    expect(metaTemplateParam(whatsAppText(esc(1)))).toBe('Not logged yet: your medication. Scheduled for 08:00 (1 h ago). Tap to log it.');
    expect(metaTemplateParam('a\n\tb     c')).toBe('a b c');
  });
  it('explains common Cloud API errors', async () => {
    const cfg = whatsAppConfigFromEnv({
      WHATSAPP_PROVIDER: 'meta', META_WA_TOKEN: 't', META_WA_PHONE_NUMBER_ID: '123', META_WA_TO: '351000000000', META_WA_TEMPLATE: 'dose_alert',
    });
    const f = vi.fn(async () => new Response(JSON.stringify({ error: { code: 132001, message: 'Template name does not exist' } }), { status: 404 }));
    await expect(sendWhatsApp(cfg, 'x', f as unknown as typeof fetch)).rejects.toThrow(/code 132001.*META_WA_TEMPLATE/);
  });
});
