# DandoEV on AWS (EC2)

The server runs the same app as Render: website, API and background workers. It uses the same
database (Supabase) and Redis (Upstash), so both can run side by side while you test. The daily
collection runs only once a day, whichever server asks first.

The scripts in this folder:

- `setup.sh` sets the machine up (run once, or again to change the domain).
- `deploy.sh` builds new code. It's installed as `dandoev-deploy` and runs by itself every
  5 minutes when the branch has new commits.

Server: `dandoev-api`, Ubuntu 24.04, t3.small, Stockholm. Elastic IP: 13.62.34.128.

## 0. Before you start

- **Security group** (EC2 → Instances → dandoev-api → Security → security group → Edit inbound
  rules) must allow:
  - SSH 22
  - HTTP 80 from 0.0.0.0/0
  - HTTPS 443 from 0.0.0.0/0
- **Disk**: 20–30 GB. To change it, go to EC2 → Volumes → Modify volume. The free plan includes
  30 GB.
- **Code**: the `deploy/aws` folder must be on the branch the server will run (`main`). Merge
  the update PR first.

Open a terminal on the server: EC2 → Instances → dandoev-api → **Connect** → EC2 Instance
Connect → Connect.

## 1. App user and its GitHub key

Paste this into the terminal:

```bash
sudo useradd --system --create-home --home-dir /srv/dandoev --shell /bin/bash dandoev
sudo -u dandoev mkdir -m 700 -p /srv/dandoev/.ssh
sudo -u dandoev ssh-keygen -q -t ed25519 -N '' -C dandoev-aws -f /srv/dandoev/.ssh/id_ed25519
sudo -u dandoev sh -c 'ssh-keyscan -t ed25519 github.com >> ~/.ssh/known_hosts 2>/dev/null'
sudo cat /srv/dandoev/.ssh/id_ed25519.pub
```

The last line prints a key that starts with `ssh-ed25519`. Copy it. This is a public key, so
it's safe to share.

## 2. Add the key to GitHub

1. Open github.com/Dandoev/Dandoevapp → Settings → Deploy keys → Add deploy key.
2. Title: `AWS server`. Paste the key.
3. Leave "Allow write access" **off**, so the server can read the code but not change it.

## 3. First copy of the code

```bash
sudo -u dandoev git clone -b main git@github.com:Dandoev/Dandoevapp.git /srv/dandoev/app-a
```

## 4. Run the setup

```bash
sudo bash /srv/dandoev/app-a/deploy/aws/setup.sh 13-62-34-128.sslip.io
```

The first run creates the settings file and stops.

1. Open the settings file:

   ```bash
   sudo nano /etc/dandoev/app.env
   ```

2. In Render, open dandoevapp → Environment. Copy every variable into the file, one
   `NAME=value` per line.
3. Keep the `NEXT_PUBLIC_APP_URL` line the script wrote. Delete the one copied from Render.
4. Save with Ctrl+O, Enter, then exit with Ctrl+X.

Now run the same setup command again. It installs everything, gets the HTTPS certificate and
builds the app (10–15 minutes).

To check it, open https://13-62-34-128.sslip.io/api/health. It should show `"status":"ok"`.

## 5. Moving to api.dandoev.com (when the test is good)

1. At Spantrix (cPanel → Zone Editor → dandoev.com), add an **A record**: name `api`, value
   `13.62.34.128`.
2. Wait until https://dnschecker.org shows `api.dandoev.com` → 13.62.34.128.
3. Open the settings file again:

   ```bash
   sudo nano /etc/dandoev/app.env
   ```

   Set `NEXT_PUBLIC_APP_URL=https://api.dandoev.com`, then save.
4. Run setup for the new domain:

   ```bash
   sudo bash /srv/dandoev/current/deploy/aws/setup.sh api.dandoev.com
   ```

5. Rebuild, because `NEXT_PUBLIC_*` values are built into the app:

   ```bash
   sudo dandoev-deploy
   ```

6. Point everything that calls Render to `https://api.dandoev.com`:
   - **Paystack** → Settings → API Keys & Webhooks → Webhook URL. Keep the same path as the
     Render one.
   - **Mono, BytID and Termii** webhook URLs, if set. Keep the same paths.
   - **Codemagic**: `EXPO_PUBLIC_API_URL`. Then build the app. Old app versions keep using
     Render until riders update, so keep Render running for a few weeks.
   - **GitHub** → `.github/workflows/keep-alive.yml` `BASE`. It can go once Render is switched
     off; this server pings itself.

## Everyday commands

| What | Command |
|---|---|
| App logs (live) | `journalctl -u dandoev -f` |
| Deploy log | `tail -f /var/log/dandoev-deploy.log` |
| Deploy now | `sudo dandoev-deploy` |
| Restart | `sudo systemctl restart dandoev` |
| Change settings | `sudo nano /etc/dandoev/app.env`, then `sudo systemctl restart dandoev`; for a `NEXT_PUBLIC_*` value use `sudo dandoev-deploy` |
| Memory / disk | `free -h`, `df -h /` |

How deploys work:

- If a build fails, the live site keeps running the previous version, and that commit is
  skipped until a newer one arrives.
- If a new version doesn't start, the previous one is put back by itself.

**Free plan:** the AWS free plan ends after 6 months. In month 5, upgrade the account (Billing →
Upgrade plan), or the instance is stopped.
