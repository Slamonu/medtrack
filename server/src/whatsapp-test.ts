import { sendWhatsApp, whatsAppConfigFromEnv } from './whatsapp';

const cfg = whatsAppConfigFromEnv(process.env);
if (cfg.provider === 'none') {
  console.log('WHATSAPP_PROVIDER is not set in server/.env, so there is nothing to test.');
  process.exit(1);
}
await sendWhatsApp(cfg, 'MedTrack: test message. WhatsApp backup alerts are working.');
console.log(`Sent a test message via ${cfg.provider}. Check WhatsApp.`);
