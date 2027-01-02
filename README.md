# MedTrack

A mobile-first Progressive Web App for tracking your own medication: see what to take today, check doses off, and get **escalating reminders** when a dose hasn't been logged within a grace period.

Works on phones (installable to the Home Screen) and in desktop browsers.

> **Not a medical device.** MedTrack is a personal reminder tool. It can fail (phone off, no network, server down, notifications blocked). Don't rely on it as your only safeguard for critical medication, and always follow your clinician's instructions.

## Features

- **Schedule**: add medications with dose, one or more times per day, specific weekdays or every other day (or every *N* days, counted from the first dose day), start/end dates, and an optional per-medication grace period. Pause a medication without deleting it.
- **Today view**: each dose shows as upcoming, due, overdue, taken or skipped. One tap to take or skip, and undo.
- **History**: last 30 days with an adherence percentage.
- **Escalation reminders** via Web Push, delivered even when the app is closed:
  1. optional gentle reminder at the scheduled time,
  2. an alert once the **grace period** passes without the dose being logged,
  3. repeated every *N* minutes up to a maximum you choose.
  Escalation alerts stay on screen until handled, vibrate insistently on Android, and have a **Mark as taken** button.
- **WhatsApp backup alerts** (optional): escalations, and any reminder whose push notification failed, can also go to WhatsApp, via the free CallMeBot service or Meta's official Cloud API. With Meta, each phone can have its own number, so two people can share a server. See [docs/whatsapp.md](docs/whatsapp.md).
- **Private by default**: medications and history live only in your browser (IndexedDB). The reminder server only receives dose *times* and an opaque id per medication. Names are sent only if you tick "Show medication names in notifications" or turn on daily backups, and a WhatsApp number only if you enter one.
- Export/import a JSON backup, and delete everything from Settings.
- **Daily backups** (optional): the app sends a full copy to your server, which keeps 7 days, 4 weeks and 12 months on a separate drive. See [docs/hosting.md](docs/hosting.md#backups).
- Offline-capable, light and dark mode, no data or accounts hardcoded anywhere.

## Why there is a server

No browser lets a web app schedule a notification for later: the experimental Notification Triggers API never shipped, and service workers are stopped when the app is in the background. The only reliable way to alert a closed PWA is **Web Push from a server**. So MedTrack has two parts:

| Part | What it does | Tech |
| --- | --- | --- |
| `web/` | The app. Stores your data on the device, registers for push, syncs the schedule. | Vite, React, TypeScript, `vite-plugin-pwa` (Workbox), IndexedDB via `idb` |
| `server/` | Checks every minute for unlogged doses and sends push notifications. | Node.js, Express, `web-push`, JSON-file storage |
| `shared/` | Schedule and escalation logic used by both (unit tested). | TypeScript |

### Platform notes

- **Android (Chrome, Edge, Samsung Internet, Firefox)**: push works in the browser and as an installed app. For best reliability, install the app, allow notifications, and in Android settings set the browser's battery usage to *Unrestricted* so notifications aren't delayed.
- **iPhone/iPad (iOS 16.4+)**: push only works after **Share → Add to Home Screen** and opening the app from there. Notification action buttons aren't shown on iOS, so tap the notification to open the app and log the dose.
- **Desktop**: works in Chrome, Edge, Firefox and Safari while the browser is running.
- MedTrack is PWA-only by design. Web Push can't play a full alarm sound or bypass Do Not Disturb, so for critical doses keep a phone alarm as a backup, and on Android let the browser's notifications override Do Not Disturb if you want them to break through.

## Getting started (local development)

Requirements: Node.js 20 or newer.

```bash
git clone <your-fork-url> medtrack
cd medtrack
npm install

# 1. Configure the reminder server
cp server/.env.example server/.env
npm run vapid            # prints a key pair: paste both into server/.env

# 2. Run the app and the server together
npm run dev
```

- App: http://localhost:5173
- Server: http://localhost:8787

In the app, open **Settings → Reminder server**, enter `http://localhost:8787`, save, then press **Turn on reminders**. Use **Send test** to check it works.

To pre-fill the server URL, copy `web/.env.example` to `web/.env`.

### Useful scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the web app and the server with hot reload |
| `npm test` | Unit tests (schedule, time zones/DST, escalation rules) |
| `npm run typecheck` | Type checks all packages |
| `npm run build` | Production build of the web app into `web/dist` |
| `npm run start:server` | Starts the reminder server |
| `npm run vapid` | Generates VAPID keys for Web Push |
| `npm run whatsapp:test --workspace server` | Sends a test WhatsApp message with the configured provider |

## Deploying

Push notifications need HTTPS on both the app and the server (localhost is the only exception).

**Web app**: it's a static site. Build with `npm run build` and host `web/dist` on any static host (GitHub Pages, Netlify, Cloudflare Pages, Vercel). For a sub-path such as GitHub Pages, build with `BASE_PATH=/<repo-name>/ npm run build`.

**Reminder server**: it must run **all the time**, so pick a host that doesn't sleep idle apps (free tiers that "spin down" will miss reminders). Options: a small VPS, a home server or Raspberry Pi behind HTTPS, Fly.io, or Railway. With Docker:

```bash
docker build -f server/Dockerfile -t medtrack-server .
docker run -d --restart unless-stopped -p 8787:8787 --env-file server/.env -v medtrack-data:/data medtrack-server
```

A step-by-step guide for running everything on a Raspberry Pi at home is in [docs/hosting.md](docs/hosting.md): one install command, automatic updates whenever `main` changes on GitHub (with tests and automatic rollback), free HTTPS with Tailscale Funnel, and monitoring. The server also serves the built web app itself (`STATIC_DIR`), so the app and API share one address.

Set `ALLOWED_ORIGINS` to your app's URL, and consider setting `ACCESS_TOKEN` (then enter the same token in the app's Settings) so only you can register devices.

### Server configuration (`server/.env`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | required | Web Push keys from `npm run vapid` |
| `VAPID_SUBJECT` | `mailto:admin@example.com` | Contact URL for push services |
| `PORT` | `8787` | HTTP port |
| `ALLOWED_ORIGINS` | `http://localhost:5173` | Comma-separated origins allowed to call the API |
| `DATA_FILE` | `./data/store.json` | Where device schedules are stored |
| `ACCESS_TOKEN` | empty | Optional shared secret required by the API |
| `TICK_SECONDS` | `60` | How often to check for overdue doses |
| `HEARTBEAT_URL` | empty | Pinged every 5 min while healthy, so a monitor can alert you if the server stops |
| `SILENT_NOTE_HOURS` | `6` | Escalations mention it when the phone hasn't reached the server for this long |
| `PHONE_SILENT_HOURS` | `24` | Send a daily "can't reach your phone" alert (push and WhatsApp) after this long |
| `STATIC_DIR` | `../web/dist` | Built web app to serve from the same address (ignored if missing) |
| `BACKUP_DIR` | empty | Existing folder on another drive for the phone's daily backups (needs `ACCESS_TOKEN`), see [docs/hosting.md](docs/hosting.md#backups) |
| `BACKUP_ALLOW_SAME_DISK` | `false` | Allow `BACKUP_DIR` on the same disk as the system. Off, because that's what an unplugged drive looks like |
| `WHATSAPP_PROVIDER` | `none` | `callmebot` or `meta` for WhatsApp backup alerts, see [docs/whatsapp.md](docs/whatsapp.md) |
| `WHATSAPP_FROM_LEVEL` | `1` | First escalation number that also goes to WhatsApp |

## How reminders work

1. When you change medications, logs or settings, the app sends the server: a push subscription, your time zone, the reminder settings, each active medication's times/days/dates (names only if you opt in), and which recent doses are already logged.
2. Every minute the server lists doses from the recent past, skips any that are logged, and sends the next notification that's due according to the rules in [`shared/src/escalation.ts`](shared/src/escalation.ts).
3. Logging a dose in the app or with the notification's **Mark as taken** button tells the server, which stops further alerts for that dose on all your devices. A replaced phone whose registration has expired goes quiet (see [docs/hosting.md](docs/hosting.md#more-than-one-device-or-a-new-phone)).
4. Push registrations can expire. The server remembers when the push service says one is dead, and the app checks when it opens or comes back into view: it registers again if notifications are still allowed. If it can't, Today and Settings say **Reminders not working** and why.

Times are wall-clock times in your device's time zone, so daylight saving changes are handled.

## API (server)

| Method | Path | Body | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | | Health check |
| `GET` | `/api/vapid-public-key` | | Public key for subscribing |
| `PUT` | `/api/devices` | schedule sync payload | Register/update a device. Answers `{ ok, pushGone }`; `pushGone` means the app must subscribe again |
| `POST` | `/api/devices/:id/logs` | `{ key, logged }` | Mark a dose logged, or undo it on every device |
| `PUT` | `/api/devices/:id/backup` | `{ timezone, data }` | Save the app's full export as today's backup |
| `POST` | `/api/devices/:id/test` | | Send a test notification. On failure answers `{ ok, code, error }`: `push-gone` (410) or `push-refused` (502, with `pushStatus`) |
| `POST` | `/api/devices/:id/whatsapp-test` | | Send a test WhatsApp alert to the number this device's alerts go to. Answers `{ ok, ownNumber }`, or `{ ok, code, error }` on failure |
| `DELETE` | `/api/devices/:id` | | Forget a device |

## Project structure

```
shared/   schedule + escalation logic and types (with tests)
server/   reminder server (Express + web-push)
web/      the PWA (React), service worker in web/src/sw.ts
```

## Roadmap ideas

- Caregiver escalation: after the last push alert, notify a second person on WhatsApp (possible today with the Meta provider).
- A dedicated high-importance notification channel hint and louder repeat pattern for escalations (within what browsers allow).
- Encrypted multi-device sync.
- Refill tracking and low-stock reminders.

## Contributing

Issues and pull requests are welcome. Please run `npm run typecheck && npm test` before opening a PR. Never commit real medical data, `.env` files, or `server/data/`.

## License

[MIT](LICENSE)
