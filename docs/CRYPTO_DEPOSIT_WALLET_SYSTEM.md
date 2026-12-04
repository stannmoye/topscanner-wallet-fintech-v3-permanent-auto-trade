# Crypto Deposit Wallet System — How It Works

This document explains, in plain English, how customers deposit **Bitcoin (BTC)**,
**Ethereum (ETH)** and **USDT** into the platform, how the administrator sees those
funds, and how the administrator sends (sweeps) them to the platform's **BitPay
Wallet**.

It describes the intended design. The staged build tasks live in
[`CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md`](./CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md).

> Nothing in this feature lets a customer send money out. Withdrawals stay on the
> existing **manual withdrawal → admin ticket/notification** flow.

---

## 1. The big picture

One server runs the platform. It hosts **two separate programs**:

- **Program A — Deposit Service (public).** Gives each customer their own deposit
  address, watches for payments, records them, and lets the **admin credit the
  customer's wallet manually**. It holds **only public keys** — it can create
  addresses but **can never spend**.
- **Program B — Sweeper (private).** Moves coins from customer deposit addresses
  into the platform **BitPay Wallet**, when the admin chooses. It is **not on the
  internet**: the admin reaches it through a secure **SSH tunnel** from their own
  computer.

Customer money sits in the deposit address until the admin sweeps it. The
customer's **balance in the platform** is updated only when the admin credits it.

```
Customer sends crypto ─▶ their permanent deposit address
         │
         ▼
Program A detects it ─▶ records it + notifies the admin  (NO auto-credit)
         │
         ▼
Admin reviews ─▶ MANUALLY credits the customer's wallet (audited, idempotent)

Later, at the admin's choosing:
Admin (offline, via SSH) ─▶ Program B derives + verifies addresses
         └─▶ signs & broadcasts ─▶ coins arrive in the BitPay Wallet
```

---

## 2. Addresses: one per customer per chain, forever

- When a customer first asks for a BTC, ETH or USDT deposit address, the system
  takes the next unused number and **derives an address from the platform's public
  key (xpub)** — no private key is involved.
- It saves "this customer, this chain, this number, this address" **permanently**.
- Asking again returns **the same address**. Addresses **never expire** and are
  **never reused** across customers.
- USDT is sent on the **Ethereum** network, so a customer's **USDT address is their
  ETH address**.
- The customer screen shows the address (with a QR code and a copy button), the
  **minimum deposit** the admin set for that wallet, and how many confirmations are
  needed.

Why this is safe: the server only has the **public** half of the key. Even if the
server is fully compromised, the attacker can **generate addresses but cannot move
a single coin**.

---

## 3. Detection and the admin notification (Program A)

- A background **watcher** checks every deposit address for incoming payments.
  It uses free/public data sources: mempool.space or Blockstream for Bitcoin, and
  Alchemy for Ethereum and USDT.
- To stay within free API limits, **recently active addresses are checked often and
  quiet old addresses are checked less often**.
- The moment a payment appears, the system:
  1. records it (chain, address, transaction ID, amount),
  2. remembers the **transaction ID so the same payment can never be counted
     twice**, and
  3. **notifies the admin in the portal**.
- It watches confirmations: BTC is commonly treated as settled at **3
  confirmations**, ETH/USDT at **12** (both configurable).
- **Only the real USDT contract is accepted.** Fake tokens sent to the address are
  ignored.
- If the data source is down or stale, the system **fails closed** — it records a
  blocked state and never invents a payment.

**There is no auto-credit.** Detection and notification are automatic; **crediting
is the admin's decision.**

---

## 4. How the admin sees the funds (admin portal)

In the admin portal, under **Crypto Deposits** (next to **Bank Deposits**):

- **Settings** — the admin turns each chain on/off, sets the **minimum deposit per
  wallet**, the confirmation counts, the accepted USDT contract, and how often the
  watcher polls.
- **Deposit queue** — every detected deposit, with chain, address, customer,
  amount, confirmations and status (`detected → confirmed → credited`), with
  filters and CSV export.
- **Customer addresses** — the permanent address issued to each customer per chain.
- **Timeline** — a per-deposit audit trail of everything that happened.

When a deposit reaches the confirmation threshold, it reads as **"confirmed —
awaiting admin credit"**, and the admin sees a notification.

---

## 5. How the admin credits a customer wallet

1. Open the deposit in the queue.
2. Review the **on-chain evidence** (transaction ID, amount, confirmations) — the
   admin can verify it on a public block explorer.
3. Press **Credit wallet**. The admin enters/confirms the amount and the wallet
   (BTC / ETH / USDT) and a reason.
4. The system credits the wallet through the platform's **single authoritative
   ledger path** (the same path used for bank deposits and manual adjustments),
   which:
   - writes the balance change and a ledger entry **atomically**,
   - uses an **idempotency key**, so double-clicking or retrying cannot credit
     twice,
   - stores **who** credited it and **when**, and
   - notifies the customer.

The amount can be credited in the matching crypto wallet, or converted — this
follows the same conversion rules the platform already uses for crypto wallets.
The admin is always in control.

---

## 6. How the admin sends funds to the BitPay Wallet (sweeping)

Sweeping is the only action that moves coins on-chain, and it is **deliberately
manual and secret**. It is **never exposed in the web portal**.

**Access**

- The sweeper listens **only on the server itself** (`127.0.0.1`). The admin
  reaches it through an **SSH tunnel** from their own computer — it is unreachable
  from the open internet.
- Login is **password + a 2FA code** from an authenticator app.

**What the admin sees**

- A list of **every address that holds money**, with balances read **directly from
  the blockchain** (the sweeper does **not** trust Program A's numbers).
- The **destination addresses** (the BitPay BTC and ETH addresses) come from a
  **protected configuration file**, not the web page. The page shows them, and the
  admin must **retype the first and last 6 characters** of each before any send.
  Even if Program A were hacked, the sweeper can only send to those two addresses.

**Running a sweep**

1. Log in and choose what to sweep.
2. Review a **preview of every transaction and its fee**.
3. Type the **deposit seed**. (For USDT, also type the **gas wallet key** — see
   below.)
4. Press go. The sweeper **derives every address from the typed seed and compares
   them to the stored addresses**. **If even one does not match, it stops and sends
   nothing** — this is the guard against typing the wrong seed.
5. A **one-time helper** signs and broadcasts the transactions, **wipes the seed
   from memory**, and exits.
6. The admin sees the **transaction IDs** and checks that the **BitPay Wallet
   received the funds**.

**The gas wallet (for USDT).** Sending USDT costs a small amount of ETH, and a
customer's address may have none. So the platform keeps a **small separate wallet
holding a little ETH**. During a sweep the sweeper sends a little gas to the
address, moves the USDT, then moves any leftover ETH back. This gas wallet uses a
**different seed** from the deposit seed.

### Running the sweeper (runbook)

The sweeper is its own process (`sweeper/`, started with `pnpm sweeper`). It binds
to `127.0.0.1` only, so reach it through an SSH tunnel from your own computer:

```bash
# on your computer
ssh -N -L 8787:127.0.0.1:8787 user@server     # then open http://127.0.0.1:8787
```

Server-side environment (keep secrets out of shell history where possible):

| Variable | Purpose |
| --- | --- |
| `SWEEPER_CONFIG_FILE` | Path to the protected JSON (default `.crypto-deposit/sweeper.json`, mode `0600`). Holds the BitPay **BTC** and **ETH** addresses and the `network`. |
| `SWEEPER_PASSWORD` | The sweeper login password. |
| `SWEEPER_TOTP_SECRET` | The base32 authenticator secret (the same 2FA as the admin portal). |
| `SWEEPER_GAS_ADDRESS` | Public address of the USDT gas wallet (used to show whether a top-up is affordable). |
| `SWEEPER_BTC_API` / `SWEEPER_ALCHEMY_URL` | Chain data/broadcast endpoints (fall back to the web watcher's `CRYPTO_DEPOSIT_*` values). |
| `SWEEPER_USDT_CONTRACT` / `SWEEPER_ETH_CHAIN_ID` | Optional USDT contract / EVM chain id (a chain id that disagrees with `network` is rejected). |
| `DATABASE_URL` | Read-only access used to load the stored addresses for derive-and-verify. |

Example protected config file (`.crypto-deposit/sweeper.json`, `chmod 600`):

```json
{
  "version": 1,
  "network": "mainnet",
  "walletLabel": "BitPay treasury",
  "destinations": {
    "BTC": "bc1q…",
    "ETH": "0x…"
  }
}
```

The sweep itself: log in (password + 2FA), open the preview, **retype the first and
last 6 characters** of the BTC and ETH destinations, then type the deposit seed
(and the gas wallet key for USDT). The helper derives every address from the seed,
compares them to the database, and **aborts if anything does not match**. On
success it broadcasts, prints the transaction IDs, and wipes the seed from memory.

---

## 7. Keys and moving the server (SSH commands)

The platform keeps a single **master seed** that generates every deposit address.
This seed is created **offline** and written on **paper or metal, with two copies
in two separate places**. It is **never stored on the server**.

The server stores only the **public keys (xpubs)** needed to create addresses.

The admin manages keys with a small command-line tool over SSH:

- **Generate** (`crypto-deposit-keys generate`) — run **offline**. Prints the seed
  and the two xpubs. Never saves the seed to disk.
- **Export** (`crypto-deposit-keys export`) — writes the **watch-only xpub bundle**
  (no seed) so it can be carried to a **new server** during a move.
- **Import** (`crypto-deposit-keys import`) — loads the bundle on the **new
  server** into the protected config location.
- **Verify** (`crypto-deposit-keys verify`) — derives addresses from the stored
  xpubs and checks they match the database; used before trusting a new host, and
  as a safety check inside the sweeper.

Because the seed regenerates every address, a lost server is **not** a lost
treasury: restore the database backup to get customer balances back, and use the
seed (offline) whenever the coins must be moved.

---

## 8. Security protections

| Protection | What it does |
| --- | --- |
| Watch-only on the server | The always-on internet-facing server holds **no seed and no private key**; it can create addresses but cannot spend. |
| Offline seed | The seed is created offline, stored on paper/metal in two places, typed only into the offline sweeper. |
| SSH-only + 2FA sweeper | The sweeper is unreachable from the internet and needs password + authenticator code. |
| Retype-first/last-6 confirmation | Defends against a mistyped or tampered destination address. |
| Seed verification before send | Any mismatch between the seed and the stored addresses aborts the whole sweep. |
| Destination allow-list | The sweeper can only send to the two configured BitPay addresses, enforced in code. |
| Real-USDT-contract only | Fake tokens are ignored. |
| No double crediting | Transaction IDs and idempotency keys make each payment credit exactly once. |
| Fail-closed | Missing/stale chain data never produces a credit or a "confirmed" state. |
| Reorg safety | A confirmation that drops reverts the deposit to unconfirmed and blocks crediting. |
| Full audit | Every detection, credit, dismiss and settings change is recorded with its actor; nothing is edited or deleted. |
| No withdraw path | There is no customer-facing blockchain send; withdrawals stay on the manual ticket flow. |
| Seed-scan tests | Automated tests fail the build if the seed ever appears in logs, temp files or the database. |
| Server hygiene | Only ports 80/443 open, SSH key-only, automatic security updates, separate Linux users per program, strict file permissions, **no core dumps / no swap** for the sweeper (memory can hold the seed), encrypted database backups **with no keys in them**. |

### Server hardening checklist

Tick every box on the host that runs the web platform (Program A) **and** the
offline sweeper (Program B) before real money is accepted:

- [ ] Only **ports 80/443** are exposed publicly. No database, sweeper or SSH
      port is open to the internet — the admin portal and the sweeper are reached
      only through your own access control / an SSH tunnel.
- [ ] **SSH is key-only** (`PasswordAuthentication no`, `PermitRootLogin no`),
      and the sweeper SSH access requires **password + authenticator code**.
- [ ] **Automatic security updates** are enabled (e.g. `unattended-upgrades`);
      critical patches do not wait for a human.
- [ ] **A separate Linux user per program** (`arbitrade-web`, `arbitrade-sweeper`)
      with the least privilege each needs; no shared logins.
- [ ] **Strict file permissions**: the protected sweeper config and its directory
      are `0600`/`0700` (`SWEEPER_CONFIG_FILE`, default `.crypto-deposit/sweeper.json`);
      the app `.env` and TOTP encryption key are readable only by their service user.
- [ ] **No core dumps / no swap** for the sweeper: run it with `ulimit -c 0` or
      install `sweeper/sweeper.service` (`LimitCORE=0`, `NoNewPrivileges=true`,
      `PrivateTmp=true`). A core dump could contain the seed.
- [ ] **Encrypted database backups with no keys in them**: the backup must not
      contain the seed or any private key (the schema stores none — see §7); keep
      the encryption passphrase offline, separate from the backup.
- [ ] The **seed is never typed on the internet-facing host**; it is entered only
      on the offline sweeper (see §6 and §7).

---

## 9. Testing and drills before real money

Nothing here has been proven until it has been rehearsed. This section is the
checklist an operator works through **before** the platform accepts real coins.
Everything marked **(automated)** already runs in the test suite / CI; everything
marked **(operator)** is performed by hand against a live test network and the
result is recorded.

**Pre-flight (environment).** Confirm on the host before any drill:

- [ ] The database is reachable (`DATABASE_URL`) and its schema is migrated.
- [ ] The **watch-only xpub bundle** for the target network is imported
      (`crypto:keys import`) and `crypto:keys verify` prints `verify OK`.
- [ ] `CRYPTO_DEPOSIT_BTC_API` and `CRYPTO_DEPOSIT_ALCHEMY_URL` point at the
      **drill** network (signet/testnet4, Sepolia) — never mainnet during drills.
- [ ] The offline sweeper has `SWEEPER_PASSWORD`, `SWEEPER_TOTP_SECRET`, a
      protected `SWEEPER_CONFIG_FILE` and `SWEEPER_REQUIRE_HARDENING=1`.
- [ ] Detection is enabled (`CRYPTO_DEPOSIT_WATCH_DISABLED` unset or `0`).

The exact variable names and ready-to-fill testnet values live in
[`.env.example`](../.env.example); this document explains the procedure.

**Guided runner.** Instead of working through this by hand the first time, run the
guided script — it narrates every step in plain language, checks the settings and
files, proves the addresses, reports the watcher's health, simulates a provider
outage, runs the 10,000-address load check, and finally writes a no-secrets
evidence file. It never prints a secret and never touches mainnet without **two**
explicit confirmations:

```bash
pnpm crypto:drills                       # the full guided tour (safe phases)
pnpm crypto:drills --phase preflight     # just one phase
pnpm crypto:drills --run-cycle           # actually poll during the watcher phases
pnpm crypto:drills --phase mainnet --network mainnet --confirm-mainnet
pnpm crypto:drills --help                # what every phase does
```

(The live signet/testnet4 + Sepolia + mainnet steps below still need you to send
the practice coins by hand and confirm the result.)

### 9.1 Automated checks (run in CI)

These run offline on every commit (`pnpm test`) and need no network or funds:

| Check | Where |
| --- | --- |
| Correct address creation — deterministic, unique, chain-valid, at fleet scale | `server/crypto-deposits-stage8.contract.test.ts`; `server/crypto-deposit-keys.contract.test.ts` |
| No double crediting (address / detection / credit idempotency keys) | `server/crypto-deposits-stage8.contract.test.ts`; `server/crypto-deposits.contract.test.ts` |
| No customer or web route can send crypto out | `server/crypto-deposits-security.contract.test.ts` |
| No seed in logs/files/DB (source + schema scan) | `server/crypto-deposits-hardening.contract.test.ts`; `sweeper/hardening.test.ts` |
| Token guard — a fake USDT contract is ignored | `server/crypto-deposits-stage8.contract.test.ts` |
| Provider outage fails closed (no poll, no credit, no record) | `server/crypto-deposits-stage8.contract.test.ts`; `server/cryptoDepositsWatcher.test.ts` |
| Load budget — the schedule stays bounded past 10,000 addresses | `server/cryptoDepositsWatcher.test.ts` |
| Failure drills — wrong seed aborts; crash mid-sweep never double-sends; dry run sends nothing; a tampered destination is refused | `sweeper/stage8.drills.test.ts` |

### 9.2 Testnet drills (operator)

Run the full detect → notify → credit → sweep loop on test networks first. The
same code paths run, with worthless coins:

- **Bitcoin — signet or testnet4.** Point `CRYPTO_DEPOSIT_BTC_API` at the matching
  mempool.space host (`https://mempool.space/signet` or `…/testnet4`), import a
  **testnet** xpub bundle (`node scripts/crypto-deposit-keys.mjs` with a testnet
  network), send a small amount to a customer's `tb1…` address, and confirm the
  admin notification appears and the credit works. In the sweeper config set
  `network: "testnet"`.
- **Ethereum — Sepolia.** Point `CRYPTO_DEPOSIT_ALCHEMY_URL` and
  `SWEEPER_ALCHEMY_URL` at a Sepolia endpoint, set the Sepolia USDT test
  contract, and repeat the loop for ETH and USDT (including a USDT sweep that
  tops up gas from the gas wallet on Sepolia).
- Record, for each run: the commit SHA deployed, the transaction IDs, and the
  resulting admin notifications.

### 9.3 Failure drills (operator)

Deliberately break things and confirm the system fails **closed**:

- **Provider goes down.** Stop the provider (or point the URL at a dead host).
  The watcher must log provider errors, credit nothing, and show a degraded/down
  health state in the admin status — never a fabricated deposit.
- **Process dies mid-sweep.** Kill the sweeper after its first line is broadcast.
  Re-run: it rebuilds the plan from **live balances**, so already-swept funds are
  gone (blocked) and nothing is sent twice.
- **Wrong seed is typed.** Enter a different valid seed. The sweep must **abort**
  with mismatches and broadcast nothing. (Proven automated; rehearse it live too.)

### 9.4 Load test (operator)

Seed the database with **10,000+** deposit addresses, then confirm one watcher
cycle still completes within its budget (the per-cycle cap, default 200, keeps
each cycle bounded and prioritises recently active addresses).

### 9.5 Mainnet rollout (operator)

Only after 9.1–9.4 pass:

1. Deploy the **mainnet** xpub bundle and provider endpoints.
2. Accept **tiny real amounts** first and confirm detect → notify → credit →
   sweep end to end.
3. Increase to a **controlled size** the business is willing to have at risk.
4. Keep sweeping regularly so little is exposed on the hot server at any time.

### 9.6 Exact-SHA evidence

Per [`BUILD_SOURCE.json`](../BUILD_SOURCE.json), a build is identified by its
**full 40-character commit SHA**, never a branch name or ZIP label. Before any
mainnet step:

- Resolve the current `refs/heads/main` SHA and record it.
- Confirm **GitHub Actions** shows `pnpm install --frozen-lockfile`, `pnpm check`,
  `pnpm test` and `pnpm build` passing on that exact SHA
  (`.github/workflows/full-production-release.yml`).
- Attach the drill results from 9.2–9.5 to that SHA. An older branch run does not
  certify a newer commit, and a passing source build is **not** hosted acceptance.

---

## 10. Day to day

- **Customer pays:** the payment is detected, the admin is notified, and once the
  admin credits it the customer's balance updates. The coins wait in the deposit
  address.
- **Admin sweeps:** weekly, daily, or whenever — sweeping often limits how much is
  exposed if the seed ever leaked.
- **Admin withdraws:** opens the **BitPay Wallet** app and sends from there.
- **Server dies:** the coins are safe (the seed regenerates every address), and
  restoring the database backup brings customer balances back.

---

## 11. Operations runbook

Three procedures an operator actually performs: **moving the server**,
**recovering from a disaster**, and **rotating to a fresh seed**. Every step ends
with a verification step — never skip it. Run all of them with the seed kept
**offline**; the commands below that touch the seed run on the offline machine.

### 11.1 Move the platform to a new server

The seed never moves. Only the **database** and the public **xpub bundle** move.

1. Build the new host per §8's hardening checklist (`pnpm install
   --frozen-lockfile`, then `pnpm check`, `pnpm test`, `pnpm build` must pass).
   Configure `.env` (`DATABASE_URL`, `UPLOADS_DIR`, the provider URLs).
2. **Pause detection** on the old host so a deposit cannot be seen twice:
   set `CRYPTO_DEPOSIT_WATCH_DISABLED=1` and restart the app.
3. Copy the **database backup** to the new host and restore it.
4. **Export the watch-only bundle** on the old host (no seed):
   `pnpm crypto:keys export --out crypto-deposit-xpub-export.json`
5. Copy that file to the new host (`scp`), then
   `pnpm crypto:keys import --in crypto-deposit-xpub-export.json`.
6. **Verify** on the new host: `pnpm crypto:keys verify` — it must print
   `verify OK`. If any address mismatches, **stop**: the new host is not the same
   wallet.
7. Repoint DNS / the load balancer to the new host, then start the app and the
   watcher there.
8. Re-enable detection (unset `CRYPTO_DEPOSIT_WATCH_DISABLED`), then **delete the
   exported bundle file** from both hosts.
9. Keep the old host online (read-only) until the new host is confirmed, as a
   rollback.

The offline sweeper does not move: it reads the database through your SSH tunnel,
so just point the tunnel at the new host.

### 11.2 Disaster recovery

The treasury is the **seed**, which is offline. The database is a convenience
store of balances and addresses, **not** the money. That is why most disasters
are survivable.

| What was lost | Are the coins safe? | What to do |
| --- | --- | --- |
| The web server / host (disk, hardware) | **Yes** — coins sit at addresses only the offline seed controls | Rebuild the host, restore the database, import the xpub bundle, `verify` (see 11.1) |
| The database (corruption) | **Yes** | Restore the latest backup. Anything detected after the backup is simply **re-detected** by the watcher — detection is idempotent per `chain + txHash + logIndex`, and crediting is idempotent per deposit, so **nothing is credited twice** |
| The xpub bundle file only | **Yes** | Regenerate it from the offline seed: `pnpm crypto:keys derive --from <seed-file> --out .crypto-deposit/xpub.json` (like `generate`, it refuses to run on a networked machine), then `verify` |
| The seed | **No — unrecoverable** | The addresses are permanent and can only be spent with the seed. This is why two offline paper/metal copies, in two places, are mandatory. There is no software fix |
| The seed (leaked) | At risk | Treat as compromised: move everything out immediately and rotate (§11.3) |

**Recovery steps (web server lost):** stand up a replacement host (§8 checklist
+ step 1 of 11.1), restore the newest database backup, then bring the watch-only
keys back — from a saved copy of the xpub bundle *or* by rebuilding it from the
offline seed with `crypto:keys derive` (§11.3) — and finish with `pnpm
crypto:keys verify`. Confirm the admin portal shows the customer addresses and
balances, confirm the watcher is running, and only then accept new deposits.

### 11.3 Rotate to a fresh seed (safely)

**Addresses are derived from the seed, so a new seed means new addresses.** Old
deposit addresses keep working forever and are spendable only with the **old**
seed. Therefore rotation is not "delete and replace" — it is a careful handover:

1. **Sweep everything** from the current (old) addresses to the BitPay Wallet
   using the offline sweeper (§6), and confirm the balances are drained.
2. **Create the new seed offline** and the new bundle:
   `pnpm crypto:keys generate --out new-xpub.json` then
   `pnpm crypto:keys import --in new-xpub.json` on the server. New customers now
   receive addresses from the **new** seed.
3. **Keep the old seed forever.** Do not destroy it: late or dust payments can
   still arrive at old addresses. Store it with its source (which range of
   customers it served) and keep it available for one final sweep.
4. `pnpm crypto:keys verify` against the new bundle.
5. If the reason for rotating was a **suspected leak**, move all funds out of the
   old addresses **first** (step 1) before anyone else can.

> Rotating changes the addresses new customers see. Because a customer's address
> is meant to be permanent, only rotate when you must (leak, or a deliberate
> migration) — never as routine maintenance.

---

## 12. Honest limits

- **Typing the seed on the same server is the weakest point.** If the server is
  compromised at that exact moment, the seed could be stolen. The design reduces
  this risk (offline typing, one-time helper, no core dumps) but cannot remove it.
- **A coding mistake can cost money**, which is why the testing stages and an
  independent security review matter before large amounts.
- **Licensing:** holding customer money may be regulated where you operate. Check
  the rules; this document is not legal advice.

---

## 13. Glossary

- **Seed** — the master secret (12/24 words) that generates every deposit address.
  Spends everything. Stored offline, on paper/metal.
- **xpub** — the *public* key spreadsheet for the seed. Creates addresses but
  cannot spend. This is the only key material on the server.
- **Deposit address** — a permanent, per-customer, per-chain address.
- **Watcher** — the background job that notices incoming payments.
- **Sweep** — moving coins from deposit addresses to the BitPay Wallet.
- **Gas wallet** — a small separate wallet with a little ETH used to pay the fee
  for sending USDT.
- **Confirmations** — how many blocks have built on the block containing the
  payment; more means it is harder to reverse.
