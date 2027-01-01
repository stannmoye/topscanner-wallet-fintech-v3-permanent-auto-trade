# Arbitrade — The Complete Installation Guide (aaPanel on Ubuntu)

> **Who this is for:** the platform owner (or an operator) taking a **brand-new Ubuntu
> server** from empty to a fully running Arbitrade platform with a control panel
> (aaPanel), the admin area configured, and the crypto deposit wallet ready.
>
> **Reading level:** written so a smart 16-year-old who has never touched a server
> can follow it start to finish. Every command is explained in plain words **before**
> you run it. If you already know your way around a Linux server, you can skim the
> "Why" boxes and just follow the numbered steps.
>
> **Golden rule for this document:** you will do things **in the exact order given**.
> The order matters — some steps create files that later steps need, and other steps
> must happen only after the app works, or your secrets could become readable by
> strangers on the internet. Where order matters, you'll see a 🔒 **ORDER MATTERS**
> note.

This guide is the *friendly, complete* companion to the repo's technical documents:

- [`installer/SIMPLE_INSTALL.md`](./SIMPLE_INSTALL.md) — **just want the short version?** The whole install in one page, seven steps. Use this when re-installing; come back here for the "why".
- [`installer/INSTALLATION_GUIDE.md`](./INSTALLATION_GUIDE.md) — the formal requirements list.
- [`installer/README.md`](./README.md) — installer internals, recovery, panels, updates.
- [`docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md`](../docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md) — how the crypto wallet really works.

If this guide and those ever disagree, **they win** — they are the source of truth.

> ### ⚙️ FIRST: your two values (read this once)
>
> This guide uses two **placeholders**. Replace them with *your* real values everywhere:
>
> | Placeholder in this guide | What it means | Our value |
> | --- | --- | --- |
> | `arbitrade.example.com` | your Arbitrade **domain** | **`my.coinki.org`** |
> | `/www/wwwroot/arbitrade` | the **site-root folder** that holds the code | **`/www/wwwroot/my.coinki.org`** |
>
> ⚠️ **The folder name is NOT the domain name.** "arbitrade" here is just an example
> folder name; it has nothing to do with the domain. The **only** rule is:
> **the folder that holds the code must equal the site's "Root directory" in the panel**
> (Website → your domain → Root directory). aaPanel defaults that to
> `/www/wwwroot/<your-domain>`, so for `my.coinki.org` it is **`/www/wwwroot/my.coinki.org`**.
> Everywhere this guide says `cd /www/wwwroot/arbitrade`, use **your** site root instead.
> If you already put the code somewhere else, no problem — just use that same path
> consistently in every command. (Tip: check the real path in the panel, or run
> `ls -d /www/wwwroot/*/` to list all site roots.)

---

## Table of contents

1. [The big picture (what we are building)](#1-the-big-picture-what-we-are-building)
2. [Words you'll see, in plain English](#2-words-youll-see-in-plain-english)
3. [Before you begin: the shopping list](#3-before-you-begin-the-shopping-list)
4. [Phase 1 — Install aaPanel](#4-phase-1--install-aapanel)
5. [Phase 2 — Install the server software stack](#5-phase-2--install-the-server-software-stack)
6. [Phase 3 — Create the Arbitrade website, database and SSL](#6-phase-3--create-the-arbitrade-website-database-and-ssl)
7. [Phase 4 — Put the code on the server](#7-phase-4--put-the-code-on-the-server)
8. [Phase 5 — Run the browser wizard (Mission 01–03)](#8-phase-5--run-the-browser-wizard-mission-0103)
9. [Phase 6 — Run the installer engine](#9-phase-6--run-the-installer-engine)
10. [Phase 7 — Start the app and connect the domain](#10-phase-7--start-the-app-and-connect-the-domain)
11. [Phase 8 — Lock the doors (remove the wizard, hide secrets)](#11-phase-8--lock-the-doors-remove-the-wizard-hide-secrets)
12. [Phase 9 — Set up the admin area](#12-phase-9--set-up-the-admin-area)
13. [Phase 10 — Set up crypto the safe way](#13-phase-10--set-up-crypto-the-safe-way)
14. [Phase 11 — Host more domains on the same server](#14-phase-11--host-more-domains-on-the-same-server)
15. [Phase 12 — Final verification and sign-off](#15-phase-12--final-verification-and-sign-off)
16. [Phase 13 — Updating Arbitrade from GitHub](#16-phase-13--updating-arbitrade-from-github)
17. [Phase 14 — Backups, recovery, and "what if it breaks?"](#17-phase-14--backups-recovery-and-what-if-it-breaks)
18. [Troubleshooting playbook](#18-troubleshooting-playbook)
19. [Appendix A — Glossary](#19-appendix-a--glossary)
20. [Appendix B — Command cheat-sheet](#20-appendix-b--command-cheat-sheet)
21. [Appendix C — Final checklist (print this)](#21-appendix-c--final-checklist-print-this)
22. [Appendix D — Verified end-to-end run (`my.coinki.org`)](#22-appendix-d--verified-end-to-end-run-mycoinkiorg)

---

## 1. The big picture (what we are building)

Imagine a restaurant. Your **server** is the building. The **control panel (aaPanel)**
is the building manager who handles keys, plumbing, and the front door. **Arbitrade**
is the restaurant business running inside. The **database** is the filing cabinet
where all the business records live. **Nginx** is the receptionist at the front door
who decides who walks in. **Node.js** is the kitchen where the actual work happens.

When someone visits `https://arbitrade.example.com`:

```
  Customer's browser
        │  https://arbitrade.example.com
        ▼
 ┌──────────────────────────────────────────────┐
 │  Nginx  (receptionist, installed by aaPanel)  │
 │  • shows the padlock (SSL/HTTPS)              │
 │  • forwards traffic to the kitchen            │
 └───────────────────────┬──────────────────────┘
                         │  http://127.0.0.1:3000
                         ▼
 ┌──────────────────────────────────────────────┐
 │  Node.js app (the kitchen)  — managed by PM2  │
 │  • serves the website + API                   │
 │  • runs background workers (trading, etc.)    │
 └───────────────────────┬──────────────────────┘
                         │
                         ▼
 ┌──────────────────────────────────────────────┐
 │  MySQL / MariaDB (the filing cabinet)         │
 └──────────────────────────────────────────────┘
```

Everything runs on **one Ubuntu server**. aaPanel installs and looks after Nginx,
MySQL/MariaDB, PHP and SSL for you, and PM2 keeps the Node.js kitchen running even
after a crash or a reboot. This is exactly why we choose aaPanel: **one manager for
the whole building**, so nothing fights over the front door.

> 🔒 **ORDER MATTERS — the three "why this order" facts.** These three facts explain
> the whole sequence, so read them once and the rest of the guide will feel obvious:
>
> - **The browser wizard is the only thing that creates your secret settings**
>   (`.env` and `.installer-bootstrap.json`). Nothing can be installed until the
>   wizard has run.
> - **The installer engine needs the wizard's files**, then installs dependencies,
>   runs database migrations, builds `dist/index.js`, and creates your accounts.
> - **The app needs the engine's build**, and your reverse proxy needs the app.
>
> So: **Wizard → Engine → Run the app**. Never in a different order.

---

## 2. Words you'll see, in plain English

Read these once. They make everything else easy.

| Word | What it really means |
| --- | --- |
| **VPS** | A computer you rent in a data centre that runs 24/7. You connect to it over the internet. |
| **SSH** | The secure "remote control" for your VPS. You type commands into it. |
| **root** | The super-administrator account on Linux. It can do anything, so be careful. |
| **Terminal / console** | The window where you type commands. |
| **Domain** | Your website's name, e.g. `arbitrade.example.com`. |
| **DNS / A record** | The internet's phonebook. An "A record" says "this domain lives at this server IP". |
| **IP address** | The server's numeric address, e.g. `203.0.113.10`. |
| **Port** | A numbered door on the server. `80`/`443` = websites, `22` = SSH, `3000` = where our app listens, `3306` = database. |
| **Control panel** | A web app that manages your server for you. Here: **aaPanel**. |
| **Nginx** | The web server / "receptionist" that answers web requests. |
| **Reverse proxy** | Nginx forwarding a request to another program (our Node app) instead of answering itself. |
| **PHP** | A programming language. Our **installer wizard** is written in PHP, so we need it — the app itself is not PHP. |
| **Node.js** | The language/runtime our actual application is written in. |
| **pnpm** | The tool that downloads the app's code libraries. Version **10.18.x** is required. |
| **PM2** | A "babysitter" that keeps our Node app running and restarts it if it crashes or the server reboots. |
| **MySQL / MariaDB** | The database — the filing cabinet for all records. |
| **SSL / HTTPS** | The padlock. Free SSL comes from "Let's Encrypt". |
| **`.env`** | A private text file holding secret settings (database password, keys). It must never be public. |
| **Wizard** | The friendly web page (`/installer/`) where you fill in the first-time settings. |
| **Engine** | The script that does the heavy lifting: installs, migrates, builds, creates accounts. |
| **Migration** | A tiny, ordered database change (like adding a new column) that the engine applies for you. |
| **Profile** | A choice at the start: `app` (no crypto) or `app-crypto` (with on-chain deposits). |
| **Worker** | An automatic background task inside the app (e.g. settle trades every 30 seconds). |
| **Reverse proxy hop** | How many middlemen sit between the visitor and the app. With aaPanel it is exactly **1**. |

---

## 3. Before you begin: the shopping list

### 3.1 The server

- **A VPS** running **Ubuntu 22.04 LTS or 24.04 LTS**.
- **RAM:** 2 GB minimum, **4 GB recommended** (a panel + the app + database + other
  domains add up, and the trading workers are memory-hungry). Add **swap** if you
  only have 2 GB.
- **A clean operating system.** aaPanel **requires** a fresh system with **no** Nginx,
  Apache, PHP, or MySQL already installed. If you already installed those, rebuild
  the server (or use a fresh image) before continuing.

> ⚠️ **Do not** run the manual `apt-get install nginx mariadb-server php8.2-fpm …`
> command from the repo's VPS guide. That guide is for servers **without** a panel.
> With aaPanel, the panel installs those programs for you. Installing both = two
> managers fighting over Nginx = the exact "conflict" you wanted to avoid.

### 3.2 The names (domains)

- Decide the domain for Arbitrade. **In our walkthrough that is the subdomain
  `my.coinki.org`** (the guide's `arbitrade.example.com` is only a placeholder).
- **Remember this pair:** domain `my.coinki.org` → site root `/www/wwwroot/my.coinki.org`
  (aaPanel names the folder after the domain by default). That folder is your
  **`APP_ROOT`**; every command in this guide runs inside it.
- In your domain registrar, create an **A record** pointing the subdomain at your
  server's IP.
- **Also create a record for `www`** (a second A record to the same IP, or a CNAME
  `www` → `my.coinki.org`) if you want `https://www.my.coinki.org` to work. Nginx and
  the SSL certificate are issued **per name**, so `www` is a separate name that needs
  its own DNS record *and* its own certificate entry. If `www` has no DNS record, only
  `https://my.coinki.org` will resolve — this is normal and does not affect the app.
  Verify DNS before requesting SSL:
  ```bash
  getent hosts my.coinki.org www.my.coinki.org   # each name you use must print an address
  ```
- DNS can take from minutes to a few hours to "propagate". **Wait** for it to work
  before requesting SSL (Phase 3).

### 3.3 The doors (firewall / security group)

Open only these ports in your server provider's firewall **and** in Ubuntu's own
firewall:

| Port | Why |
| --- | --- |
| `22` | SSH (remote control). |
| `80` | Plain web (needed to prove you own the domain for SSL). |
| `443` | Secure web (HTTPS). |
| *panel port* | The aaPanel login page (shown after install; **restrict to your IP**). |

### 3.4 The software (downloaded in Phase 4)

- The Arbitrade release file: **`arbitrade-universal-installer.zip`**.

### 3.5 Optional (only if you're doing crypto)

- **Alchemy account** (free tier) → an Ethereum **Mainnet** app URL
  `https://eth-mainnet.g.alchemy.com/v2/<KEY>`.
- **BitPay wallet** → a BTC receive address and an ETH receive address.
- **A clean, offline computer** for generating the crypto keys (Phase 10).
- A **mempool.space** (BTC) endpoint — no account needed. Default
  `https://mempool.space`.

---

## 4. Phase 1 — Install aaPanel

**Goal:** get the control panel running so you can manage the server from a web page
instead of memorising commands.

### Step 4.1 — Connect to your server

From your own computer's terminal:

```bash
ssh root@YOUR_SERVER_IP
```

Type the root password when asked. You are now "inside" the server. If you are not
already root, become root:

```bash
sudo -i
```

### Step 4.2 — Run the official aaPanel installer

Copy-paste this one command exactly (it downloads and runs aaPanel's official setup
script):

```bash
URL=https://www.aapanel.com/script/install_panel_en.sh && \
if [ -f /usr/bin/curl ]; then curl -ksSO $URL ; else wget --no-check-certificate -O install_panel_en.sh $URL; fi; \
bash install_panel_en.sh
```

**What happens:** the script installs aaPanel and its own Python runtime. It takes a
few minutes. **Do not close the terminal.**

### Step 4.3 — Save the login details

When it finishes, aaPanel prints something like:

```
Panel address: http://YOUR_SERVER_IP:PORT/RANDOM_PATH
username: xxxxxxxx
password: xxxxxxxxxxxx
```

**Write these down.** The "/RANDOM_PATH" makes the login page harder to find, which
is a small security bonus. If you lose them:

```bash
bt default          # show the panel address / username / password again
bt 5                # change the panel password
```

### Step 4.4 — Log in and tighten the panel

1. Open the printed address in your browser and log in.
2. **Turn on panel SSL** (so your own login is encrypted) and, if offered, restrict
   panel access to your IP address only.
3. Keep the panel port closed to everyone except you.

> 🧠 **Think of it this way:** the panel is now the "building manager". From here on,
> you will click buttons in the panel instead of typing most commands.

---

## 5. Phase 2 — Install the server software stack

**Goal:** install the parts Arbitrade sits on top of.

When you first log into aaPanel it offers a list of software. Install this set:

| Software | What to pick | Why |
| --- | --- | --- |
| **Web server** | **Nginx** | The receptionist; also does the reverse proxy. |
| **Database** | **MySQL 8.0** *(or MariaDB 10.11)* | The filing cabinet. |
| **PHP** | **8.2** | Runs the installer wizard. Enable the extensions `pdo_mysql`, `openssl`, `mbstring`, `json`. |
| **Node.js** | Version **22** | Runs the actual application. |
| **PM2** | latest | Keeps the Node app alive. |

### 5.1 — Which web server? Single **Nginx** (not Multi-WebServer)

aaPanel may ask you to choose between **"Multi-WebServer Hosting"** (installs
Nginx **+** Apache **+** OpenLiteSpeed together, and lets each site pick one) and a
**single** web server. **Choose the single one — Nginx.** Turn "Multi-WebServer
Hosting" **OFF**; do not install Apache or OpenLiteSpeed.

> 🧠 **Think of it this way:** the web server is the "receptionist" who answers
> visitors at the door. Arbitrade is a Node.js app that does not answer the door
> itself — it waits in a back room on a port (`127.0.0.1:3000`). Nginx is the
> receptionist that takes the visitor from the door to that back room. That trip
> is called a **reverse proxy**, and Nginx is the standard tool for it.

Why single Nginx here:

- **It does the reverse proxy Arbitrade needs.** Everything in this guide (SSL,
  the deny rules, Phase 7's proxy to `127.0.0.1:3000`) assumes one Nginx.
- **One Nginx hosts *all* your domains.** Nginx serves unlimited sites from a
  single instance — you add one "site" per domain and it routes by domain name.
  You do **not** need Apache to host several domains.
- **Fewer moving parts = fewer conflicts** (your goal). The multi mode installs
  Apache too; it auto-starts, is hard to turn off, and just adds an extra proxy
  hop and RAM/CPU use for no benefit.

> ⚠️ **Decide now.** aaPanel can change the web server later, but when you switch
> Apache ↔ Nginx the **existing site configs do not carry over** — you must
> recreate every site. Starting on single Nginx avoids that entirely.

**The only reason to pick Multi + Apache:** a *different* domain on this server is
a legacy PHP site that genuinely needs **`.htaccess`** files (`.htaccess` is
Apache-only). If none of your other sites needs `.htaccess`, you never need
Apache. If exactly one does, multi mode lets that one site use Apache while
Arbitrade and everything else stay on Nginx.

Where to find them in the panel:

- The first-login wizard lets you pick the web server + database + PHP in one go.
- **App Store** (left menu) → search **"Node.js"** / **"PM2"** and install them.

**Verify each piece is installed** (these commands just print versions):

```bash
nginx -v
mysql --version
php -v
node -v          # should be v22.x or at least v20+
pnpm -v          # should be 10.18.x
```

If `node` or `pnpm` is "command not found", add the panel's Node/PM2 bin folder to
your path. aaPanel typically stores Node here (the exact number varies):

```bash
ls /www/server/nodejs/            # see the folder name, e.g. v22.11.0
export PATH=/www/server/nodejs/vXX.XX.X/bin:$PATH
```

Add that `export` line to `/root/.bashrc` so it persists. Then enable pnpm 10.18.x:

```bash
corepack enable
corepack prepare pnpm@10.18.0 --activate
```

> 🧠 **Why pnpm 10.18.x exactly?** The project ships a "lockfile" that pins exact
> library versions. Using the pinned pnpm guarantees you install the *same* versions
> the project was tested with. Wrong pnpm = the installer refuses to run.

> ⚠️ **Installing Node/pnpm for your *shell* is not enough.** The wizard runs *as PHP*,
> and PHP does not see `/www/server/nodejs` by default. §7.1 shows how to make PHP able
> to run `node`/`pnpm` **and** install `node_modules` — do it before opening the wizard.

---

## 6. Phase 3 — Create the Arbitrade website, database and SSL

**Goal:** tell the panel "this domain is Arbitrade" and give it a place to store data.

### Step 6.1 — Create the website

In aaPanel:

1. **Website → Add site**.
2. **Domain:** `my.coinki.org`  *(the guide's `arbitrade.example.com` placeholder)*.
3. **Root directory:** leave the panel default — `/www/wwwroot/my.coinki.org`
   *(this is your `APP_ROOT`; it will hold the code). **Write this exact path down**,
   because every later command uses it.*
4. **PHP version:** **8.2** (needed for the wizard).
5. Create.

> 🔒 **ORDER MATTERS:** the **Root directory** you set here is the folder you upload the
> code into (Phase 4) and the folder every command `cd`s into. It does **not** have to be
> named `arbitrade` — it just has to match the code folder exactly. For us that means
> `/www/wwwroot/my.coinki.org` everywhere the guide shows `/www/wwwroot/arbitrade`.

### Step 6.2 — Create the database

1. **Database → Add database**.
2. Name: `arbitrade_db`. User: `arbitrade_user` (the panel creates a strong password).
3. **Set the character set / collation to `utf8mb4` / `utf8mb4_unicode_ci`.**
4. **Copy the exact database name, user, and password into a safe place** — the
   wizard will ask for them.

> ⚠️ **The database must be `utf8mb4`.** Every table is created without an explicit
> charset, so it inherits the database default. If the database is created as **`utf8`**
> (MySQL 8 calls it **`utf8mb3`**), migrations fail part-way with
> `ER_COLLATION_CHARSET_MISMATCH: COLLATION 'utf8mb4_unicode_ci' is not valid for
> CHARACTER SET 'utf8mb3'`. The wizard now repairs an **empty** database automatically and
> otherwise stops before any migration runs, but setting it correctly here avoids the
> whole problem. To fix an existing one:
>
> ```sql
> SELECT @@character_set_database;   -- must print utf8mb4
> -- empty database, nothing to keep:
> DROP DATABASE `arbitrade_db`;
> CREATE DATABASE `arbitrade_db` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
> -- or keep the data and convert it:
> ALTER DATABASE `arbitrade_db` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
> ```
>
> (To convert existing tables too, generate the statements and run them:
> `SELECT CONCAT('ALTER TABLE \`', table_name, '\` CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;') FROM information_schema.tables WHERE table_schema='arbitrade_db' AND table_type='BASE TABLE';`)

### Step 6.3 — Turn on HTTPS (SSL)

1. **Website → arbitrade.example.com → SSL → Let's Encrypt**.
2. Request the certificate and enable **Force HTTPS**.

> 🔒 **ORDER MATTERS:** SSL "Let's Encrypt" proves you own the domain by visiting it
> on port 80. So your DNS (Phase 3.2) must already point at this server, and port 80
> must be open, before this step will succeed.

---

## 7. Phase 4 — Put the code on the server

**Goal:** upload the Arbitrade release into `/www/wwwroot/arbitrade`.

1. In the panel: **Files** → navigate to `/www/wwwroot/arbitrade`.
2. Upload `arbitrade-universal-installer.zip`.
3. Right-click the uploaded file → **Unzip** (extract **in place**, so files like
   `package.json`, `installer/`, `server/` sit directly inside `/www/wwwroot/arbitrade`).
4. Confirm the layout with the panel's file manager, or:

```bash
ls /www/wwwroot/arbitrade
# you should see: installer/  server/  scripts/  package.json  pnpm-lock.yaml  .env.example  ...
```

> 🧠 **"Private application root."** We are deliberately putting the code in a folder
> whose contents should **not** be downloadable by the public. Later (Phase 8) we
> make sure a web visitor can only reach the app through the reverse proxy, never the
> raw files.

### 7.1 — Install the JavaScript dependencies and make Node visible to PHP (do this BEFORE the wizard)

The wizard (Phase 5) will **not unlock** until two things are true: PHP itself can run
`node --version` and `pnpm --version`, and `node_modules` already exists. Do this now:

```bash
cd /www/wwwroot/arbitrade
export PATH=/www/server/nodejs/vXX.XX.X/bin:$PATH   # your real Node folder (Phase 2)
corepack enable
corepack prepare pnpm@10.18.0 --activate
pnpm install --frozen-lockfile                      # creates node_modules/.modules.yaml
```

Then give **PHP-FPM** the same paths, because PHP runs as the `www` user and does
**not** see `/www/server/nodejs` by default. Edit the PHP-FPM pool config, then restart PHP:

```ini
# file: /www/server/php/84/etc/php-fpm.d/*.conf   (adjust 84 → your PHP version)
env[PATH] = /www/server/nodejs/vXX.XX.X/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
env[ARBITRADE_NODE_BINARY] = /www/server/nodejs/vXX.XX.X/bin/node
env[ARBITRADE_PNPM_BINARY] = /www/server/nodejs/vXX.XX.X/bin/pnpm
```
```bash
systemctl restart php-fpm-84        # or App Store → PHP → Restart in the panel
```

Don't want to edit PHP config? Symlink instead and ensure `proc_open` is not disabled:
```bash
ln -sf /www/server/nodejs/vXX.XX.X/bin/node /usr/local/bin/node
ln -sf /www/server/nodejs/vXX.XX.X/bin/pnpm /usr/local/bin/pnpm
```

> 🔒 **Why this must happen before the wizard?** The wizard's "Launch readiness scan"
> runs as PHP and blocks on three terminal-only items: **Node.js runtime**, **pnpm**,
> and **Dependencies installed** (`node_modules/.modules.yaml`). If any shows ✕, the
> wizard stays locked and Next/submit stay disabled. `pnpm` must be exactly **10.18.x**.

---

## 8. Phase 5 — Run the browser wizard (Mission 01–03)

**Goal:** produce the private `.env` and `.installer-bootstrap.json` files. This is
the **only** step that creates them.

Open:

```
https://arbitrade.example.com/installer/
```

The wizard shows a **Launch readiness scan** — a preflight it runs *as PHP*. It stays
locked until every required item is green: **PHP 8.2+**; the extensions `pdo_mysql`,
`openssl`, `json`, `mbstring`; a **writable** app root; `package.json` + `pnpm-lock.yaml`;
**Node.js 20+**; **pnpm 10.18.x** (PHP must be able to *execute* both); and
**`node_modules` installed**. The last three are exactly what §7.1 sets up — if any shows
✕, redo §7.1 and reload. ("Production build" stays a `!`, not an ✕ — it builds in Phase 6.)

Then complete the three "missions":

### Mission 01 — Choose your path

- **Deployment type:**
  - **Fresh installation** — for a brand-new, empty database. *(This is the normal
    first-time choice.)*
  - **Restore / migrate existing database** — only if you already imported a backup.
- **Installation profile:**
  - **`app`** — application only (no on-chain crypto).
  - **`app-crypto`** — application **plus** the BTC/ETH/USDT deposit wallet.

> 🧠 Pick `app-crypto` only if this server will watch on-chain deposits. Both profiles
> install the same app; the difference is whether the crypto wallet is wired in.

### Mission 02 — Connect the system

- **Public app URL:** `https://arbitrade.example.com` (it may prefill this; if it's
  blank, type it in — never use `localhost`).
- **Node port:** `3000`.
- **Database:** host `127.0.0.1`, port `3306`, and the name/user/password from
  Step 6.2.

> 🔒 **"Original TOTP encryption key" is greyed-out on purpose.** On **Fresh
> installation** the wizard *generates* a brand-new 32-byte key itself and saves it to
> `.env` — you do **not** paste anything, so leave the field disabled and click Next.
> It only switches on if you choose **Restore / migrate existing database**, and then you
> **must** enter the *original* key from the old server (64 hex characters or base64),
> or already-enrolled authenticator (2FA) secrets can't be decrypted. **Keep the key that
> ends up in `.env` backed up forever** — losing it breaks enrolled 2FA.
>
> **Where the key comes from:**
> - **Restoring an existing database** → take it from the *old* server's `.env`, or from
>   your backup: `grep TOTP_ENCRYPTION_KEY /old/path/.env`. It must be the *same* key that
>   was used before, or the old 2FA secrets stay unreadable.
> - **Generating a new one** (only valid when the database has **no** enrolled
>   authenticators — i.e. a genuinely new deployment): `openssl rand -hex 32` (64 hex) or
>   `openssl rand -base64 32`. A freshly generated key **cannot** decrypt secrets that
>   were encrypted with a different key.

### Mission 03 — Secure your access

- **Administrator** email + password.
- **Customer** email + password.
- They **must be different** from each other.

Submit. The wizard verifies the database, records the table list into the protected
bootstrap file, writes `.env`, and **prints the exact command to run next**.

> ⚠️ **Security note (why this is safe):** the wizard **never** asks for your crypto
> seed or private keys. Only public, watch-only keys ever touch the server, and those
> are added later, offline (Phase 10).

If the wizard can't detect your public URL automatically, that's fine — just type it
manually. (This is common when a proxy sits in front; with aaPanel it usually detects
HTTPS correctly.)

---

## 9. Phase 6 — Run the installer engine

**Goal:** install libraries, run all database migrations, build the app, and create
your accounts.

In the panel, open a **Terminal** (or SSH back in) and run **exactly** the command the
wizard printed. For a fresh install with crypto:

```bash
cd /www/wwwroot/arbitrade
bash installer/install.sh --fresh-install --profile=app-crypto
```

For an already-imported database (only if you chose "restore"):

```bash
bash installer/install.sh --existing-database --confirm-existing-migrations --profile=app-crypto
```

> ⚠️ **The `--profile` value MUST match what you selected in Mission 01.** If you chose
> **Application only**, use `--profile=app` — or simply **omit `--profile`** and the
> wizard's saved choice is used automatically. Passing a profile that differs from the
> wizard's makes the engine stop with *"The selected installation profile does not match
> the profile saved by the web wizard."* See what was saved with:
>
> ```bash
> grep -o '"profile":"[^"]*"' .installer-bootstrap.json
> ```

The wrapper checks Node.js 20+, pnpm 10.18.x, your `.env`, and the wizard bootstrap,
then delegates to the real engine (`installer/run-install.mjs`).

### What the engine does, stage by stage (so you can follow the output)

1. Validates Node.js, pnpm, `NODE_ENV=production`, and the private `.env`.
2. Ensures a session secret exists.
3. Confirms no install lock / no half-finished install is present.
4. Reads the wizard bootstrap and **re-checks the database table list** (it stops if
   the database changed since the wizard ran — a safety net).
5. Installs locked dependencies (`pnpm install --frozen-lockfile`).
6. Runs **all** migrations: main, portal, mining, reward rates, worker schema — then
   verifies the worker schema.
7. Builds the production app (`pnpm build` → `dist/index.js`).
8. **Fresh installs only:** creates the admin and customer accounts in **one**
   transaction (so you never get a half-created pair).
9. **`app-crypto` only:** prints a crypto-readiness report and the offline key-ceremony
   next steps.
10. Writes the install lock and removes the temporary bootstrap/marker files.

If it fails, it **fails closed**: it leaves a private marker that blocks a blind
re-run, so you can inspect the exact failed stage. (See §17 for recovery.)

> 🧠 **Migrations are the scary-looking part but they're automatic.** Think of them as
> a neat numbered list of small database edits, applied in order. The engine handles
> them; you don't type SQL.

---

## 10. Phase 7 — Start the app and connect the domain

**Goal:** run Arbitrade under PM2 and let Nginx send visitors to it.

### Step 10.1 — Create the Node project in aaPanel

In aaPanel: **Website/Node project → Node Project → Add project**.

- **Project directory:** `/www/wwwroot/arbitrade`
- **Package manager:** `pnpm`
- **Start command:** `pnpm start`
- **Node version:** 22

> 🔒 **ORDER MATTERS — use `pnpm start`, not `node dist/index.js`.** The `start`
> script runs the guarded migrations and a worker-schema check **before** launching
> the app, and it loads your `.env` automatically. Jumping straight to
> `dist/index.js` skips those safety checks.

### Step 10.2 — Point the domain at the app (reverse proxy)

In aaPanel: **Website → arbitrade.example.com → Reverse Proxy → Add**.

- **Proxy target:** `http://127.0.0.1:3000`

Now `https://arbitrade.example.com` reaches the Node app through Nginx, with the SSL
padlock handled by Nginx.

### Step 10.3 — Confirm it's alive

```bash
curl -fsS http://127.0.0.1:3000/api/health
# expect: {"status":"ok"}
```

If that works but the browser doesn't, the issue is between Nginx and the app —
recheck the reverse-proxy target and that the Node project is running in the panel.

---

## 11. Phase 8 — Lock the doors (remove the wizard, hide secrets)

**Goal:** make sure a random visitor cannot download your secrets or re-run the
installer. **Do not skip this.** Until now, the site was set up to serve PHP (for the
wizard) from a folder that also contains your source code and `.env`.

1. **Ensure the site is proxying `/` to Node** (done in Phase 7). This means raw
   files in the app root are no longer served directly.
2. **Deny the wizard and dotfiles.** In the panel: **Website → arbitrade.example.com →
   Config / Nginx config**, and add these rules **above** the general handling:

   ```nginx
   location ^~ /installer/ { deny all; return 404; }
   location ~ /\.(env|git|installer-bootstrap\.json|configured) { deny all; return 404; }
   ```

   Save and reload Nginx.

3. **Verify** — check from a terminal (or your browser). Because the site is a **pure
   reverse proxy**, Nginx answers `/.env`, `/installer/` and other secret paths with
   the deny rules above (404). Any other unknown path is handed to the Node app, which
   serves its normal HTML shell — the real file on disk is **never** served:

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' https://my.coinki.org/.env            # 404
   curl -s -o /dev/null -w '%{http_code}\n' https://my.coinki.org/installer/      # 404
   curl -s -o /dev/null -w '%{http_code}\n' https://my.coinki.org/installer/index.php  # 404
   curl -s -o /dev/null -w '%{http_code}\n' https://my.coinki.org/.git/config     # 404
   # /package.json returns 200, but it is the app's HTML shell (Content-Type: text/html),
   # never the real package.json file. Confirm with:
   curl -sI https://my.coinki.org/package.json | grep -i content-type            # text/html
   ```

   > 🧠 **Why `/package.json` is `200` and not `404`.** It only *looks* like a file
   > path. In a reverse-proxy setup the request goes to the Node app, which replies
   > with its index page for unknown routes (a single-page-app fallback). The bytes on
   > disk are never read, so nothing leaks. What must **never** happen is a
   > `Content-Type: application/json` body here — that would mean a raw file download.

> 🧠 **Why not just delete the `installer/` folder?** Because it isn't only the wizard
> — it also holds the tools you use later (`pnpm installer:verify`,
> `installer:diagnose`, recovery helpers, and future database work). Denying it in
> Nginx keeps the tools on the server while hiding them from the internet.

The wizard also **locks itself** automatically once `.env` exists, but we don't rely
on that alone.

---

## 12. Phase 9 — Set up the admin area

**Goal:** turn on the things the installer deliberately leaves for you to configure
after first login.

Sign in as the **administrator** at `https://arbitrade.example.com`, then:

### 12.1 Email (do this first)

**Communications → Email & SMTP Settings** → choose a provider (SendGrid, Amazon SES,
local relay, etc.), enter credentials, and **send a test email**.

> 🧠 The installer never configures email on purpose — it doesn't want your email
> password sitting in an install log or the wizard.

### 12.2 Trading rules

**Trade Settings** — here you define how the business behaves. Nothing is hard-coded;
whatever you set here is what the platform uses:

- Capital policy (how much each opportunity requires).
- Profit-percentage bounds (the contractual return range).
- Platform fee rate.
- Trade duration / countdown.
- Wallet priority order (which wallet to draw from first).
- Enable flags for the features you want live.

### 12.3 Workers health

**Trade Settings → Worker Health & Recovery** — confirm the background tasks show
**live heartbeats**. These workers (settlement, notifications, mining, popup cleanup,
etc.) run **inside** the Node process; you never create cron jobs for them.

Quick source-level check from the terminal:

```bash
cd /www/wwwroot/arbitrade
pnpm installer:verify-workers
```

### 12.4 Optional integrations

**Integrations → API Keys** — add only what you use (AI assistant, image generation,
transcription, Google Maps, government tender feeds). These are optional; leave blank
to disable.

### 12.5 Proxy hop setting (important with aaPanel)

Edit `.env` (in `/www/wwwroot/arbitrade`) so the app trusts exactly one proxy —
aaPanel's Nginx:

```bash
TRUST_PROXY_HOPS=1
```

Then **restart** the Node project in the panel. Double-check too that:

```bash
PUBLIC_APP_URL=https://arbitrade.example.com
PORT=3000
```

> ⚠️ Leave `TRUST_PROXY_HOPS=0` if you cannot verify the proxy chain. Setting it wrong
> tells the app to trust forwarded headers that a stranger could fake.

### 12.6 OAuth (optional)

If you enable Google/Microsoft sign-in: the app shows the **callback URLs** it
expects. Register those exact URLs in the Google Cloud / Microsoft Entra consoles,
then test sign-in.

---

## 13. Phase 10 — Set up crypto the safe way

**Only for `app-crypto`.** Skip this whole phase if you chose `app`.

There are two separate programs, and the split is a security feature:

| Program | Where it runs | What it can do |
| --- | --- | --- |
| **Watcher (Program A)** | On the web server, inside the app | **Only** create addresses and notice deposits. It can **never** spend. |
| **Sweeper (Program B)** | A separate, hardened process reached only by SSH tunnel | Moves funds to BitPay. This is where the seed is used. |

### 13.1 The offline key ceremony (do this on a clean, offline computer)

On a **computer that is not connected to the internet** (or with the network off),
inside a copy of this repo:

```bash
pnpm crypto:keys generate
```

This prints a fresh **seed** (12 or 24 words) and writes a **watch-only bundle** to
`.crypto-deposit/xpub.json`.

- **Write the seed on paper or metal — two copies, in two separate places.** This is
  the master key to your funds. If you lose it, you lose the money. If someone else
  sees it, they can take the money.
- The seed is **never** stored on the server.

Carry **only the bundle** (no seed) to the server, then on the server:

```bash
cd /www/wwwroot/arbitrade
pnpm crypto:keys import     # saves the bundle with strict permissions (file 0600, folder 0700)
pnpm crypto:keys verify     # derives addresses and compares to the database — must print "verify OK"
```

### 13.2 Tell the watcher where to look

Add these **non-secret** endpoints to `.env` on the server, then restart the Node
project:

```bash
CRYPTO_DEPOSIT_BTC_API=https://mempool.space
CRYPTO_DEPOSIT_ALCHEMY_URL=https://eth-mainnet.g.alchemy.com/v2/<YOUR_KEY>
```

(For test runs, point these at signet/testnet4 and Ethereum Sepolia instead.)

### 13.3 Check readiness

```bash
pnpm crypto:drills --phase preflight   # read-only: settings, files, addresses
pnpm crypto:keys verify                # must print "verify OK"
```

The watcher stays **idle** until every piece is in place. That's expected.

### 13.4 The offline sweeper (moving funds to BitPay)

The sweeper is its own process, bound to `127.0.0.1:8787` only. You reach its web UI
through an SSH tunnel from your own computer:

```bash
# on YOUR computer
ssh -N -L 8787:127.0.0.1:8787 user@YOUR_SERVER_IP
# then open http://127.0.0.1:8787
```

Server-side settings it needs (in `.env`):

| Setting | Purpose |
| --- | --- |
| `SWEEPER_CONFIG_FILE` | Protected JSON (default `.crypto-deposit/sweeper.json`, mode `600`) with your **BitPay BTC and ETH addresses** and the network. |
| `SWEEPER_PASSWORD` | Sweeper login password. |
| `SWEEPER_TOTP_SECRET` | Base32 authenticator secret (same style of 2FA as the admin portal). |
| `SWEEPER_GAS_ADDRESS` | Public address of the USDT gas wallet. |
| `SWEEPER_REQUIRE_HARDENING=1` | Refuse to start unless the host is hardened (core dumps disabled). |

Example `.crypto-deposit/sweeper.json` (`chmod 600`):

```json
{
  "version": 1,
  "network": "mainnet",
  "walletLabel": "BitPay treasury",
  "destinations": { "BTC": "bc1q…", "ETH": "0x…" }
}
```

To sweep: log in with password + 2FA, open the preview, **retype the first and last
6 characters** of both destinations, then type the **seed** (and the gas-wallet key
for USDT). The tool derives every address from the seed and **aborts if anything does
not match**, broadcasts on success, prints the transaction IDs, and wipes the seed
from memory.

### 13.5 Practice before real money

```bash
pnpm crypto:drills                         # guided tour (safe phases)
pnpm crypto:drills --run-cycle             # actually poll during watch phases
pnpm crypto:drills --phase mainnet --network mainnet --confirm-mainnet
```

Do **testnet drills first** (signet → Sepolia): send a small test amount and confirm
**detect → notify → credit → sweep**. Only after all drills pass: deploy mainnet keys,
accept a **tiny** real amount, then increase to a controlled size.

### 13.6 Hardening checklist (before real coins)

- [ ] Only ports 80/443 are public; database, sweeper, and SSH are not internet-facing.
- [ ] SSH is key-only; the sweeper needs password + authenticator code.
- [ ] Automatic security updates are enabled.
- [ ] A separate Linux user per program (`arbitrade-web`, `arbitrade-sweeper`).
- [ ] `.env` and `sweeper.json` are `600`; their folders are `700`.
- [ ] No core dumps and no swap for the sweeper.
- [ ] Encrypted backups that contain **no keys**.
- [ ] The seed is **never** typed on the internet-facing host.

---

## 14. Phase 11 — Host more domains on the same server

**Goal:** add your other websites without breaking Arbitrade.

Because aaPanel is the single manager of Nginx/MySQL/SSL, adding domains is clean:

1. **Website → Add site** for each new domain (own root, own PHP version or static).
2. Create a **separate database** for each site (**Database → Add database**).
3. **SSL → Let's Encrypt** for each domain.
4. Do **not** point their roots at `/www/wwwroot/arbitrade` and do not reuse
   Arbitrade's database or Node port (`3000`).

> 🔒 **The one rule that prevents conflicts:** **aaPanel owns Nginx.** Anyone or
> anything else that edits Nginx (like the repo's `installer/vps-setup.sh`) will
> fight with the panel. So for a panel server, **never run `vps-setup.sh`**, and don't
> install a second web server.

Each site gets its own Nginx config that aaPanel manages centrally, so two domains
on port 443 coexist and Nginx picks the right one by the domain name.

---

## 15. Phase 12 — Final verification and sign-off

Run these from the app root (`cd /www/wwwroot/arbitrade`):

```bash
pnpm installer:verify          # runtime, package, DB, tables, admin, migrations, build, locks, /api/health
pnpm installer:diagnose        # read-only: versions, start command, build, env presence, listener, health, DB SELECT 1
pnpm installer:verify-workers  # worker wiring + worker schema
pnpm installer:runtime         # start command + local /api/health
curl -fsS https://arbitrade.example.com/api/health   # {"status":"ok"}
```

These never print database URLs, passwords, or tokens. A `NOT READY` result exits
non-zero. Health **cannot** pass until the app has been started (Phase 7).

Then tick the master checklist in [Appendix C](#21-appendix-c--final-checklist-print-this).

---

## 16. Phase 13 — Updating Arbitrade from GitHub

**Goal:** push a change to GitHub, then pull it onto the server safely, whenever you
want.

The repo ships a **server-side, on-demand "pull latest"** tool. You control it from
the server; GitHub never reaches into your server. It:

- fetches **only** the `main` branch from `origin`,
- compares the **local** commit with the **latest** commit (a "commit number"/SHA),
- deploys **only** when it is a safe **fast-forward** on a **clean** tree,
- is a **no-op** when your server is already up to date,
- **refuses** a dirty tree (never overwrites your edits) and **refuses**
  non-fast-forwards (never merges/forces),
- uses a **lock file** so two runs can't overlap,
- if install or build fails, **rolls the code back** to the previous commit and leaves
  the running service untouched.

### 16.1 The two commands

```bash
cd /www/wwwroot/arbitrade

# 1) Read-only: is an update available? (changes nothing)
pnpm deploy:pull

# 2) Apply it
node scripts/pull-deploy.mjs --apply --service=none
```

> 🔒 **ORDER MATTERS — why `--service=none`.** On a panel server, **PM2 (aaPanel)**
> restarts the app, not systemd. `--service=none` tells the script to skip the systemd
> restart; afterwards you click **Restart** on the Node project in the panel (or let
> PM2 pick it up).

### 16.2 Optional: a safety-net timer

On-demand is the main mode. If you also want the server to *check* periodically, add
a systemd timer that calls the same script (it exits instantly when there's nothing
new). See
[README → Pulling updates from GitHub](./README.md#pulling-updates-from-github-on-demand-deploy).

Keep the checkout on `main`, and **never edit source files directly on the server** —
edit on your computer, push to GitHub, and pull on the server.

---

## 17. Phase 14 — Backups, recovery, and "what if it breaks?"

### 17.1 Backups (set these up before you need them)

- **Database:** schedule regular `mysqldump` backups (aaPanel has a Cron feature), and
  **encrypt** them. Crypto backups must contain **no keys**.
- **`.env`:** keep an offline copy. It holds stable cryptographic keys; losing the
  authenticator-encryption key (`TOTP_ENCRYPTION_KEY`) can make enrolled 2FA codes
  unreadable.
- **Files:** back up `/www/wwwroot/arbitrade` (the code + `.crypto-deposit/` bundle).

### 17.2 If an install is interrupted

Do **not** delete locks or re-run blindly. The engine leaves a marker and blocks
re-runs **on purpose**. Run the read-only reports:

```bash
cd /www/wwwroot/arbitrade
pnpm installer:recovery-report      # last recorded stage; marker/bootstrap/lock state
pnpm installer:migration-recovery   # read-only tracker/schema signals
```

Then, before any retry: take and verify a backup, inspect the exact failed stage,
compare the migration SQL with the real schema, and write down an approved recovery
plan. A missing tracker means **unknown**, not "never ran". See
[README → Controlled recovery decision procedure](./README.md#controlled-recovery-decision-procedure).

### 17.3 Golden "never do this" rules

- Never run **fresh-install** mode against a database that already has data.
- Never delete `.configured` or `installer/.installed` to force a reinstall.
- Never leave `/installer/` publicly reachable.
- Never run `vps-setup.sh` on a panel server.
- Never type the crypto seed into the wizard or on the public host.

---

## 18. Troubleshooting playbook

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Wizard page shows PHP warnings / 500 | Wrong PHP version or missing extensions | In the panel, set the site's PHP to **8.2** and enable `pdo_mysql`, `openssl`, `mbstring`, `json`. |
| "pnpm 10.18.x is required" | Wrong pnpm | `corepack prepare pnpm@10.18.0 --activate`. |
| `node`/`pnpm` not found | Panel Node bin not on PATH | `export PATH=/www/server/nodejs/vXX.XX.X/bin:$PATH` (persist in `/root/.bashrc`). |
| Wizard scan shows **Node.js runtime ✕** *(even though `node -v` works in SSH)* | PHP-FPM can't execute `node` — it's not on PHP's PATH, or `proc_open` is disabled | Do **§7.1**: set `env[PATH]` + `env[ARBITRADE_NODE_BINARY]` in the PHP-FPM pool config and restart PHP; confirm `proc_open` isn't in `disable_functions`. |
| Wizard scan shows **pnpm ✕** | `pnpm` not reachable by PHP, or not exactly 10.18.x | `corepack enable && corepack prepare pnpm@10.18.0 --activate`, then point `env[ARBITRADE_PNPM_BINARY]` at the shim (**§7.1**). |
| Wizard scan shows **Dependencies installed ✕** | `pnpm install --frozen-lockfile` hasn't been run in the app root | `cd /www/wwwroot/arbitrade && pnpm install --frozen-lockfile` (**§7.1**), then reload the wizard. |
| Database connection fails | Wrong host/name/user/password or missing grants | Recheck the wizard's DB fields against Phase 6.2; host is usually `127.0.0.1`. |
| Fresh mode says "tables exist" | The database isn't empty | Use a new empty database, or restore data and use *existing* mode. |
| `/api/health` fails | App not running, wrong `PORT`, or no build | Restart the Node project; confirm `PORT=3000`; rebuild with `pnpm build` if `dist` is missing. |
| Site shows 502 Bad Gateway | Nginx can't reach the app | Check the reverse-proxy target is `http://127.0.0.1:3000` and the Node project is running. |
| `/installer/` still opens after setup | Deny rule not applied | Add the Nginx deny rules from Phase 8 and reload. |
| Can download `/.env` | Site still serving raw files | Make the site pure reverse proxy; re-check Phase 8 verification list. |
| Emails not sending | SMTP not configured | Communications → Email & SMTP Settings → test. |
| Crypto watcher idle | Endpoints/keys missing | Set `CRYPTO_DEPOSIT_*`, run `crypto:keys verify`, restart the app. |

Logs to look at:

```bash
# app logs (if PM2 directly)
pm2 logs
# nginx logs
tail -n 100 /www/wwwlogs/arbitrade.example.com.error.log
```

---

## 19. Appendix A — Glossary

- **A record** — DNS entry mapping a domain name to an IP address.
- **app / app-crypto** — installer profiles: application only, or application + crypto wallet.
- **bootstrap** — `.installer-bootstrap.json`; the wizard's one-time record of your DB state.
- **corepack** — a tool that pins package-manager versions (used to get pnpm 10.18.x).
- **fast-forward** — a Git update that only adds new commits on top; no merge, no conflict.
- **Hop / TRUST_PROXY_HOPS** — how many trusted middlemen sit in front of the app.
- **Let's Encrypt** — a free service that issues SSL certificates.
- **Migration** — an ordered, automated database change.
- **pm2** — process manager that keeps Node apps running and restarts them on boot/crash.
- **reverse proxy** — Nginx forwarding requests to another app instead of answering itself.
- **SHA / commit number** — the unique fingerprint of a specific code version.
- **seed** — the master secret of a crypto wallet; stored on paper, never on the server.
- **xpub** — a **watch-only** public key bundle: can see addresses, cannot spend.
- **worker** — an automatic background task running inside the app process.

---

## 20. Appendix B — Command cheat-sheet

```bash
# --- Server basics ---
ssh root@YOUR_SERVER_IP
sudo -i

# --- aaPanel ---
# install:
URL=https://www.aapanel.com/script/install_panel_en.sh && \
if [ -f /usr/bin/curl ]; then curl -ksSO $URL ; else wget --no-check-certificate -O install_panel_en.sh $URL; fi; \
bash install_panel_en.sh
bt default          # show panel info
bt 5                # change panel password

# --- Runtime versions ---
node -v
pnpm -v
export PATH=/www/server/nodejs/vXX.XX.X/bin:$PATH
corepack enable && corepack prepare pnpm@10.18.0 --activate

# --- Install the app (from /www/wwwroot/arbitrade) ---
bash installer/install.sh --fresh-install --profile=app-crypto
bash installer/install.sh --existing-database --confirm-existing-migrations --profile=app-crypto

# --- Verify ---
pnpm installer:verify
pnpm installer:diagnose
pnpm installer:verify-workers
pnpm installer:runtime
curl -fsS https://arbitrade.example.com/api/health

# --- Crypto ---
pnpm crypto:keys generate      # OFFLINE machine
pnpm crypto:keys import        # on the server (bundle only)
pnpm crypto:keys verify
pnpm crypto:drills --phase preflight

# --- Updates from GitHub ---
pnpm deploy:pull
node scripts/pull-deploy.mjs --apply --service=none

# --- Recovery (read-only) ---
pnpm installer:recovery-report
pnpm installer:migration-recovery
```

---

## 21. Appendix C — Final checklist (print this)

**Server & panel**
- [ ] Fresh Ubuntu 22.04/24.04 (no pre-existing Nginx/PHP/MySQL).
- [ ] aaPanel installed; login saved; panel SSL on; panel port restricted to my IP.
- [ ] Stack installed: Nginx, MySQL 8/MariaDB, PHP 8.2 (`pdo_mysql`, `openssl`, `mbstring`, `json`), Node.js 22, PM2.
- [ ] Node.js 20+ and pnpm 10.18.x verified **and reachable by PHP-FPM**; `node_modules` installed (§7.1).

**Domain, database, SSL**
- [ ] DNS A record points at the server.
- [ ] Website created with root `/www/wwwroot/arbitrade`, PHP 8.2.
- [ ] Database `arbitrade_db` + dedicated user created; credentials saved.
- [ ] SSL (Let's Encrypt) issued and HTTPS forced.

**Install**
- [ ] Wizard completed (Missions 01–03); profile chosen.
- [ ] Engine ran to completion (`--profile=...`).
- [ ] `pnpm installer:verify`, `installer:diagnose`, `/api/health` all pass.
- [ ] `/installer/` denied; `/.env` and `/.git/config` return 404; `/package.json` returns the app's HTML shell (`text/html`), never the real file.

**App & domain**
- [ ] Node project created with start command `pnpm start`, under PM2.
- [ ] Reverse proxy `https://arbitrade.example.com → http://127.0.0.1:3000`.
- [ ] `TRUST_PROXY_HOPS=1`, `PUBLIC_APP_URL` and `PORT` correct.

**Admin**
- [ ] Email configured and test sent.
- [ ] Trade settings set (capital policy, profit bounds, fee, duration, wallet priority, flags).
- [ ] Worker health shows live heartbeats.
- [ ] Optional integrations/OAuth configured or left disabled.

**Crypto (`app-crypto` only)**
- [ ] Seed stored on paper — two locations.
- [ ] Watch-only bundle imported; `crypto:keys verify` prints OK.
- [ ] `CRYPTO_DEPOSIT_BTC_API` and `CRYPTO_DEPOSIT_ALCHEMY_URL` set.
- [ ] Sweeper configured + hardened; SSH-tunnel access tested.
- [ ] Testnet drills recorded.
- [ ] Hardening checklist complete.

**Hosting more domains**
- [ ] Each extra domain added as its own site/DB/SSL.
- [ ] No second web server or `vps-setup.sh` used.

**Updates & safety**
- [ ] `pnpm deploy:pull` works; `--apply --service=none` + panel restart understood.
- [ ] Database + `.env` backups scheduled and encrypted.
- [ ] Recovery reports understood.

---

## 22. Appendix D — Verified end-to-end run (`my.coinki.org`)

This appendix records a **complete, real installation that finished successfully**, so
you can see exactly what "done" looks like and repeat it. Everything below was run on
a fresh server and produced a fully accessible HTTPS site with the application running.

### 22.1 What was installed

| Item | Value used in this run |
| --- | --- |
| Server | Fresh Ubuntu (aaPanel v8) |
| Public IP | `96.44.136.53` |
| Domain (site) | `my.coinki.org` (Cloudflare-proxied) |
| Site root (`APP_ROOT`) | `/www/wwwroot/my.coinki.org` |
| Web server | Nginx (single web server) |
| Database | MySQL/MariaDB, fresh DB `coinki_portal` (created by the installer) |
| PHP | 8.5 CLI (only to run the wizard; the site itself is not PHP) |
| Node | v22.24.0 |
| pnpm | 10.18.0 |
| PM2 | 7.1.4 (process `coinki-portal`) |
| Install profile | `app-crypto` |
| Admin account | `admin@coinki.org` |
| Customer account | `info@coinki.org` |
| `PUBLIC_APP_URL` | `https://my.coinki.org` |
| App port | `3000` (localhost only; Nginx proxies to it) |

### 22.2 The exact command sequence that worked

```bash
# --- Phase A: base runtime -----------------------------------------------------
# aaPanel already installed; install just the pieces the installer needs.
# (PHP CLI is used to run the browser wizard headlessly; Node/pnpm/PM2 run the app.)

# --- Phase B: code ------------------------------------------------------------
cd /www/wwwroot
git clone https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade.git my.coinki.org
cd my.coinki.org
pnpm install --frozen-lockfile           # creates node_modules/.modules.yaml

# --- Phase C: the wizard (Missions 01–03), run headlessly ----------------------
# Normally you open https://my.coinki.org/installer/ in a browser. It can also be
# driven over HTTP/CLI. It writes .env, .installer-bootstrap.json and .configured.
php -S 127.0.0.1:8099 -t /www/wwwroot/my.coinki.org    # then POST the wizard fields
chmod 600 .env .installer-bootstrap.json .configured

# --- Phase D: the installer engine (app + crypto profile) ----------------------
ARBITRADE_FRESH_INSTALL=1 node installer/run-install.mjs --fresh-install --profile=app-crypto

# --- Phase E: run the app under PM2 -------------------------------------------
pm2 start "pnpm start" --name coinki-portal
pm2 save
pm2 startup systemd -u root --hp /root     # enabled; survives reboot

# --- Phase F: Nginx reverse proxy + lock the doors -----------------------------
# (see §10 Phase 7 and §11 Phase 8). Proxy / → http://127.0.0.1:3000 and deny
# /installer/ and dotfiles, then: nginx -t && nginx -s reload

# --- Phase G: verify -----------------------------------------------------------
pnpm installer:verify         # 151 passed, 0 failed
pnpm installer:diagnose       # 0 failed, 0 warnings — READY
pnpm installer:verify-workers #  4 passed, 0 failed — READY
pnpm installer:runtime        # start wrapper OK, local /api/health OK
curl -fsS https://my.coinki.org/api/health     # {"status":"ok"}
```

### 22.3 Verification results (as observed)

```text
installer:verify        151 passed, 0 failed, 2 manual checks/warnings  → READY WITH WARNINGS
installer:diagnose      Checks failed: 0; warnings: 0                    → READY
installer:verify-workers 4 passed, 0 failed                             → READY
installer:runtime       start wrapper OK; local /api/health status=ok
vitest (installer suite) 41 files / 276 tests passed
```

Public checks through Cloudflare:

```text
https://my.coinki.org/                 → 200 (the application)
https://my.coinki.org/api/health       → {"status":"ok"}
https://my.coinki.org/.env             → 404
https://my.coinki.org/installer/       → 404
https://my.coinki.org/installer/index.php → 404
https://my.coinki.org/.git/config      → 404
https://my.coinki.org/package.json     → 200, Content-Type: text/html  (SPA shell, not the file)
```

### 22.4 Code defects found during this install (both fixed and pushed to `main`)

A real deployment is the best test. Two genuine defects surfaced and were fixed,
tested, and pushed:

1. **`pnpm start` did not load `.env` before its migration phases.**
   `scripts/start-with-diagnostics.mjs` spawns `scripts/guarded-main-migrate.mjs`
   (and the schema-repair phases) before launching the server, and those phases read
   `process.env.DATABASE_URL`. Nothing loaded `.env`, so a fresh install crash-looped
   with `[main-migrate] ERROR: DATABASE_URL is required.` **Fix:** import
   `dotenv/config` at the very top of `start-with-diagnostics.mjs` so the packaged
   `pnpm start` command behaves correctly without the shell exporting anything
   (commit `8c87f92c`).

2. **`pnpm installer:runtime` failed on every healthy deployment.**
   `installer/runtime-status.mjs` still asserted the old start command
   (`NODE_ENV=production node dist/index.js`) while the canonical script is
   `scripts/start-with-diagnostics.mjs`. `verify-install.mjs` and
   `diagnose-deployment.mjs` had already been updated; `runtime-status.mjs` was missed
   because **no test covered it**. **Fix:** point `runtime-status.mjs` at the wrapper
   and extend the diagnostics-alignment test so all three checks stay in sync
   (commit `8ab2261b`).

> 🧠 **Lesson for next time:** after any install, run the four verifiers in §22.2
> Phase G. A script that "passes in CI" can still fail on a real host if no test
> exercises the exact command you run.

### 22.5 Crypto status of this run

- `CRYPTO_DEPOSIT_BTC_API=https://mempool.space` — **set**.
- `CRYPTO_DEPOSIT_ALCHEMY_URL=https://eth-mainnet.g.alchemy.com/v2/<key>` — **set**.
- `CRYPTO_DEPOSIT_XPUB_FILE=.crypto-deposit/xpub.json` — **path set, file not yet
  imported**. The owner is performing the **offline key ceremony** (§13.1): generating
  the seed on an offline machine, storing it on paper in two locations, and importing
  only the watch-only bundle. Until that import, the deposit watcher stays **idle** —
  which is the correct, safe state and does not affect the rest of the app.

### 22.6 Known outstanding item: `www`

`my.coinki.org` resolves and serves correctly. **`www.my.coinki.org` had no DNS record
at install time** (`NXDOMAIN`), so `https://www.my.coinki.org` did not resolve. To
enable it: add an A record (or CNAME to `my.coinki.org`) for `www`, re-issue the SSL
certificate with `www.my.coinki.org` added to the site, and reload Nginx (§3.2).

---

*End of guide. If a step ever looks different on your screen, the panel's menus may
have moved — the underlying idea stays the same. When in doubt, the canonical repo
docs ([`installer/INSTALLATION_GUIDE.md`](./INSTALLATION_GUIDE.md) and
[`installer/README.md`](./README.md)) are the source of truth.*
