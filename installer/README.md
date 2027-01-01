# Arbitrade installation and deployment

> **New to this?** Start with [INSTALLATION_GUIDE.md](./INSTALLATION_GUIDE.md) — the complete end-to-end guide that explains how to obtain every requirement (server software and external keys/APIs notch by notch), the App-only vs App + crypto profile choice, and every background worker.
>
> **Using a hosting panel (aaPanel)?** Follow [AAPANEL_COMPLETE_INSTALL_GUIDE.md](./AAPANEL_COMPLETE_INSTALL_GUIDE.md) — a plain-language, start-to-finish walkthrough (panel install → app install → admin setup → crypto → extra domains → updates).
>
> **Just want the short version?** [SIMPLE_INSTALL.md](./SIMPLE_INSTALL.md) is the whole install on one page, seven steps — ideal for re-installing.

## Installation profiles

There is **one installer** with an explicit profile step, not two separate wizards. Choose it in the browser wizard and/or with `--profile`:

| Profile | Installs | When |
| --- | --- | --- |
| `app` (default) | The Arbitrade application only. | No on-chain crypto deposits. |
| `app-crypto` | The application **plus** wiring and readiness checks for the BTC / ETH / USDT deposit wallet (in-process watcher) and guidance for the offline sweeper. | This deployment watches on-chain BTC / ETH / USDT deposits. |

The profile may be supplied on the command line (`--profile=app|app-crypto`, highest precedence), via the `INSTALL_PROFILE` environment variable the wizard writes, or from the wizard's saved bootstrap. If the CLI/environment profile disagrees with the wizard's saved profile, the installer refuses to run. `--require-crypto` (only valid with `--profile=app-crypto`) makes the installer fail if the crypto watcher settings are still missing.

**Security rule:** the browser wizard never collects a seed, a private key, or the watch-only xpub bundle. The seed is generated offline and only public watch-only keys ever touch the server. See [INSTALLATION_GUIDE.md §7](./INSTALLATION_GUIDE.md#7-app--crypto-the-offline-key-ceremony).

## Authenticator encryption key

For a fresh installation, the wizard generates a stable 32-byte `TOTP_ENCRYPTION_KEY` automatically. Keep the private `.env` file backed up securely and do not rotate this key casually; enrolled authenticator secrets cannot be decrypted after key loss. For an existing database, restore the original key from the prior deployment's protected environment instead of generating a replacement, or existing authenticator enrollments may become unreadable.

## Supported environments

- **cPanel:** cPanel Setup Node.js App, Node.js 20+ (Node 22 recommended), pnpm 10.18.x, MySQL/MariaDB, HTTPS, and private terminal access.
- **VPS:** Debian/Ubuntu, Node.js 20+, pnpm 10.18.x, MySQL/MariaDB, and root/sudo access for server provisioning.
- **PHP-only hosting is not sufficient.** The PHP wizard configures this Node.js application; it cannot itself keep the Express server running or safely execute privileged commands.

## One universal deployment ZIP

The release artifact is `arbitrade-universal-installer.zip`. It contains the browser-based installer and the console-based VPS setup/rollback tools. Choose the path that matches the server; do not run both setup paths on the same host.

### A. Domain already hosted in cPanel

1. Back up the target database and keep the backup outside the web root.
2. Upload and extract the ZIP into the application's private root. A private directory outside `public_html` is preferred. If the hosting provider requires extraction under `public_html`, configure Apache/cPanel access controls before opening the site so source code, package files, environment files, logs, SQL dumps and installer state cannot be downloaded. The wizard must be reachable at `/installer/`, but private application files must not be publicly readable.
3. Configure the cPanel Node.js application (Node.js 20+; Node 22 recommended) with startup file `dist/index.js`. Before opening the browser wizard, run `pnpm install --frozen-lockfile` from the private application root and confirm it succeeds. The wizard checks that PHP can execute Node.js 20+ and pnpm 10.18.x and that pnpm's `node_modules/.modules.yaml` metadata exists; if cPanel's PHP process cannot find the binaries, set `ARBITRADE_NODE_BINARY` and `ARBITRADE_PNPM_BINARY` to their exact executable paths in the PHP hosting environment. The private installer repeats the frozen-lockfile install before database migrations. Build the production app after environment configuration.
4. Create the database and dedicated user in cPanel. Open `https://YOUR-DOMAIN/installer/` and follow the staged browser wizard. Database connection plus separate administrator and customer email/password credentials are collected during a fresh install. Both accounts are created together in one database transaction after guarded migrations succeed; duplicate identities or account-creation errors abort the transaction. Existing-database mode does not reset or overwrite existing account credentials. Email delivery and optional OAuth providers remain disabled during installation. Configure email transport in the authenticated admin portal after the administrator signs in; missing SMTP settings do not block installation or application startup.
5. For a new database, ensure it is empty and use `node installer/run-install.mjs --fresh-install`. For an already imported database, first verify a restorable backup and use `node installer/run-install.mjs --existing-database --confirm-existing-migrations`. Never use fresh-install mode against existing data.\n\nThe existing portal migration stage applies `drizzle/0062_privacy_center.sql` and `drizzle/0063_privacy_notice_html.sql`. The first creates the Privacy Centre tables and initializes the baseline notice; the second adds the raw HTML/CSS notice-content column. Both are additive and preserve existing account and financial records. `pnpm installer:diagnose` includes these migrations in its tracked portal-migration report.
6. Restart through cPanel Setup Node.js App and run `pnpm installer:verify` and `pnpm installer:diagnose` from the private application root. Remove/deny public access to `/installer/` after verification.

The browser wizard generates independent session and password-pepper secrets and generates an authenticator-encryption key only for fresh installs. It defaults `TRUST_PROXY_HOPS=0` because a PHP installer cannot securely infer the real reverse-proxy topology. No proxy question is needed for safe direct-client mode. Only change this value in the private runtime environment to `1` after verifying exactly one trusted reverse proxy sits in front of Node and sanitizes forwarded headers; use the actual verified hop count for other arrangements. Unknown topology should remain at `0`. Invalid values safely fall back to `0` instead of preventing startup. Keep a protected backup of the generated private `.env` file: it contains stable cryptographic keys, and losing the authenticator-encryption key can make enrolled authenticator secrets unreadable. The browser wizard does not collect email-provider credentials or optional OAuth client secrets. Email-provider setup is deferred until after the first administrator can sign in and is managed through the authenticated portal. Optional OAuth client secrets remain in the private host environment or secret manager. The browser wizard cannot run privileged operating-system commands or safely install system packages. Run those manually over SSH as the VPS administrator. Do not run `installer/vps-setup.sh` on a panel-managed host unless you deliberately want its separate systemd/Nginx provisioning and have reviewed the consequences.

### B. Fresh VPS without cPanel or a hosted domain

No hosting panel is required. The wizard is a PHP application, so install PHP FPM first; the engine needs the wizard's `.env`/bootstrap, and `vps-setup.sh` needs the engine's `.env`/`dist/index.js` — so the order below must not be reversed.

1. Upload the ZIP to a clean supported Debian/Ubuntu VPS and extract it into a private directory (for example `/var/www/arbitrade-platform`). Connect as a sudo-capable administrator. Install prerequisites: `sudo apt-get install -y git curl ca-certificates nginx mariadb-server php8.2-fpm php8.2-mysql php8.2-mbstring`. Create the database and a dedicated user, then point DNS at the VPS and open ports 80/443 before requesting TLS.
2. Temporarily serve `https://YOUR-DOMAIN/installer/` (an nginx site whose root is the checkout, with `.php` handed to PHP FPM). Open the wizard and complete the guided stages — database connection and, for fresh installs, separate administrator and customer credentials. This writes the private `.env` and `.installer-bootstrap.json`.
3. From the private application root, run the CLI command the wizard prints (fresh: `node installer/run-install.mjs --fresh-install`, or the `installer/install.sh` wrapper with the same flags). This installs dependencies, runs guarded migrations, builds `dist/index.js`, and creates both accounts transactionally in fresh mode.
4. Remove the temporary wizard site and deny public access to `/installer/` (the wizard self-locks once `.env` exists).
5. Provision the systemd service and nginx reverse proxy with `sudo bash installer/vps-setup.sh --domain=example.com [--email=... --enable-https]` **now that `.env` and `dist/index.js` exist**. This may install Node.js/pnpm (`--install-runtime`), create a service user, and configure systemd/Nginx/TLS; it never overwrites existing service or nginx configuration.
6. Verify with `pnpm installer:verify`, `pnpm installer:diagnose`, and the HTTPS `/api/health` endpoint. Keep rollback scripts and a verified database backup available.

Do not run the fresh-VPS provisioning flow on a server with existing applications unless every proposed host change has been reviewed and an operator-approved recovery plan exists. The universal ZIP contains no database snapshot or deployment secrets. Do not run `vps-setup.sh` before steps 2–3 — it requires the wizard's `.env` and the engine's `dist/index.js`.

## Trading tier qualification worker: post-install verification

The Trading tier qualification worker is designed to run inside the Node.js application process. On the supported production startup path, `pnpm start` applies the tracked guarded migrations, performs read-only worker-schema contract checks, and then launches `dist/index.js`; the worker polls its durable database queue on its configured interval. **Do not create a cron job by default.** A second scheduler is unnecessary when the application service remains running.

After the installer wizard and database migrations have completed:

1. Rebuild and restart the application using the hosting platform's normal service controls. For cPanel, restart the Node.js app in **Setup Node.js App**. For a VPS, restart the actual configured Arbitrade systemd service if you used the supplied VPS setup; do not assume a service name without checking the host.
2. From the private application root, run:
   ```bash
   pnpm installer:verify
   pnpm installer:diagnose
   ```
   Confirm that the production startup command, production build, database connection, required worker schema, and migration checks pass. Check the private application/service logs for Trading tier qualification worker startup or processing errors.
3. Keep the Node.js application service enabled at boot and configured to restart after process failure. The worker runs server-side and does not depend on a customer being signed in or keeping a browser open.
4. If the hosting provider cannot keep the Node.js application process alive, resolve that service/process-manager limitation first (for example, cPanel's Node.js app manager or the VPS service manager). **Only use a cron-triggered fallback if a future deployment explicitly changes the worker to a documented one-shot command.** Do not schedule the current long-running application entry point with cron or invent a cron command to invoke the worker directly.

The worker uses a durable, indexed queue populated transactionally with qualifying administrator-credit ledger entries and qualifying-deposit reversals. It processes bounded batches, uses database locking and idempotent reconciliation, recovers stale leases, retries failures with backoff, and leaves terminal failures visible for operator investigation. Ordinary transfers and non-qualifying credits do not enqueue qualification work. If verification reports a missing worker table, run the documented guarded migration workflow after taking the required backup; do not create tables manually or mark jobs complete by hand.

## Browser wizard

1. Upload/extract the repository into a private application root. Create a MySQL database and dedicated user in cPanel and grant that user privileges on the database.
2. Create the Node.js app in cPanel if you use cPanel. Use the repository as application root and dist/index.js as the startup file.
3. Open /installer/ over HTTPS and follow the staged wizard. The public application URL is prefilled when the request exposes a valid, public host and a reliable HTTP(S) scheme. If the installer cannot safely detect it (for example, a VPS behind an unconfigured proxy or a sandbox without a public domain), enter the final public URL in the required field before continuing. The wizard does not trust arbitrary forwarded-host/proto headers. If HTTPS terminates at a reverse proxy and PHP receives local HTTP, configure `INSTALLER_TRUSTED_PROXY_IPS` in the PHP hosting environment as a comma-separated list of exact immediate proxy IP addresses. Only then will the wizard honor `X-Forwarded-Proto: https` from an allowlisted peer. Do not use `*`, CIDR guesses, or forwarded headers without a verified proxy allowlist. Confirm the detected URL is the URL users will visit; do not use localhost for production. It displays PHP/MySQL prerequisites and validates the supplied database connection. Use a new, empty database for fresh installation.

   The first-screen preflight also checks PHP 8.2+, required PHP extensions (`pdo_mysql`, `openssl`, `json`, `mbstring`), configuration-directory write access, package/lockfile presence, dependency and build artifacts, HTTPS detection, measurable free disk space, and existing install-lock state. Critical PHP/version/extension/package/permission failures are blocked on submission. Node.js version is deliberately not guessed by PHP: verify Node.js 20+ in cPanel Setup Node.js App; the private Node installer checks the actual runtime.
   Before leaving each wizard stage, browser-side validation also flags unsupported HTTP URLs unless local-testing opt-in is enabled, URL-embedded credentials, out-of-range ports, malformed database identifiers/hosts, blank database usernames, and duplicate initial account emails or passwords in fresh mode. These checks improve feedback and do not replace the authoritative PHP and private Node installer validation.
4. For existing data, first take and verify a current restorable backup, then import the intended SQL backup into the target database using cPanel/phpMyAdmin or a trusted private terminal. Select **Restore/migrate existing database** in the wizard and confirm both the backup and import. The public web wizard intentionally does not upload or execute SQL dumps; large imports can exceed cPanel upload/execution limits and make recovery unreliable.
5. The wizard tests the database connection, refuses a non-empty database in fresh mode, requires the `users` table in existing mode, and records the sorted database table inventory in the protected one-time bootstrap. Keep `.env`, `.installer-bootstrap.json`, and `.configured` private; do not commit or share them.
6. From the private application terminal, run exactly one matching command. You may call the canonical Node installer directly as shown below, or use the shell wrapper with the same explicit mode flags:

```bash
bash installer/install.sh --fresh-install --profile=app
```

For an already-imported database, use:

```bash
bash installer/install.sh --existing-database --confirm-existing-migrations --profile=app
```

Add `--profile=app-crypto` (and optionally `--require-crypto`) to prepare the BTC / ETH / USDT deposit wallet.

The wrapper checks Node.js 20+, pnpm 10.18.x, the private `.env`, and the wizard bootstrap, then delegates to `installer/run-install.mjs`. It does not bypass the staged installer's database inventory, lock, migration, or backup-confirmation safeguards. On supported Debian/Ubuntu hosts, `--install-missing` configures the NodeSource Node.js 22 repository and installs pnpm 10.18.x when run as root. This changes APT repository configuration and installs system packages, so use it only on a VPS you administer; do not use it on cPanel/shared hosting.


~~~bash
node installer/run-install.mjs --fresh-install --profile=app
~~~

   Fresh database.

~~~bash
node installer/run-install.mjs --existing-database --confirm-existing-migrations --profile=app
~~~

   Existing database already restored. Add `--profile=app-crypto` to also prepare the BTC / ETH / USDT deposit wallet.

   The script validates Node.js, pnpm, configuration, database connectivity, and database state before installing locked dependencies and building. It writes a private `installer/.install-in-progress.json` marker before dependency installation and updates the current stage before each migration/build/admin step. If a command fails or the process is interrupted, the marker remains and blocks a blind rerun; review the saved stage, private terminal output, backup, and migration state before an administrator deliberately clears the marker for recovery. It re-reads the current database table inventory and compares it with the inventory captured by the browser wizard; if the target database has changed, it stops before migrations and asks you to verify the target and rerun the wizard. Fresh mode requires the captured and current database to be empty, applies the initial schema, and creates the administrator. Existing mode requires explicit browser backup/import confirmation and the CLI confirmation flag because it applies forward migrations. It runs the main Drizzle migrations, portal migrations, and idempotent mining migrations/package-rate migration; it does not import a dump or create a replacement administrator. Reward processing is not automatically enabled.

7. Set/restart the cPanel Node.js application with startup file dist/index.js.
8. After the app is running, run the post-install checks from the private terminal:

~~~bash
pnpm installer:verify
~~~

   The verifier loads `.env` relative to the application root (rather than assuming the terminal's current directory), checks the Node.js 20+ runtime and pnpm 10.18.x version, confirms the package and lockfile exist, validates that the package start script uses `scripts/start-with-diagnostics.mjs`, which runs guarded migrations and read-only worker-schema contract checks before launching `dist/index.js`, checks that `PUBLIC_APP_URL` is a valid HTTPS URL, and then checks database connectivity, required tables, administrator presence, migration trackers, the build artifact, installer locks, bootstrap cleanup, incomplete-installation markers, `.env` permissions, and GET `/api/health`. Email-provider connectivity is intentionally not checked by installer commands. Configure and test email from the authenticated admin portal after the administrator signs in. The health result includes response time. The final summary reports `READY`, `READY WITH WARNINGS`, or `NOT READY`; any failed check causes a non-zero exit code. A health check cannot pass until the Node.js application has been started. Installer commands load `.env` from the application root.
9. Remove or deny public access to /installer/ after verification. Keep .env, bootstrap state, SQL dumps, logs, and uploads private. The install lock is not a substitute for removing public access.

## Deployment diagnostics

Run this from the private application root after configuring the environment:

~~~bash
pnpm installer:diagnose
~~~

The read-only diagnostic checks the Node.js and pnpm versions, production start command, build artifact, required environment-variable presence, public URL/HTTPS, configured port, local TCP listener, `/api/health`, and a non-mutating MySQL `SELECT 1` connection check. Email delivery is deliberately outside the installer flow: after administrator sign-in, use Communications → Email & SMTP Settings to choose a provider, save credentials, and send a test message. Installer diagnostics do not inspect or require email-provider environment variables.

It never prints database URLs, passwords, tokens, or other environment values. Database failures report an error code and troubleshooting guidance, not connection credentials. A successful result is a deployment triage aid, not proof that every feature works or that the installation is secure.

Common follow-up actions:
- **Database connection fails:** confirm the database exists, the configured user has privileges, the host/port is correct for the hosting provider, and the private environment value is current.
- **No local listener / health fails:** confirm the host's application port and startup-file settings, rebuild if needed, restart through cPanel Setup Node.js App or the configured VPS service, then inspect private logs.
- **Required environment setting missing:** configure it in the private `.env` or hosting environment; never paste secret values into issue reports.
- **HTTP public URL:** configure HTTPS and the correct `PUBLIC_APP_URL` before production traffic.

## Database safety

- Fresh mode refuses to proceed if the database contains tables.
- Existing mode requires an already imported database and never replaces existing account credentials.
- Back up MySQL before migrations. For host migration, follow the host migration and persistence guide in ../docs/host-migration-and-persistence.md.
- Do not run fresh mode against a restored or production database.
- Do not delete .configured or installer/.installed to force a reinstall over existing data.
- The wizard does not provide a browser-based SQL dump importer because large imports can exceed cPanel limits and make recovery unreliable.

## Email delivery configuration

The browser installation wizard deliberately has no SMTP configuration form, SMTP credential fields, provider selection, or test-email control. It only configures the application and database and records the one-time initial-account bootstrap. After the installation command succeeds and the administrator can sign in, use **Communications → Email & SMTP Settings** in the authenticated admin portal to configure local sendmail, a local SMTP relay, SendGrid, Amazon SES, or another SMTP provider and send a test email. SMTP settings and credentials are managed by the application there; they are not collected or written by the initial installer.




Google and Microsoft OAuth callback URLs are generated from the application URL. Register the exact callback URLs in the provider consoles and test sign-in; credentials alone do not prove provider-side approval or callback configuration.

## Cron jobs

cPanel and VPS hosts expose different scheduler APIs. The installer does not pretend it can create cron jobs without an authorized host API. Review the deployment schedule documentation in ../docs/deployment-v5.md, configure only the jobs required by the installed version, use the documented authentication secrets, and verify each job in the hosting control panel. Never expose an unauthenticated cron endpoint.

## VPS provisioning

`vps-setup.sh` is a **post-install** step, not an installer front door. Run the browser wizard and the canonical installer **first** (§B above), then run this script to create the systemd service and nginx reverse proxy. It refuses to run until a regular (non-symlink) `.env` and a built `dist/index.js` already exist.

For an existing, built checkout on a supported Debian/Ubuntu VPS:

~~~bash
sudo bash installer/vps-setup.sh --domain=example.com
~~~

To install Node.js 22 and pnpm 10.18.x as well:

~~~bash
sudo bash installer/vps-setup.sh --domain=example.com --install-runtime
~~~

To request HTTPS after DNS points to the VPS and ports 80/443 are reachable:

~~~bash
sudo bash installer/vps-setup.sh --domain=example.com --email=admin@example.com --install-runtime --enable-https
~~~

The script requires a configured .env and built dist/index.js. It creates a dedicated service user, protected systemd environment file, systemd service, and nginx reverse-proxy configuration. It refuses to overwrite an existing service or nginx configuration. Inspect the script before running it as root. Cron tasks and application-specific secrets still require explicit configuration.

## Pulling updates from GitHub (on-demand deploy)

After the site is running you can deploy a new release **from the server**, without GitHub reaching into it. `scripts/pull-deploy.mjs` fetches `main`, compares the local commit with the latest commit on `origin/main`, and — only when the change is a safe fast-forward on a clean tree — installs, builds, restarts the service, and checks health.

~~~bash
# 1. Read-only: is an update available? (makes no changes)
pnpm deploy:pull            # or: node scripts/pull-deploy.mjs

# 2. Apply it.
node scripts/pull-deploy.mjs --apply
~~~

Safety guarantees:

- Pulls the tracked branch (`main` by default) from the configured remote (`origin`) only.
- Refuses to run on a **dirty working tree**; uncommitted local changes are never overwritten.
- Refuses anything that is **not a fast-forward**: if the server has commits that are not on `origin/main`, it stops instead of merging or forcing.
- If the local commit already equals `origin/main` it reports "already up to date" and exits **without** installing, building, or restarting.
- Uses a lock file (`.pull-deploy.lock`) so two runs cannot overlap.
- If `pnpm install` or `pnpm build` fails, it **rolls the code back** to the exact previous commit and leaves the running service untouched.

Options: `--apply` (deploy), `--check` (read-only, default), `--branch=<name>`, `--remote=<name>`, `--service=arbitrade.service` (use `--service=none` for a panel-managed host that restarts itself), `--skip-install`, `--skip-build`, `--skip-restart`, `--health-url=https://…/api/health`, `--root=<path>`.

### Running it on demand with a timer or cron

On-demand is the primary mode. If you also want a safety-net poll, a systemd timer (recommended) or a cron entry can call the same script; both are idempotent — when there is nothing new they exit immediately.

Systemd timer (polls every 5 minutes). The unit must run as a user that can run `git`, `pnpm`, and `systemctl restart` — normally root:

~~~ini
# /etc/systemd/system/arbitrade-pull.service
[Unit]
Description=Arbitrade pull-deploy
[Service]
Type=oneshot
WorkingDirectory=/var/www/arbitrade-platform
ExecStart=/usr/bin/node /var/www/arbitrade-platform/scripts/pull-deploy.mjs --apply
~~~

~~~ini
# /etc/systemd/system/arbitrade-pull.timer
[Unit]
Description=Poll GitHub for Arbitrade updates
[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
Persistent=true
[Install]
WantedBy=timers.target
~~~

~~~bash
sudo systemctl daemon-reload && sudo systemctl enable --now arbitrade-pull.timer
~~~

Cron alternative:

~~~cron
*/5 * * * * cd /var/www/arbitrade-platform && /usr/bin/node scripts/pull-deploy.mjs --apply >> /var/log/arbitrade-pull.log 2>&1
~~~

Keep the checkout on `main` and do not edit source files directly on the server; commit and push from your workstation and let the server pull.

## Starting, restarting, and diagnosing the application

After building and configuring the application, use the runtime helper from the private application terminal:

~~~bash
pnpm installer:runtime
~~~

It checks the production start command, confirms `dist/index.js` exists, reads the configured `PORT` (default 3000), and requests the local `/api/health` endpoint. It does not print environment values or secrets. If health fails, it reports the next diagnostic steps.

- **cPanel:** open **Setup Node.js App**, verify Node.js 20+ and the application root, confirm the startup file is `dist/index.js`, then use the control panel's **Restart** action. Run `pnpm installer:runtime` again after restarting. The helper cannot call cPanel's process manager.
- **VPS configured by this repository's setup script:** run `sudo node installer/runtime-status.mjs --restart-vps`. This only restarts an already-active `arbitrade.service` through systemd and waits up to 30 seconds for local health. It will not create a missing service or overwrite configuration.
- **VPS diagnostics:** `sudo systemctl status arbitrade.service --no-pager` and `sudo journalctl -u arbitrade.service -n 100 --no-pager`.
- **Health fails after restart:** confirm `PORT` matches the service configuration, rebuild with `pnpm build` if `dist/index.js` is missing, and inspect private service logs. Do not paste `.env` or passwords into support requests.

The runtime helper verifies process availability and the health endpoint; it does not prove that every application feature, scheduled task, OAuth provider, or email delivery path is working.

## Troubleshooting and recovery

Run the read-only recovery report from the private application terminal before deciding how to resume an interrupted install:

~~~bash
pnpm installer:recovery-report
~~~

The report shows the last recorded stage, whether a failed command and exit status were recorded, and the state of the private progress marker, bootstrap file, and install lock. It never prints `.env` values, database credentials, administrator credentials, or command arguments. It does not connect to or change the database, remove markers, rerun migrations, or unlock the installer. Use it alongside private terminal logs and a verified backup; it is a diagnostic aid, not proof that a migration completed or rolled back.


- **Database connection failure:** verify host, database name, username, password, port, TLS settings, and grants. Credentials are not included in the error message.
- **Fresh mode reports tables:** stop. Select a new empty database or restore data and use existing mode.
- **Build fails:** inspect the private terminal output and cPanel Node.js version. Do not delete installation locks to retry blindly.
- **Health check fails:** inspect the cPanel/VPS service logs and confirm PUBLIC_APP_URL, PORT, and DATABASE_URL.
- **Interrupted installation:** preserve a database backup and the current .env/lock files, inspect `installer/.install-in-progress.json` for the last recorded stage, review private terminal output and actual migration state, and recover deliberately. The marker intentionally blocks reruns; remove it only after an administrator confirms the recovery plan. Do not re-run schema initialization against an existing database.


## Controlled recovery decision procedure

After an interrupted install, run the read-only reports from the private application root:

~~~bash
pnpm installer:recovery-report
pnpm installer:migration-recovery
~~~

The recovery report does not inspect or change the database. The migration diagnostic connects read-only and reports tracker/schema signals; neither tool runs migrations or removes the interrupted-install marker. Treat a missing tracker as **unknown**, not proof that a migration never started. A tracker count that matches the journal is also not proof that the schema is correct.

Before any retry, create and verify a restorable backup, inspect the exact failed stage, compare the migration SQL with the real schema/data, and document an administrator-approved recovery plan. If a migration partially applied, repair it deliberately; do not blindly rerun it. If the migration and schema are verified complete, do not rerun it. Even a verified not-started migration is only a candidate for an administrator-approved retry; no recovery helper automatically executes it or authorizes marker removal.


## Existing VPS or hosting-panel deployment (no host provisioning)

Use this path when the VPS already has its domain, HTTPS certificate, reverse proxy, and process manager configured. **Do not run `installer/vps-setup.sh` for a panel-managed deployment**: that script creates its own systemd service and Nginx site. No Certbot, DNS, Nginx, or systemd changes are needed for an application-only update.

From the application's private root in the hosting panel's terminal:

1. Confirm the panel's Node.js runtime is 20+ and pnpm is 10.18.x. Keep `.env` or the panel environment variables private; preserve the existing database URL and secrets.
2. Install the locked dependencies and build the app:

   ```bash
   pnpm install --frozen-lockfile
   pnpm build
   ```

3. In the existing hosting panel, keep its current domain, SSL, proxy, and process configuration. Confirm the startup file is `dist/index.js` and the configured application port matches `PORT`, then restart the application using the panel.
4. After restart, run `pnpm installer:diagnose` from the private application root and verify `GET /api/health` returns `{"status":"ok"}`. Check the panel's private logs if either check fails.

This procedure does **not** run database migrations, replace account credentials, provision a new service, or alter SSL/proxy configuration. If this release requires schema changes, first verify a restorable database backup and the exact target database, then follow the documented migration/recovery procedure separately. Do not use fresh-install mode on an existing database.


## Trading worker runtime verification

After the normal installer checks, run `pnpm installer:verify-workers` from the private application root. This additional read-only check confirms that the supported production start wrapper performs guarded main migrations and read-only worker-schema contract checks before launching the persistent application process, and that the server entrypoint registers the server-managed Trading qualification and lifecycle loops.

It also checks that the database contains `trading_tier_qualification_jobs` and `worker_health_registry`, and validates the health registry's required columns and indexes. It never runs migrations or changes financial records. If a check fails, take and verify a database backup before following the guarded migration workflow; do not create or alter worker tables manually. A passing check confirms source wiring and schema shape, not that the live workers are currently healthy; use **Trade Settings → Worker Health & Recovery** and private service logs to inspect runtime heartbeats and errors.
