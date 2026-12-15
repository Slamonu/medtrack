# Running MedTrack on a Raspberry Pi

Escalation reminders only work while the server is running. If it stops, **nothing tells your phone**, so this guide sets up three things:

1. the server running 24/7 on a Raspberry Pi, restarting by itself after crashes and reboots,
2. a public HTTPS address (browsers require HTTPS for Web Push), without opening ports on your router,
3. a monitor that alerts you if the Pi or the server goes down.

The Pi serves both the app and the reminder API from the same address, so there's one URL to remember.

You need: a Raspberry Pi 3, 4 or 5 (or any always-on Linux machine) with Raspberry Pi OS 64-bit, connected to your home network.

---

## 1. Install with one command

On the Pi, as your normal user (not root):

```bash
curl -fsSL https://raw.githubusercontent.com/Slamonu/medtrack/main/deploy/pi/install.sh | bash
```

This takes a few minutes. It:

- installs git and Node.js 22,
- downloads the code to `~/medtrack` and builds the app,
- creates `server/.env` with new push keys and a random `ACCESS_TOKEN` (printed at the end: you'll type it into the app),
- starts the server with systemd, so it restarts by itself after crashes and reboots,
- turns on **automatic updates from GitHub** (next section).

You can run it again at any time: it keeps your `server/.env` and data. Check it's up with `curl http://localhost:8787/api/health`. Server log: `journalctl -u medtrack -f`.

`ALLOWED_ORIGINS` can stay as it is: the app and the API share one address, so no CORS is needed. To add WhatsApp alerts, see [whatsapp.md](whatsapp.md). After editing `server/.env`, run `sudo systemctl restart medtrack`.

## 2. Automatic updates

The Pi follows the `main` branch of the GitHub repo by itself. Every 5 minutes a systemd timer (`medtrack-update.timer`) runs [`deploy/pi/update.sh`](../deploy/pi/update.sh), which:

1. checks GitHub for new commits on `main` (the repo is public, so no keys or logins are needed on the Pi),
2. if there are any, installs packages, runs the type check and the tests, and builds the app,
3. restarts the server and waits for it to answer `/api/health`,
4. if **any** step fails, goes back to the version that was running and restarts it, so a bad commit can't take your reminders down. It won't retry that commit, and it updates again on the next push.

So a push to GitHub is live on the Pi within about 5 minutes. `server/.env` and the server's data are never touched by updates.

```bash
journalctl -u medtrack-update -f              # see what the updater did
sudo systemctl start medtrack-update          # check for an update right now
systemctl list-timers medtrack-update         # when it runs next
bash ~/medtrack/deploy/pi/update.sh --force   # rebuild, even the current or a failed commit
sudo systemctl disable --now medtrack-update.timer   # turn auto-updates off
```

Don't edit the code on the Pi itself: each update resets it to what's on GitHub. Make changes on GitHub instead.

## 3. Give it a public HTTPS address with Tailscale Funnel

[Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel) gives the Pi a free `https://<name>.<tailnet>.ts.net` address with a real certificate. Nothing on your router needs to change.

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up                  # open the printed link and sign in (free personal plan)
sudo tailscale funnel --bg 8787    # follow the link it prints if Funnel needs enabling
tailscale funnel status            # shows your public https://… address
```

`--bg` keeps the Funnel configured across reboots. Check `tailscale funnel --help` if the flags have changed.

Alternatives if you prefer: Cloudflare Tunnel (needs a domain on Cloudflare) or a router port-forward with Caddy and a dynamic-DNS name.

## 4. Monitoring (strongly recommended)

A Pi at home can lose power or internet. Use a free "dead man's switch" monitor such as [healthchecks.io](https://healthchecks.io):

1. Create a check with a **period of 5 minutes** and a **grace time of 10 minutes**.
2. Put its ping URL in `HEARTBEAT_URL` in `server/.env` (`nano ~/medtrack/server/.env`), then `sudo systemctl restart medtrack`.
3. Have it alert you somewhere you'll see on your phone.

The server pings every 5 minutes while its reminder loop runs. If the pings stop, you're told instead of quietly missing reminders.

## 5. Connect your phone

1. On your Android phone, open your `https://….ts.net` address in Chrome, then **⋮ → Add to Home screen / Install app**.
2. Open MedTrack from the home screen → **Settings**. The server URL is already filled in with the same address. Enter your `ACCESS_TOKEN`, then **Save settings**.
3. Press **Turn on reminders**, allow notifications, then **Send test**.
4. In Android **Settings → Apps → Chrome → Battery**, choose **Unrestricted**. In Chrome's notification settings, allow MedTrack's notifications (and optionally let them override Do Not Disturb).
5. Add a medication due in two minutes with a 1-minute grace period, close the app, and watch the full sequence arrive.
6. If the server is only on your tailnet, keep Tailscale on: in Android **Settings → Network & internet → VPN → Tailscale**, turn on **Always-on VPN**. While the phone can't reach the server, the doses you log stay on the phone and the server keeps sending reminders.

### When the phone goes quiet

The server notes the last time the phone reached it (a sync, a logged dose, or a check-in the app sends whenever a notification arrives). If that was more than `SILENT_NOTE_HOURS` (default 6) ago, escalations add "MedTrack hasn't heard from your phone since …". After `PHONE_SILENT_HOURS` (default 24) it sends a separate "MedTrack can't reach your phone" alert, by push and WhatsApp, at most once a day, until the phone reconnects.

## Backups

The server only stores schedules and recent notification state, and the phone re-sends everything on its next sync, so losing the Pi's data isn't serious. Your history lives on the phone: use **Settings → Export backup** now and then.

---

## Other hosts

Any always-on Linux machine works the same way. A Docker image is also available:

```bash
docker build -f server/Dockerfile -t medtrack-server .
docker run -d --restart unless-stopped -p 8787:8787 --env-file server/.env -v medtrack-data:/data medtrack-server
```

(The Docker image runs only the API. Host `web/dist` separately, or build it into the image.)
