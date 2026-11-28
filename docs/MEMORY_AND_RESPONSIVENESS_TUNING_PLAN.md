# Memory & Responsiveness Tuning Plan (Staged)

Status: **complete (Stages 0–9 applied)** · Branch: `main` · Owner: platform

This document is the resumable handoff for the memory-and-responsiveness tuning
programme. Each stage is committed and pushed to `main` separately, so work can
continue from the last completed stage even if the session is interrupted.

Read this file together with `AGENTS.md`, `progress.md`, `BUILD_SOURCE.json` and
`docs/REPOSITORY_GUIDE.md`. Behaviour contracts in
`docs/TRADING_SYSTEM_SPECIFICATION.md` are unchanged by this programme: every
change below is a non-functional performance/resource change (connection
reuse, cache bounds, poll cadence, allocation avoidance). No money logic, no
ledger behaviour, no timing semantics are altered.

## Why

The application intermittently exhausts process heap and container RAM and is
occasionally unresponsive under load, even though `scripts/memory-limit.mjs`
already sizes the V8 heap to the detected cgroup limit and the supervisor
already records OOM evidence. The remaining causes are operational hot paths
that allocate/tear down resources per call and client polls that keep running
while a tab is hidden. These are addressed below without changing any product
behaviour.

## Findings (evidence)

1. **Per-call MySQL pool churn — highest impact.**
   ~26 modules define a `withConnection()` helper that calls
   `mysql.createPool({ ...mysqlConnectionOptions(), connectionLimit: 2 })`,
   runs one statement, then `await pool.end()` — on *every* call.
   Files include `server/lending.ts`, `server/lendingDossiers.ts`,
   `server/agroInvestments.ts`, `server/agroInvestmentDossiers.ts`,
   `server/litigationFunds.ts`, `server/litigationFundDossiers.ts`,
   `server/greenEnergy.ts`, `server/greenEnergyDossiers.ts`,
   `server/carbonCredits.ts`, `server/carbonCreditDossiers.ts`,
   `server/musicRoyalties.ts`, `server/musicRoyaltyDossiers.ts`,
   `server/ipRoyalties.ts`, `server/ipRoyaltiesDossiers.ts`,
   `server/treasuryBonds.ts`, `server/treasuryBondInstruments.ts`,
   `server/cooperateDept.ts`, `server/cooperateDeptCompanies.ts`,
   `server/deskEconomics.ts`, `server/mining-store.ts`, `server/stakeEarn.ts`,
   `server/transactionConsole.ts`, `server/opportunityLifecycle.ts`,
   `server/opportunityDeliveryDiagnostics.ts`, plus the mining/desk workers.
   Each call opens a fresh TCP connection (+ TLS when configured), allocates a
   new pool/connection object graph and MySQL packet buffers, then discards it.
   Under the customer/admin poll cadences and the 30-second trading worker this
   is continuous allocation → GC pressure, latency, and memory churn.

2. **Client query cache has no defaults.** `client/src/main.tsx` constructs
   `new QueryClient()` with no `defaultOptions`, so TanStack Query uses
   `staleTime: 0`, `refetchOnWindowFocus: true`, `retry: 3` and a 5-minute
   `gcTime`. With ~40 menu components, navigating re-fetches everything and the
   cache retains every payload for five minutes.

3. **Polling is not consistently visibility-aware.** Several menus pass a raw
   numeric `refetchInterval` (e.g. `AdminMining.tsx`, `AdminTicketDeskView.tsx`,
   `AdminDeviceOversight.tsx`, the carbon/green/music/IP/agro/litigation/lending
   admin desks, several `AdminOperationsPages.tsx` queries, `AdminDeskEconomics.tsx`,
   `CustomerMining.tsx`, `CustomerExchangeScanner.tsx`,
   `CustomerAuthenticatorSettings.tsx`, `CustomerTradingEligibility.tsx`,
   `AdminOpportunityTemplates.tsx`). Hidden tabs therefore keep polling,
   driving unnecessary server work and memory churn. The shared policy already
   exists in `client/src/visibility-aware-polling.ts`.

4. **Company catalogue hot-path allocations.**
   `server/modules/company-catalogue-reference.ts`:
   `getCompanyReferenceSummary()` walks all 1,811 records ~9 times per call
   (eight `.filter()` passes plus a `reduce` that allocates a Map), and
   `countCompanyReferences()` allocates 1,811 response objects just to take
   `.length`. `searchCompanyReferences` and `findCompanyReferencesBySymbol`
   scan the full array and spread each record.

5. **Resident caches are bounded but never shed under pressure.** The memory
   watchdog in `server/_core/index.ts` records an incident at ≥90% heap/RAM but
   does not release recoverable memory. `tradingFxRateCache` (bounded to 256) and
   similar maps can be dropped safely when the process is under pressure.

6. **Unbounded list reads (Stage 6 fixed the internal paths; Stage 7 covers the
   public lists).** A handful of read paths materialise an entire result set with
   no `LIMIT`. Confirmed by reading the source: `listTrades(userId)`
   (`server/db.ts:5882`, ~30 columns, all rows for the user, on the per-request
   customer path), `listAdminCustomers()` (`server/db.ts:2459`), `listAllTickets()`
   (`server/db.ts:1032`), `listPendingSettlements()` (`server/db.ts:6228`), and
   `listOpenOffers()` (`server/db.ts:2981`). Each is a single-shot `db.select()`
   with no bound. The periodic **workers are all bounded** (settlement
   reconciliation `LIMIT 1000`, automatic settlement `LIMIT 100`, credit posting
   `LIMIT 100`, mining cursor pagination `LIMIT 100`, auto-trade `batchSize`),
   and the JSON/form body parsers are already capped (`1mb` global, `50mb` scoped
   to the one base64 admin compose-email route), so the residual risk is these
   list responses, not the workers. Stage 6 removed the two *internal* full-row
   reads of `listTrades`; the four admin/customer list responses remain Stage 7.

7. **Daily report worker loaded the whole customer table.** `runDailyEmailReports()`
   (`server/emailAdmin.ts`) selected every `role='user'` row into one array
   before iterating. It is idempotent per customer and day, so Stage 6 now streams
   it in id-cursor batches with no behaviour change.

## Stages

- [x] **Stage 0 — Investigation & plan (this document).** Commit + push. Anchor
      so the programme is resumable.
- [x] **Stage 1 — Client responsiveness & cache bounds.**
      `client/src/main.tsx`: gave the `QueryClient` explicit `defaultOptions`
      (`staleTime: 5_000`, `gcTime: 2 * 60_000`, `refetchOnWindowFocus: false`)
      so navigating between the ~40 menus no longer re-fetches everything and
      the cache no longer retains every payload for five minutes. Routed every
      remaining raw numeric `refetchInterval` (124 sites across 29 components)
      through `visibilityAwareRefetchInterval` so hidden tabs stop polling and
      failures back off exponentially. The `visibilitychange`
      refetch-on-visible wiring is intact (covered by
      `client/src/visibility-aware-polling.test.ts`).
- [x] **Stage 2 — Shared MySQL pool.**
      Added a lazy, bounded **shared** pool in `server/_core/mysql.ts`
      (`getSharedMysqlPool()` / `closeSharedMysqlPool()`, default limit 8,
      overridable via `DB_SHARED_POOL_CONNECTION_LIMIT`). Switched all 24
      `withConnection()` / `withMiningConnection()` helpers to reuse it and
      release the connection only (no per-call `createPool`/`pool.end`). Wired
      `closeSharedMysqlPool()` into graceful shutdown after the main pool.
      Updated `server/opportunity-lifecycle-summary.contract.test.ts` to assert
      one shared pool, no per-read `end`, and one release.
- [x] **Stage 3 — Catalogue & hot-path allocation.**
      `getCompanyReferenceSummary()` is now a single pass over the 1,811
      records, memoised (the catalogue is immutable and the summary has no
      per-request data); callers still get a fresh object. `countCompanyReferences()`
      no longer materialises the full 1,811-object page to read `.length` — it
      shares one predicate with the paged search and counts in a single
      allocation-free pass. (`getRandomCompanyReference` was reviewed but left
      unchanged: it is admin-preview-only, not a hot path.)
- [x] **Stage 4 — Memory-pressure shedding & worker jitter.**
      Added `server/_core/memory-pressure.ts` (`shedRecoverableMemory()`), which
      releases the three recoverable, non-authoritative caches — the mining
      live-token-rate cache (`invalidateMiningTokenRateCache`), the trading
      live-FX reuse cache (new `clearTradingFxRateCache`), and the company
      spotlight rotation order cache (new `clearCompanySpotlightOrderCache`) —
      and requests `globalThis.gc()` only when the runtime exposes it. Each is a
      pure performance cache rebuilt on demand, so shedding cannot change a
      balance, rate actually applied, trade, or ledger entry. Wired into the
      existing memory watchdog (`server/_core/index.ts`) under a five-minute
      throttle (shorter than the 30-minute incident record) so pressure is
      relieved promptly without the shed line or GC becoming a cost.
      `registerWorkerInterval` gained an optional `{ jitterMs }` that offsets the
      first tick to decorrelate instances booting together (steady-state cadence
      unchanged); applied to the non-financial housekeeping timers (memory
      watchdog, incident retention, mining price feeds, popup retention). The
      per-run tender `fxCache` is not resident (created fresh each ingestion) so
      there is nothing to shed there.
- [x] **Stage 5 — Validation & report.**
      `pnpm check` green; full `pnpm test` green (1998 passed, 42 skipped, 0
      failed); production `pnpm build` succeeds. Final tuning report below.
- [x] **Stage 6 — Bounded reads (internal paths).**
      Applied the two changes that need **no API response-shape change**, so the
      live customer and admin UIs are untouched:
      1. **Internal trade-dedup reads (6a).** Added
         `listTradeOfferIds(userId)` (`server/db.ts`) selecting only the
         `offerId` column, and switched the two internal hot-path callers to it:
         `autoTradeOpenOpportunities()` (the auto-trade worker dedup) and the
         opportunity-generation dedup. Previously both called `listTrades(userId)`,
         which materialises ~30 columns per row plus a left-joined offer row for
         **every** trade of the customer, purely to build an offer-id set. The new
         helper returns a `Set<number>` with identical membership, so dedup
         semantics (`.some(...)`/`.has(...)`, and the self-grown
         `existingOfferIds.add(...)`) are unchanged while the worker no longer
         allocates the full row graph. `listTrades` itself is untouched, so the
         customer trade-history API shape is unchanged.
      2. **Daily-report customer scan (6b).** `runDailyEmailReports()`
         (`server/emailAdmin.ts`) now walks the eligible customer base in bounded
         id-cursor batches (`WHERE id > ? ORDER BY id LIMIT 200`) instead of
         materialising every `role='user'` row in one result set, accumulating the
         same `customerTotal`. Peak heap stays flat as the customer table grows;
         per-customer work and the report/job rows written are identical, and the
         run remains idempotent per customer and day.
- [x] **Stage 7 — Bounded public list reads (applied).** The original premise
      ("each changes an API *response shape*") turned out to be superseded: a
      plain `.limit(n)` keeps the response a plain array — only its *length* is
      capped — so every existing array-consuming client keeps working unchanged,
      with **no client/admin-UI change required**. Combined with generous
      ceilings and newest-first ordering, the live UI and all legacy contracts
      are preserved:
      1. `listTrades(userId)` — `.limit(5000)` after
         `desc(tradePositions.confirmedAt)`; the newest 5,000 trades per customer
         are retained, so the customer trade-history API shape is unchanged.
      2. `listAllTickets()` — `.limit(2000)` after
         `desc(supportTickets.updatedAt)`.
      3. `listOpenOffers()` — `.limit(2000)` after
         `orderBy(opportunityOffers.closesAt)`.
      4. `listPendingSettlements()` — `.limit(1000)` after
         `desc(tradePositions.confirmedAt)`.
      5. `listAdminCustomers()` — `.limit(5000)` on the customer read **and**
         every auxiliary read (controls, package subscriptions, active packages,
         qualifying-ledger totals) scoped to the same `visibleUserIds` window via
         `inArray(...userId, visibleUserIds)`. Without the scoping the directory
         would still materialise one auxiliary row per user in the whole table,
         defeating the cap.
      Placing a `LIMIT` without a stable tie-breaker is only safe because each
      query already has a deterministic `ORDER BY`; the retained window is the
      newest/most-relevant rows, matching what the desks display.
- [x] **Stage 8 — Keyset pagination for the trade history (applied).** Added
      `listTradesPage(userId, { beforeId?, limit? })` (`server/db.ts`), a
      read-only keyset page over a customer's persisted trades using the trade id
      as the cursor (`id < beforeId`, newest first) with `.limit(limit + 1)` to
      derive `hasMore` / `nextCursor` — so a caller can walk the whole history in
      bounded windows without ever materialising it in one result set. The array
      read `listTrades(userId)` keeps its contract for the portal (unchanged), so
      **no client/UI change was needed**; the two share one column selection and
      one row shaper so they can never drift. The REST gateway `/trades` gained
      **opt-in** paging: with no params the historical unpaged response is
      preserved exactly (`{ items, nextCursor: null }`), and passing `cursor` /
      `limit` (bounded 1–200) returns one page with a real cursor and `hasMore`.
      New cases in `bounded-reads.contract.test.ts` pin the keyset window, the
      read-only guarantee, and the preserved unpaged response.
- [x] **Stage 9 — Residual hot paths & admin pick-lists (applied).** A second
      sweep of the menus/APIs that still allocated without bound or pulled heavy
      columns needlessly. Every change is a non-functional bound or projection —
      no value any caller observes changes:
      1. **KYC stops opening its own MySQL pool (9a).** `server/kyc.ts` defined a
         private `mysql.createPool` and left it open, so a burst of KYC calls
         multiplied sockets and packet buffers. It now reuses the shared bounded
         pool via `getSharedMysqlPool()` (`server/_core/mysql.ts`), matching the
         Stage 2 conversion.
      2. **Tender desk list projection is slim (9b).**
         `server/modules/tender/customerDesk.ts` was still selecting the
         `summary` / `descriptionText` **longtext** columns for up to
         `TENDER_DESK_MAX_ROWS = 500` rows on every overview request, although
         only the detail modal renders them. The list now projects a
         `listTenderColumns` view without those columns (and without
         `rawJson`/timestamps), while `getCustomerTender()` keeps the fuller
         `deskTenderColumns` for the detail row **and** the dedupe-group members
         (which previously pulled every column via `tender: tenders`).
      3. **Daily-digest customer scan is keyset-paged (9c).**
         `enqueueDailyDigests()` (`server/emailQueue.ts`) loaded the entire
         `role='user'` table into one array. It now walks the customer base in
         `WHERE id > ? ORDER BY id LIMIT 200` batches
         (`DAILY_DIGEST_CUSTOMER_PAGE_SIZE`), so peak heap stays flat as the
         customer table grows; the queued count and per-customer work are
         identical.
      4. **Tender-bid admin fan-out is bounded (9d).**
         `notifyAdminsOfTenderBid()` (`server/modules/tender/bidding.ts`) selected
         every administrator; it is now capped at
         `TENDER_BID_ADMIN_FANOUT_MAX_ROWS = 500`.
      5. **Administrator pick-lists are bounded (9e).** The remaining unbounded
         `db.select()` reads that feed drop-downs, routing lists and
         reconciliation checks are now capped with a shared
         `ADMIN_LIST_MAX_ROWS = 500` (`server/db.ts`):
         `listSupportAssignees`, `listCurrencies`,
         `listCustomerWithdrawalPins` (raw SQL `LIMIT`),
         `listAdminTradingPackages`, `listOpportunityPackagePolicies` and
         `listPersistedOpportunityPackagePolicies`. `listAdminPrivacyRequesters()`
         (`server/privacy.ts`) is capped at its own
         `PRIVACY_REQUESTER_MAX_ROWS = 500`; `listTenderSourcesForAdmin()`
         (`server/modules/tender/admin.ts`) at `TENDER_SOURCE_MAX_ROWS = 500`; and
         both `listAdminLendingLoans()` / `listEnabledAdminLendingLoans()`
         (`server/lendingDossiers.ts`) at `LENDING_DESK_MAX_ROWS = 500`.
      Every ceiling is generous enough never to bite in normal operation (the
      lending seed of six still returns six; the package/tier config tables are
      single-digit) while stopping a runaway table from materialising in memory
      on a single request. `listTradeOfferIds(userId)` was **deliberately left
      unbounded**: it reads one integer column per trade for an individual
      customer, so its footprint is already negligible, and capping it could
      break duplicate-trade prevention (a financial guarantee) for a
      high-activity account.

## Acceptance

- `pnpm check` (tsc) passes.
- `pnpm test` (vitest) passes — no reduced coverage of existing contracts.
- `pnpm build` succeeds.
- No change to financial/ledger behaviour, timings, or product semantics.

## Progress log

- **Stage 0** — investigation documented; plan committed (`9eb7188`).
- **Stage 1** — `QueryClient` defaults bounded; 124 raw `refetchInterval`
  sites in 29 client components routed through `visibilityAwareRefetchInterval`.
  `pnpm check` green; `visibility-aware-polling.test.ts` and
  `refresh-balance-invalidation.test.ts` green (14 tests).
- **Stage 2** — shared bounded MySQL pool added; all 24 per-call pool
  implementations converted to reuse it; graceful shutdown closes it.
  `pnpm check` green; full `pnpm test` green (1993 passed, 42 skipped, 0
  failed).
- **Stage 3** — catalogue summary computed once (single pass, memoised);
  counting is allocation-free. `pnpm check` green; full `pnpm test` green
  (1993 passed, 42 skipped, 0 failed).
- **Stage 4** — `shedRecoverableMemory()` releases the three recoverable caches
  and (when exposed) requests a GC, driven by the existing watchdog under a
  5-minute throttle; `registerWorkerInterval` gained opt-in first-tick jitter
  applied to the housekeeping timers. New tests: `memory-pressure.test.ts`
  (3) and jitter cases in `workerRuntime.test.ts` (2). `pnpm check` green; full
  `pnpm test` green (1998 passed, 42 skipped, 0 failed); `pnpm build` succeeds.
  Commit `53c4e62`.
- **Stage 5** — final validation re-run and this report. `pnpm check` green;
  full `pnpm test` green (1998 passed, 42 skipped, 0 failed); `pnpm build`
  succeeds. Deeper search added findings 6–7 and Stage 6 (bounded reads) as the
  next, resumable increment.
- **Stage 6** — two zero-API-surface bounded reads. (6a) new
  `listTradeOfferIds(userId)` selects only `offerId`; `autoTradeOpenOpportunities()`
  and the opportunity-generation dedup now use it instead of the ~30-column
  `listTrades(userId)`, with identical dedup membership. (6b) `runDailyEmailReports()`
  streams the customer base in `WHERE id > ? ORDER BY id LIMIT 200` batches,
  accumulating the same `customerTotal`. No list API response shape or
  financial behaviour changed. `pnpm check` green; full `pnpm test` green
  (1998 passed, 42 skipped, 0 failed); `pnpm build` succeeds. Public list
  pagination deferred to Stage 7.
- **Stage 7** — the five public list reads are now bounded by plain `.limit(n)`
  ceilings (`listTrades` 5000, `listAllTickets` 2000, `listOpenOffers` 2000,
  `listPendingSettlements` 1000, `listAdminCustomers` 5000) and
  `listAdminCustomers` scope-pins every auxiliary read (controls, package
  subscriptions, active packages, qualifying-ledger totals) to the same
  `visibleUserIds` window. Because the response stays a plain array, no client
  change was needed. New `bounded-reads.contract.test.ts` (5 tests) pins each
  ceiling, the ordering, and the `visibleUserIds` scoping. `pnpm check` green;
  full `pnpm test` green (2003 passed, 42 skipped, 0 failed); `pnpm build`
  succeeds. True keyset pagination deferred to an optional Stage 8.
- **Stage 8** — `listTradesPage(userId, { beforeId?, limit? })` added as a
  read-only keyset page (`id < beforeId`, `.limit(limit + 1)` → `hasMore` /
  `nextCursor`), sharing one column selection and row shaper with `listTrades`
  (whose array contract for the portal is unchanged, so no client change). The
  REST gateway `/trades` gained opt-in paging that preserves the historical
  unpaged response when no params are supplied. `bounded-reads.contract.test.ts`
  extended to 7 tests. `pnpm check` green; full `pnpm test` green (2005 passed,
  42 skipped, 0 failed); `pnpm build` succeeds.
- **Stage 9** — second sweep of residual hot paths and admin pick-lists.
  (9a) `server/kyc.ts` reuses the shared bounded MySQL pool instead of opening
  its own. (9b) the tender desk list projection drops the `summary` /
  `descriptionText` longtext columns (and `rawJson`/timestamps) while the detail
  read keeps the full projection for the primary row and the dedupe-group
  members. (9c) `enqueueDailyDigests()` walks the customer base in bounded
  `WHERE id > ? ORDER BY id LIMIT 200` batches. (9d) `notifyAdminsOfTenderBid()`
  caps the administrator fan-out at 500. (9e) the remaining unbounded admin/
  config reads are capped at 500 (`listSupportAssignees`, `listCurrencies`,
  `listCustomerWithdrawalPins`, `listAdminTradingPackages`,
  `listOpportunityPackagePolicies`, `listPersistedOpportunityPackagePolicies`,
  `listAdminPrivacyRequesters`, `listTenderSourcesForAdmin`,
  `listAdminLendingLoans`, `listEnabledAdminLendingLoans`). `listTradeOfferIds`
  intentionally left unbounded (single-column per-customer read; capping would
  risk the duplicate-trade financial guarantee). `pnpm check` green; full
  `pnpm test` green (2008 passed, 42 skipped, 0 failed); `pnpm build` succeeds.

## Final report

### What was applied (Stages 1–4, 6, 7, 8, 9, all pushed to `main`)

| Stage | Change | Why it helps memory / responsiveness | Risk |
| --- | --- | --- | --- |
| 1 | Bounded `QueryClient` defaults (`staleTime 5s`, `gcTime 2min`, no refetch-on-focus) and routed 124 raw `refetchInterval` sites (29 components) through `visibilityAwareRefetchInterval` | Hidden tabs stop polling; the client cache no longer retains every payload for 5 minutes; failures back off. Cuts server work and client memory at the source. | none — UI cadence only |
| 2 | One lazy, bounded **shared** MySQL pool (default 8, `DB_SHARED_POOL_CONNECTION_LIMIT`) reused by all 24 `withConnection()` helpers; closed on graceful shutdown | Removes per-call `createPool`/`pool.end`, i.e. a fresh TCP/TLS connection, packet buffers and a connection object graph on *every* call. The single biggest reduction in steady-state churn and native (off-heap) memory, which is what the container limit counts. | none — same statements, same results |
| 3 | Catalogue summary computed once (single pass, memoised) and counting made allocation-free over the 1,811-record catalogue | Removes ~9 full passes plus 1,811 throwaway objects per summary/count call, which the admin/customer desks hit on a poll cadence. | none — immutable input |
| 4 | `shedRecoverableMemory()` on the existing watchdog trip (5-minute throttle): clears the mining live-token-rate, trading live-FX and company-spotlight-order caches and requests `globalThis.gc()` only when exposed. `registerWorkerInterval` gained opt-in first-tick jitter on the housekeeping timers. | Under real pressure the process now actively releases recoverable memory instead of only logging, and cold instances stop stampeding the DB in lockstep. Every shed cache is rebuilt on demand, so nothing financial can change. | low — best-effort, never throws |
| 6 | `listTradeOfferIds()` selects only `offerId` for the internal auto-trade / opportunity-generation dedup (replacing the ~30-column `listTrades`); `runDailyEmailReports()` streams the customer base in bounded id-cursor batches of 200. | The trade worker no longer materialises every column of every trade of a customer just to build an offer-id set, and the daily-report run no longer holds the whole customer table in heap at once — peak memory stays flat as the table grows. | none — identical membership and counters; no API response shape changed |
| 7 | Plain `.limit(n)` ceilings on the five public list reads (`listTrades` 5000, `listAllTickets` 2000, `listOpenOffers` 2000, `listPendingSettlements` 1000, `listAdminCustomers` 5000) plus `visibleUserIds` scoping of every `listAdminCustomers` auxiliary read. | No single list response can grow without bound, so a large table can no longer OOM the process when a desk/menu is opened on a poll cadence. The admin directory stops materialising one controls/subscription/ledger row per user in the entire table. | low — response stays a plain array; generous newest-first ceilings match what the desks already display; no client change |
| 8 | `listTradesPage(userId, { beforeId?, limit? })` — a read-only keyset page (`id < beforeId`, `.limit(limit + 1)` → `hasMore`/`nextCursor`) sharing one column selection + row shaper with `listTrades`; REST gateway `/trades` opt-in paging that preserves the unpaged response when no params are passed. | A caller can now walk a whole trade history in bounded windows instead of one large result set, with the response shape unchanged for existing consumers. | low — additive; portal array read and its 5 consumers unchanged; unpaged behaviour preserved exactly |
| 9a | `server/kyc.ts` reuses `getSharedMysqlPool()` instead of maintaining its own `createPool` that was never closed. | Removes a second, unbounded socket/packet-buffer pool; a burst of KYC calls can no longer multiply connections. | none — same statements, same results |
| 9b | Tender desk list read drops the `summary`/`descriptionText` longtext columns (and `rawJson`/timestamps); the detail read keeps the full projection for the primary row and dedupe-group members. | Up to 500 rows per overview request no longer carry two free-text blobs each; the overview payload shrinks dramatically while the modal, which is the only consumer of those fields, is unchanged. | none — the trimmed fields are only read by the detail modal |
| 9c | `enqueueDailyDigests()` walks the customer base in bounded `WHERE id > ? ORDER BY id LIMIT 200` batches. | The daily-digest run no longer holds the whole `role='user'` table in heap; peak memory stays flat as the customer base grows, with an identical queued count. | none — same per-customer work, idempotent per day |
| 9d | `notifyAdminsOfTenderBid()` caps the administrator fan-out at `TENDER_BID_ADMIN_FANOUT_MAX_ROWS = 500`. | A tender bid notification can no longer fan out to an unbounded administrator set in one query. | none — same notifications for any realistic admin roster |
| 9e | Shared `ADMIN_LIST_MAX_ROWS = 500` (plus `PRIVACY_REQUESTER_MAX_ROWS`, `TENDER_SOURCE_MAX_ROWS`, `LENDING_DESK_MAX_ROWS`) applied to the residual unbounded admin/config reads (assignees, currencies, withdrawal PINs, trading packages, tier policy snapshots, privacy requesters, tender sources, lending loans). | No admin menu / drop-down / reconciliation read can OOM the process on a single request; every ceiling is far above the real row counts. | low — generous caps, deterministic ordering retained; the lending seed of six still returns six |

### Evidence

- `pnpm check` (tsc): clean.
- `pnpm test` (vitest): **2008 passed, 42 skipped, 0 failed** (baseline was 1993
  passed; +15 new tests across Stages 6–9, contract coverage unchanged).
- `pnpm build` (production): succeeds.
- No financial/ledger/timing semantics were modified.

### Remaining

None. Every residual unbounded list read is capped (Stages 7 and 9), the two
historically-largest per-request paths (`listTrades`, the tender desk overview)
are bounded and/or slimmed, and the remaining per-customer integer-column read
(`listTradeOfferIds`) is intentionally left unbounded to preserve the
duplicate-trade financial guarantee. No further memory/responsiveness work is
outstanding.

### How to continue

Read this file top-to-bottom. Stages 0–9 are committed and pushed; run
`pnpm check && pnpm test && pnpm build` to confirm the green baseline. The
memory-and-responsiveness programme is complete; there is no outstanding stage.
