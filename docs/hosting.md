# Running MedTrack on a Raspberry Pi

Escalation reminders only work while the server is running. If it stops, **nothing tells your phone**, so this guide sets up three things:

1. the server running 24/7 on a Raspberry Pi, restarting by itself after crashes and reboots,
2. a public HTTPS address (browsers require HTTPS for Web Push), without opening ports on your router,
3. a monitor that alerts you if the Pi or the server goes down.

The Pi serves both the app and the reminder API from the same address, so there's one URL to remember.

You need: a Raspberry Pi 3, 4 or 5 (or any always-on Linux machine) with Raspberry Pi OS 64-bit, connected to your home network.

---

## 1. Install Node.js and the code

```bash
# On the Pi
sudo apt update && sudo apt install -y git curl
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

git clone https://github.com/Slamonu/medtrack.git ~/medtrack
cd ~/medtrack
npm install
npm run build          # builds the web app into web/dist (the server serves it)
```

## 2. Configure the server

```bash
cp server/.env.example server/.env
npm run vapid          # paste the two printed keys into server/.env
nano server/.env
```

Set at least:

```
VAPID_SUBJECT=mailto:you@example.com
ACCESS_TOKEN=<a long random string: run  openssl rand -hex 24>
```

`ALLOWED_ORIGINS` can stay as it is: the app and the API share one address, so no CORS is needed. To add WhatsApp alerts, see [whatsapp.md](whatsapp.md).

## 3. Keep it running with systemd

```bash
sudo tee /etc/systemd/system/medtrack.service >/dev/null <<UNIT
[Unit]
Description=MedTrack reminder server
After=network-online.target
Wants=network-online.target

[Service]
User=$USER
WorkingDirectory=$HOME/medtrack/server
ExecStart=/usr/bin/npm start
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT

sudo systemctl daemon-reload
sudo systemctl enable --now medtrack
systemctl status medtrack          # should say "active (running)"
curl http://localhost:8787/api/health
```

Logs: `journalctl -u medtrack -f`.

## 4. Give it a public HTTPS address with Tailscale Funnel

[Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel) gives the Pi a free `https://<name>.<tailnet>.ts.net` address with a real certificate. Nothing on your router needs to change.

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up                  # open the printed link and sign in (free personal plan)
sudo tailscale funnel --bg 8787    # follow the link it prints if Funnel needs enabling
tailscale funnel status            # shows your public https://… address
```

`--bg` keeps the Funnel configured across reboots. Check `tailscale funnel --help` if the flags have changed.

Alternatives if you prefer: Cloudflare Tunnel (needs a domain on Cloudflare) or a router port-forward with Caddy and a dynamic-DNS name.

## 5. Monitoring (strongly recommended)

A Pi at home can lose power or internet. Use a free "dead man's switch" monitor such as [healthchecks.io](https://healthchecks.io):

1. Create a check with a **period of 5 minutes** and a **grace time of 10 minutes**.
2. Put its ping URL in `HEARTBEAT_URL` in `server/.env`, then `sudo systemctl restart medtrack`.
3. Have it alert you somewhere you'll see on your phone.

The server pings every 5 minutes while its reminder loop runs. If the pings stop, you're told instead of quietly missing reminders.

## 6. Connect your phone

1. On your Android phone, open your `https://….ts.net` address in Chrome, then **⋮ → Add to Home screen / Install app**.
2. Open MedTrack from the home screen → **Settings**. The server URL is already filled in with the same address. Enter your `ACCESS_TOKEN`, then **Save settings**.
3. Press **Turn on reminders**, allow notifications, then **Send test**.
4. In Android **Settings → Apps → Chrome → Battery**, choose **Unrestricted**. In Chrome's notification settings, allow MedTrack's notifications (and optionally let them override Do Not Disturb).
5. Add a medication due in two minutes with a 1-minute grace period, close the app, and watch the full sequence arrive.

## Updating

```bash
cd ~/medtrack && git pull && npm install && npm run build && sudo systemctl restart medtrack
```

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
