# WhatsApp backup alerts

When a dose still isn't logged, MedTrack can send a WhatsApp message as well as the push notification. It's a second channel: if the phone's browser notifications are delayed, silenced, or the push subscription has expired, WhatsApp still gets through.

**When it sends**

- From the escalation number set by `WHATSAPP_FROM_LEVEL` (default `1`, the first escalation after the grace period).
- Straight away for any escalation whose push notification failed.
- For the reminder at the scheduled time, only if its push notification failed.
- Once per dose for each of these (the reminder and each escalation), even if several of your devices have the same medication. Two phones with different WhatsApp numbers each get theirs.
- When the server hasn't heard from the phone for a long time (`PHONE_SILENT_HOURS`).

The message contains the same text as the notification. It uses the medication's name only if you turned on "Show medication names in notifications" in the app. Otherwise it says "your medication".

## Who gets the alerts

By default all alerts go to the number in `server/.env`, the server owner's. If another person uses MedTrack on their own phone with your server, they can get their own alerts instead:

1. With Meta's **test number**, first add their number on **WhatsApp > API Setup**, in the **To** list of allowed recipients. Meta sends them a code to confirm it. A test number can have up to 5 recipients. With your own business number there's no such list.
2. On their phone, turn on reminders, then enter their number in **Settings > WhatsApp number for this phone's alerts**, with the country code (`+351 …`), and press **Save settings**.
3. Press **Send WhatsApp test** and check that it arrives on their phone.

All of that phone's alerts then go to that number only. If sending fails, the server logs the error and does **not** try the owner's number, because that would show one person's health information to another.

The number is stored on the phone and on the server. It isn't in exports or backups, so after moving to a new phone **enter it again**: until then, the new phone's alerts go to the server owner.

This needs the Meta provider (option 2). A CallMeBot key only works for the number that requested it, so with CallMeBot a phone with a different number gets no WhatsApp alerts. They're skipped, not sent to the owner, and the server log says so. Its push notifications still work.

## Providers

Pick **one** provider.

---

## Option 1: CallMeBot (free, 2-minute setup)

A free service that sends WhatsApp messages **to your own number**. Good for personal use.

1. Save **+34 644 91 96 80** in your phone's contacts (name it CallMeBot).
2. Send it this WhatsApp message: `I allow callmebot to send me messages`
3. It replies with your API key. (If nothing arrives within a couple of minutes, try again after 24 hours.)
4. In `server/.env`:
   ```
   WHATSAPP_PROVIDER=callmebot
   CALLMEBOT_PHONE=+351XXXXXXXXX
   CALLMEBOT_APIKEY=<the key>
   ```
5. `cd server && npm run whatsapp:test`, then `sudo systemctl restart medtrack`.

Caveats: CallMeBot is a small third-party service with no uptime guarantee, and it sees the message text. It can only message the number that registered, so it can't alert a caregiver or another person's phone. Keep push notifications on as the main channel.

## Option 2: WhatsApp Cloud API (official Meta API)

The official route. It's more reliable, but setup takes longer and messages cost money.

- **Cost**: Meta charges per delivered *utility template* message. Since 1 October 2026 this applies even inside the 24-hour reply window. Rates depend on the recipient's country; see [Meta's pricing page](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing). For a few alerts a month the cost is small, but you need a payment method on your Meta business account.
- **Setup outline**:
  1. Create a Meta developer app with the WhatsApp product ([get started guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started)). You get a phone number ID and can use Meta's test number.
  2. Add your own WhatsApp number as a recipient.
  3. Create a **utility** message template, e.g. name `dose_alert`, body `*Medication reminder:* {{1}}`, language English (`en`), and wait for approval. MedTrack fills `{{1}}` with the alert text (one variable only).
  4. Create a permanent access token (a system user token). The temporary token expires after 24 hours.
  5. In `server/.env`:
     ```
     WHATSAPP_PROVIDER=meta
     META_WA_TOKEN=<token>
     META_WA_PHONE_NUMBER_ID=<phone number id>
     META_WA_TO=351XXXXXXXXX
     META_WA_TEMPLATE=dose_alert
     META_WA_LANGUAGE=en
     ```
  6. Using Meta's test number? On **WhatsApp > API Setup**, press **Send message** once (it sends the `hello_world` template to your phone). Until then the test number can answer `133010 Account not registered`.

     Using your own business number? Register it with the Cloud API once, or sends fail with error `133010 Account not registered`. Pick a 6-digit PIN (it becomes the number's two-step verification PIN; if the number already has one, use that):
     ```
     cd server && set -a && . ./.env && set +a
     curl -s -X POST "https://graph.facebook.com/v23.0/$META_WA_PHONE_NUMBER_ID/register" \
       -H "Authorization: Bearer $META_WA_TOKEN" -H "Content-Type: application/json" \
       -d '{"messaging_product":"whatsapp","pin":"<6 digits>"}'
     ```
     It answers `{"success":true}`.
  7. `cd server && npm run whatsapp:test`, then `sudo systemctl restart medtrack`.

This route can also message a caregiver's number (add theirs as `META_WA_TO`), and send each phone's alerts to its own number (see [Who gets the alerts](#who-gets-the-alerts)).

## Why not Twilio?

Twilio's WhatsApp is the same Meta API with Twilio's per-message fee on top, and it needs the same template approval. It's only worth it if you already use Twilio.
