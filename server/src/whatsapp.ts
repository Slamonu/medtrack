import type { PushMessage } from '@medtrack/shared';

/**
 * Optional WhatsApp backup channel for escalations, and for due-time reminders whose push failed.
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
  if (cfg.provider === 'none') return false;
  // The due-time reminder only needs WhatsApp when the notification didn't go out.
  if (msg.kind === 'due') return pushFailed;
  if (msg.kind !== 'escalation') return false;
  // If push delivery failed, fall back to WhatsApp straight away.
  return pushFailed || msg.level >= cfg.fromLevel;
}

/**
 * True the first time it's called for a dose. The device's own state already prevents repeats; this
 * covers what that can't see, such as two devices with the same dose or a device registering again.
 */
export function claimDue(sent: Map<string, number>, doseKey: string, now: number): boolean {
  for (const [key, at] of sent) if (now - at > 24 * 60 * 60_000) sent.delete(key);
  if (sent.has(doseKey)) return false;
  sent.set(doseKey, now);
  return true;
}

export function whatsAppText(msg: PushMessage): string {
  return `MedTrack: ${msg.title}. ${msg.body}`;
}

/**
 * The text that fills {{1}} in the Meta template. The template already starts with its own
 * heading (e.g. "Medication reminder:"), so the "MedTrack:" prefix is dropped, and Meta
 * rejects parameters with newlines, tabs or more than four spaces in a row.
 */
export function metaTemplateParam(text: string): string {
  return text
    .replace(/^MedTrack:\s*/, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, 1000);
}

/** Plain-language hints for the Cloud API errors people hit while setting up. */
const META_HINTS: Record<number, string> = {
  190: 'the access token is invalid or expired; use a permanent system user token',
  100: 'a request parameter is wrong; often META_WA_PHONE_NUMBER_ID (use the phone number ID, not the phone number)',
  131030: 'your number is not in the test number\'s allowed recipient list; add it in the Meta app (WhatsApp > API Setup)',
  133010: 'the business phone number is not registered with the Cloud API yet; see docs/whatsapp.md (register the number)',
  132000: 'the template has a different number of {{n}} variables than MedTrack sends (it sends one)',
  132001: 'no template with this name and language; check META_WA_TEMPLATE and META_WA_LANGUAGE',
  132018: 'the message text has characters Meta does not allow in a parameter',
  131042: 'a payment problem on the Meta business account',
};

function metaError(status: number, body: string): Error {
  let code: number | undefined;
  try {
    code = (JSON.parse(body) as { error?: { code?: number } }).error?.code;
  } catch {
    // not JSON
  }
  const hint = code !== undefined && META_HINTS[code] ? ` Hint: ${META_HINTS[code]}.` : '';
  return new Error(`WhatsApp Cloud API failed (${status}${code ? `, code ${code}` : ''}): ${body.slice(0, 300)}${hint}`);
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
          components: [{ type: 'body', parameters: [{ type: 'text', text: metaTemplateParam(text) }] }],
        },
      }),
    },
  );
  if (!res.ok) throw metaError(res.status, await res.text());
}
