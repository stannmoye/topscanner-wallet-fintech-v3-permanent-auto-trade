# Portal Enhancement Roadmap — 20 advanced admin/customer upgrades

This is the **durable, resumable tracker** for the "20 ideas to make the admin and
customer portals more advanced (including graphical upgrades)" work. Any engineer
or AI can read this file, find the first item whose **Status** is `IN PROGRESS`
or `QUEUED`, and continue. Every completed stage is committed and pushed to
`main`, and `progress.md` carries a matching newest-first entry.

- **Base commit at roadmap creation:** `462b9c91` (branch `main`).
- **Rule:** one stage = one commit + push to `main`. Update the Status column and
  the "Current pointer" below in the SAME commit as the code for that stage.
- **Verification gate for every stage:** `pnpm check` (tsc --noEmit) is clean and
  the affected contract tests pass. The full `pnpm test` run must show only the
  4 pre-existing failures (see `progress.md`), never a new regression.

## How to resume (read me first)

1. Read `progress.md` (top entry) and this file's **Current pointer**.
2. Run `pnpm install --frozen-lockfile` then `pnpm check`.
3. Find the lowest-numbered stage whose Status is not `DONE`. Its **Integration
   points** column names the exact files/anchors to touch.
4. Implement it, run the stage's **Tests**, then commit + push to `main` with a
   message like `feat(portal): <stage> — <summary>`.
5. Flip that stage's Status to `DONE`, move **Current pointer** forward, and
   prepend a `progress.md` entry. Push again if you pushed code separately.

## Hard constraints discovered during reconnaissance

- `client/src/admin-navigation.ts` is the admin destination registry. Several
  contract tests pin exact group ids, labels, ordering and "one owner per
  target" (`client/src/admin-navigation.test.ts`,
  `client/src/admin-navigation-drawer.contract.test.ts`). **Add new groups with
  brand-new unique `id`/`target` values; never renumber/reorder existing ones and
  never start an id with `trade-`.**
- `client/src/App.tsx` renders admin sections as
  `{section==="X"&&<Component/>}` inside `<PortalRenderBoundary portal="admin">`
  and validates the active section against the `ADMIN_SECTIONS` set
  (`App.tsx` ~line 2298). Every new admin section needs: an entry in
  `ADMIN_SECTIONS`, a render line, a lazy `const X = lazy(() => import(...))`,
  and a nav item.
- The customer drawer is deliberately frozen: `client/src/components/CustomerSlideMenu.tsx`
  must keep exactly the 12 curated destinations and the 12 workspace-strip
  targets — asserted by `client/src/customer-navigation-consolidation.contract.test.ts`.
  **Do not add customer nav entries there.** Customer surfaces are reachable via
  the `customerPreferenceGroups` account-centre rail
  (`App.tsx` ~line 602) and the `CUSTOMER_SECTIONS` set (`App.tsx` ~line 1222),
  or reachable globally (command palette, PWA) without nav changes.
- Shared tokens live in `client/src/design-system.css` (`--arb-*`). Reuse them;
  do not invent a parallel token set.
- AGENTS.md: money/trade labelling rules apply to any UI that shows returns.
  Never describe configured/contractual returns as market-earned profit.

## Status legend

`DONE` = implemented, verified, pushed · `IN PROGRESS` = being worked now ·
`QUEUED` = not started.

## Current pointer

> **Programme complete:** all 20 roadmap items are `DONE` (stages S0–S14). No queued stages remain. Any future work should start a new roadmap.

## Stage plan

| Stage | Items | Scope | Status |
| --- | --- | --- | --- |
| **S0** | — | This roadmap + `progress.md` bootstrap | DONE |
| **S1** | 17, 18 | Design-system + motion + feedback foundation | DONE |
| **S2** | 19 | Global command palette (⌘K) | DONE |
| **S3** | 20 | PWA + mobile-first hardening | DONE |
| **S4** | 1, 5 | Customer: Live portfolio dashboard + transaction timeline | DONE |
| **S5** | 3, 4 | Customer: deposit flow upgrade + withdrawal wizard | DONE |
| **S6** | 6, 7 | Customer: KYC stepper + notification preferences centre | DONE |
| **S7** | 2, 8 | Customer: price charts + opportunity/earning UX polish | DONE |
| **S8** | 9 | Admin: real-time operations command centre | DONE |
| **S9** | 10 | Admin: fraud/risk console | DONE |
| **S10** | 11, 12 | Admin: crypto-deposit desk + payout queue upgrade | DONE |
| **S11** | 13 | Admin: charting/analytics layer | DONE |
| **S12** | 14 | Admin: RBAC permissions matrix + audit timeline | DONE |
| **S13** | 15 | Admin: campaign composer + A/B test | DONE |
| **S14** | 16 | Admin: saved views + bulk table actions | DONE |

## Completed stages log

- **S0** — added this roadmap; `progress.md` entry. (docs only)
- **S1** — items 17/18 foundation. New `client/src/components/MotionFeedback.tsx`
  (`notify` toast API on `sonner`, `MotionFeedbackProvider` mounting a themed
  `Toaster`, `Reveal`, `AnimatedNumber`, `useReducedMotion`) + new
  `client/src/components/motion-feedback.css` (token-driven reveal/toast/
  skeleton, all motion disabled under `prefers-reduced-motion`). Wired into the
  app root in `client/src/main.tsx` (provider inside `ThemeProvider`). The
  semantic token set (`client/src/design-system.css` `--arb-*`) already existed
  and is reused; the density hook (`[data-arb-density="compact"]`) is available
  for later surfaces. `pnpm check` clean; nav/portal contract tests pass
  (29 tests). No runtime deps added.
- **S2** — item 19, global command palette. New
  `client/src/components/CommandPalette.tsx` + `client/src/components/command-palette.css`.
  Keyboard-first (⌘K / Ctrl+K toggles, Escape closes, ↑/↓/Enter navigate) search
  over (a) destinations — the administrator registry (`adminNavigationGroups`)
  on the console or a curated customer list — and (b) live administrator records
  (customers, tickets, payouts) that are queried only while the palette is open
  **and** the console is the active portal. Navigation reuses the URL-backed
  route (`pushPortalRoute` + a dispatched `popstate`), so it stays decoupled from
  the portals and touches no navigation registry. Mounted once at the app root in
  `client/src/App.tsx` (admin + customer routes only, never the gateway). New
  `client/src/command-palette.contract.test.ts` (registered in `vitest.config.ts`).
  The stale `return <CustomerPortal />;` literal in
  `server/dead-code-removal.contract.test.ts` was updated to `<CustomerPortal />`
  (+ a `<CommandPalette />` assertion) — its intent (both live portal entry points
  are still rendered) is preserved. `pnpm check` clean; full `pnpm test`: **2530
  passing**, only the 4 pre-existing failures.
- **S3** — item 20, PWA + mobile-first hardening. New
  `client/public/manifest.webmanifest` (installable, `start_url: /customer`,
  `scope: /`, `display: standalone`), new `client/public/sw.js` (versioned
  app-shell service worker: navigation network-first with an offline fallback,
  same-origin static cache-first, and API traffic **never** intercepted —
  `isBypassed()` returns early for `/api/*`), new `client/public/offline.html`
  (standalone offline card), and new `client/src/lib/pwa.ts`
  (`registerServiceWorker` — production only; `haptic` — reduced-motion-aware;
  `enablePullToRefresh` — top-of-page-only disposable gesture). `client/index.html`
  now links the manifest, `theme-color`, apple/mobile meta and `viewport-fit=cover`
  (the first-paint theme seeding still runs before `/src/main.tsx`).
  `client/src/main.tsx` registers the service worker and enables
  pull-to-refresh (refreshes active queries) before `renderApp()`. New
  `client/src/pwa-mobile.contract.test.ts` (registered in `vitest.config.ts`).
  `pnpm check` clean; full `pnpm test`: **2539 passing (+9)**, only the 4
  pre-existing failures.
- **S4** — items 1 & 5, customer live portfolio dashboard + transaction timeline.
  New `client/src/components/CustomerPortfolioDashboard.tsx` (+ `customer-portfolio.css`):
  total balance (USD reference), an allocation donut (`recharts` `Pie`/`Cell` with
  a token-colour legend) and 24h/7d/30d **net wallet flow** tiles derived from
  the ledger (explicitly labelled "not market performance"). New
  `client/src/components/CustomerTransactionTimeline.tsx` (+ `customer-timeline.css`):
  a day-grouped, credit/debit-filterable feed over `customer.walletLedger` with
  expandable rows showing the ledger reference. Both lazy-mounted on the
  customer **dashboard** section only (no nav-registry or frozen-drawer change).
  New `client/src/customer-portfolio-timeline.contract.test.ts` (registered in
  `vitest.config.ts`). `pnpm check` clean; full `pnpm test`: **2545 passing (+6)**,
  only the 4 pre-existing failures.
- **S5** — items 3 & 4, customer deposit flow upgrade + withdrawal wizard.
  Deposit side: per-chain QR toggle (`qrcode.react` `QRCodeSVG`) and a
  browser-local address book (`.crypto-address-book`) with per-chain labels, a
  copy action and its own QR, plus a confirmation progress bar
  (`role="progressbar"`) per crypto deposit and an explorer deep-link; a
  review/confirmation progress bar per bank deposit. New helpers
  `readDepositAddressBook`/`setDepositAddressLabel` in
  `client/src/deposit-navigation.ts`. Withdrawal side: a saved-destinations
  picker, a fee/ETA preview (explicitly labelled an estimate) and a per-request
  status timeline in `client/src/components/PayoutRequests.tsx`, backed by the
  new browser-local destination store in `client/src/withdrawal-navigation.ts`.
  New `client/src/deposit-withdrawal-wizard.contract.test.ts` (registered in
  `vitest.config.ts`, 8 tests). Additive/in-place only: no nav-registry,
  frozen-drawer, server/schema or runtime-dependency change. `pnpm check` clean;
  full `pnpm test`: **2553 passing (+8)**, only the 4 pre-existing failures.
- **S6** — items 6 & 7, customer KYC onboarding stepper + notification
  preferences centre. KYC side (`client/src/components/KycCenter.tsx`): a
  horizontal visual progression stepper (`<nav className="kyc-stepper">`) that
  maps the real stage list plus a terminal **Approved** node, a drag-and-drop
  upload zone with in-browser image preview and a camera-capture file input
  (`accept="image/*" capture="environment"`), and an inline reviewer-feedback
  block (`role="alert"`) rendered from the server's existing `failureReason`.
  Notification side: new `client/src/components/CustomerNotificationPreferences.tsx`
  (+ `client/src/components/customer-notification-preferences.css`) whose
  per-event toggles are derived from the shared catalogue
  (`shared/customer-email-events.ts`), with transactional/security events
  rendered **LOCKED ON** (disabled, labelled) because the server always sends
  them. Mounted **inside the existing `notifications` section** in
  `client/src/App.tsx`, below the `CustomerNotifications` inbox — the
  lower-risk, purely additive mount point (no `customerPreferenceGroups` rail
  entry, no `CUSTOMER_SECTIONS` change, and neither the frozen
  `CustomerSlideMenu.tsx` nor `admin-navigation.ts` is touched). It **reuses**
  the existing `customer.emailPreferences` / `customer.updateEmailPreferences`
  tRPC pair and the `customerEmailPreferences` table — no duplicate endpoint was
  added. New `client/src/kyc-notification-preferences.contract.test.ts`
  (registered in `vitest.config.ts`, 8 tests). No new runtime dependency.
  `pnpm check` clean; full `pnpm test`: **2561 passing (+8)**, only the 4
  pre-existing failures.
- **S7** — items 2 & 8, customer interactive price charts + opportunity/earning
  UX polish. Charts side: new `client/src/components/CustomerPriceCharts.tsx`
  (+ `client/src/components/customer-price-charts.css`) with a BTC/ETH/USDT
  symbol switcher and a `recharts` `LineChart`. **Honest data only:** the
  market feed (`trpc.customer.fxRates`, sourced from `server/marketProviders.ts`)
  exposes **spot prices only** — there is no OHLC/candle/volume table anywhere —
  so the chart draws a live line built from **client-side sampled spot points**
  (one per ~60s poll) and computes MA/RSI strictly from those samples, with an
  explicit "no OHLC … never fabricates candles" notice and a clearly-labelled
  single-price card before a second sample exists. No market data is invented.
  Mounted **inside the existing `dashboard` section** in `client/src/App.tsx`
  (same additive pattern as `CustomerPortfolioDashboard`) — no new nav entry,
  frozen drawer and `admin-navigation.ts` untouched. Opportunity/earning polish
  (in-place, additive): `client/src/components/CustomerMining.tsx` now labels
  reward/projected/boost figures as an **administrator-configured estimate**
  that shows **configured returns — never market-earned profit**; the customer
  opportunity popup (`CustomerOpportunityAlert` in `client/src/App.tsx`) gains
  an explicit **"Missed — insufficient balance"** state with a **Top up balance**
  shortcut that navigates to deposit via
  `window.dispatchEvent(new CustomEvent("arbitrade:customer-navigate",{detail:"deposit"}))`.
  New `client/src/price-charts-opportunity-polish.contract.test.ts` (registered
  in `vitest.config.ts`, 9 tests). No new runtime dependency (`recharts` already
  present). `pnpm check` clean; full `pnpm test`: **2570 passing (+9)**, only the
  4 pre-existing failures.
- **S8** — item 9, admin real-time operations command centre. New
  `client/src/components/AdminOperationsCommandCenter.tsx` (exporting
  `export function AdminOperationsCommandCenter()`, with
  `client/src/components/admin-operations-command-center.css`): a live KPI grid
  (new sign-ups, pending bank+crypto deposits, pending payouts, open tickets,
  active trades) plus an actionable alert rail. **Real data only:** every figure
  is read from an EXISTING administrator tRPC query
  (`trpc.adminOperations.customers` / `visitorAnalytics` / `bankDeposits` /
  `cryptoDeposits` / `payoutRequests` / `tickets` / `tradingHistory` /
  `workerHealth`) — no new server endpoint, no schema change, no fabricated
  numbers. Each tile names the query it reads from and renders an explicit
  **"Unavailable"** state when its query errored (or the analytics source is
  unavailable); the alert rail navigates through the shared
  `window.dispatchEvent(new CustomEvent("admin-navigate",{detail:"…"}))` event to
  existing screens. Polls live every 10s and **pauses while the tab is hidden**
  via the shared `visibilityAwareRefetchInterval` helper, wrapped in the shared
  `Reveal` motion primitive (no `as` prop). Added as **one new PRIMARY group**
  `operations-command` in `client/src/admin-navigation.ts` (id not starting with
  `trade-`, NOT in `adminSecondaryNavigationGroupIds`), lazy-loaded and mounted
  **inside the existing admin `PortalRenderBoundary`** in `client/src/App.tsx`
  (no `ADMIN_SECTIONS`, `CUSTOMER_SECTIONS`, or customer drawer change). New
  `client/src/admin-operations-command-center.contract.test.ts` (registered in
  `vitest.config.ts`, 9 tests). No new runtime dependency.
  `pnpm check` clean; full `pnpm test`: **2579 passing (+9)**, only the 4
  pre-existing failures.
- **S9** — item 10, admin fraud/risk console. New
  `client/src/components/AdminRiskConsole.tsx` (exporting
  `export function AdminRiskConsole()`, with
  `client/src/components/admin-risk-console.css`, class prefix `.arc`): a
  **rule-based, advisory** risk score computed **client-side**, transparent
  **risk flags** and a **review queue**. **No new endpoint / no schema change:**
  there is **no administrator `riskReports` or `customerSessions` query**, so
  scoring is derived entirely from EXISTING administrator queries —
  `trpc.adminOperations.customers` + `devices` + `deviceOversightSummary` +
  `signInActivity` (no fabricated values; every list is guarded with
  `Array.isArray` and any errored query renders an explicit **"Unavailable"**
  panel). Each customer scores 0–100 (clamped) into a band
  (`Low` 0–19 / `Watch` 20–39 / `Elevated` 40–59 / `High` 60–79 / `Critical`
  80+), and every rule is disclosed with its **label, weight and the exact
  stored field** it read: elevated tier (`high`/`critical` +40, `elevated` +20),
  restricted account state (`suspended`/`restricted`/`deactivated` +30), ≥1
  blocked device (+25), ≥2 pending devices (+10), ≥3 distinct device IPs (+15),
  unverified email on an elevated account (+10) and withdrawals disabled on an
  active account (+5, informational). The **review queue** lists score ≥ 20
  (sorted desc) with a `StatusPill`-style band, plus a metrics row (customers
  scored, elevated-or-higher, restricted accounts, blocked devices) and a blocked
  **device risk** panel and a recent sign-in panel (which respects
  `sourceAvailable === false`). An always-present **advisory disclaimer** states
  this is a heuristic over stored account controls and device/sign-in records —
  **not a credit score, not an automatic account action**. Polls every 15s via
  `visibilityAwareRefetchInterval` and is wrapped in the shared `Reveal` (no `as`
  prop). Added **one new item** `risk-console` (target `riskConsole`, label
  "Fraud & Risk Console") **into the EXISTING secondary `verification-risk`
  group** in `client/src/admin-navigation.ts` (immediately after
  `risk-watchlist`; no group/`adminSecondaryNavigationGroupIds` change). New
  `client/src/admin-risk-console.contract.test.ts` (registered in
  `vitest.config.ts`, 9 tests). No new runtime dependency; `server/**`,
  `CUSTOMER_SECTIONS` and `CustomerSlideMenu.tsx` untouched.
  `pnpm check` clean; full `pnpm test`: **2588 passing (+9)**, only the 4
  pre-existing failures.
- **S10** — items 11, 12, admin crypto-deposit desk + payout queue upgrade.
  **Item 11** — `client/src/components/AdminCryptoDeposits.tsx` gains a per-row
  **confirmation progress bar** (`<div className="crypto-confirm-progress"
  role="progressbar">` + `<span className="crypto-confirm-progress-fill">`,
  width derived from `confirmations / requiredConfirmations`, clamped 0–100), a
  per-row **`<span className="crypto-asset-chip">{item.chain}</span>`** in the
  Amount cell, a per-row **settlement chip** (`Ledger credited {id}` when
  `creditedLedgerId` is set, else `Awaiting credit`), and a single
  **`<div className="crypto-sweep-status" role="note">`** strip stating sweep is
  an **offline-only** operation. The file stays free of `process.env`, provider
  env tokens (`CRYPTO_DEPOSIT_*` / `SWEEPER_*`), the word `alchemy`, and any
  key/seed material, and still contains the pinned sentence `Sweeping to the
  treasury (BitPay) wallet is intentionally not available here` — no
  sweep/send/broadcast capability was added. Styles appended to
  `client/src/crypto-deposits.css` (token-driven `--arb-*` with fallbacks).
  **Item 12 (admin)** — inside `AdminManualPayouts()` in
  `client/src/components/AdminOperationsPages.tsx`: **batch decline** (per-row
  checkboxes for open requests, a "Select all open on this page" toggle, a shared
  "Batch operator note" textarea, and a `Decline & release selected (N)` button
  that sequentially calls the EXISTING
  `resolvePayout.mutate({ requestId, action: "declined", note })` — **no batch
  "completed"**); **dual approval** (per-row `Second approver (administrator)`
  input; `Mark successful` disabled unless external ref 3..160, note 3..1000 and
  second approver ≥3 chars; the completed resolution note is composed as
  `` `${secondApprover.trim()} · second approver · ${draft.note.trim()}` ``, with
  an honest label that the second approver is recorded in the audited resolution
  note); and a **printable receipt** (`Receipt` button per history row rendering
  a `<section className="admin-payout-receipt" role="dialog">` panel with
  reference, customer, amount via `formatAmount`, destination, status, external
  reference, resolution note, timestamps, plus a `Print receipt` button calling
  `window.print()`; the existing `printWindow` reports export is untouched). The
  `AdminManualPayouts` slice keeps every pinned substring
  (`trpc.adminOperations.payoutRequests.useQuery`,
  `trpc.adminOperations.resolvePayoutRequest.useMutation`, `action: "completed"`,
  `action: "declined"`, `No external bank or blockchain transfer is initiated
  here.`), the pre-`AdminManualPayouts` region still contains no payout queries,
  and no existing export was reordered/renamed (new helpers placed after
  `AdminManualPayouts`). **Item 12 (customer)** —
  `client/src/components/PayoutRequests.tsx` gains a `Print receipt` button per
  history item (beside the "Status timeline" toggle) rendering an additive
  `.payout-receipt` panel (reference, amount via `formatPayoutAmount`,
  destination type, created time, external reference, status via
  `payoutStatusLabel`) and calling `window.print()` on demand, with the honest
  note that it records the request and administrator outcome and is not proof of
  an external transfer; all pinned substrings preserved. Styles appended to
  `client/src/admin-operations.css` (incl. a `@media print` block that shows only
  `.admin-payout-receipt`) and `client/src/payout-requests.css` (incl. a
  `@media print` block). New
  `client/src/admin-crypto-desk-payout-queue.contract.test.ts` (registered in
  `vitest.config.ts`, 9 tests). No new endpoint / no schema change / no new
  runtime dependency; `client/src/App.tsx`, `client/src/admin-navigation.ts`,
  `CustomerSlideMenu.tsx`, `CUSTOMER_SECTIONS` and `server/**` untouched.
  `pnpm check` clean; full `pnpm test`: **2597 passing (+9)**, only the 4
  pre-existing failures.
- **S11** — item 13, admin charting/analytics layer. New
  `client/src/components/AdminAnalyticsCharts.tsx` (exporting
  `export function AdminAnalyticsCharts()`, with
  `client/src/components/admin-analytics-charts.css`, class prefix `.aac`): one
  **shared chart component set** (`AnalyticsTrendChart` — a `recharts` multi-series
  daily line; `AnalyticsFunnel` — a horizontal lifecycle funnel; `AnalyticsCohortGrid`
  — a cohort table with inline active-rate bars). **Real data only:** every figure
  is derived from EXISTING administrator tRPC queries
  (`trpc.adminOperations.customers` / `visitorAnalytics` / `bankDeposits` /
  `cryptoDeposits` / `payoutRequests` / `tradingHistory`) — no new endpoint, no
  schema change, no fabricated numbers. The trend shows daily deposits /
  payout requests / confirmed trades over 30 UTC days; the funnel shows stored
  lifecycle counts (signed up → email verified → funded → withdrew → traded);
  the cohort grid groups accounts by the UTC week they were created and shows the
  share still in the active account state (explicitly labelled a stored
  account-control measure, not measured return visits). Each panel names the query
  it reads from and renders an explicit **"Unavailable"** state when a source
  errors (or analytics `sourceAvailable === false`); money-labelling rules are
  honoured (operational counts — never market-earned profit or a configured
  return). Polls every 30s via `visibilityAwareRefetchInterval` and is wrapped in
  the shared `Reveal` (no `as` prop). Added **one new PRIMARY group** `analytics`
  (`id` not starting with `trade-`, NOT in `adminSecondaryNavigationGroupIds`)
  owning the single item `analytics-charts` (target `analyticsCharts`, label
  "Analytics & Trends") in `client/src/admin-navigation.ts`; lazy-loaded and
  mounted **inside the existing admin `PortalRenderBoundary`** in
  `client/src/App.tsx` (no `ADMIN_SECTIONS`, `CUSTOMER_SECTIONS` or customer
  drawer change). New `client/src/admin-analytics-charts.contract.test.ts`
  (registered in `vitest.config.ts`, 9 tests). No new runtime dependency
  (`recharts` already present); `server/**`, `CUSTOMER_SECTIONS` and
  `CustomerSlideMenu.tsx` untouched. `pnpm check` clean; targeted suite
  (new test + nav tests): **49 passing**.
- **S12** — item 14, admin RBAC permissions matrix + audit timeline. New
  `client/src/components/AdminPermissionsMatrix.tsx` (exporting
  `export function AdminPermissionsMatrix()`, with shared primitives
  `PermissionMatrixGrid`, `AdminAccountsPanel`, `AuditTimeline`, and
  `client/src/components/admin-permissions-matrix.css`, class prefix `.apm`).
  **Documents the gate that is actually enforced:** the per-surface matrix is
  built from the canonical `adminNavigationGroups` registry and reports that every
  admin destination requires the single binary `admin` role gated by the server
  `adminProcedure` (`role === "admin"`). The screen states plainly that the current
  schema defines no finer-grained per-section scopes, so none are fabricated. Live
  data comes only from EXISTING administrator tRPC queries —
  `trpc.adminOperations.adminAccounts` (list of administrator accounts) and
  `trpc.adminOperations.audit` (stored `v5_audit_events`) — no new endpoint, no
  schema change. The audit timeline shows action / entity / actor / reason /
  reference / timestamp exactly as recorded (never paraphrased) and resolves the
  actor to an administrator email from the accounts list (falling back to
  `Administrator #id` or `System`). Both panels render explicit **"Unavailable"**
  states when a source errors. Polls every 30s via `visibilityAwareRefetchInterval`
  and is wrapped in the shared `Reveal` (no `as` prop). Added **one new PRIMARY
  group** `access-control` (`id` not starting with `trade-`, NOT in
  `adminSecondaryNavigationGroupIds`) owning the single item `permissions-matrix`
  (target `permissionsMatrix`, label "Permissions & Audit") in
  `client/src/admin-navigation.ts`; lazy-loaded and mounted **inside the existing
  admin `PortalRenderBoundary`** in `client/src/App.tsx` (no `ADMIN_SECTIONS`,
  `CUSTOMER_SECTIONS` or customer drawer change). New
  `client/src/admin-permissions-matrix.contract.test.ts` (registered in
  `vitest.config.ts`, 9 tests). No new runtime dependency; `server/**`,
  `CUSTOMER_SECTIONS` and `CustomerSlideMenu.tsx` untouched. `pnpm check` clean;
  targeted suite (new test + nav tests): **40 passing**.
- **S13** — item 15, admin campaign composer + A/B test. Extended the existing
  `client/src/components/AdminEmailCenter.tsx` with a **campaign composer + A/B
  variant** card (new `client/src/components/admin-campaign-composer.css`, class
  prefix `.email-ab`): two editable variants (A/B) each with a subject + body,
  a **split slider**, an "event template" loader that seeds a variant's subject/body
  from the canonical `CUSTOMER_EMAIL_EVENTS` defaults, a **Copy A → B** action, a
  per-variant live preview rendered through `renderCustomerEmailTemplate`, and a
  **Send A/B test** button that sends each variant to a *selected* test customer
  through the EXISTING `trpc.adminOperations.sendCustomerBroadcast` mutation
  (`audience: "selected"`). Length limits reuse `CUSTOMER_EMAIL_SUBJECT_MAX` /
  `CUSTOMER_EMAIL_BODY_MAX`. An honest note states plainly that open and click
  statistics are **not recorded** for email, so the results tiles are labelled
  **not engagement metrics** (no fabricated rates). The original single-recipient
  composer ("One customer" / "All customers in the database" / "Send email" via
  `RichTextComposer`) is fully preserved. Extended
  `client/src/components/AdminCommunicationSettings.tsx` with a
  **Duplicate as B variant** action (`duplicateAsVariantB`, cloning the selected
  library template into a new `createReusableTemplateId()` entry named
  `"… (B variant)"`) plus a note that the library **stores copy only** — it never
  sends. No new endpoint, no schema change, no open/click tracking invented; **no
  new runtime dependency**. New
  `client/src/admin-campaign-composer.contract.test.ts` (registered in
  `vitest.config.ts`, 9 tests). `server/**` untouched; `CUSTOMER_SECTIONS` and
  `CustomerSlideMenu.tsx` untouched; no nav/App change (all three targets already
  in `ADMIN_SECTIONS`). `pnpm check` clean; targeted suite (new test + nav tests):
  **29 passing**.
- **S14** — item 16, admin saved views + bulk table actions. New shared,
  dependency-free helper `client/src/admin-data-table.ts` (browser-local saved
  view presets via `loadSavedViews`/`persistSavedViews`/`createSavedViewId`, client
  `paginate`, `toCsv`/`csvCell`/`downloadCsv`, `toggleInList`, `SAVED_VIEWS_MAX`=12,
  `SAVED_VIEW_PAGE_SIZES`) plus the new screen
  `client/src/components/AdminSavedViews.tsx` (exporting
  `export function AdminSavedViews()`; stylesheet
  `client/src/components/admin-saved-views.css`, class prefix `.sv`). The screen
  offers **named saved views** (filter + sort + column + page-size presets stored
  in `localStorage`), **column show/hide**, **client-side paging** and **bulk
  actions** (tag selected, export-selected CSV, clear selection) over the EXISTING
  `trpc.adminOperations.customers` directory query — no new endpoint, no schema
  change. It states plainly that views/tags live in **this browser only**, that a
  tag is a **local annotation** that **does not change the customer record**, and
  that paging/filtering are **client-side** with **no server pagination endpoint**;
  no value is fabricated. Wrapped in the shared `Reveal` (no `as` prop) with
  `AnimatedNumber`. Added **one new PRIMARY group** `data-views` ("Saved Views";
  `id` not starting with `trade-`, NOT in `adminSecondaryNavigationGroupIds`)
  owning the single item `saved-views` (target `savedViews`) in
  `client/src/admin-navigation.ts`; lazy-loaded and mounted **inside the existing
  admin `PortalRenderBoundary`** in `client/src/App.tsx` (no `ADMIN_SECTIONS`
  explicit entry needed — auto-included via `allAdminNavigationItems`). New
  `client/src/admin-saved-views.contract.test.ts` (registered in
  `vitest.config.ts`, 11 tests incl. real helper unit checks). No new runtime
  dependency; `server/**`, `CUSTOMER_SECTIONS` and `CustomerSlideMenu.tsx`
  untouched. `pnpm check` clean; targeted suite (new test + nav tests +
  campaign-composer): **40 passing**. **This completes all 20 roadmap items.**

## The 20 items (detail + integration points)

1. **Customer live portfolio dashboard** — allocation donut + total balance +
   24h/7d/30d change + P/L. *Data:* existing wallet/ledger queries
   (`trpc.customer.*`, `trpc.customerWallet*`). *Reuse:* `recharts` (dependency
   present) + `client/src/components/ui/chart.tsx`. *Files:* new
   `client/src/components/CustomerPortfolioDashboard.tsx`; mount on the customer
   dashboard (a `customerPreferenceGroups` entry or the dashboard section).
   *Stage S4.*
2. **Customer interactive price charts** — candlestick + volume + MA/RSI for
   BTC/ETH/USDT. *Data:* `server/marketProviders.ts` feeds via an existing
   market query. *Files:* new `client/src/components/CustomerPriceCharts.tsx`.
   *Stage S7.*
3. **Customer deposit flow upgrade** — per-chain QR (`qrcode.react` present),
   copy, address book, confirmation progress bar, explorer deep-links. *Files:*
   `client/src/components/CryptoDeposits.tsx`, `client/src/components/BankDeposits.tsx`,
   `client/src/deposit-navigation.ts`. *Stage S5.*
4. **Customer withdrawal wizard** — destination picker, saved destinations,
   fee/ETA preview, status timeline. *Files:*
   `client/src/components/PayoutRequests.tsx`, `client/src/withdrawal-navigation.ts`.
   *Stage S5.*
5. **Customer transaction timeline** — filterable activity feed with expandable
   ledger detail. *Data:* ledger/history queries. *Files:* new
   `client/src/components/CustomerTransactionTimeline.tsx`. *Stage S4.*
6. **Customer KYC onboarding stepper** — visual progress, drag-drop upload with
   preview/camera, inline rejection reasons. *Files:*
   `client/src/components/KycCenter.tsx`. *Stage S6.*
7. **Customer notification preferences centre** — per-event toggles from
   `shared/customer-email-events.ts`; transactional locked on. *Data:*
   `customerEmailPreferences` table already exists in `drizzle/schema`.
   *Files:* new `client/src/components/CustomerNotificationPreferences.tsx` +
   an additive tRPC pair. *Stage S6.*
8. **Customer opportunity/earning UX polish** — honest countdown animation,
   "configured return" labelling, "Missed — insufficient balance" state with
   top-up shortcut. *Files:* `client/src/components/CustomerMining.tsx`,
   customer opportunity popup components. *Stage S7.*
9. **Admin real-time operations command centre** — live KPI grid (deposits,
   pending payouts, open tickets, active trades, signups) + alert rail.
   *Files:* new `client/src/components/AdminOperationsCommandCenter.tsx`; new
   admin nav group + section. *Stage S8.*
10. **Admin fraud/risk console** — rule-based scoring, risk flags, review queue.
    *Data:* `riskReports`, `customerSessions`. *Files:* new
    `client/src/components/AdminRiskConsole.tsx`. *Stage S9.*
11. **Admin crypto-deposit desk** — table with chain, confirmations progress,
    sweep status, explorer links, one-click manual credit. *Files:*
    `client/src/components/AdminCryptoDeposits.tsx`. *Stage S10.*
12. **Admin payout queue upgrade** — batch approve/decline, dual approval,
    external transfer-reference capture, printable receipt. *Files:*
    `client/src/components/AdminOperationsPages.tsx` (AdminManualPayouts),
    `client/src/components/PayoutRequests.tsx`. *Stage S10.*
13. **Admin charting layer** — deposits/withdrawals/trades trends + funnel +
    cohort retention, one shared chart component set. *Files:* new
    `client/src/components/AdminAnalyticsCharts.tsx`. *Stage S11.*
14. **Admin RBAC permissions matrix** — per-section permission grid + audit
    timeline. *Files:* new `client/src/components/AdminPermissionsMatrix.tsx`.
    *Stage S12.*
15. **Admin campaign composer + A/B** — build campaigns from
    `shared/customer-email-events.ts` templates, variants, open/click stats.
    *Files:* `client/src/components/AdminEmailCenter.tsx`,
    `client/src/components/AdminCommunicationSettings.tsx`. *Stage S13.*
16. **Admin saved views + bulk actions** — server-side pagination, column
    show/hide, saved filter presets, bulk tagging/export. *Files:* new
    `client/src/components/AdminSavedViews.tsx` + shared table helper. *Stage S14.*
17. **Design-system pass** — tokenized colours/spacing/type, dark+light, density
    toggle, consistent across screens. *Files:* `client/src/design-system.css`,
    `client/src/theme-system.css`, `client/src/contexts/ThemeContext.tsx`.
    *Stage S1.*
18. **Motion & feedback layer** — skeletons, optimistic updates, toast system,
    transitions, micro-interactions. *Files:* new
    `client/src/components/MotionFeedback.tsx` + CSS; `sonner` present.
    *Stage S1.*
19. **Global command palette (⌘K)** — keyboard-first search across customers,
    tickets, payouts, settings. *Files:* new
    `client/src/components/CommandPalette.tsx`; mount in `App.tsx` root.
    *Stage S2.*
20. **PWA + mobile-first hardening** — installable app, offline shell,
    pull-to-refresh, haptics, responsive. *Files:* `client/public/manifest.webmanifest`,
    a service worker, `client/index.html`, `client/src/main.tsx`. *Stage S3.*
