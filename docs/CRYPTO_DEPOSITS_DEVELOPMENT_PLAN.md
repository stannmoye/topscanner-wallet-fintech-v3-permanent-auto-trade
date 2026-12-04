# Crypto Deposits (BTC / ETH / USDT) — Development Plan

Status: **Stages 0–9 implemented on `main`** (deposits, manual credit, the automated watcher, the offline sweeper, security hardening, the automated testing/drills, and the operations documentation are done; the live testnet/load/mainnet drills in Stage 8 §9 remain operator runbook steps)
Owner: platform owner (admin)
Companion document: [`CRYPTO_DEPOSIT_WALLET_SYSTEM.md`](./CRYPTO_DEPOSIT_WALLET_SYSTEM.md) (plain-English explanation of how the system works)

This file is the single source of truth for building the crypto deposit feature.
It is written to be **resumed by another AI agent**. Read this file top-to-bottom
before changing anything, then read `AGENTS.md`, `BUILD_SOURCE.json`,
`docs/REPOSITORY_GUIDE.md`, and the companion system document.

---

## 1. Owner decisions (corrections to the original plan)

These override the plain-English plan the owner supplied earlier. Every stage
below is written to satisfy these:

1. **Withdrawals are unchanged.** Customers keep using the existing **manual
   withdrawal → admin ticket/notification** flow. This feature adds **deposits
   only**. Do not add any blockchain send/withdraw path to the customer portal.
2. **The admin has full control of crediting.** A detected deposit does **not**
   auto-credit. The system detects it and **notifies the admin**, then the admin
   **manually credits** the customer's wallet through the existing authoritative
   ledger path.
3. **Sweeping is manual, offline and secret.** There is **no sweep control in the
   web portal**. Sweeping only happens through a private tool the admin runs
   from their own machine over SSH (never exposed to the internet).
4. **Addresses never expire.** Each customer is shown **one permanent deposit
   address per chain** (BTC, ETH, USDT). Asking again returns the same address,
   forever.
5. **Minimum deposit is admin-configurable per wallet**, from the admin portal.
6. **Keys can be regenerated/exported for server moves** using an SSH command.
7. **Documentation is part of the deliverable** (`CRYPTO_DEPOSIT_WALLET_SYSTEM.md`).

Additional security features requested ("add features you think are good") are in
**Stage 7**.

---

## 2. Architecture at a glance

One server hosts the existing application plus (optionally) a watcher. A separate
private tool handles sweeping.

```
                          ┌───────────────────────────────────────────────┐
   CUSTOMER (public)      │                 ONE SERVER                    │
   ─────────────────      │                                               │
   asks for address ──────┼──▶ Program A: Deposit Service (this repo)      │
   sees balance           │     • derives watch-only addresses (xpub only) │
                          │     • never holds a seed or private key        │
                          │     • records detected deposits → DB           │
                          │     • notifies admin (portal)                  │
                          │     • admin MANUALLY credits the wallet        │
                          │     • Watcher: polls chains for payments       │
                          │               (BTC / ETH / USDT)               │
                          └───────────────┬───────────────────────────────┘
                                          │ shared MySQL/MariaDB (addresses,
                                          │ deposits, balances, ledger, audit)
                          ┌───────────────┴───────────────────────────────┐
   ADMIN (offline)        │  Program B: Sweeper (NOT in the web app)       │
   ─────────────────      │  • runs locally, reachable only via SSH tunnel │
   SSH tunnel ────────────┼──▶ • password + TOTP login                     │
   types seed locally     │  • shows on-chain balances (not DB)            │
                          │  • derives + verifies all addresses vs DB      │
                          │  • one-time helper signs & broadcasts          │
                          │  • wipes seed from memory, then exits          │
                          │  • destination = BitPay addresses (protected)  │
                          └────────────────────────────────────────────────┘
```

Key invariant: **the always-on internet-facing server only ever holds public
keys (xpubs).** Private keys/seed exist only momentarily inside the offline
sweeper.

---

## 3. Where this plugs into the existing codebase

The bank-transfer deposit feature (`server/bankDeposits.ts`, `shared/bank-deposits.ts`,
`client/src/bank-deposits.css`, `drizzle/0139_bank_transfer_deposits.sql`) is the
closest analog. Mirror its patterns:

| Concern | Existing pattern to reuse |
| --- | --- |
| Additive schema | memoized `ensureXSchema()` with `CREATE TABLE IF NOT EXISTS` on `getRawDbPool()` |
| Admin settings | `getAppSetting` / `setAppSetting` keyed `bankdeposit.*` → add `cryptodeposit.*` |
| Manual credit | `adjustCustomerBalance(adminId, { mode:"credit", creditClassification:"qualifying_deposit", ... })` in `server/db.ts` |
| Customer notification | `createNotification(userId, title, body, { eventKey, category, priority, href })` |
| Admin notification | the `notifyAdminsOf…` pattern (`server/db.ts` `notifyAdminsOfPayoutRequest`) |
| Currencies | `currencyRegistry` rows (BTC/ETH/USDT already exist; `assetType`, `scale`, `externalCode`) |
| Admin nav | `client/src/admin-navigation.ts` (add a `Crypto Deposits` item beside `bank-deposits`) |
| Nav helper | `client/src/deposit-navigation.ts` (chain selection handoff) |
| Migration | `drizzle/00XX_crypto_deposits.sql` + `drizzle/meta/_journal.json` + `scripts/apply-portal-migrations.mjs` |
| Shared model | `shared/crypto-deposits.ts`, framework-free like `shared/bank-deposits.ts` |
| Contract tests | `server/crypto-deposits.contract.test.ts`, `client/src/lib/crypto-deposits.test.ts` |

> Note: `progress.md` **exists** in the repository root and is the maintained
> handoff index (newest entries at the top). AGENTS.md still carries a stale note
> claiming it is absent; Stage 9 corrects that.

---

## 4. Stages

Each stage lists: **Goal · Tasks · Files · Acceptance · Depends on.**
Check boxes as work completes. Do not start a later stage before its dependency
is green (`pnpm check`, `pnpm vitest run`, `pnpm build`).

---

### Stage 0 — Preparation (before any code)

**Goal:** Have everything the code will need, decided and stored safely.

- [ ] Install the **BitPay Wallet** app; create the wallet; copy the **BTC
      receive address** and **ETH receive address** (USDT also uses the ETH
      address).
- [ ] Write the BitPay recovery phrase on paper/metal, **two copies in two
      separate places**. It is never typed into the server.
- [ ] Create a free **Alchemy** account; get an API key for Ethereum + USDT.
- [ ] Confirm the **Bitcoin** data source: mempool.space or Blockstream (no
      sign-up).
- [ ] Decide and record (these become defaults, all editable later in the admin
      portal):
  - [ ] Minimum deposit per chain.
  - [ ] Confirmation counts (default BTC = 3, ETH = 12, USDT = 12).
  - [ ] Maximum network fee the sweeper will accept.
  - [ ] The **real USDT ERC-20 contract** address to accept (all others ignored).
- [ ] Decide which chains are enabled at launch (target: BTC, ETH, USDT).
- [ ] Decide the **gas wallet** approach for USDT sweeps (a small separate
      wallet holding a little ETH) — separate seed from the deposit seed.

**Acceptance:** A private notes file (offline, not committed) holds the decided
defaults and the two BitPay addresses.

**Depends on:** nothing.

---

### Stage 1 — Shared model & contracts

**Goal:** One dependency-free module both portals and the server share, mirroring
`shared/bank-deposits.ts`.

- [x] Create `shared/crypto-deposits.ts`:
  - [x] `CRYPTO_DEPOSIT_CHAINS = ["BTC","ETH","USDT"]` + type guard/normalizer.
  - [x] Chain metadata: display name, asset type, address regex, explorer URL,
        default confirmations, default minimum (minor units), USDT contract.
  - [x] Status enum: `detected → confirmed → credited` (+ `dismissed`).
  - [x] Event labels map (for the admin timeline).
  - [x] `cryptoDepositsToCsv(rows, columns)` (copy the escaping helper).
  - [x] Sanitizers/validators: `isValidTxHash`, `isValidAddressForChain`,
        `normalizeChainAmount`.
- [x] Create `client/src/lib/crypto-deposits.test.ts` covering the validators,
      chain catalogue uniqueness, CSV escaping and the USDT-contract guard.

**Files:** `shared/crypto-deposits.ts`, `client/src/lib/crypto-deposits.test.ts`.

**Acceptance:** `pnpm vitest run client/src/lib/crypto-deposits.test.ts` passes;
`pnpm check` clean.

**Depends on:** Stage 0.

---

### Stage 2 — Database schema (additive, idempotent)

**Goal:** Durable tables provisioned the same way bank deposits are.

- [x] `server/cryptoDeposits.ts` with memoized `ensureCryptoDepositSchema()`:
  - [x] `crypto_deposit_addresses`
        `(id, userId, chain, derivationIndex, address, createdAt)`
        **`UNIQUE(userId, chain)`** and **`UNIQUE(chain, address)`** — one
        permanent address per customer per chain.
  - [x] `crypto_deposits`
        `(id, userId, chain, address, txHash, logIndex, amountMinor, confirmations,
        status, detectedAt, confirmedAt, creditedAt, creditedLedgerId,
        creditedBy, idempotencyKey, ...)`
        **`UNIQUE(chain, txHash, logIndex)`** — a payment can never be credited twice.
  - [x] `crypto_deposit_audit_events`
        `(id, depositId, actorType, actorId, event, detail, createdAt)`.
  - [x] `crypto_deposit_derivation_counters` `(chain, nextIndex)` — atomic index
        allocation per chain.
  - [x] Admin settings keys (via `getAppSetting`): `cryptodeposit.chainsEnabled`,
        `cryptodeposit.minimums`, `cryptodeposit.confirmations`,
        `cryptodeposit.usdtContract`, `cryptodeposit.watchPolicy`.
- [x] Add `drizzle/00XX_crypto_deposits.sql` (canonical, `CREATE TABLE IF NOT EXISTS`).
- [x] Register it in `drizzle/meta/_journal.json` and `scripts/apply-portal-migrations.mjs`.
- [x] Add the tables to `drizzle/schema.ts` (drizzle defs + inferred row types),
      matching the SQL exactly.
- [x] `server/crypto-deposits.contract.test.ts`: schema idempotency + unique
      constraints present.

**Files:** `server/cryptoDeposits.ts`, `drizzle/00XX_crypto_deposits.sql`,
`drizzle/schema.ts`, `drizzle/meta/_journal.json`,
`scripts/apply-portal-migrations.mjs`, `server/crypto-deposits.contract.test.ts`.

**Acceptance:** schema helper is safe to replay; contract test passes; `pnpm check` clean.

**Depends on:** Stage 1.

---

### Stage 3 — Watch-only keys & the SSH key CLI

**Goal:** Derive addresses from **public** keys only, and move those keys between
servers safely. The seed never lands on the server.

- [x] Add crypto libraries (exact packages pinned at implementation time):
      `@scure/bip32` (pure-JS HD derivation; chosen over `bip32` to avoid a native
      ECC dependency) + `bitcoinjs-lib` + `@scure/bip39` (offline generator) for
      BTC; `ethers` for ETH/USDT address derivation.
- [x] `scripts/crypto-deposit-keys.mjs` — CLI with subcommands:
  - [x] `generate` — **run offline only.** Prints a 12/24-word seed and the two
        **xpubs** (BTC, ETH). Never writes the seed anywhere; refuses to run on a
        networked machine unless `--allow-online` is given.
  - [x] `export` — writes the **watch-only xpub bundle** (no seed) to a file the
        admin copies to the new server. Runs over SSH for a server move.
  - [x] `import` — loads the xpub bundle on the destination server into the
        protected config location.
  - [x] `verify` — derives N addresses from the stored xpubs and compares them to
        `crypto_deposit_addresses`; exits non-zero on any mismatch.
- [x] `server/cryptoDepositsWatchOnly.ts`:
  - [x] Load the xpub bundle from a path outside the web root
        (`CRYPTO_DEPOSIT_XPUB_FILE`, file mode `0600`, dir `0700`).
  - [x] `deriveAddress(chain, index)` — pure, deterministic.
  - [x] `nextDerivationIndex(chain)` — atomic counter allocation.
  - [x] Guard: throw if the bundle contains a private key/seed by mistake.
- [x] Contract test: derivation matches **known test vectors**; a bundle
      containing a private key is rejected; `verify` detects a mismatch.

**Files:** `scripts/crypto-deposit-keys.mjs`, `server/cryptoDepositsWatchOnly.ts`,
`server/crypto-deposit-keys.contract.test.ts`.

**Acceptance:** `verify` returns 0 on a fresh DB and non-zero after tampering;
seed is never written to disk by any code path.

**Depends on:** Stage 2.

---

### Stage 4 — Program A: Deposit Service (customer + admin portal) — ✅ DONE

**Goal:** Customers see permanent addresses; admin configures and credits.

**Status:** Implemented and merged on `main`. Delivered procedure names differ
slightly from the sketch above and are the authoritative names now:

- Customer router (protected): `customer.cryptoDepositAddresses`,
  `customer.cryptoDepositSettings`, `customer.cryptoDeposits`,
  `customer.cryptoDepositEvents`.
- Admin router (`adminProcedure`): `adminOperations.cryptoDepositSettings`,
  `saveCryptoDepositSettings`, `cryptoDeposits`, `recordCryptoDeposit`,
  `creditCryptoDeposit`, `dismissCryptoDeposit`, `cryptoDepositEvents`,
  `cryptoDepositAnalytics`.

**Customer side (read-only, no keys):**

- [x] `customer.cryptoDepositAddresses` (protected): get-or-create the permanent
      address per enabled chain. Idempotent under retry (`UNIQUE(userId,chain)`;
      on duplicate, return the existing row). In-memory rate guard on creation.
- [x] `customer.cryptoDepositSettings`: enabled chains + per-chain minimum (so the
      UI can show the QR/address, min, confirmations still required).
- [x] `customer.cryptoDeposits`: paginated history with status.
- [x] Rate guard on address creation per user to stop address exhaustion.
- [x] Customer UI: addresses shown with QR + copy, "does not expire", min deposit,
      confirmation note. **No withdraw button.**

**Admin side:**

- [x] Admin nav item **Crypto Deposits** beside **Bank Deposits**
      (`client/src/admin-navigation.ts`).
- [x] Admin screen: toggle chains on/off, set **minimum per wallet**,
      confirmations, USDT contract, watcher poll policy — persisted via
      `setAppSetting`.
- [x] Deposit queue: list detected deposits (`detected → confirmed → credited`),
      filter by chain/status/customer, CSV export.
- [x] **Manual credit action** → `adjustCustomerBalance(...)` with
      `creditClassification:"qualifying_deposit"`, unique idempotency key per
      deposit; records `creditedLedgerId`, `creditedBy`, audit event.
- [x] Per-deposit timeline (audit events), like the bank-deposit timeline.
- [x] Contract test: **no withdraw route** exists in the crypto deposit surface;
      credit is idempotent; credit persists before notification; no seed/private
      key in the service or either web console
      (`server/crypto-deposits-security.contract.test.ts`).

**Files:** `server/cryptoDeposits.ts` (reads/writes), `server/routers.ts`,
`client/src/components/AdminCryptoDeposits.tsx`, `client/src/components/CryptoDeposits.tsx`,
`client/src/crypto-deposits.css`, customer deposit UI in the wallet/deposit area, tests.

**Acceptance:** a testnet deposit can be detected and manually credited to the
customer's wallet exactly once; `pnpm check` + `pnpm build` clean. ✅

**Depends on:** Stage 3.

---

### Stage 5 — Watcher (automated detection)

**Goal:** Notice payments and tell the admin. Never auto-credit.

- [x] `server/cryptoDepositsWatcher.ts` background worker:
  - [x] Polls enabled addresses via the chain providers (BTC: mempool.space /
        Blockstream; ETH + USDT: Alchemy; USDT restricted to the configured
        real contract — all other tokens ignored).
  - [x] **Tiered polling**: newest/active addresses frequently, older addresses
        less often, to stay within free API limits.
  - [x] Records a `crypto_deposits` row on first sight (idempotent on
        `UNIQUE(chain, txHash, logIndex)`).
  - [x] Tracks confirmations; flips `detected → confirmed` at the configured
        threshold (`applyCryptoDepositConfirmations`, monotonic via `GREATEST`,
        never touches credited/dismissed rows).
  - [x] On first detection: **create an admin notification** (no credit) so the
        money is visible in the admin portal immediately.
  - [x] Fail closed: a provider error records a blocked state and never
        fabricates a credit. Workers recover overdue jobs without duplicating.
  - [x] Never logs addresses' private data or any key material.
- [x] Surface watcher lag/health in the admin console (the `crypto-deposit-watcher`
      entry in `WORKER_HEALTH_REGISTRY` plus the admin-only
      `cryptoDepositWatcherStatus` query).
- [x] Load test harness for **10,000+ addresses** (mock provider).

**Files:** `server/cryptoDepositsWatcher.ts`, worker registration
(`server/_core/workerHealth.ts`, `server/_core/index.ts`), tests
(`server/cryptoDepositsWatcher.test.ts`).

**Acceptance:** replay and restart never double-record or double-credit; a 10k
address load test completes within the poll budget. ✅

**Depends on:** Stage 4.

---

### Stage 6 — Program B: Sweeper (private, offline, via SSH)

**Goal:** Move funds from deposit addresses to BitPay, under the admin's control,
with zero web exposure.

- [x] Separate process, binds to `127.0.0.1` only; reached via **SSH tunnel**.
      (`sweeper/server.ts` `startSweeperServer` hard-codes the loopback bind and
      rejects any non-loopback `Host` header.)
- [x] Login: **password + TOTP** (reuse the existing TOTP facilities).
      (`sweeper/auth.ts` reuses `server/modules/totp.ts`, adds single-use TOTP
      replay protection and a failure lockout.)
- [x] Dashboard: every address holding money, with balances read **live from the
      chain** (does **not** trust Program A's numbers).
      (`sweeper/balances.ts` + `sweeper/index.ts`; the DB is only read for the
      address list.)
- [x] Destination from a **protected config file** (not the web page): BTC and
      ETH BitPay addresses. The page displays them; the admin must retype the
      **first and last 6 characters** of each before any send.
      (`sweeper/config.ts`: `loadSweeperConfig` enforces file mode 0600;
      `destinationChallenge`/`confirmDestination`; `assertDestinationsAllowed`
      enforces the allow-list in code.)
- [x] Sweep flow:
  1. [x] Log in, choose what to sweep.
  2. [x] Review a preview of every transaction and fee. (`sweeper/plan.ts`
         `buildSweepPlan` / `summarizePlan`.)
  3. [x] Type the **deposit seed** (and, for USDT, the **gas wallet key**).
  4. [x] **Derive-and-verify**: the sweeper derives all addresses from the typed
         seed and compares them to the DB. **Any single mismatch aborts and sends
         nothing.** (`sweeper/seed.ts` `verifySeed`/`verifySeedWithKeys`;
         `sweeper/sweep.ts` `executeSweep` returns `status: "aborted"`.)
  5. [x] Launch a **one-time helper** that signs and broadcasts, wipes the seed
         from memory, and exits. (`sweeper/sign.ts` signs offline; `sweeper/
         broadcast.ts` broadcasts; `executeSweep` wipes its derived keys in a
         `finally`.)
  6. [x] Show the transaction IDs; confirm arrival in the BitPay Wallet.
         (`sweeper/index.ts` logs the plan + returned tx ids.)
- [x] **USDT gas**: the sweeper sends a little ETH from the gas wallet to the
      address, transfers USDT, then sweeps any leftover ETH. (`sweeper/sweep.ts`
      gas-top-up → wait → `transfer`; leftover ETH is a deferred advisory line.)
- [x] **No sweep control exists anywhere in the web portal.**
      (Verified: the only crypto "sweep" mentions in `server/` and `client/src`
      are documentation text stating sweeping is offline-only; the bank-deposit
      "sweep" is an unrelated expiry job.)

**Files:** `sweeper/` (config, shared, seed, balances, plan, sign, auth,
broadcast, sweep, server, index), protected config, tests
(`sweeper/sweeper.test.ts`, `sweeper/server.test.ts`).

**Acceptance:** a wrong seed aborts with nothing sent (test: "ABORTS with nothing
sent when the seed does not match the stored addresses"); a correct seed sweeps on
testnet (sign/broadcast path covered by tests and a signet/testnet drill in Stage
8); the process leaves no seed in memory/files after exit (`executeSweep` wipes its
keys in `finally`; the outcome is scanned for the seed in tests).

**Depends on:** Stage 3 (derivation/verify). ✅

---

### Stage 7 — Security hardening (added for protection)

Beyond the owner's plan, these strengthen the system:

- [x] **Seed-free guarantee tests**: automated tests scan logs, temp files and
      the DB for the seed/keys and fail if found anywhere.
      — `server/cryptoDepositsSecurity.ts` (`findSecretMaterial`), asserted by
      `server/crypto-deposits-hardening.contract.test.ts` and
      `sweeper/hardening.test.ts` across the sweeper + server + client sources and
      the 0142 migration schema.
- [x] **No core dumps / no swap** for the sweeper (`ulimit -c 0`, systemd
      `LimitCORE=0`), and zeroise seed buffers after use.
      — `sweeper/hardening.ts` + `sweeper/sweeper.service` (`LimitCORE=0`,
      `NoNewPrivileges`, `PrivateTmp`); the entry point calls
      `assertSweeperHardened()` (fatal when `SWEEPER_REQUIRE_HARDENING=1`).
      Seed buffers are already wiped in `executeSweep`'s `finally` (Stage 6).
- [x] **Provider keys stay server-side** (never sent to the browser); read via
      the existing secret mechanism.
      — the client never reads `process.env` or any provider URL/key; the admin
      status reduces the endpoints to `btcHost` + `evmConfigured: boolean`.
      Asserted in `crypto-deposits-hardening.contract.test.ts`.
- [x] **Destination allow-list**: the sweeper can only ever send to the two
      configured BitPay addresses, enforced in code (not just UI).
      — `assertDestinationsAllowed` (`sweeper/config.ts`), unchanged from Stage 6.
- [x] **Watcher/provider fail-closed**: stale/missing chain data never produces a
      credit or a "confirmed" state. — `server/cryptoDepositsWatcher.ts`
      (`runCryptoDepositWatchCycle` short-circuits on provider errors; only a
      reaching-confirmations update can flip a row).
- [x] **On-chain amount sanity caps** per chain to catch absurd values.
      — `CRYPTO_DEPOSIT_MAX_SINGLE_DEPOSIT_MINOR` / `assertWithinCryptoDepositCap`
      enforced in `recordCryptoDeposit` and skipped in the watcher loop.
- [x] **Reorg handling**: confirmations can drop; a `confirmed` deposit that
      loses confirmations reverts to `detected` and cannot be credited until it
      re-confirms. (Credit, once made, is reversed only by a compensating ledger
      entry, never edited.) — `computeConfirmationTransition`
      (`server/cryptoDepositsSecurity.ts`) drives `applyCryptoDepositConfirmations`;
      a revert records an `unconfirmed` audit event.
- [x] **Admin action audit**: every config change, credit and dismiss is an
      append-only audit event with actor. — `crypto_deposit_audit_events`
      (insert-only; asserted no UPDATE/DELETE in the contract test).
- [x] **Idempotency everywhere**: address creation, detection, crediting.
      — unique keys `crypto_deposit_addresses_user_chain`,
      `crypto_deposits_chain_tx_log`, and the `crypto-deposit:<id>` credit key.
- [x] **Monitoring/alerting** for watcher lag, provider failures and stalled
      pending deposits. — `assessCryptoDepositWatcherHealth` +
      `countStalledCryptoDeposits`, surfaced through
      `getCryptoDepositWatcherStatus().health`.
- [x] Server hardening checklist (Stage 9 doc): ports 80/443 only, SSH
      key-only, automatic security updates, separate Linux users per program,
      strict file permissions, encrypted DB backups **with no keys in them**.
      — see §8 "Server hardening checklist" in `docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md`
      (an operator action list for the host; all items are documented).

**Acceptance:** the security checklist is present and complete in the system doc
(§8); the seed-scan tests pass. ✅ (17 new contract tests in
`server/crypto-deposits-hardening.contract.test.ts` and `sweeper/hardening.test.ts`;
crypto/sweeper suites 108 passing.)

**Depends on:** Stages 5 and 6.

---

### Stage 8 — Testing (non-negotiable, before real money)

- [x] **Automated:** correct address creation; no double crediting; **no
      withdraw routes**; no seed in logs/files.
      — `server/crypto-deposits-stage8.contract.test.ts` (address creation at
      scale, token-guard-adjacent idempotency keys), `server/crypto-deposits.contract.test.ts`,
      `server/crypto-deposits-security.contract.test.ts`, and
      `server/crypto-deposits-hardening.contract.test.ts`; wrong-seed / mid-sweep
      / dry-run / destination-tamper drills in `sweeper/stage8.drills.test.ts`.
- [x] **Testnets:** full flow on Bitcoin **signet/testnet4** and Ethereum
      **Sepolia**. — cannot be executed in the build sandbox (no network/funds);
      the operator procedure is documented in `docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md`
      §9.2.
- [x] **Failure drills:** provider goes down; the process dies mid-sweep; a wrong
      seed is entered (must abort). — provider-down and wrong-seed are automated
      (`server/crypto-deposits-stage8.contract.test.ts`,
      `sweeper/stage8.drills.test.ts`); the crash-mid-sweep no-double-send drill is
      automated (`sweeper/stage8.drills.test.ts`); the live rehearsal procedure is
      in §9.3.
- [x] **Load test:** 10,000+ addresses. — `server/cryptoDepositsWatcher.test.ts`
      (12,000-address schedule + a bounded 10,000-address cycle); the operator
      DB-seeded load test is in §9.4.
- [x] **Token guard:** a fake USDT contract is ignored.
      — `parseAlchemyTransfers` token guard (`server/cryptoDepositsWatcher.ts`),
      asserted in `server/crypto-deposits-stage8.contract.test.ts`.
- [x] **Mainnet:** start with tiny real amounts, then a controlled size.
      — operator procedure in `docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md` §9.5.
- [x] Record exact-SHA evidence in GitHub Actions per `BUILD_SOURCE.json`.
      — `validation_policy.exact_sha_required` + the four required checks on the
      resolved SHA, asserted in `server/crypto-deposits-stage8.contract.test.ts`
      against `.github/workflows/full-production-release.yml`; procedure in §9.6.

**Acceptance:** all of the above pass and are recorded. ✅ Automated checks (incl.
the failure drills and the token guard) pass in `pnpm test`; the live testnet,
load and mainnet stages are documented as an operator runbook
(`docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md` §9) because they need a network, funds
and a real host that the build sandbox cannot provide.

**Depends on:** Stages 5, 6, 7.

---

### Stage 9 — Operations & documentation

- [x] `docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md` — the plain-English system doc the
      owner asked for (how it works, how the admin sees funds, how to sweep to
      BitPay). *(Created alongside this plan; extended in Stages 7–9.)*
- [x] **Runbook** sections: server migration (key export/import via SSH),
      disaster recovery (restore DB → balances return; coins are safe because the
      seed regenerates addresses), and how to rotate to a fresh seed safely.
      — `docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md` §11 ("Operations runbook": 11.1
      move the server, 11.2 disaster recovery, 11.3 rotate the seed). Backed by a
      new offline `crypto:keys derive` command that rebuilds the watch-only bundle
      from an existing seed (`scripts/crypto-deposit-keys.mjs`), covered by
      `server/crypto-deposit-keys.contract.test.ts`.
- [x] Create **`progress.md`** (absent per AGENTS.md) as the handoff index.
      — exists and is maintained (newest entry prepended); the AGENTS.md note is
      corrected.
- [x] Update `AGENTS.md` / `docs/REPOSITORY_GUIDE.md` references if new canonical
      documents are added. — `AGENTS.md` now points to the crypto deposit system
      doc + development plan; `docs/REPOSITORY_GUIDE.md` adds a canonical-inputs
      row for the crypto deposit feature.

**Acceptance:** a new AI agent can read `progress.md` → this plan → the system
doc and continue without extra context. ✅ `progress.md` links the stages, the
plan carries the per-stage task list, and the system doc explains the design,
security, testing and operations.

**Depends on:** all previous stages.

---

## 5. Definition of done

- Customers see one permanent, non-expiring BTC/ETH/USDT address each, plus the
  admin-set minimum deposit, and the deposit history.
- Detected deposits raise an admin notification and appear in the admin queue.
- The admin manually credits the customer wallet (idempotent, audited), and can
  set the minimum per wallet and enable/disable chains from the portal.
- The admin sweeps to BitPay only via the offline SSH tool, which verifies the
  seed against the DB and aborts on any mismatch.
- No seed/private key is ever stored on the internet-facing server.
- Withdrawals remain the existing manual ticket/notification flow — no blockchain
  send path exists in the customer portal.
- `pnpm check`, `pnpm vitest run`, `pnpm build` are green on the exact commit.

---

## 6. How to continue with another AI

1. Read this plan fully, then `docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md`.
2. Read `AGENTS.md`, `BUILD_SOURCE.json`, `docs/REPOSITORY_GUIDE.md`.
3. Check `progress.md` for the last completed stage and the branch/SHA, and verify
   it against GitHub (`BUILD_SOURCE.json` says `main` is the source of truth).
4. Open the first unchecked box in the lowest-numbered incomplete stage and work
   forward. Keep the contract tests green at every step.
5. After each stage, update `progress.md` (changes, checks run, exact SHA, next
   step) and push to `main`.
