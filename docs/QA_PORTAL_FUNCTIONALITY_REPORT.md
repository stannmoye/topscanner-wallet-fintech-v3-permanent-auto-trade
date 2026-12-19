# Pre-Release Functionality QA Report — Customer Portal vs Admin Portal

- **Date:** 2026-12-19 (Phases 1–3 completed this session)
- **Environment:** `https://stan.prod.page` (Blitz.cloud-hosted production) — host **awake** during this pass (`GET /api/health` → `{"status":"ok"}`)
- **Method:** Playwright headless Chromium live E2E; per-step `console` error, `pageerror`, and non-2xx `/api/trpc | /api/admin | /api/customer` capture.
- **Accounts used:** customer `info@wisebond.org`, admin `admin@wisebond.org` (passwords supplied by owner — not stored here).
- **Status:** **Phase 1 (Customer portal) — COMPLETE. Phase 2 (Admin portal) — COMPLETE. Phase 3 (deep customer interactions + theme parity + pop-up lifecycle) — COMPLETE.**
- **Instruction honoured:** **no application changes were made.** This document is read-only evidence + prompts for your decision.

> This file is the resumable record of the QA pass. Living evidence JSON lives in `/workspace/qa/shots/`.

---

## 1. Executive summary

| Area | Checks | Result |
|---|---|---|
| Customer login (`/customer`) | 1 | **PASS** — session created, `.customer-portal` mounted |
| Admin login (`/ops-console-7f3a`) | 1 | **PASS** — Control centre with live data |
| Admin portal — every page (primary nav) | **84** | **PASS** — 0 failures / 0 errors |
| Admin portal — every page (secondary drawer) | **16** | **PASS** — 0 failures / 0 errors |
| Customer theme parity (6 themes × 28 sections) | **168** | **PASS** — 0 failures / 0 distinct net errors |
| Customer deep sections (wallet/deposit/withdraw/statements/API/KYC/PIN/support/details/opportunities) | 10 | **PASS** — all render, 0 errors |
| Customer generic interaction probe (19 sections) | 106 controls | **PASS** — 0 errors |
| Opportunity pop-up lifecycle (render/expand/close) | 1 | **PASS function, BLOCKED by overlay** — see Finding #1 |
| **Production overlay stacking (daily-limit alert vs pop-up)** | 1 | **FAIL (new, high impact)** — alert scrim covers the pop-up |
| **Production availability (cold-sleep)** | 1 | **WATCH** — awake now; underlying risk remains |

Across **~300 live checks**, **no genuine client-side application error** (uncaught exception / bad render / 5xx from app logic) was observed. The only functional failures found are **two product/UX issues** (Finding #1 overlay stacking, and the still-unpublished MENU pages), plus the standing host-availability risk.

**Headline:** every page in both portals loads and runs cleanly. The one blocking usability defect is that the **"You've used all your offers for today" alert's full-screen scrim sits above the trading pop-up**, so the customer cannot click anything on the pop-up until the alert is dismissed.

---

## 2. Phase 1 — Customer portal (base crawl) — COMPLETE

### 2.1 Authentication
- Login, session persistence, and redirect into `.customer-portal` work with the customer credentials.
- Admin login at `/ops-console-7f3a` works; admin dashboard renders real, DB-backed data (§4).

### 2.2 Workspace navigation — 12 investment desks (all PASS, 0 errors)
Home, Crypto Mining, Tender Bid, Treasury Bond, Cooperate Dept, Litigation Funds, IP Royalties, Music Royalties, Agro Investment, Carbon Credit, Green Energy, Lending — each loads a distinct page with a real heading.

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
Quick features **Trade & Earn → "Trading Opportunities"**, **Stake & Earn → "Stake & Earn"**; tiles **Wallet → "Wallet & cash"**, **KYC → "KYC Verification"**, **Support → "Support centre"**; header Console Mode, language selector, balance strip (USD/EUR/GBP/BTC/ETH/USDT), notifications bell, Sound/Desktop-alerts toggles, Redeem, Logout — all respond.

---

## 3. Phase 3 — Theme parity, deep sections & pop-up lifecycle

### 3.1 Theme parity — 6 themes × 28 sections = 168 checks — ALL PASS

Themes: `original`, `midnight-premium`, `clean-light`, `emerald-finance`, `aurora-modern`, `gold-luxe` (customer theme selector is switchable; `<html data-arb-theme="…">` updates).

| Theme | Sections | Failures | Body background |
|---|---|---|---|
| original | 28 | **0** | `rgb(7,19,33)` |
| midnight-premium | 28 | **0** | `rgb(7,19,33)` |
| clean-light | 28 | **0** | `rgb(238,242,246)` |
| emerald-finance | 28 | **0** | `rgb(7,19,33)` |
| aurora-modern | 28 | **0** | `rgb(7,19,33)` |
| gold-luxe | 28 | **0** | `rgb(7,19,33)` |

**Distinct network errors across all 168 checks: none.** Every section rendered equivalent headings/content in every theme → **no theme-specific functional breakage.** (Note: the transient `502/503` burst seen on `gold-luxe` in the earlier blocked pass did **not** recur — it was the host asleep, not theme logic. Confirms Phase 1 §2.7.)
Sections covered: dashboard, opportunities, wallet, deposit, withdraw, kyc, personal-details, statements, language-region, api-access, close-account, privacy, notifications, support, advanced, crypto-mining, tender-bid, treasury-bond, cooperate-dept, litigation-funds, ip-royalties, music-royalties, agro-investment, carbon-credit, green-energy, lending, whitepaper, faqs.

### 3.2 Deep customer sections — all rendered, 0 errors

| Section | Key headings / controls found | Result |
|---|---|---|
| Wallet | "Wallet & cash", Wallet Settings, Your wallets, Recent wallet activity, Link external wallet; **Fund wallet** opens a panel; per-asset **Deposit/Withdraw**; Link bank/crypto/e-wallet | PASS, 0 errors |
| Deposit | "Deposit USD", Receiving USD account, How to send, reference `WBUSD4151782099`, quick amounts `USD 100/500/1,000/5,000`, `I have sent / will send this transfer`, Refresh/Regenerate, copy bank fields, USD deposit history | PASS, 0 errors |
| Withdraw | "Withdraw funds", Withdrawal summary, Fee & timing preview, history; currency/amount/beneficiary/bank/account/SWIFT/country/PIN inputs; **Save destination**, **Confirm withdrawal**, history pagination | PASS, 0 errors |
| Statements | Accounting statements, Reconciliation, Trend, Trading detail (50 entries · 30 days); filters All/Credits/Debits/Reset; **Copy summary, JSON, CSV, Print / PDF statement, Show 15 more** | PASS, 0 errors |
| API Access | "Create a new API key", "Your keys" ("No API keys yet"), WiseBond account controls, read-only scopes | PASS, 0 errors |
| KYC | Verification map — Email **Pending**, Phone/Address/Identity document/Live face **Locked** (correct sequential locking); **Continue verification, Send verification email, Confirm token, Refresh verification status** | PASS, 0 errors |
| Withdrawal PIN | "Set your withdrawal PIN", Create your PIN, `YOUR PIN ******`, **Reveal PIN**, **Save withdrawal PIN**; two password inputs | PASS, 0 errors |
| Support | "Support centre"; **New ticket** → "Tell us how we can help" (form +2 inputs/+2 selects/+1 textarea) | PASS, 0 errors |
| Personal Details | **Edit details** → edit form (+5 inputs/+1 select/+1 textarea) | PASS, 0 errors |
| Opportunities | Automatic trading lifecycle, Opportunity history, Current cycle, Eligible / Missed / Unallocated counters, Durable trade history, Recorded results | PASS, 0 errors |

> The earlier "control not found" notes (deposit "Bank transfer", withdraw "Request withdrawal", statements "Export", API "Create", KYC "Start", PIN "Set") were **label mismatches** — the features exist with the real labels above and all render cleanly.

### 3.3 Opportunity pop-up lifecycle (owner-approved internal-ledger behaviour)

The trading pop-up **renders live and is server-connected**:
- Container: `.center-opportunity-toast.opportunity-reference-popup`; connection badge `.opportunity-popup-connection--connected`.
- Contents: Trade ID (e.g. `TX-GEAJ-HFRS-AOL7`) with **Copy Trade ID**, status **"Trade executing · settlement in progress"**, **Trade Details+**, **"Where these numbers come from+"** (per-figure provenance), metrics/net/route, provider card, trust + coverage.
- Expand handlers **work correctly**: a programmatic click on "Trade Details+" flipped `aria-expanded` `false → true` and revealed the panel.
- **Backing ledger is real** (Statements feed, 2026-12-19 04:39): `Trade Reservation −$40.00 (LED-523)` → `Trade Platform Fee −$13.28 (LED-522)` → `Trade Reward +$88.50 (LED-521)` → `Trade Principal Release +$3,000.00 (LED-520)`. This is exactly the hold → debit → credit-principal-plus-return-minus-fee lifecycle in `AGENTS.md` (owner-approved revision 2).

**But the pop-up is unusable while the daily-limit alert is showing — see Finding #1.**

### 3.4 Admin↔customer interaction comparison (live)

| Capability | Admin portal (live, verified) | Customer portal (live, verified) |
|---|---|---|
| Theme control | Theme Colors · Default & Enabled Themes (admin sets) | ThemeSelector switchable → 6 themes, 0 errors |
| Publish content | PUBLISH group: White Paper, Roadmap, Research, Knowledge Base, Documentation, FAQs, Trading Guide, Risk Disclosure, Legal Documents, News & Updates, Privacy Notice, Privacy Requests | MENU drawer shows the same 10 titles → currently "being prepared" (unpublished) |
| Trading / opportunities | Trade Settings (18 pages): Package Config, Tiers, Opportunity Generation, Timing & Settlement, Capital & Wallet Funding Rules, Fees, Active/Pending Opportunities, Settlement & Reconciliation, History, Audit | Opportunities desk + live pop-up + ledger entries (all working) |
| Finance / ledger | Wallet & Ledger, Bank/Crypto Deposits, Linked Wallets, Credit/Debit Adjustment, Currencies | Wallet, Deposit, Withdraw, Statements (all working) |
| KYC / risk | KYC Verification, Verification Queue, Risk Watchlist, Fraud Console, Device Oversight, Sign-in Activity | KYC verification map + devices/sessions + sign-in activity |
| Withdrawal | Customers → Withdrawal PINs (admin view) | Withdrawal PIN set/reveal + Withdraw page |
| Stake / Mining / Tender / 8 desks / Lending | Stake & Earn (6), Crypto Mining (7), Tender Bid (16), 8 desk editors, Lending | each has a live customer desk — all render |
| Support | Support Tickets triage | Support centre + New ticket form |
| Bonus / promo | Bonus & Promo Codes | Redeem + wallet promotional balance |
| API access | Edit Content → API Access | API Access page (create keys) |

Every admin capability has a corresponding working customer surface. **No customer capability was found without an admin owner, and vice-versa (parity confirmed live).**

---

## 4. Phase 2 — Admin portal page-by-page crawl — COMPLETE

Login → `.admin-portal`. Crawled **every** nav item by clicking `.admin-nav-item-wrap button` (84 pages, 13 groups) **and** every `.admin-secondary-item-wrap` in the ADMIN MENUS drawer (16 pages, 13 groups).

**Result: 100 pages, 0 failures, 0 console errors, 0 page errors, 0 net errors.**

Live-data spot checks:
- Control centre: **Customers 1**, **Enabled tiers 16** (DB-backed, excluding expired/archived).
- Global Reach: Mapped visits **1,449** (30d), 4 countries; Top region Asia; top country Indonesia.
- Global Customer Map renders "Global customer map / Mapped visits 1,449" (uses `<h2>` as its top heading — minor semantic nit).
- Support Tickets renders "Two-way customer case centre" (also `<h2>` top heading).
- Customer row: **Jane Page / info@wisebond.org**, tiers "Aureate Capital, Sterling Reserve, Sovereign Crest, Meridian Equity, Crownstone Capital", status **active**.

Admin groups enumerated (26 total): Overview, Customers, Administrators, Finance, Stake & Earn, Crypto Mining, Trade Settings, Tender Bid, Verification & Risk, Publish, Edit Content, Theme Colors, Bonus & Promo Codes, + secondary drawer (Email & SMTP, WhatsApp, Support Tickets, Notifications & Announcements, Messaging & Templates, Signup & Onboarding, Security & Policies, General Settings, Alert Sounds, Branding & Identity, Banners & Promotions, Integrations, Governance & Reports).

---

## 5. Issues / prompts for your decision (no fixes applied)

> Each is a **prompt**, not a change. Ranked by impact.

1. **[NEW · BLOCKER · UX] The daily-limit alert covers the trading pop-up.**
   The opportunity pop-up is `.opportunity-reference-popup` at **z-index 1000**. The "You've used all your offers for today, Jane" alert renders a full-screen scrim `button.customer-daily-limit-alert__scrim` at **z-index 4000**, which sits **above** the pop-up. Result: while the alert is visible, `document.elementFromPoint()` over every pop-up control returns the scrim, so **"Trade Details+", "Where these numbers come from+", "Minimize opportunity alert" and "Close pop-up" are all unclickable** (verified: Playwright actionability timed out on all four; programmatic click worked). Dismissing the scrim restores the pop-up immediately (verified) — but the alert **recurs**. Because this account shows **Available 0 / Used 14**, the alert is up most of the time, so the pop-up is effectively dead for this user.
   *Prompt:* choose the intended fix — (a) render the pop-up **above** the alert, (b) don't show the daily-limit alert while a pop-up is live, (c) auto-dismiss the alert, or (d) make the alert non-modal (no scrim). Which behaviour do you want?

2. **[Content] MENU drawer resource pages are still empty placeholders.**
   Whitepaper, Roadmap, Research, Knowledge Base, Documentation, FAQs, Trading Guides, Risk Disclosure, Legal Documents, News & Updates each open "Navigation & resources" with *"<Section> is being prepared — This section will appear here as soon as the administrator publishes it."* The admin **PUBLISH** centre owns exactly these 10 — so it is **not a broken route**, just unpublished content. *Prompt:* author + publish before release, or ship as placeholders?

3. **[Availability] The host can cold-sleep and serve HTTP 503.**
   `GET /api/health` while asleep → `{"status":"asleep", … "A program cannot wake it. Opening it in a browser does."}`. It was awake for this whole pass. *Prompt:* is the Blitz.cloud keep-awake (Pro) plan intended for production, so the app never sleeps on idle?

4. **[Notifications] Bell shows `934 unread` (was 905 last pass — growing).** *Prompt:* expected volume, or a notification-flood / read-marking regression to investigate?

5. **[Behaviour] Recurring "You've used all your offers for today" alert.** Same root as #1. *Prompt:* confirm the end-of-allowance state is correct and the alert is meant to be modal.

6. **[Theme] 5 of 6 themes share the same dark base canvas `rgb(7,19,33)`** (only accents differ); `clean-light` is the only light theme. *Prompt:* intended (accent-only variants) or a theming regression?

7. **[Data] "Missed — INSUFFICIENT BALANCE" opportunities.** *Prompt:* confirm these are the correct fail-closed outcomes per `AGENTS.md` (no partial hold/debit)?
   *Resolved — see §5A item 5.* The owner confirmed the rule: an opportunity may be recorded as **Missed only for a real balance shortfall**, and opportunities must be strictly serialised (next one held until the previous trade is settled and fully paid out, with a slight delay). Fixed.

8. **[Minor] `h1`→`h2` semantic inconsistency on two admin pages** (Global Customer Map, Support Tickets use `<h2>` as the page title). Cosmetic/accessibility only.

9. **[Entry point] Home "Add funds" vs Wallet "Fund wallet".** Wallet's **Fund wallet** is the rich, working entry point (opens a panel). *Prompt:* confirm which is the canonical deposit entry point.
   *Resolved — see §5A item 6.* The canonical deposit entry is `requestWalletDeposit(currency)` (the deposit page). Both the Home **Add funds** shortcut and the Wallet **Fund wallet** action now open it identically. Fixed.

---

## 5A. Fixes applied (owner-authorised: items 1, 4, 5, 6, 7, 8, 9)

> Owner authorised fixes for findings **1, 4, 5, 6, 7, 8, 9**. All other findings in §5 remain prompts.

1. **#1 / #5 — daily-limit alert no longer blocks the trading pop-up.** The daily-limit notice now defers to a live opportunity pop-up and yields the screen while one is showing, then returns afterwards; the per-session dismissal marker is preserved. ([`client/src/App.tsx`](file:///workspace/repo/client/src/App.tsx) `CustomerDailyLimitAlert`.)
2. **#4 — notification volume and inbox ergonomics.**
   - *Routine bookkeeping is silent.* Auto-trade allocation/reservation and settlement principal-release/platform-fee notices are persisted **already-read** (`silent: true`) so they stay in history for audit but never inflate the unread badge; only meaningful events (net profit credited, loss recorded, reward, settlement) count as unread. ([`server/modules/notification-events.ts`](file:///workspace/repo/server/modules/notification-events.ts), [`server/db.ts`](file:///workspace/repo/server/db.ts) `createNotification` + `runAutoTradeCycle` + `processConfirmedTradeCredits`, [`server/routers.ts`](file:///workspace/repo/server/routers.ts) opportunities.)
   - *Clickable reader pop-up.* Every notification (both the notification centre and the header bell preview) opens a full-text reader pop-up with room for long messages. ([`client/src/App.tsx`](file:///workspace/repo/client/src/App.tsx) `NotificationReader`.)
   - *Manual delete per notification.* A new ownership-scoped `deleteNotification` mutation + `deleteCustomerNotification` lets a customer delete any single notification; campaign delivery references are detached first. ([`server/db.ts`](file:///workspace/repo/server/db.ts), [`server/routers.ts`](file:///workspace/repo/server/routers.ts).)
   - *24-hour auto-clear of read notices.* `purgeReadCustomerNotifications` removes notifications the customer already read 24 hours after reading, on an hourly worker sweep. ([`server/customerDataRetention.ts`](file:///workspace/repo/server/customerDataRetention.ts), [`server/_core/index.ts`](file:///workspace/repo/server/_core/index.ts).)
   - *Read/unread colour + dot.* Read and unread notices are distinguished by both a colour change and an explicit status dot (in the reader, the centre inbox, and the bell preview), using theme tokens so all six themes are covered. ([`client/src/customer-reference.css`](file:///workspace/repo/client/src/customer-reference.css), [`client/src/clean-light-theme.css`](file:///workspace/repo/client/src/clean-light-theme.css).)
3. **#6 — theme canvas regression.** The body background was hard-coded to `#071321`, overriding each theme's canvas; it now uses `var(--arb-color-canvas,#071321)` so all six themes show their own base. ([`client/src/index.css`](file:///workspace/repo/client/src/index.css).)
4. **#8 — page-title semantics.** The two admin page titles (Global Customer Map, Support Tickets) were promoted from `<h2>` to `<h1>`, with CSS widened to style both. ([`client/src/App.tsx`](file:///workspace/repo/client/src/App.tsx), [`client/src/index.css`](file:///workspace/repo/client/src/index.css).)
5. **#7 — opportunity "Missed" rule and strict serialisation.** Only a genuine balance shortfall may record a Missed opportunity, and opportunities are strictly one-at-a-time.
   - *Missed is balance-only.* In [`server/db.ts`](file:///workspace/repo/server/db.ts) `autoTradeOpenOpportunities`, the balance-independent `markMissedOpportunity` calls were removed: the package-limit selection guard and the exhausted retry-window/attempt-budget case now leave the opportunity to expire unallocated instead of showing a false "Missed". The only remaining Missed paths are (a) the pre-trade `sampledAmount===null` shortfall and (b) the authoritative all-or-nothing funding rejection returned by `createTrade` (`isInsufficientBalanceRejection`), both recorded with the reason `INSUFFICIENT_BALANCE` so the customer sees it is a balance shortfall.
   - *New opportunity waits for full settlement + a slight delay.* The existing `PREVIOUS_TRADE_AWAITING_SETTLEMENT` gate (via `countOutstandingTrades`) already holds generation until the previous trade is settled/paid out; the post-completion cooldown is now enforced with a platform floor `PLATFORM_MIN_POST_COMPLETION_DELAY_SECONDS = 30` seconds, so a configured `0` still resolves to a brief delay rather than "no wait".
   - *One visible pop-up.* `MAX_ACTIVE_POPUP_CARDS` was hard-capped from `3` to `1` in [`client/src/customer-popup-stack.ts`](file:///workspace/repo/client/src/customer-popup-stack.ts), so the workspace can never stack or pile multiple opportunities; the daily-limit gate (`remainingQuota<=0`) continues to block new opportunities once the allocated daily amount is reached.
   - *Contract test aligned:* [`client/src/popup-presence-notifications.contract.test.ts`](file:///workspace/repo/client/src/popup-presence-notifications.contract.test.ts) now asserts the cap of one.
6. **#9 — one canonical deposit entry point.** The Home **Add funds** shortcut and the Wallet **Fund wallet** action both previously fired a toast and opened nothing. Both now call the canonical `requestWalletDeposit("USD")` in [`client/src/App.tsx`](file:///workspace/repo/client/src/App.tsx), so the shortcut performs exactly the same function as the primary action — each opens the deposit page pre-set to USD (identical to the per-asset wallet **Deposit** tiles). ([`client/src/deposit-navigation.ts`](file:///workspace/repo/client/src/deposit-navigation.ts).) Regression-locked in [`server/bank-deposits.contract.test.ts`](file:///workspace/repo/server/bank-deposits.contract.test.ts).

---

## 6. Method / raw evidence (reproducible)

Harness: `/workspace/qa/lib.mjs` (proxy-aware launch, login on real API response, error sink).
Scripts: `phase2_admin_crawl.mjs`, `phase2b_admin_drawer.mjs`, `phase3a_theme_parity.mjs`, `phase3b_interactions.mjs`, `phase3c_flows.mjs`, `phase3d_dump.mjs`, `phase3e_popup.mjs`, `investigate_admin.mjs`, `investigate_wallet.mjs`, `investigate_popup_click.mjs`, `investigate_scrim.mjs`.

Evidence JSON (`/workspace/qa/shots/`): `phase2_admin.json` (84 pages), `phase2b_admin_drawer.json` (16 pages), `phase3a_theme_parity.json` (168 checks), `phase3b_interactions.json` (106 controls), `phase3c_flows.json`, `phase3d_dump.json`, `phase3e_popup.json`, `popup_click_diag.json`; screenshots `cust_*.png`, `flow_*.png`, `popup_*.png`.

---

## 7. Status — what remains

All planned phases (1–3) are **complete**.
The owner authorised fixes for findings **1, 4, 5, 6, 7, 8, 9**; those fixes are applied and recorded in **§5A**. The remaining findings (2, 3) are still open prompts for the owner.
