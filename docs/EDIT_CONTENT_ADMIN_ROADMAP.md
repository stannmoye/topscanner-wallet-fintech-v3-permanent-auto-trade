# Edit Content Admin Console — Roadmap & Staged Development Plan

Owner request (2026-12-05): an **Edit Content** main menu in the admin portal with
exactly two main sections, each with its own dedicated sub-menus:

1. **Customer UI Content** — every customer page appears as a sub-menu (using the
   menu title). Opening one gives a dedicated editor where the admin searches for
   the text they want to change, types the replacement, and submits; the customer
   UI then shows the change.
2. **Customer Database** — the admin selects a customer by email and edits that
   customer's stored records, eventually covering the whole customer database,
   with every change easy and auditable.

This document is the plan. Each stage below is an independently shippable
increment pushed to `main` on its own, verified with `pnpm check` → `pnpm test`
→ `pnpm build`.

---

## 1. What already exists (architecture grounding)

- **Admin navigation** is a single registry: [`adminNavigationGroups`](../client/src/admin-navigation.ts)
  with primary/secondary group splits. Sections render through one ternary chain in
  [`AdminPortal()`](../client/src/App.tsx) and are validated against `ADMIN_SECTIONS`.
- **Customer pages** are enumerated by id/label in [`App.tsx`](../client/src/App.tsx):
  `customerInvestmentNavigation`, `customerPreferenceGroups`, `customerResourceNavigation`,
  plus fixed sections (`dashboard`, `wallet`, `security`, …) unioned into `CUSTOMER_SECTIONS`.
  This set is the source of truth for "every page as a sub-menu".
- **Customer UI copy is hard-coded English in JSX**. There is no `t()` dictionary; the
  app instead rewrites the live DOM at runtime for other languages via
  [`createDomTranslator`](../client/src/i18n/dom-translator.ts) (a text-node/attribute walker
  + `MutationObserver`). This is the proven hook: an **override engine** can reuse the same
  walker technique to apply admin text overrides, without refactoring every component.
- **Server**: tRPC (`adminProcedure` in [`server/_core/trpc.ts`](../server/_core/trpc.ts)),
  Drizzle ORM on MySQL ([`drizzle/schema.ts`](../drizzle/schema.ts)); admin actions are
  audited into `v5_audit_events` with `reason` required; schema is created both by Drizzle
  migrations (`drizzle/01xx_*.sql`, latest `0143`) and by defensive
  `CREATE TABLE IF NOT EXISTS` helpers at boot. Customer directory is served by
  `adminOperations.customers` → `listAdminCustomers()`.
- **Content publishing** already exists for the 10 information-drawer pages
  (`content_pages` / `content_page_versions`). The Edit Content feature is **adjacent**:
  publishing authors whole pages; Edit Content rewrites existing copy anywhere.

---

## 2. Design decisions (recommended defaults)

- **Text editing mechanism — DOM override rules, not a rewrite.** Store admin rules
  `{ section | global, search, replace, enabled }` and apply them client-side to the
  rendered DOM (text nodes + the same white-listed attributes the translator uses).
  This edits *any* visible copy with no per-component changes and no risky mass refactor.
  Rules are scoped to the page the admin edits (or "all pages").
- **Precise targeting in Stage 2.** A bounded, de-identified string catalog captured from the
  customer portal lets the editor show the exact strings on a page so the admin picks a string
  instead of blind substring guessing.
- **Customer DB editing is field-allowlisted and audited — never raw row writes.**
  Financial truth (wallet balances, ledger, trade settlement) is **not** freely editable:
  balance changes continue to go only through the existing audited credit/debit ledger
  actions. "Edit database" means profile/contact/preference/control records, extended
  stage by stage.
- **Financial & safety guardrails (from AGENTS.md) apply**: no hard-coded values, integer
  basis points/minor units for money, every change audited with old → new + reason,
  fail-closed validation, and no direct edits to ledger/balance rows.
- **Go-live propagation**: overrides/edits invalidate the relevant query caches so the
  customer sees changes on the next render/poll; sensitive edits require dual confirmation.

---

## 3. Stage plan

### Stage 1 — Customer UI Content: override engine + admin editor (first shippable slice)
- **Server**
  - `customer_ui_overrides` table (additive: Drizzle migration `0144_*` **and** a runtime
    `CREATE TABLE IF NOT EXISTS` ensure), columns: `id`, `scopeType` (`section`|`global`),
    `section` (nullable), `searchText`, `replaceText`, `matchMode` (`contains`|`exact`),
    `enabled`, `createdBy`, `updatedBy`, `createdAt`, `updatedAt`.
  - `adminOperations.uiContent` sub-router: `listOverrides`, `saveOverride` (upsert with
    `reason`), `deleteOverride`, `setEnabled` — all `adminProcedure`, audited.
  - A read endpoint for the customer portal to fetch enabled overrides (cached).
- **Client**
  - `ui-override-engine.ts`: node/attribute walker + `MutationObserver` mirroring the
    dom-translator; applies rules for the active section (+ global) in English; re-applies
    on SPA re-render; restores originals on teardown.
  - Wire the engine into the customer portal mount in `App.tsx`.
  - Admin nav: new **primary group "Edit Content"** with two items —
    `edit-customer-ui` (target `editCustomerUI`) and `edit-customer-data`
    (target `editCustomerData`) — added to `adminNavigationGroups`, `ADMIN_SECTIONS`, and
    the render chain.
  - `AdminEditCustomerUI`: sub-menu list of every customer page (menu titles from
    `CUSTOMER_SECTIONS`) → per-page editor (search box, replacement box, submit, list of
    active rules with enable/disable/delete). `editCustomerData` renders a Stage‑3 placeholder.
- **Acceptance**: adding a rule from the admin editor changes the matching text on the
  customer page within one render/refresh; disabling/removing restores the original;
  every write is audited; `pnpm check`/`test`/`build` pass.

### Stage 2 — UI Content: exact-string catalog, preview & history
- Bounded catalog: customer portal reports the distinct rendered strings per section
  (deduped, capped, no user data) to a `customer_ui_strings` table.
- Editor now searches the real catalog and targets exact strings; shows which strings a rule
  affects (preview) before submit; add "revert to original", bulk enable/disable, and a
  per-page change-history view.
- Live invalidation so the customer sees updates without a hard reload.

### Stage 3 — Customer Database: find by email + edit the safe record set
- Admin nav "Customer Database": search a customer by email → customer detail editor.
- Editable, validated, audited fields: profile (name, gender, country, state, telephone,
  address), account controls (status, KYC required, 2FA, email verified, company
  restrictions, admin note), and preferences. Per-field allowlist + zod validation +
  old → new audit + optional dual confirmation.
- Server: `adminOperations.customerData.get(email)` and `updateField({ email, field, value,
  reason, expectedVersion })`.

### Stage 4 — Customer Database: broaden coverage under strict rails
- Extend to KYC profile records, devices/sessions, API access, and read-only visibility of
  wallets/ledger/trades. Any money movement stays on the audited ledger credit/debit paths
  (never direct balance edits). Bulk-safe operations with reports.

### Stage 5 — Governance & hardening ✅ shipped
- Unified Edit Content audit history across both menus (`server/editContentHistory.ts` +
  `adminOperations.editContent.history`), one-click revert (`customerData.revertField`),
  role/permission scoping and rate limits (every endpoint is an `adminProcedure`, inheriting
  the existing role gate and per-administrator mutation limiter), and live-propagation
  hardening (mutation success refetches history so the governance view stays current).

### Stage 6 — UI Content: search-first, cross-page finder ✅ shipped
- **Search before you submit.** The editor no longer lets free-typed text become a rule.
  The administrator searches the whole catalogue (every page) and the results say whether
  the copy exists, which page shows it, or — when there is no exact/containing page — the
  closest suggestion. Only a picked result can be submitted, so a rule can never target
  text that is not on the customer UI.
- **Ranking** (`shared/customer-ui-strings.ts`): exact match → pages that contain the text →
  closest suggestion (character + word similarity above a threshold). Pure and unit-tested,
  so the client, the server and the tests agree on the same order.
- **Server**: `searchCustomerUiStrings` reads the whole (bounded, de-identified) catalogue and
  ranks it; exposed as `adminOperations.uiContent.search` (`adminProcedure`, min 2-character
  query, capped results).
- **Editor**: a "Step 1 · Find the text you want to change" search box with result badges
  (Exact match / Contains / Closest match) and the page each hit is on; picking a result fixes
  the page and the exact string. "Step 2 · Choose the replacement" stays disabled until a
  reported string is selected. Browsing a page's own catalogue still works and counts as a
  verified pick.
- **Acceptance**: submitting requires a confirmed catalogue selection; a query that matches
  nothing offers no submission and points the administrator at the wording to check.

### Stage 7 — Stake & Earn in both Edit Content menus ✅ shipped
- **UI Content discoverability.** The Stake & Earn customer page was catalogued under its
  old label "Yield Strategies", so it was not findable by the name customers actually see.
  The catalogue label (`shared/customer-ui-pages.ts`, id `yield`), the customer slide menu
  and the dashboard "FEATURED PRODUCTS" entry now all read **"Stake & Earn"**, matching the
  page heading, so the page appears as its own sub-menu and its copy can be edited.
- **Customer Database figures.** `customerData.stake(email)` (`adminProcedure`) returns the
  customer's Stake & Earn records: positions, summary (allocated / rewards / open / completed),
  savings goals and waitlist. Every **money** figure (principal, reward, allocated, rewards
  posted) is displayed **read-only** — the surface never rewrites a money column.
- **Safe, audited editable records** (owner decision: "safe records editable, figures
  read-only"): `setStakeMaturityAction`, `setStakeCompounding` (per open position),
  `archiveStakeGoal` and `removeStakeWaitlist`. Each is `adminProcedure`, requires a `reason`,
  writes its `old → new` into the append-only `v5_audit_events` trail (`entityType`
  `customer_record`, `store` `stake`) so it appears in both the per-customer history and the
  unified governance feed, and mirrors the change as a `stake_events` row.
- **No migration required**: Stake & Earn's tables/columns are already guaranteed at boot by
  `ensureStakeProductsSchema()`, so the editor reuses the live `stake_*` records directly.
- **Guardrail pinned**: `client/src/edit-content.contract.test.ts` Stage 7 asserts the surface
  never emits `SET principalMinor=` / `SET rewardMinor=` (money stays on the stake engine).
- **Acceptance**: an administrator can open a customer, see their Stake & Earn figures, change
  a position's maturity action / compounding, archive a goal or remove a waitlist entry — each
  audited and reflected on the customer UI — while position money can never be edited here.

---

## 4. Out of scope (explicit)

- Editing wallet balances, ledger rows, or settled trade records by hand.
- A full i18n/dictionary refactor of the customer UI.
- Overriding text in non-English languages in Stage 1 (documented limitation; revisited
  if needed after Stage 2).

---

## 5. Conventions

- New migration number: **0144** (latest is `0143`).
- Every admin write: `adminProcedure` + `reason` (min length like existing mutations) +
  `v5_audit_events` row + cache invalidation.
- Tests: contract tests pinning new files/strings, plus unit tests for the override engine.
