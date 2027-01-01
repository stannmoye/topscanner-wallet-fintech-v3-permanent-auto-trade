# Arbitrade end-to-end installation guide

This is the single, complete guide for taking an empty server to a running
Arbitrade platform, with or without the on-chain (BTC / ETH / USDT) deposit
wallet. It explains **what every requirement is, where to get it, and the exact
command or sign-up that produces it**, and it lists the background workers that
run after installation.

There is **one installer** with a **profile choice**:

| Profile | What it installs | Choose it when |
| --- | --- | --- |
| `app` (default) | The Arbitrade application: database, migrations, build, admin + customer accounts. | You are not accepting on-chain crypto deposits. |
| `app-crypto` | Everything in `app`, **plus** wiring and readiness checks for the BTC / ETH / USDT deposit wallet (in-process watcher) and guidance for the offline sweeper. | This deployment will watch on-chain BTC / ETH / USDT deposits. |

Both profiles install the **same application**. The profile only decides whether
the crypto deposit wallet is part of this deployment.

> **Hard security rule.** The browser wizard **never** collects or stores a seed,
> a private key, or the watch-only xpub bundle. The seed is created **offline**,
> and only public watch-only keys ever touch the server. This is not optional and
> must not be changed. See [§7 The offline key ceremony](#7-app--crypto-the-offline-key-ceremony).

Related documents (canonical; this guide links to them rather than duplicating):

- [installer/README.md](./README.md) — installer architecture, guarded modes, recovery.
- [installer/AAPANEL_COMPLETE_INSTALL_GUIDE.md](./AAPANEL_COMPLETE_INSTALL_GUIDE.md) — plain-language, start-to-finish walkthrough for a hosting-panel (aaPanel) VPS.
- [docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md](../docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md) — how the deposit wallet works, testing/drills (§9), operations runbook (§11).
- [docs/CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md](../docs/CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md) — staged development plan.
- [`.env.example`](../.env.example) — the runtime environment template.

---

## 0. One engine, one wizard, and where `vps-setup.sh` belongs

There is **one guarded engine** (`installer/run-install.mjs`). It is fed by the
**browser wizard** (`installer/index.php`), which is the **only** component that
writes the private `.env` and `.installer-bootstrap.json` the engine requires.
The engine then installs dependencies, runs guarded migrations, builds
`dist/index.js`, and (on a fresh install) creates the accounts.

`installer/vps-setup.sh` is **not** an installer front door. It is a
**post-install service provisioner**: it takes an already-installed checkout and
creates the systemd service and nginx reverse proxy. Because it **requires a
finished `.env` and a built `dist/index.js`**, it must run **after** the wizard and
the engine — never before them. (It refuses to start otherwise.)

The order is therefore always the same on both host types:

1. **Wizard** (`https://YOUR-DOMAIN/installer/`) → writes `.env` + bootstrap.
2. **Engine** (`installer/run-install.mjs`, or the `installer/install.sh` wrapper)
   → dependencies, migrations, build, accounts.
3. **Service provisioning** — on a self-managed VPS only, as the final step:
   `sudo bash installer/vps-setup.sh ...`.

| Host type | How you reach the wizard | Service provisioning step |
| --- | --- | --- |
| cPanel / shared host with a domain | Open `https://YOUR-DOMAIN/installer/` (PHP served by cPanel) | None — cPanel's *Setup Node.js App* supervises the process. Do **not** run `vps-setup.sh`. |
| Self-managed Debian/Ubuntu VPS, no panel | Temporarily serve `https://YOUR-DOMAIN/installer/` (PHP FPM + the web server) | Run `vps-setup.sh` **after** the engine (see §3). |

**Do not run both setup paths on the same host.**

Canonical engine command (the wrapper `installer/install.sh` accepts the same flags):

```bash
# fresh empty database
node installer/run-install.mjs --fresh-install [--profile=app|app-crypto]

# already-imported database (forward migrations only)
node installer/run-install.mjs --existing-database --confirm-existing-migrations [--profile=app|app-crypto]
```

The convenience wrapper `installer/install.sh` accepts the same flags and
delegates to the canonical installer after re-checking Node.js, pnpm, `.env`, and
the wizard bootstrap.

---

## 1. Requirements and how to obtain each one

### 1.1 Server software (obtain on the server by running commands)

| Requirement | Why | How to obtain |
| --- | --- | --- |
| **Node.js 20+** (Node 22 recommended) | Runs the application and installer. | **cPanel:** *Setup Node.js App* → choose Node 22 (or 20). **Debian/Ubuntu VPS:** install from the NodeSource repo (see below). |
| **pnpm 10.18.x** | The repo pins the lockfile to pnpm 10.18.x. | `corepack enable && corepack prepare pnpm@10.18.0 --activate` |
| **MySQL 8 / MariaDB** | Application database. | **cPanel:** *MySQL® Databases*. **VPS:** `sudo apt-get install -y mariadb-server` |
| **PHP 8.2+** *with `pdo_mysql`, `openssl`, `json`, `mbstring`* | Required **for the browser wizard on every host**, because the wizard is the only component that writes `.env` and `.installer-bootstrap.json`. The Node application itself does not use PHP at runtime. | **cPanel:** *MultiPHP Manager* / *Select PHP Version* → enable the extensions. **Debian/Ubuntu VPS:** `sudo apt-get install -y php8.2-fpm php8.2-mysql php8.2-mbstring` and serve the wizard (see §3). |
| **HTTPS** | Production web endpoint and secure cookies. | **cPanel:** *SSL/TLS Status* (AutoSSL). **VPS:** `certbot` via `vps-setup.sh --enable-https`. |
| **Git + curl** | Fetch/build and provision the runtime. | `sudo apt-get install -y git curl ca-certificates` |
| **A private application root** | Code, `.env`, and installer state must not be publicly readable. | Outside `public_html` (cPanel) or a private directory (VPS). |

Node.js 22 from the NodeSource repository (this is exactly what the installer's
`--install-missing` path does):

```bash
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
  | sudo gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" \
  | sudo tee /etc/apt/sources.list.d/nodesource.list
sudo apt-get update && sudo apt-get install -y nodejs
sudo corepack enable && sudo corepack prepare pnpm@10.18.0 --activate
```

### 1.2 External accounts and keys (obtain from external sources)

Everything marked **required** is needed for an `app-crypto` install. The
`app` profile needs none of these.

| Requirement | Profile | External source | Exactly what to get |
| --- | --- | --- | --- |
| **BTC REST base** | `app-crypto` | **https://mempool.space** | No account and no key. Use `https://mempool.space` for mainnet, `https://mempool.space/signet` or `/testnet4` for drills. You may self-host a mirror and use its base URL. |
| **Alchemy JSON-RPC URL** (ETH + USDT) | `app-crypto` | **https://www.alchemy.com** (free tier) | Create an account → **Create App** → chain **Ethereum Mainnet** → copy the HTTPS URL: `https://eth-mainnet.g.alchemy.com/v2/<YOUR_KEY>`. The key is part of the URL. For drills use an **Ethereum Sepolia** app: `https://eth-sepolia.g.alchemy.com/v2/<YOUR_KEY>`. |
| **Watch-only xpub bundle** | `app-crypto` | **You** (offline, on a clean machine) | Generated by `pnpm crypto:keys generate` on an **offline** machine; only the public bundle is copied to the server. See [§7](#7-app--crypto-the-offline-key-ceremony). |
| **BitPay destination addresses** | `app-crypto` | Your **BitPay** wallet | A BTC address and an ETH address to receive swept funds. No API key is needed; the offline sweeper only sends to these two allow-listed addresses. |
| **Domain name + DNS** | both | Your domain registrar | Point the domain (A record) at the host/VPS and wait for propagation before requesting TLS. |

### 1.3 Optional integrations (leave blank to disable)

These are **optional** and can be managed later in the admin portal
(*Integrations → API Keys*). Endpoint/base URLs are server environment settings;
customer accounts can never edit them.

| Variable | Purpose | Source |
| --- | --- | --- |
| `AI_API_BASE_URL` / `AI_API_KEY` | AI assistant features. | Your AI provider. |
| `IMAGE_API_BASE_URL` / `IMAGE_API_KEY` | Image generation. | Your image provider. |
| `TRANSCRIPTION_API_BASE_URL` / `TRANSCRIPTION_API_KEY` | Audio transcription. | Your transcription provider. |
| `GOOGLE_MAPS_SERVER_KEY` | Maps features. | Google Cloud Console. |
| `SAM_GOV_API_KEY` | US tender ingest. | https://sam.gov |
| `KOREA_KONEPS_API_KEY` | Korea tender ingest. | Korea KONEPS. |
| `DATA_GO_KR_SERVICE_KEY` | Korea open-data tender ingest. | https://data.go.kr |

Email delivery (SMTP) is **deliberately not** part of the installer. Configure and
test it **after** the administrator signs in, in
*Communications → Email & SMTP Settings*.

---

## 2. Path A — cPanel / shared host (browser wizard)

1. **Back up** the target database and keep the backup outside the web root.
2. Upload and extract the release ZIP into the **private application root**
   (outside `public_html` preferred). The wizard must be reachable at
   `/installer/`, but `.env`, SQL dumps, logs, and installer state must not be
   publicly downloadable.
3. Configure the cPanel Node.js app (Node 20+, Node 22 recommended) with startup
   file `dist/index.js`. Before opening the wizard run `pnpm install --frozen-lockfile`
   from the private root and confirm it succeeds. If cPanel's PHP process cannot
   find the binaries, set `ARBITRADE_NODE_BINARY` / `ARBITRADE_PNPM_BINARY` in the
   PHP environment to their exact paths.
4. Create the database and a dedicated user in *MySQL® Databases* and grant it
   privileges on that database.
5. Open `https://YOUR-DOMAIN/installer/` and complete the staged wizard:
   - **Mission 01 — Choose your path**
     - **Deployment type:** Fresh installation (empty database) or
       Restore/migrate existing database (backup already imported).
     - **Installation profile:** `Application only` or
       `Application + crypto deposits`.
   - **Mission 02 — Connect the system:** public app URL (prefilled when it can be
     detected safely), Node port, and database credentials.
   - **Mission 03 — Secure your access:** administrator and customer
     email/password (fresh installs only; existing-database mode preserves the
     existing accounts). Administrator and customer must use **different** emails
     and **different** passwords.
6. Submit. The wizard verifies the database, records the table inventory in the
   protected one-time bootstrap (`.installer-bootstrap.json`), and writes `.env`.
   It prints the exact **next-step command** including your chosen profile.
7. From the private terminal, run the matching command (the wrapper is equivalent):

   ```bash
   bash installer/install.sh --fresh-install --profile=app-crypto
   # or
   bash installer/install.sh --existing-database --confirm-existing-migrations --profile=app-crypto
   ```

8. Restart the Node.js app in *Setup Node.js App* and run the post-install checks:

   ```bash
   pnpm installer:verify
   pnpm installer:diagnose
   ```

9. **Remove or deny public access to `/installer/`** after verification.

### Trusted-proxy note (HTTPS)

If TLS terminates at a reverse proxy and PHP receives plain HTTP, set
`INSTALLER_TRUSTED_PROXY_IPS` (comma-separated exact immediate proxy IPs) in the
PHP environment so the wizard will honour `X-Forwarded-Proto: https` from an
allow-listed peer. Never use `*`, CIDR guesses, or unverified forwarded headers.
The installer defaults `TRUST_PROXY_HOPS=0` (direct client). Only change it after
verifying the real proxy chain.

---

## 3. Path B — fresh VPS (no cPanel)

On a fresh Debian/Ubuntu VPS you do **not** need a hosting panel (cPanel, aaPanel,
CyberPanel, …). The repository ships everything: the PHP wizard writes the private
state, the engine installs/builds, and `vps-setup.sh` creates the service and
reverse proxy. A panel is only relevant to the *panel-managed update* path in
[README → Existing VPS or hosting-panel deployment](./README.md#existing-vps-or-hosting-panel-deployment-no-host-provisioning).

Because the wizard is a PHP application, install PHP FPM on the VPS **before** you
start. The order below is mandatory: the engine needs the wizard's `.env` and
bootstrap, and `vps-setup.sh` needs the engine's `.env` and `dist/index.js`.

1. **Prepare the host.** Upload the ZIP and extract it into a private directory
   (for example `/var/www/arbitrade-platform`), then install the prerequisites
   (connect first as a sudo-capable administrator). Node.js 22 + pnpm 10.18.x can
   be installed now or deferred to `--install-runtime` in step 5.

   ```bash
   sudo apt-get update
   sudo apt-get install -y git curl ca-certificates nginx mariadb-server \
     php8.2-fpm php8.2-mysql php8.2-mbstring
   ```

   Confirm DNS points the domain at this VPS and that ports 80/443 are open before
   requesting TLS. Create the database and a dedicated least-privilege user (for
   example with `mysql`/`mariadb`), and keep a backup policy in place.

2. **Temporarily serve the wizard.** It must be reachable at `/installer/`. Add a
   temporary nginx site whose document root is the checkout and that hands `.php`
   to PHP FPM, then reload nginx:

   ```nginx
   server {
       listen 80;
       server_name example.com;
       root /var/www/arbitrade-platform;
       index index.php;
       location / { try_files $uri $uri/ =404; }
       location ~ \.php$ {
           include snippets/fastcgi-php.conf;
           fastcgi_pass unix:/run/php/php8.2-fpm.sock;
       }
   }
   ```

   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```

   Open `https://YOUR-DOMAIN/installer/` and complete the same three wizard
   missions as Path A (path, **profile**, connection, and account credentials).
   This writes the private `.env` and `.installer-bootstrap.json`.

3. **Run the engine** from the private application root — the exact command the
   wizard prints (the wrapper `installer/install.sh` accepts the same flags):

   ```bash
   bash installer/install.sh --fresh-install --profile=app-crypto
   # or, for an already-imported database:
   bash installer/install.sh --existing-database --confirm-existing-migrations --profile=app-crypto
   ```

   This installs locked dependencies, runs the guarded migrations, builds
   `dist/index.js`, and (fresh installs only) creates the accounts. If Node.js or
   pnpm is still missing, add `--install-missing` (Debian/Ubuntu root only). The
   same script also runs the read-only `sudo bash installer/vps-preflight.sh`
   checks you can execute first.

4. **Remove the temporary wizard site.** The wizard self-locks as soon as `.env`
   exists (it returns 403), and it must not stay public. Delete the temporary
   server block from step 2, reload nginx, and remove or deny public access to
   `/installer/`.

5. **Provision the service and reverse proxy** — this is where `vps-setup.sh`
   belongs, now that `.env` and `dist/index.js` exist (adjust options; add
   `--enable-https` only after DNS points at the VPS and ports 80/443 are open):

   ```bash
   sudo bash installer/vps-setup.sh --domain=example.com --email=admin@example.com --install-runtime
   ```

   The script creates a dedicated service user, a protected systemd environment
   file, a systemd service, and an nginx reverse proxy. It refuses to overwrite an
   existing service or nginx configuration.

6. **Verify**:

   ```bash
   pnpm installer:verify
   pnpm installer:diagnose
   curl -fsS https://YOUR-DOMAIN/api/health
   ```

   For a service created by `vps-setup.sh`, restart/diagnose with:

   ```bash
   sudo node installer/runtime-status.mjs --restart-vps
   sudo systemctl status arbitrade.service --no-pager
   sudo journalctl -u arbitrade.service -n 100 --no-pager
   ```

Do **not** run the VPS provisioning flow on a host with existing applications
unless every change has been reviewed and a recovery plan approved. Do **not** run
`vps-setup.sh` first — it needs the wizard's `.env` and the engine's
`dist/index.js`, both of which are created by the earlier steps.

---

## 4. What the installer does, stage by stage

Both profiles run the same guarded stages. The engine fails **closed**: any failed
step leaves a private in-progress marker that blocks a blind rerun.

1. Validate Node.js 20+, pnpm 10.18.x, `NODE_ENV=production`, private `.env`
   (`DATABASE_URL`, `PASSWORD_PEPPER`, `PUBLIC_APP_URL`, `TOTP_ENCRYPTION_KEY`).
2. Ensure a session secret exists (reuse host/`.env`, else generate one).
3. Confirm no install lock (`installer/.installed`) or in-progress marker exists.
4. Read the wizard bootstrap and re-check the **database table inventory**.
5. Install locked dependencies (`pnpm install --frozen-lockfile`).
6. Run migrations: main (Drizzle via the guarded runner), portal, mining, initial
   reward rates, and the worker runtime schema; then verify the worker schema.
7. Build (`pnpm build`).
8. Fresh installs only: create the administrator and customer accounts in one
   transaction.
9. **`app-crypto` only:** a `crypto-readiness` stage that reports which watcher
   requirements are present and prints the offline key-ceremony next steps.
   (`--require-crypto` turns missing crypto settings into a hard failure.)
10. Write the install lock, remove the bootstrap and in-progress marker.

`--profile` may be given on the CLI (highest precedence), via the
`INSTALL_PROFILE` environment variable, or from the wizard bootstrap. If the CLI
or environment profile disagrees with the wizard's saved profile, the installer
refuses to run.

---

## 5. After an `app` install (workers)

The application runs a set of **server-managed workers inside the Node process**.
They are registered on startup by `server/_core/index.ts`; **no cron job is
created by default**. Keep the Node service alive (cPanel *Setup Node.js App*, or
the VPS systemd service) and the workers run themselves.

| Worker | Interval | Purpose |
| --- | --- | --- |
| trading-tier-qualification | 5 s | Polls the durable qualification queue. |
| trading-opportunities (+ settlement-reconciliation, automatic-market-settlement, settlement-credit-posting) | 30 s | Trade lifecycle and settlement with backoff. |
| notification-campaigns | 30 s | Campaign lifecycle. |
| mining-rewards | 30 s | Mining reward cycles. |
| mining-price-feeds | 5 min | Refresh mining price feeds. |
| bank-deposit-expiry | 15 min | Expire unconfirmed bank deposits. |
| **crypto-deposit-watcher** | 60 s | `app-crypto` only: notice on-chain deposits and notify admins. |
| popup-retention | 1 h | Archive/expire old pop-up rows. |
| market-data-refresh | admin setting (default 120 min) | Refresh market data. |
| sign-in-activity retention | 1 h | Purge expired sign-in records. |
| incident retention | 6 h | Purge expired incident records. |
| memory watchdog | 60 s | Detect memory pressure, shed caches, record incidents. |
| daily reports | 60 s | Idempotent per-customer daily report. |
| tender-ingest | weekly per source | Government/private tender ingest. Optionally isolate with `TENDER_INGEST_WORKER=dedicated` + `pnpm worker:tender`. |

Verify worker wiring and schema after install:

```bash
pnpm installer:verify-workers
```

A passing check confirms source wiring and schema shape. Use
*Trade Settings → Worker Health & Recovery* and the private service logs for live
heartbeats.

---

## 6. Environment variable reference

Copy [`.env.example`](../.env.example) to `.env` and fill in real values. Never
commit a populated `.env`.

Core (required in production):

| Variable | Notes |
| --- | --- |
| `DATABASE_URL` | `mysql://user:pass@host:port/dbname` (the wizard writes it). |
| `SESSION_SECRET` | Generated/persisted by the installer. |
| `PASSWORD_PEPPER` | Generated by the wizard. |
| `TOTP_ENCRYPTION_KEY` | Fresh installs generate one; **existing databases must reuse the original** or enrolled authenticators break. |
| `NODE_ENV` / `PORT` / `TRUST_PROXY_HOPS` / `PUBLIC_APP_URL` | Runtime and public URL. |

Crypto (`app-crypto`):

| Variable | Notes |
| --- | --- |
| `INSTALL_PROFILE` | Written by the installer (`app` or `app-crypto`). |
| `CRYPTO_DEPOSIT_BTC_API` | BTC REST base (default `https://mempool.space`). |
| `CRYPTO_DEPOSIT_ALCHEMY_URL` | Alchemy JSON-RPC URL for ETH + USDT, **including the key**. |
| `CRYPTO_DEPOSIT_XPUB_FILE` | Watch-only bundle path. Default `.crypto-deposit/xpub.json` (contains **no seed**). |
| `CRYPTO_DEPOSIT_WATCH_DISABLED` | `1` stops the watcher (incident / server move). |
| `CRYPTO_DEPOSIT_WATCH_MAX_PER_CYCLE` | Max addresses polled per cycle (default 200). |
| `SWEEPER_*` | Offline sweeper settings (its own values win). See [§7](#7-app--crypto-the-offline-key-ceremony). |

---

## 7. `app-crypto`: the offline key ceremony

The `app-crypto` profile prepares the **web watcher (Program A)**, which runs
in-process and can **only create addresses and notice deposits** — it can never
spend. Moving funds is done by the separate **offline sweeper (Program B)**.

### 7.1 Generate the watch-only bundle (offline)

Run on a **clean, offline machine**:

```bash
pnpm crypto:keys generate          # prints a fresh 12/24-word seed; writes .crypto-deposit/xpub.json
```

- Write the **seed** on paper or metal, **two copies in two separate places**. It
  is never stored on the server.
- Carry **only** the watch-only bundle (`.crypto-deposit/xpub.json`, no seed) to
  the server and import it into the protected location:

```bash
pnpm crypto:keys import            # writes the bundle 0600, directory 0700
pnpm crypto:keys verify            # derives addresses from the xpubs and compares to the DB
```

`derive` (rebuild a bundle from an existing seed, e.g. disaster recovery) and
`export` (copy the bundle for a server move) are also available. `generate` and
`derive` refuse to run on a networked machine unless `--allow-online` is given.

### 7.2 Provide the watcher endpoints

Set the two non-secret endpoint values from [§1.2](#12-external-accounts-and-keys-obtain-from-external-sources):

```bash
CRYPTO_DEPOSIT_BTC_API=https://mempool.space
CRYPTO_DEPOSIT_ALCHEMY_URL=https://eth-mainnet.g.alchemy.com/v2/<YOUR_KEY>
```

The wizard never collects these; add them to the private `.env` and restart the
application so the in-process watcher picks them up.

### 7.3 Verify readiness

`--require-crypto` makes the installer fail if these are missing. You can always
check them from the application root:

```bash
pnpm crypto:drills --phase preflight     # read-only settings/files/address checks
pnpm crypto:keys verify                  # address derivation must print verify OK
```

The watcher stays idle until all items are provided; that is expected until you
finish this ceremony.

### 7.4 The offline sweeper (moving funds to BitPay)

The sweeper is a **separate** process (`pnpm sweeper`). It binds to `127.0.0.1`
only and must be reached through an SSH tunnel:

```bash
# on your own computer
ssh -N -L 8787:127.0.0.1:8787 user@server    # then open http://127.0.0.1:8787
```

Required server-side settings:

| Variable | Purpose |
| --- | --- |
| `SWEEPER_CONFIG_FILE` | Protected JSON (default `.crypto-deposit/sweeper.json`, mode 0600) holding the BitPay **BTC** and **ETH** destinations and the `network`. |
| `SWEEPER_PASSWORD` | Sweeper login password. |
| `SWEEPER_TOTP_SECRET` | Base32 authenticator secret (same 2FA as the admin portal). |
| `SWEEPER_GAS_ADDRESS` | Public address of the USDT gas wallet. |
| `SWEEPER_BTC_API` / `SWEEPER_ALCHEMY_URL` | Optional endpoint overrides (else the `CRYPTO_DEPOSIT_*` values are used). |
| `SWEEPER_USDT_CONTRACT` / `SWEEPER_ETH_CHAIN_ID` | Optional USDT contract / EIP-155 chain id (a chain id that disagrees with `network` is rejected). |
| `SWEEPER_REQUIRE_HARDENING=1` | Refuse to start unless core dumps are disabled. |

Example protected config (`.crypto-deposit/sweeper.json`, `chmod 600`):

```json
{
  "version": 1,
  "network": "mainnet",
  "walletLabel": "BitPay treasury",
  "destinations": { "BTC": "bc1q…", "ETH": "0x…" }
}
```

The sweep itself: log in (password + 2FA), open the preview, **retype the first
and last 6 characters** of the BTC and ETH destinations, then type the deposit
seed (and the gas-wallet key for USDT). The helper derives every address from the
seed and **aborts if anything does not match**, broadcasts on success, prints the
transaction IDs, and wipes the seed from memory.

> The seed is entered **only** into the offline sweeper on the hardened host, never
> into the browser wizard and never on the internet-facing web process.

### 7.5 Drills before real money

Run the guided, read-only tour (safe phases), then the operator drills in
[docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md §9](../docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md#9-testing-and-drills-before-real-money):

```bash
pnpm crypto:drills                    # guided tour (safe phases)
pnpm crypto:drills --phase preflight  # just one phase
pnpm crypto:drills --run-cycle        # actually poll during the watcher phases
pnpm crypto:drills --phase mainnet --network mainnet --confirm-mainnet
pnpm crypto:drills --help
```

Testnet drills (operator): point the endpoints at signet/testnet4 and Sepolia,
import a **testnet** xpub bundle, send a small amount, and confirm detect →
notify → credit → sweep. Only after all drills pass do you deploy mainnet keys,
accept a tiny real amount, and then increase to a controlled size.

### 7.6 Server hardening checklist

Tick every box on the host that runs the web platform **and** the offline sweeper
before accepting real coins (full list in
[docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md §8](../docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md#8-security-protections)):

- [ ] Only ports 80/443 are public; DB, sweeper, and SSH are not internet-facing.
- [ ] SSH is key-only; sweeper access needs password + authenticator code.
- [ ] Automatic security updates enabled.
- [ ] A separate Linux user per program (`arbitrade-web`, `arbitrade-sweeper`).
- [ ] Strict permissions: `.env` and `sweeper.json` 0600, directories 0700.
- [ ] No core dumps / no swap for the sweeper (`LimitCORE=0`, `NoNewPrivileges=true`).
- [ ] Encrypted database backups that contain **no keys**.
- [ ] The seed is never typed on the internet-facing host.

---

## 8. Verification and health

From the private application root (loads `.env` relative to the app root):

```bash
pnpm installer:verify          # runtime, package, DB, tables, admin, migrations, build, locks, /api/health
pnpm installer:diagnose        # read-only: versions, start command, build, env presence, listener, health, DB SELECT 1
pnpm installer:verify-workers  # worker wiring + worker schema
pnpm installer:runtime         # start command + local /api/health
```

These never print database URLs, passwords, or tokens. A `NOT READY` result exits
non-zero. Health cannot pass until the Node app has been started.

### Deploying updates from GitHub (after the first install)

Once the site is running, pull new releases **from the server** on demand:

```bash
pnpm deploy:pull                                  # read-only: is an update available?
node scripts/pull-deploy.mjs --apply              # apply it (fetch main, fast-forward, install, build, restart)
```

It pulls only `main`, refuses a dirty tree or a non-fast-forward, is a no-op when
already current, and rolls the code back if install/build fails. See
[installer/README.md → Pulling updates from GitHub](./README.md#pulling-updates-from-github-on-demand-deploy)
for the optional systemd timer / cron and all options.

---

## 9. Troubleshooting and recovery

```bash
pnpm installer:recovery-report     # last recorded stage; marker/bootstrap/lock state (read-only)
pnpm installer:migration-recovery  # read-only tracker/schema signals
```

- **Database connection fails:** verify host, name, user, password, port, TLS,
  and grants. Credentials are not echoed.
- **Fresh mode reports tables:** stop. Use a new empty database, or restore data
  and use existing mode.
- **Interrupted install:** preserve a backup and the `.env`/lock files, inspect
  `installer/.install-in-progress.json`, review the exact failed stage and real
  migration state, and recover deliberately. The marker blocks reruns on purpose;
  remove it only after an administrator approves the recovery plan.
- **Never** run fresh mode against existing data, and never delete locks to force
  a reinstall over existing data.

Full recovery procedure:
[installer/README.md → Controlled recovery decision procedure](./README.md#controlled-recovery-decision-procedure).

---

## 10. Install sign-off checklist

- [ ] Chosen path (A cPanel or B VPS) — only one used on this host.
- [ ] Wizard host has PHP 8.2+ with `pdo_mysql`, `openssl`, `json`, `mbstring`.
- [ ] Node.js 20+ (22 recommended) and pnpm 10.18.x verified.
- [ ] Database created, dedicated user granted, backup taken.
- [ ] Wizard completed and the exact `--profile=...` command run to completion.
- [ ] `pnpm installer:verify`, `pnpm installer:diagnose`, and `/api/health` pass.
- [ ] `/installer/` removed or denied public access.
- [ ] Email configured and tested in the admin portal (*Communications → Email & SMTP Settings*).
- [ ] **`app-crypto` only:** offline seed stored (two locations), watch-only bundle
      imported + `crypto:keys verify` OK, watcher endpoints set, sweeper configured
      and hardened, testnet drills recorded, hardening checklist complete.
