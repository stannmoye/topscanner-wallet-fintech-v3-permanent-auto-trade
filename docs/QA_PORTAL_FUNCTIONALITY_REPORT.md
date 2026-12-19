# Pre-Release Functionality QA Report — Customer Portal vs Admin Portal

- **Date:** 2026-12-19
- **Environment:** `https://stan.prod.page` (Blitz.cloud-hosted production)
- **Method:** Playwright headless Chromium live E2E; per-step console-error, `pageerror`, and `tRPC /api/trpc` non-2xx capture.
- **Accounts used:** customer `info@wisebond.org`, admin `admin@wisebond.org` (passwords supplied by owner — not stored here).
- **Status:** **Phase 1 (Customer portal) — COMPLETE.** Phase 2 (Admin portal sweep) and Phase 3 (deep money-movement interactions) — **BLOCKED** (see §6).
- **Instruction honoured:** no application changes were made. This document is read-only evidence + prompts for the owner.

> This file is the resumable record of the QA pass. It lives in the repo so any agent can continue from §6.

---

## 1. Executive summary

| Area | Result |
|---|---|
| Customer login (`/customer`) | **PASS** — portal loads, session created |
| Admin login (`/ops-console-7f3a`) | **PASS** — dashboard loads with live data |
| Customer navigation — 12 investment desks | **PASS** — all render, 0 errors |
| Customer navigation — 11 account/preference pages | **PASS** — all render, 0 errors |
| Customer quick tiles + header features | **PASS** — all work, 0 errors |
| MENU drawer (10 resource pages) | **FUNCTIONAL but EMPTY** — all show "… is being prepared" (admin not yet published) |
| Theme parity (6 themes × 16 sections = 96 checks) | **PASS with 1 exception** — 0 errors on 5 themes; transient 502/503 burst on the 6th |
| **Production availability** | **FAIL (blocker)** — app cold-sleeps and returns HTTP 503 `{"status":"asleep"}` |

Across **~113 distinct live checks**, no genuine client-side application error (uncaught exception / bad render) was observed. Every non-2xx response captured was a **server availability** error (502/503 from the host going to sleep), not a logic bug.

---

## 2. What was verified working (customer portal)

### 2.1 Authentication
- Login, session persistence, and redirect into `.customer-portal` all work with the supplied customer credentials.
- Admin login at `/ops-console-7f3a` works; admin dashboard renders real, DB-backed data (see §4).

### 2.2 Workspace navigation — 12 investment desks (all PASS, 0 errors)
Home, Crypto Mining, Tender Bid, Treasury Bond, Cooperate Dept, Litigation Funds, IP Royalties, Music Royalties, Agro Investment, Carbon Credit, Green Energy, Lending.
Each loads a distinct page with a real heading and content:

| Desk | Rendered heading |
|---|---|
| Home | "Welcome back." |
| Crypto Mining | "Package power to customer wallet" |
| Tender Bid | "Tender Bid" |
| Treasury Bond | "Treasury bonds, backed by sovereign governments." |
| Cooperate Dept | "Distressed companies that need investors." |
| Litigation Funds | "Fund real, cited legal claims — at risk, against milestones." |
| IP Royalties | "Fund licensed intellectual property — paid as royalties are collected." |
| Music Royalties | "Invest in music — shows, artists, records and rights." |
| Agro Investment | "Invest in agriculture — crops, livestock, land and agribusiness." |
| Carbon Credit | "Invest in carbon — verified removals, avoidance and nature-based projects on a world atlas" |
| Green Energy | "Invest in green energy — solar, wind, storage and grid projects on a world atlas." |
| Lending | "Lending" |

### 2.3 Account centre & preferences — 11 pages (all PASS, 0 errors)
KYC Verification, Personal Details, Language & time, Statements, Authentication, Devices & sessions, Sign-in activity, Withdrawal PIN, API Access, Privacy ("Privacy Centre"), Close Account.

### 2.4 Quick tiles & header (all PASS, 0 errors)
- Quick features: **Trade & Earn** → "Trading Opportunities"; **Stake & Earn** → "Stake & Earn".
- Quick tiles: **Wallet** → "Wallet & cash"; **KYC** → "KYC Verification"; **Support** → "Support centre".
- Home buttons **Trade Calculator** → "Trading Opportunities"; **Stake & Earn** → "Stake & Earn".
- Header: Console Mode, language selector, balance strip (USD/EUR/GBP/BTC/ETH/USDT triggers), notifications bell (opens panel).
- Rail tools: Redeem, Sound on/off toggle, Desktop-alerts on/off toggle, Logout — all respond.

### 2.5 Wallet page (`Wallet & cash`) — rich, functional
Renders: Fund wallet, Wallet Settings (trading currency + swap currency selects, link external wallet, auto top-up, withdrawal safety), Portfolio overview (Indicative total `$8,886.92`, Available `$886.92`, Withdrawing `$0.00`, Locked `$8,000.00`, Total earned `$5,586.92`, Promotional `$3,300.00`), and per-asset cards (USD/EUR/GBP/BTC/ETH/USDT) each with **Deposit** and **Withdraw** actions.

### 2.6 Home dashboard data (real account)
- Header counters: **AVAILABLE 0 · USED 14 · PROFIT $803.16**; next-opportunity countdown live.
- Balance: USD `$886.92` (Locked `$8,000.00`).
- Package progress: **Crownstone Capital** active — 600 months, 14 opportunities/day; next milestone **Imperial Ledger 94%** ($3,300.00 / $3,500.00 qualifying).
- Balance summary: Total `$8,886.92`, Available `$886.92`, Total earned `$5,586.92`.
- Instant feed: 1 OPEN opportunity ("Axe — Brand register opportunity", configured return 2.94%, 8,000.00 USD minimum) + 3 MISSED (recorded as `INSUFFICIENT BALANCE`).
- Ledger feed renders real trading entries: Trade Reservation, Trade Platform Fee, Trade Reward, Trade Principal Release (e.g. `−$8,000.00`, `−$0.27`, `+$1.78`, `+$70.00`).
- Live crypto price chips: BTC, ETH, USDT.

### 2.7 Theme parity matrix — 6 themes × 16 sections
Themes tested: `original`, `midnight-premium`, `clean-light`, `emerald-finance`, `aurora-modern`, `gold-luxe`.
- All 6 themes switch correctly (`<html data-arb-theme="…">` updates; body background changes, e.g. clean-light = `rgb(238,242,246)`).
- All 16 sampled sections rendered **identical headings and equivalent content lengths in every theme** → no theme-specific functional breakage.
- **5 of 6 themes: 0 console errors, 0 network errors.**
- **gold-luxe: 5 sections reported errors — all transient server 502/503** (`auth.me`, `customer.balances`, `customer.trades`, `customer.notifications`, `customer.uiOverrides,themeColors`, `privacy.*`), because the host entered cold-sleep during that (last-run) segment. Re-test classification: **infrastructure, not theme logic** — see §6.

---

## 3. Issues / prompts for the owner (no fixes applied)

> Ranked by impact. Each is a prompt for a decision — nothing has been changed.

1. **[BLOCKER · Availability] Production app cold-sleeps and serves HTTP 503.**
   `GET /api/health` → `{"status":"asleep","message":"This app is asleep. A program cannot wake it. Opening it in a browser does. Pro keeps an app awake for a program too.","upgradeUrl":…}`. During the QA window the host first returned intermittent `502`/`503 "Service is reconnecting…"` then went fully asleep. **A release cannot be validated (or relied on) while the app sleeps on idle.** *Prompt:* is the Blitz.cloud "Pro / keep-awake" plan intended, or is the sleeping acceptable for this app?

2. **[Content] MENU drawer resource pages are empty placeholders.**
   Whitepaper, Roadmap, Research, Knowledge Base, Documentation, FAQs, Trading Guides, Risk Disclosure, Legal Documents, News & Updates each open a real destination titled **"Navigation & resources"** whose body is *"<Section> is being prepared — This section will appear here as soon as the administrator publishes it."* The MENU footer itself says *"Items marked Planned are not live offerings."* *Prompt:* confirm these are intentionally un-published and will be authored via **admin → PUBLISH** before release, or whether they must ship with content.

3. **[Behaviour] "Add funds" button on the Home balance summary.** On Home, an `Add funds` control exists; in headless testing it opened no visible modal/route. The Wallet page's **Fund wallet** control is the richer entry point. *Prompt:* confirm the intended deposit entry point (Home "Add funds" vs Wallet "Fund wallet") so it can be verified live.

4. **[Alerts] Recurring "You've used all your offers for today" notice.**
   The account shows **Available 0 / Used 14** and a daily-limit alert appears repeatedly. *Prompt:* confirm this is the correct end-of-allowance state and that the alert is dismissible without side effects.

5. **[Notifications] Bell shows `99+` / 905 unread.** *Prompt:* confirm this volume is expected (vs a notification-flood / clear-marking regression).

6. **[Data] 3 "Missed — INSUFFICIENT BALANCE" opportunities.** *Prompt:* confirm these are the correct fail-closed outcomes per the owner-approved internal-ledger spec (§AGENTS.md).

7. **[Theme] Near-identical dark base backgrounds.** `original`, `midnight-premium`, `emerald-finance`, `aurora-modern`, `gold-luxe` all resolved a body background of `rgb(7,19,33)` (only accents differ); `clean-light` is the light theme. *Prompt:* confirm `original` vs `midnight-premium` etc. are intended to differ only by accent (not base canvas), so it is not a theming regression.

8. **[Resilience] When the server degrades, theme color fetch fails too.**
   `customer.uiOverrides,themeColors` returned 503 during the outage, so a sleeping server also blocks theming. *Prompt:* acceptable, or should the portal fall back to a cached theme on failure?

---

## 4. Admin portal — partial evidence (Phase 2 pending)

Admin login works and the **Control centre** dashboard renders live data:
- Production configuration: **Customers 1**, **Enabled tiers 16** (DB-backed, excluding expired/archived).
- **Global Reach** analytics: Mapped visits **1,432** (30d, UTC), 4 countries; Top region **Asia 1,176** (Top country **Indonesia**); Africa 231, Europe 21, Americas 4.
- Customer row: **Jane Page / info@wisebond.org**, tiers "Aureate Capital, Sterling Reserve, Sovereign Crest, Meridian Equity, Crownstone Capital", status **active**.
- Sidebar groups enumerated: OVERVIEW, CUSTOMERS, ADMINISTRATORS, FINANCE, STAKE & EARN, CRYPTO MINING, TRADE SETTINGS, TENDER BID, VERIFICATION & RISK, PUBLISH, EDIT CONTENT, THEME COLORS, BONUS & PROMO CODES, plus secondary groups (EMAIL & SMTP, WHATSAPP, SUPPORT TICKETS, NOTIFICATIONS & ANNOUNCEMENTS, MESSAGING & TEMPLATES, SIGNUP & ONBOARDING, SECURITY & POLICIES, GENERAL SETTINGS, ALERT SOUNDS, BRANDING & IDENTITY, BANNERS & PROMOTIONS, INTEGRATIONS, GOVERNANCE & REPORTS).

**Per-page admin crawl not yet completed** — blocked by the cold-sleep (§6).

---

## 4b. Static capability comparison — admin vs customer (source-level)

Because the live host is asleep (§6), the admin side was cross-checked **statically** against the customer side from the repo source (`server/routers.ts`, `server/_core/systemRouter.ts`, `client/src/admin-navigation.ts`, `client/src/App.tsx`).

### API surface (tRPC namespaces)

| Namespace | Procedures | Access |
|---|---|---|
| `customer` (+ `stakeEarn`, `treasuryBonds`, `cooperateDept`, `litigationFunds`, `ipRoyalties`, `musicRoyalties`, `agroInvestment`, `carbonCredit`, `greenEnergy`, `lending`, `tender`, `mining`) | **155** | customer (`protectedProcedure`) |
| `adminOperations` (+ 15 sub-namespaces: uiContent, themeColors, customerTerms, stakeEarn, scheduledJobs, tenderBids/Corrections/Sources/AutoWizard/Deadlines/ApiKeys, providerApiKeys, customerData, editContent, apiAccess) | **~289** | admin-only (`adminProcedure`) |
| `publish` | 10 | 8 admin / 2 customer |
| `bonuses` | 6 | admin-only |
| `privacy` | 6 | customer |
| `companyCatalogueReference` | 9 | admin-only |
| `auth` | 4 | mixed |
| `customerTerms` | 2 | customer |
| `appearanceConfig` / `themeColors` / `marketTicker` | 1 each | public |
| `system` | 2 | 1 public / 1 admin |
| **Grand total** | **~488** | **~314 admin-only** |

### Admin portal structure
**30 navigation groups** (12 left-rail primary · 4 overview quick-menu · 2 header quick-menu · 14 secondary drawer). Every group's sub-items and the component each target renders are defined in [admin-navigation.ts](file:///workspace/repo/client/src/admin-navigation.ts) and [App.tsx](file:///workspace/repo/client/src/App.tsx) (`AdminPortal`). Live login already confirmed the Control centre renders real data (§4).

### Capability parity (admin manages → customer consumes)

| Capability | Admin side | Customer side |
|---|---|---|
| Wallet / balances | `transactionReview` ledger; `credit` / `debit` adjustments; `currencies` | `customer.balances`, `walletLedger`, Wallet page |
| Bank deposits | `bankDeposits` review + settings | `customer.createDeposit`, `bankDeposits` |
| Crypto deposits | `cryptoDeposits` review + wallet settings | `customer.cryptoDepositAddresses` |
| External wallets | `externalWallets` review | `customer.linkExternalWallet` etc. |
| Trading / opportunities | `opportunity`, packages, `deliveryMonitor`, settlement | `customer.opportunities`, `trades`, pop-up lifecycle |
| Stake & Earn | `stakeEarn.*` (products/positions/settings) | `customer.stakeEarn.*` |
| Crypto Mining | `mining*` (packages/economics/entitlements) | `customer.mining.*` |
| Tender Bid | `tenderBids/Corrections/Sources` | `customer.tender.*` |
| 8 investment desks | Treasury/Cooperate/Litigation/IP/Music/Agro/Carbon/Green Dossiers | each desk's `market`/`purchase` |
| Lending | `lendingLoans`, `lenderReserves` | `customer.lending.*` |
| KYC | `kycCenter` review + rules | `customer.kycCenter` + 10 stage procedures |
| Notifications | `publishAnnouncement` | `customer.notifications` |
| Bonuses / promo | `bonuses.*` minting | `customer.bonuses`, `redeemBonus` |
| Theme / appearance | `themeColors`, `appearance` | `ThemeSelector` (customerCanSelect) |
| Support tickets | `suiteTickets` triage | `customer.createTicket` etc. |
| API access | `apiAccess` keys | API Access preference page |
| Privacy | `publishPrivacyNotice` + requests | `privacy.*` |
| Content pages | `publish.*` (10 collections + privacy) | MENU drawer (read-only) |

### Notable static findings (no fix applied)

1. **The admin PUBLISH centre is the owner of exactly the 10 customer MENU-drawer pages found empty live** (`publishPage`, `adminState`). This **confirms §3 finding 2**: those pages show *"… is being prepared"* because nothing has been published yet — it is not a broken route.
2. **Tokenomics** is the only customer resource marked `planned: true` (renders *"Planned feature … not a live offering"*) and has **no admin publisher** — intentional.
3. Intentional server guards confirmed: `customer.settle` always throws `FORBIDDEN` (settlement is server-side per spec); `adminOperations.createOffer` / `bulkCreateOffers` always throw `PRECONDITION_FAILED` (*"Manual opportunity creation and CSV import are retired"*).
4. Customer-only surfaces with no admin counterpart (by design): Portfolio Intelligence, Transaction Console, Price Charts, Exchange Scanner, Portfolio Dashboard, Transaction Timeline, Power Tools, Support Centre.
5. Admin-only surfaces with no customer counterpart (operator tools, by design): monitoring/diagnostics, permissions matrix, capital/fee policy, settlement & reconciliation, tender auto-wizard/deadlines/sources, customer-directory editors.

*This static pass covers the admin↔customer **capability mapping**; it does not replace the pending live admin page-by-page crawl (§6).*

## 5. Method / raw evidence (reproducible)

Scripts (throwaway, in `/tmp/pw/`, not committed):
`login.mjs`, `crawl_full.mjs`, `crawl_part2.mjs`, `crawl_part3.mjs`, `crawl_part4.mjs`, `theme_parity.mjs`, `theme_parity2.mjs`, `retest_accounts.mjs`, `crawl_admin2.mjs`.

Captured artefacts (`/tmp/pw/shots/`): `customer-full-crawl.json` (44 steps), `customer-part2.json` (25 steps), `customer-part3.json`, `customer-part4.json`, `theme-parity2.json` (96 checks), `customer-buttons.json`, `admin-nav-expanded.json`.

---

## 6. Pending / how to resume (BLOCKED items)

**Blocker:** the production host is **asleep**; headless automation cannot wake it (`{"status":"asleep" … "A program cannot wake it. Opening it in a browser does."}`). To continue, the owner must **open `https://stan.prod.page` in a real browser** to wake the app (and ideally enable the keep-awake plan for the QA window).

Once awake, resume with:

1. **Phase 2 — Admin portal page-by-page crawl.**
   For each admin group (OVERVIEW … GOVERNANCE & REPORTS): click the group header, then each `.admin-slide-item`, capturing heading + console/network errors. Compare each admin capability against its customer counterpart (theme colors, publish, KYC review, finance/ledger, stake/mining products, trade settings, support tickets).
2. **Phase 3 — deep customer interactions (no real submissions without owner approval):**
   Deposit (Wallet → Deposit / Fund wallet), Withdrawal (Wallet → Withdraw, Withdrawal PIN), KYC submission flow, Support ticket create/reply, Trade Calculator, Stake & Earn purchase, Mining contract purchase, API key create/revoke, Statements export, Language & timezone save, Personal Details save.
3. **Phase 3b — opportunity pop-up lifecycle** (Trade Details, provenance panel, countdown, settlement, minimize/ack) — verify the owner-approved internal-ledger behaviour end-to-end.
4. **Phase 4 — finalise this report** and re-run the theme matrix once the host is stable.

> Continue by re-reading this file (§6) and `progress.md` (top entry, 2026-12-19).
