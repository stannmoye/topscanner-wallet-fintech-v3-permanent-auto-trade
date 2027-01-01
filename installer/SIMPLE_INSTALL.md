# Arbitrade — Simple Install (one page)

This is the **short version**. Seven steps, top to bottom. Each step says exactly what
to type and **what you should see**. If you want all the background and the "why", read
[`AAPANEL_COMPLETE_INSTALL_GUIDE.md`](./AAPANEL_COMPLETE_INSTALL_GUIDE.md) — but you
don't need it to install.

> **Golden rule:** do the steps **in order**. Step 4 (the wizard) must come *after*
> step 3, and step 5 must come *after* step 4. Skipping ahead is the #1 cause of
> "it won't start".

---

## The whole thing, in one picture

```
 your domain ──► server IP
        │
   1. install the tools        →  Nginx, MySQL, PHP 8.2+, Node 22, pnpm, PM2
   2. make a site + empty DB   →  aaPanel
   3. put the code on the box  →  git clone
   4. run the wizard (browser) →  https://<your-domain>/installer/    → writes .env
   5. run the installer        →  bash installer/install.sh --fresh-install
   6. start the app + point    →  PM2 runs it; Nginx proxies  →  :3000
   7. lock the doors + verify  →  hide /installer/, check /api/health
```

`APP_ROOT` below means **`/www/wwwroot/my.coinki.org`** (your domain's folder).
Swap `my.coinki.org` for your own domain everywhere.

---

## Before you start — have these ready

| You need | Example |
| --- | --- |
| A fresh Ubuntu server + root login | `ssh root@YOUR-IP` |
| Your domain's **A record** → the server IP | `my.coinki.org → 96.44.136.53` |
| The repo URL | `https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade.git` |
| An **admin** email + password | `admin@…` |
| A **customer** email + password (**different** from admin) | `info@…` |
| *(crypto only)* an Alchemy Ethereum URL + `mempool.space` | `https://eth-mainnet.g.alchemy.com/v2/<key>` |

Passwords must be **12–200 characters**. The admin and customer passwords must **differ**.

---

## Step 1 — Install the tools (once)

In **aaPanel → App Store**, install: **Nginx**, **MySQL 8 / MariaDB**, **PHP 8.2+**
(keep the default extensions).

Then open aaPanel **Terminal** and run:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs
corepack enable
corepack prepare pnpm@10.18.0 --activate
npm install -g pm2
```

**You should see:**
```bash
node -v     # v22.x
pnpm -v     # 10.18.0   ← must be 10.18.x, not "latest"
php -v      # PHP 8.2 or newer
nginx -v    # nginx/x.y.z
pm2 -v      # 5.x or 6.x or 7.x
```

---

## Step 2 — Make a site and an empty database (aaPanel)

1. **Website → Add site**
   - Domain: `my.coinki.org`
   - Root: `/www/wwwroot/my.coinki.org`  *(this is `APP_ROOT`)*
   - PHP: **8.2** (the wizard needs PHP; the app itself does not)
2. **Database → Add database**
   - Name: `coinki_portal`, note the **username** and **password** it shows.
   - **Leave it empty** — a fresh install needs an *empty* database.
3. **SSL → Let's Encrypt** for `my.coinki.org`, and turn on **Force HTTPS**.

---

## Step 3 — Put the code on the server

The site folder must be **empty** before you clone into it:

```bash
cd /www/wwwroot
# aaPanel drops a few files here; clear them (and dodge its locked file):
chattr -i my.coinki.org/.user.ini 2>/dev/null || true
rm -rf my.coinki.org && mkdir -p my.coinki.org

git clone https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade.git my.coinki.org
cd my.coinki.org
pnpm install --frozen-lockfile
```

**You should see:** `node_modules` is created and `node_modules/.modules.yaml` exists.

> 🔒 `pnpm` **must** be 10.18.x and PHP must be able to run `node` and `pnpm` — that is
> exactly what the wizard's readiness scan checks next.

---

## Step 4 — Run the wizard (in your browser)

Open:

```
https://my.coinki.org/installer/
```

A green **Launch readiness scan** must show all ticks. Then fill in the three missions:

| Mission | What to enter |
| --- | --- |
| **01 — Choose your path** | Deployment: **Fresh installation**. Profile: **app-crypto** (crypto) or **app** (no crypto). |
| **02 — Connect the system** | Public URL `https://my.coinki.org`, port `3000`, database host `127.0.0.1`, port `3306`, plus the DB name/user/password from Step 2. Leave the TOTP key field greyed-out (it auto-generates). |
| **03 — Secure your access** | Admin email + password, and customer email + password (**must differ**). |

Submit. **You should see:** a success screen that prints the exact command for step 5.

> 🧠 The wizard **never** asks for crypto seeds or private keys.

---

## Step 5 — Run the installer

```bash
cd /www/wwwroot/my.coinki.org
bash installer/install.sh --fresh-install --profile=app-crypto
```

(Use `--profile=app` if you chose *Application only*. If you omit `--profile`, it uses
whatever you picked in the wizard.)

**You should see**, near the end:
```text
[installer] ... production-build ...
[installer] ... initial-account-creation ...
[installer] Installation complete.
```
This runs all database migrations, builds the app (`dist/index.js`), and creates your
admin + customer accounts. It can take a few minutes — let it finish.

> ⚠️ If it stops, it leaves a private marker so a blind re-run is blocked. Read the last
> error, fix it, then re-run the same command.

---

## Step 6 — Start the app and connect the domain

Start the app under PM2 (survives reboots):

```bash
cd /www/wwwroot/my.coinki.org
pm2 start "pnpm start" --name coinki-portal
pm2 save
pm2 startup systemd -u root --hp /root     # run the line it prints, if it asks
```

**You should see:** `pm2 list` shows `coinki-portal` **online**, and:
```bash
curl -s http://127.0.0.1:3000/api/health      # {"status":"ok"}
```

Now point Nginx at the app. In **aaPanel → Website → my.coinki.org → Config**, replace
the site's PHP/static handling with this **reverse proxy** (or use **Reverse Proxy → Add**
with target `http://127.0.0.1:3000`):

```nginx
# installer/nginx-reverse-proxy.conf  (paste inside the server { } block)
location ^~ /installer/ { deny all; return 404; }
location ~ /\.(env|git|installer-bootstrap\.json|configured) { deny all; return 404; }

location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 300s;
    proxy_buffering off;
}
```

Then:

```bash
nginx -t && nginx -s reload
```

**You should see:** your site loads at `https://my.coinki.org/`.

---

## Step 7 — Lock the doors and verify

```bash
cd /www/wwwroot/my.coinki.org

# 1) Secrets must NOT be downloadable (open a browser or curl):
curl -s -o /dev/null -w '%{http_code}\n' https://my.coinki.org/.env            # 404
curl -s -o /dev/null -w '%{http_code}\n' https://my.coinki.org/installer/      # 404
curl -s -o /dev/null -w '%{http_code}\n' https://my.coinki.org/.git/config     # 404

# 2) Run the built-in checks:
pnpm installer:verify           # expect: 151 passed, 0 failed
pnpm installer:diagnose         # expect: 0 failed  → READY
pnpm installer:verify-workers   # expect: 4 passed, 0 failed
pnpm installer:runtime          # expect: PASS
curl -fsS https://my.coinki.org/api/health     # {"status":"ok"}
```

If all of that is green, **you're done**. Sign in as the admin and configure email,
trading rules and (if crypto) the offline key ceremony.

---

## Everyday commands (bookmark these)

```bash
cd /www/wwwroot/my.coinki.org

pm2 list                        # is the app running?
pm2 logs coinki-portal --lines 50   # what is it doing?
pm2 restart coinki-portal       # restart after a change

pnpm installer:verify           # full readiness check
pnpm installer:diagnose         # quick health check
```

## If something goes wrong

| Symptom | Fix |
| --- | --- |
| `502 Bad Gateway` | The app isn't running, or Nginx points to the wrong port. Check `pm2 list` and that the proxy target is `http://127.0.0.1:3000`. |
| App keeps restarting | Read `pm2 logs coinki-portal`. The first real error is the cause. |
| `DATABASE_URL is required` | The app isn't loading `.env`. Make sure you're on the latest `main` and start with `pnpm start` (not a bare `node dist/index.js`). |
| Wizard stays locked | Node.js 20+, pnpm 10.18.x, and `node_modules` must all be present **and** runnable by PHP (redo Step 1 + Step 3). |
| Can download `/.env` | The site is still serving files directly. Finish Step 6 (reverse proxy) + the deny rules in Step 7. |
| Can't resolve `www.…` | Add a DNS record for `www` (A → server IP, or CNAME → your domain), then reissue SSL with `www` added. |

---

## Crypto (only if profile = `app-crypto`)

Crypto is a **one-time, offline key ceremony** — the seed must never touch the server:

1. On an **offline** computer: `pnpm crypto:keys generate` → write the seed on paper
   (**two copies, two places**). It writes a *watch-only* `.crypto-deposit/xpub.json`.
2. Carry only that file to the server and import it: `pnpm crypto:keys import`.
3. Put the two endpoint values in `.env` and restart:
   ```bash
   CRYPTO_DEPOSIT_BTC_API=https://mempool.space
   CRYPTO_DEPOSIT_ALCHEMY_URL=https://eth-mainnet.g.alchemy.com/v2/<YOUR_KEY>
   ```
4. Check: `pnpm crypto:drills --phase preflight` and `pnpm crypto:keys verify`.

Until the bundle is imported, the deposit watcher stays **idle** — that is normal and
safe. Full detail: [Phase 10 in the full guide](./AAPANEL_COMPLETE_INSTALL_GUIDE.md#13-phase-10--set-up-crypto-the-safe-way).

---

*That's the whole install. For the "why", troubleshooting depth, and the box-by-box
walkthrough, see the full [`AAPANEL_COMPLETE_INSTALL_GUIDE.md`](./AAPANEL_COMPLETE_INSTALL_GUIDE.md).*
