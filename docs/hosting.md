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

So a push to GitHub is live on the Pi within about 5 minutes. `server/.env` and the server's data are never touched by updates. To see which version a phone is running, look under the title in the app's **Settings**: it shows the version number. If it's still the old one after an update, close MedTrack and open it again.

Raise `version` in the four `package.json` files (the main one, `shared`, `server` and `web`) with every update you publish: it's the only way to tell updates apart on the phone.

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

### More than one device, or a new phone

If you import your data on a second device, both have the same medications:

- A dose logged on any device stops the alerts on all of them, and undoing it brings them back. The other app's own screen and history don't change.
- Notifications go to each device. Each WhatsApp alert is sent once per WhatsApp number, so once in total unless a device has [its own number](whatsapp.md#who-gets-the-alerts).
- An old phone whose notification registration has expired is kept quiet once a newer device with one of the same medications has been in touch since. The server log says so. It becomes active again if you turn its reminders back on, or open MedTrack on it while they're still on.

## Backups

Your medications and history live on the phone. The server normally stores only schedules and recent notification state, which the phone re-sends on its next sync, so losing the Pi's own data isn't serious. Losing the phone is.

With **daily backups** on, the phone sends its full export to the server once a day and the server saves it on another drive, such as a USB stick. These files are plain JSON with your **medication names and full history**, so anyone holding the drive can read them. The access token is never included.

### What is kept

Per phone, in its own `phone-xxxxxxxx` folder:

- one file a day for the last 7 days with a backup,
- the last file of each of the previous 4 weeks (Monday to Sunday),
- the last file of each of the previous 12 months.

Old files are deleted only after a new one is saved, so if the phone stops sending, nothing expires. A phone never touches another phone's folder, and a phone with no data can't make a backup.

A closed web app can't run on a timer, so the backup happens when you open MedTrack or when a reminder arrives. A day with neither, or with the server out of reach, has no file.

### Set up the drive

Find the drive. This only shows information:

```bash
lsblk -o NAME,SIZE,FSTYPE,LABEL,UUID,MOUNTPOINTS
```

USB sticks are usually `sda1`. If `MOUNTPOINTS` already shows a permanent path from `/etc/fstab`, use that path below and skip the mounting step. Paths under `/media/` usually only exist while someone is logged in to the desktop, so don't rely on them.

To mount it at every boot, make a mount point and add **one** line to `/etc/fstab` (`sudo nano /etc/fstab`), with your drive's UUID. Nothing on the drive is erased. `nofail` lets the Pi boot without the drive.

```bash
sudo mkdir -p /mnt/medtrack-usb
```

```
# FSTYPE vfat or exfat (1000 is your user's number: check with `id -u`)
UUID=XXXX-XXXX  /mnt/medtrack-usb  vfat  nofail,uid=1000,gid=1000,umask=077  0  0
# FSTYPE ext4
UUID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx  /mnt/medtrack-usb  ext4  nofail  0  2
```

Mount it, make the backup folder, and check that your user can write to it:

```bash
sudo systemctl daemon-reload && sudo mount -a
findmnt /mnt/medtrack-usb        # must show the drive; if it prints nothing, stop here
sudo mkdir -p /mnt/medtrack-usb/medtrack
sudo chown "$USER" /mnt/medtrack-usb/medtrack 2>/dev/null   # only matters on ext4
touch /mnt/medtrack-usb/medtrack/test && rm /mnt/medtrack-usb/medtrack/test && echo "Writable"
```

Tell the server, then restart it:

```bash
printf '\nBACKUP_DIR=/mnt/medtrack-usb/medtrack\n' >> ~/medtrack/server/.env
sudo systemctl restart medtrack
```

In the app, go to **Settings → Your data → Turn on daily backup**. It makes the first backup right away and only turns on if that worked.

### If the drive is unplugged

Reminders are not affected. The server checks that `BACKUP_DIR` exists and is on a different disk from the system, and refuses the backup otherwise, so files never end up on the SD card by mistake. The app shows the error in Settings, and on the Today screen after 3 days without a backup. After plugging the drive back in, run `sudo mount -a`.

### Restore

Copy the newest `medtrack-YYYY-MM-DD.json` from the drive to the phone and use **Settings → Import backup**. It adds to what's on the phone and offers to restore the reminder settings too. The access token has to be entered again.

---

## Other hosts

Any always-on Linux machine works the same way. A Docker image is also available:

```bash
docker build -f server/Dockerfile -t medtrack-server .
docker run -d --restart unless-stopped -p 8787:8787 --env-file server/.env -v medtrack-data:/data medtrack-server
```

(The Docker image runs only the API. Host `web/dist` separately, or build it into the image.)
