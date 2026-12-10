# Hosting the reminder server so it never sleeps

Escalation reminders only work while the server is running. If it stops, **nothing tells your phone**, so this guide focuses on three things:

1. a host that runs 24/7 (not a free tier that spins down idle apps),
2. HTTPS (browsers require it for Web Push),
3. a monitor that alerts you if the server goes down.

Pick **one** of the two setups below. Both use Docker so updates are one command.

---

## Option A: a small cloud VM (recommended)

Any always-on Linux VM works: a cheap VPS from any provider, or a cloud "always free" VM if your provider offers one. 1 vCPU and 512 MB RAM is plenty. You also need a domain or subdomain you can point at it (e.g. `reminders.example.com`).

### 1. Prepare the VM

```bash
# On the VM (Debian/Ubuntu)
sudo apt update && sudo apt install -y docker.io docker-compose-plugin git
sudo usermod -aG docker $USER   # log out and back in afterwards
```

Point a DNS **A record** for your subdomain at the VM's public IP, and open ports **80** and **443** in the provider's firewall.

### 2. Get the code and configure it

```bash
git clone <your-repo-url> medtrack && cd medtrack
cp server/.env.example server/.env
docker run --rm -v "$PWD":/app -w /app node:22-alpine sh -c "npm install --workspace server && npm run vapid"
```

Paste the printed keys into `server/.env`, then set:

```
VAPID_SUBJECT=mailto:you@example.com
ALLOWED_ORIGINS=https://<where-your-app-is-hosted>
ACCESS_TOKEN=<a long random string, e.g. from: openssl rand -hex 24>
HEARTBEAT_URL=<from step 4, optional for now>
```

### 3. Run it behind HTTPS

Create `docker-compose.yml` in the repo root:

```yaml
services:
  server:
    build: { context: ., dockerfile: server/Dockerfile }
    env_file: server/.env
    volumes: [medtrack-data:/data]
    restart: unless-stopped
  caddy:
    image: caddy:2
    ports: ["80:80", "443:443"]
    command: caddy reverse-proxy --from reminders.example.com --to server:8787
    volumes: [caddy-data:/data]
    restart: unless-stopped
volumes:
  medtrack-data:
  caddy-data:
```

Replace `reminders.example.com` with your subdomain, then:

```bash
docker compose up -d --build
curl https://reminders.example.com/api/health   # → {"ok":true,...}
```

Caddy gets and renews the HTTPS certificate automatically. `restart: unless-stopped` brings everything back after a reboot.

### Updating

```bash
git pull && docker compose up -d --build
```

---

## Option B: a Raspberry Pi or home server, with Cloudflare Tunnel

Good if you already have a device that's always on at home. Cloudflare Tunnel gives you HTTPS without opening ports on your router. It needs a free Cloudflare account and a domain managed by Cloudflare.

1. Install Docker on the device and follow **steps 2** above.
2. Start the server: `docker build -f server/Dockerfile -t medtrack-server . && docker run -d --name medtrack --restart unless-stopped -p 127.0.0.1:8787:8787 --env-file server/.env -v medtrack-data:/data medtrack-server`
3. In the Cloudflare dashboard, create a tunnel (Zero Trust → Networks → Tunnels), run the `cloudflared` install command it shows on the device, and add a public hostname such as `reminders.example.com` → `http://localhost:8787`.
4. Check `https://reminders.example.com/api/health`.

Downsides: a power or internet cut at home stops reminders, so the monitor in step 4 matters even more.

---

## 4. Monitoring (strongly recommended)

Use a free "dead man's switch" monitor such as [healthchecks.io](https://healthchecks.io):

1. Create a check with a **period of 5 minutes** and a **grace time of 10 minutes**.
2. Copy its ping URL into `HEARTBEAT_URL` in `server/.env` and restart the server.
3. Set the check to alert you by email, or better, a channel you'll see on your phone.

The server pings that URL every 5 minutes while its reminder loop is running. If the pings stop, you're told, instead of quietly missing reminders.

## 5. Connect your phone

1. Open the web app on your Android phone in Chrome, then **⋮ → Add to Home screen / Install app**.
2. Open MedTrack from the home screen → **Settings → Reminder server**: enter `https://reminders.example.com` and the `ACCESS_TOKEN`, then **Save settings**.
3. Press **Turn on reminders** and allow notifications, then **Send test**.
4. In Android **Settings → Apps → Chrome → Battery**, choose **Unrestricted**, and in Chrome's notification settings make sure MedTrack's notifications are allowed (optionally allow them to override Do Not Disturb).
5. Add a medication due in two minutes, with a grace period of 1 minute, and leave the app closed to see the full sequence arrive.

## Backups

The server only stores schedules and recent notification state, and the phone re-sends everything on the next sync, so losing the server's data is not serious. Your actual history lives on the phone: use **Settings → Export backup** now and then.
