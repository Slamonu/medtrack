import type { PushMessage } from '@medtrack/shared';

/**
 * Optional WhatsApp backup channel for escalations.
 *
 * - `callmebot`: free CallMeBot service (personal use, messages only to your own number).
 * - `meta`: official WhatsApp Cloud API. Needs a Meta business app and an approved
 *   utility template with one body variable ({{1}}) for the message text.
 */
export type WhatsAppConfig =
  | { provider: 'none' }
  | { provider: 'callmebot'; phone: string; apiKey: string; fromLevel: number }
  | {
      provider: 'meta';
      token: string;
      phoneNumberId: string;
      to: string;
      template: string;
      language: string;
      fromLevel: number;
      apiVersion: string;
    };

export function whatsAppConfigFromEnv(env: NodeJS.ProcessEnv): WhatsAppConfig {
  const provider = (env.WHATSAPP_PROVIDER ?? 'none').toLowerCase();
  const fromLevel = Math.max(1, Number(env.WHATSAPP_FROM_LEVEL ?? 1) || 1);
  const need = (k: string) => {
    const v = env[k]?.trim();
    if (!v) throw new Error(`WHATSAPP_PROVIDER=${provider} needs ${k} in server/.env`);
    return v;
  };
  if (provider === 'callmebot') {
    return { provider, phone: need('CALLMEBOT_PHONE'), apiKey: need('CALLMEBOT_APIKEY'), fromLevel };
  }
  if (provider === 'meta') {
    return {
      provider,
      token: need('META_WA_TOKEN'),
      phoneNumberId: need('META_WA_PHONE_NUMBER_ID'),
      to: need('META_WA_TO'),
      template: need('META_WA_TEMPLATE'),
      language: env.META_WA_LANGUAGE?.trim() || 'en',
      apiVersion: env.META_WA_API_VERSION?.trim() || 'v23.0',
      fromLevel,
    };
  }
  if (provider !== 'none' && provider !== '') throw new Error(`Unknown WHATSAPP_PROVIDER "${provider}"`);
  return { provider: 'none' };
}

/** Should this message also go to WhatsApp? */
export function wantsWhatsApp(cfg: WhatsAppConfig, msg: PushMessage, pushFailed: boolean): boolean {
  if (cfg.provider === 'none' || msg.kind !== 'escalation') return false;
  // If push delivery failed, fall back to WhatsApp straight away.
  return pushFailed || msg.level >= cfg.fromLevel;
}

export function whatsAppText(msg: PushMessage): string {
  return `MedTrack: ${msg.title}. ${msg.body}`;
}

type Fetch = typeof fetch;

export async function sendWhatsApp(cfg: WhatsAppConfig, text: string, fetchImpl: Fetch = fetch): Promise<void> {
  if (cfg.provider === 'none') return;
  const signal = AbortSignal.timeout(15_000);
  if (cfg.provider === 'callmebot') {
    const url = new URL('https://api.callmebot.com/whatsapp.php');
    url.searchParams.set('phone', cfg.phone);
    url.searchParams.set('text', text);
    url.searchParams.set('apikey', cfg.apiKey);
    const res = await fetchImpl(url, { signal });
    const body = await res.text();
    // CallMeBot answers 200 with an HTML page; failures mention an error in the text.
    if (!res.ok || /error|invalid|not activated/i.test(body)) {
      throw new Error(`CallMeBot failed (${res.status}): ${body.replace(/<[^>]+>/g, ' ').trim().slice(0, 200)}`);
    }
    return;
  }
  const res = await fetchImpl(
    `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`,
    {
      method: 'POST',
      signal,
      headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: cfg.to,
        type: 'template',
        template: {
          name: cfg.template,
          language: { code: cfg.language },
          components: [{ type: 'body', parameters: [{ type: 'text', text }] }],
        },
      }),
    },
  );
  if (!res.ok) throw new Error(`WhatsApp Cloud API failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
}
