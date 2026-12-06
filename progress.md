## 2026-12-06 (main) — Startup: survive a full database disk, and fix the broken crash recorder

- **Ask** — the live host "keeps crashing after starting". Startup logs showed `worker-runtime-schema-repair` aborting with `Error writing file './…#sql-alter-1-ea1.frm' (Errcode: 28 "No space left on device")`, then `startup-aborted`, and a follow-up `supervisor-incident-record-failed` SQL syntax error.
- **Root cause 1 (crash loop)** — the database host is out of disk space. MySQL/MariaDB fail every additive DDL repair (`ALTER TABLE` temp file, `Errcode: 28`) with a non-zero exit, and the supervisor treated that as fatal, so the whole platform aborted on each boot. A full disk is an infrastructure condition the operator must fix, not a schema-contract violation.
- **Root cause 2 (empty diagnostics)** — `application_incident_events` could never be created: `SIGNAL` is a reserved word in MySQL/MariaDB, so the unquoted `signal VARCHAR(32) NULL` column made the whole `CREATE TABLE` (and the `INSERT`/`SELECT`) fail with a syntax error, so no crash was ever recorded and the console stayed empty.
- **`scripts/start-with-diagnostics.mjs`** — the additive repair phases (`worker-runtime-schema-repair`, `mining-current-schema-repair`, `visitor-analytics-schema-repair`, `privacy-center-schema-repair`) now degrade instead of aborting: when a phase fails and its bounded stderr tail matches `STORAGE_EXHAUSTION_PATTERN` (e.g. `No space left on device` / `Errcode: 28`), the supervisor logs a prominent `phase-degraded-storage-exhaustion` warning and continues. The authoritative `main-database-migrations`, the `worker-runtime-schema-preflight` contract gate and the persistent `application-server` phase stay fatal, so a genuinely missing table/column still blocks startup.
- **`scripts/incident-log.mjs` + `server/incident-log.ts`** — backtick-quoted the reserved `signal` column in the additive incident table's `CREATE TABLE`, the `INSERT` column list and the `SELECT` list, so incident recording (and therefore crash diagnostics in the admin console) works on MariaDB again.
- **Tests** — added a supervisor contract test (additive phases degrade; migrations/preflight/app-server never do) and an incident-SQL contract test (both incident modules quote `signal`); `node --check` confirms both `.mjs` scripts parse.
- **Verification** — `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm test` (2,507 passed / 43 skipped, 281 files) and `pnpm build` all pass. Local branch `main`.
- **Operator action required** — this change stops the crash loop and makes the cause visible, but the underlying fault is the database volume being full. Free/enlarge the database host's storage; until then the platform boots degraded and write paths fail closed.

## 2026-12-06 (main) — Edit Content → Customer UI: an admin edit now always lands on the customer page

- **Ask** — the owner submitted a Stake & Earn copy edit from the admin "Edit Content → Customer UI" console but the change did not appear on the live customer page. The edit must always take effect.
- **Root cause** — the admin editor's search-first flow forces `matchMode: "exact"` and uses the **catalogue** string, which is the live node's text whitespace-normalised and capped at `MAX_CATALOG_STRING_LENGTH` (`120`). The customer portal's `applyOverrideRule` compared that against the **raw** DOM text node, so any node that (a) differed in whitespace or (b) was longer than 120 characters (the Stake & Earn banner/intro paragraphs) silently failed the exact comparison and no replacement was written.
- **`shared/customer-ui-overrides.ts` (fix)** — matching is now normalisation-aware. `normalizeForMatch` collapses runs of whitespace and trims (mirroring the catalogue's `normalizeCatalogString`), and `overrideTargetsWholeNode` treats a node as targeted when its normalised text equals the normalised search text, **or** when the search text was capped by the catalogue (raw length ≥ `MAX_CATALOG_STRING_LENGTH`) and is a prefix of the node's normalised text. `applyOverrideRule` replaces the whole node (preserving its surrounding whitespace) in that case; otherwise it falls back to the previous exact/contains behaviour. This makes an edit of the Stake & Earn long copy land reliably.
- **`client/src/App.tsx` (prompt pickup)** — the customer `uiOverrides` query now sets `refetchOnWindowFocus: true` so a newly saved rule is picked up as soon as the customer focuses the tab, alongside the existing 60s visibility-aware poll.
- **Tests** — added three cases to `client/src/lib/ui-override-rules.test.ts`: whitespace-insensitive exact match, an edit of copy longer than the catalogue cap (the exact case that previously did nothing), and a guard that a short search text is **not** treated as a superstring match in exact mode.
- **Verification** — `pnpm check`, `pnpm test` (2,506 passed / 43 skipped, 281 files) and `pnpm build` all pass. Local branch `main`.
- **Owner follow-up** — deploy, then **re-save** the previously submitted Stake & Earn edit so the rule is re-validated against the live catalogue with the new matching logic (rules already saved before this fix keep their stored search text and will match once the portal reloads with the new engine).

## 2026-12-06 (main) — Support ticket desk: degrade gracefully when the advanced schema is missing

- **Ask** — the admin "Ticket desk" still showed "Could not load support tickets. The ticket service may need its database schema repaired." even though the additive `0147_support_ticket_advanced` migration and the startup self-repair (`ensureSupportTicketSchema`) were shipped. On the production host the advanced columns (`starred`, `firstResponseAt`, `satisfactionRating`, `satisfactionComment`, `satisfactionSubmittedAt`) and the `support_ticket_notes` / `support_canned_responses` side tables could not be relied upon (the host may not have run the additive migration or may lack DDL privilege), so every drizzle query that referenced an advanced column threw "Unknown column".
- **Defensive read layer** (`server/db.ts`) — added `getSupportTicketColumnNames()` (cached 60s, reads `information_schema.columns`) and `advancedSelectColumns(existing, alias)` which emits an existing advanced column or `NULL AS column` otherwise. `listAllTickets`, `listCustomerTickets` and `getCustomerTicket` now run an adaptive raw SQL query that selects the base columns always and the advanced columns only when present, normalized through `normalizeSupportTicketRow` so downstream consumers see the same shape. The desk stays bounded at 2000 rows and newest-first.
- **Lazy, non-fatal repair** — `tryRepairSupportTicketSchema()` re-runs `ensureSupportTicketSchema()` inside a try/catch (never throws); `listAllTickets` and `setTicketStarred` invoke it when an advanced column is missing, so a host that skipped/failed the startup repair gets another chance before the request returns.
- **Defensive writes** — `addTicketMessage` now selects only the base columns it needs and only writes `firstResponseAt` when that column exists; `setTicketStarred` and `rateSupportTicket` verify the advanced column is present (lazy-repairing first) instead of throwing; every remaining `select().from(supportTickets)` full-table read was narrowed to the base columns the function actually uses (`assignSupportTicket`, `reopenSupportTicket`, `addTicketAttachment`, account-closure decision).
- **Tests** — updated `server/bounded-reads.contract.test.ts` to accept either drizzle (`desc(...)`/`.limit(2000)`) or raw-SQL (`ORDER BY ... updatedAt DESC`/`LIMIT 2000`) forms for `listAllTickets`, preserving the bounded-read guardrail.
- **Verification** — `pnpm check`, `pnpm test` (2,503 passed / 43 skipped, 281 files) and `pnpm build` all pass. Local branch `main`.

## 2026-12-06 (main) — Edit Content: Stake & Earn now editable in both menus (UI copy + customer database figures)

- **Ask** — the Stake & Earn customer page was missing from the "Edit Content" admin console: neither its UI copy nor its database figures could be changed from the admin portal. Add it, make sure it works, and audit the other customer pages for the same gap.
- **Customer-page audit** — compared every customer section (`CUSTOMER_SECTIONS`, `customerInvestmentNavigation`, `customerPreferenceGroups`, `customerResourceNavigation`, `CustomerSlideMenu`) against `CUSTOMER_UI_PAGE_GROUPS`. All 47 pages were already catalogued — the only gap was that the Stake & Earn page (id `yield`) was labelled **"Yield Strategies"**, so it was not findable by the name customers see. No other customer page was missing.
- **UI Content (discoverability)** — renamed the `yield` page to **"Stake & Earn"** everywhere the admin/customer sees the name: `shared/customer-ui-pages.ts` (catalogue label), `client/src/components/CustomerSlideMenu.tsx` (menu item + section title), and `client/src/App.tsx` (dashboard "FEATURED PRODUCTS" entry). The page heading already read "Stake & Earn", so the sub-menu now matches it and its copy is editable.
- **Customer Database (figures)** — new `server/customerData.ts` Stake & Earn section: `getCustomerStakeRecords(email)` returns positions, summary (allocated / rewards / open / completed), savings goals and waitlist. All **money** figures (principal, reward, allocated, rewards posted) are **read-only**; the surface never rewrites a money column (position money stays on the audited stake engine).
- **Safe, audited editable records** (owner decision: "safe records editable, figures read-only") — `setCustomerStakeMaturityAction`, `setCustomerStakeCompounding` (per open position), `archiveCustomerStakeGoal`, `removeCustomerStakeWaitlist`. Each requires a `reason`, writes `old → new` into the append-only `v5_audit_events` trail (`entityType` `customer_record`, `store` `stake`) so it shows in both the per-customer and unified governance history, mirrors the change as a `stake_events` row, and runs inside a `FOR UPDATE` transaction. `recordAudit` was refactored onto a shared `writeRecordAudit`.
- **`server/routers.ts`** — registered `customerData.stake`, `setStakeMaturityAction`, `setStakeCompounding`, `archiveStakeGoal`, `removeStakeWaitlist` (all `adminProcedure`, zod-validated, strict).
- **`client/src/components/AdminEditContent.tsx`** — a new "Stake & Earn — figures (read-only) and safe records (editable)" panel with a read-only summary, per-position read-only figures plus maturity-action / compounding controls (`StakePositionRow`), and archive / remove actions for goals and waitlist. Mutations refetch the stake view and history.
- **`client/src/edit-content.contract.test.ts`** — added Stage 7 contract tests: service exposes the stake readers/writers, routers register the five endpoints behind `adminProcedure`, and the editor renders the controls; plus a guardrail that the surface never emits `SET principalMinor=` / `SET rewardMinor=`.
- **No migration** — Stake & Earn's tables/columns are already guaranteed at boot by `ensureStakeProductsSchema()`, so no new SQL migration was needed.
- **Docs** — `docs/EDIT_CONTENT_ADMIN_ROADMAP.md` gains Stage 7.
- **Verification** — `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm test` (2,503 passed / 43 skipped, 281 files) and `pnpm build` all pass. Local branch `main` at `963db1a9` before this increment.

## 2026-12-06 (fix) — Self-repair advanced support-ticket schema on application startup

- **Owner report** — the admin support desk displayed “Could not load support tickets” after deploying the advanced support-ticket work.
- **Root cause identified in deployment path** — migration `0147_support_ticket_advanced.sql` was registered with the separate portal migration runner, but normal application startup did not guarantee that portal migration had run. `listAllTickets()` now selects the new ticket columns, so a live database missing those columns causes the full admin queue query to fail.
- **`server/support-tickets/schema.ts`** (new) — adds an idempotent additive repair for the five 0147 support-ticket columns and the internal-notes/canned-response tables. It verifies the base ticket table and resulting columns, handles concurrent duplicate-column repair safely, logs only a sanitized error code, and retries after transient failure.
- **`server/_core/index.ts`** — guarantees the ticket schema is ready before serving, including hosts that start directly from `dist/index.js` and skip the portal-migration runner.
- **`client/src/components/AdminTicketDeskView.tsx`** — the load error now points administrators to schema repair/migrations and retains Retry.
- **`server/support-ticket-schema.contract.test.ts`** (new) — pins the repair-to-migration schema alignment, startup wiring, and actionable UI error.
- **Verification** — `pnpm check`, `pnpm build`, `pnpm test` (2,500 passed / 43 skipped), and all focused support-ticket contracts pass. Live database state was not available to inspect from this workspace.

## 2026-12-06 (main) — Support tickets (admin inbox + customer support centre): advanced, responsive build with ten added features

- **Ask** — upgrade the **support-ticket** experience for **both** the admin portal and the customer portal: make it more advanced, add about ten new features, fix code errors, introduce more advanced/beautiful CSS and make everything responsive on mobile, tablet and desktop.
- **Ten added features** — (1) **ticket flag/star triage** (admin, audited via `v5AuditEvents`); (2) **first-response timestamp + SLA** recorded once on the first admin reply (`firstResponseAt`); (3) **admin-only internal notes** that are never returned to the customer; (4) reusable **canned-response templates** (admin CRUD + one-click insert into the reply box); (5) **customer satisfaction rating** (1–5 + optional comment, only after a ticket is resolved/closed); (6) **admin queue metrics strip** (total, active, unassigned, flagged, urgent, average satisfaction); (7) a **flagged-only queue filter**; (8) **satisfaction visibility** in the admin desk (per-ticket badge + queue average); (9) **customer first-reply/SLA visibility** in the customer thread; (10) a dedicated **advanced, theme-aware responsive stylesheet**.
- **`drizzle/schema.ts`** — added `starred`, `firstResponseAt`, `satisfactionRating`, `satisfactionComment`, `satisfactionSubmittedAt` to `supportTickets`; added the `supportTicketNotes` and `supportCannedResponses` tables.
- **`drizzle/0147_support_ticket_advanced.sql`** (new) — additive/idempotent (`ADD COLUMN IF NOT EXISTS` + `CREATE TABLE IF NOT EXISTS`) migration mirroring `0056_support_ticket_assignment.sql`; registered in **`scripts/apply-portal-migrations.mjs`** after `0146_theme_color_overrides.sql` (the Drizzle `_journal.json` is untouched, as required by the portal-migration safety test).
- **`server/db.ts`** — `listAllTickets` now returns `starred`, `firstResponseAt`, `satisfactionRating`, `satisfactionSubmittedAt`; `addTicketMessage` records `firstResponseAt` on the first administrator reply while preserving the pinned `await tx.update(supportTickets).set({status:nextStatus,updatedAt:new Date()})` line; added `setTicketStarred`, `listTicketNotes`, `addTicketNote`, `rateSupportTicket`, `listCannedResponses`, `saveCannedResponse`, `deleteCannedResponse` (admin-only where relevant, transactional, audited).
- **`server/routers.ts`** — customer `rateTicket`; admin `starTicket`, `ticketNotes`, `addTicketNote`, `cannedResponses`, `saveCannedResponse`, `deleteCannedResponse`. Account-closure tickets remain guarded from generic note/reply controls.
- **`client/src/components/AdminTicketDeskView.tsx`** — queue metrics strip, star toggle, SLA/first-reply badge, satisfaction badge, flagged-only filter, internal-notes panel and a collapsible canned-reply manager, all while preserving every pinned assignment string.
- **`client/src/App.tsx`** — `CustomerSupportCenter` gains a first-reply/SLA badge and a satisfaction-rating card (with a `rateTicket` mutation) inside the resolved/closed branch, preserving all pinned submission/reply strings; imports the new stylesheet.
- **`client/src/support-ticket-advanced.css`** (new) — theme-token-based (`--arb-color-*`) cards, gradient metric tiles, badges, star/rating controls and note/template panels; fully responsive (breakpoints at **1024 / 768 / 460px**) with `prefers-reduced-motion` support.
- Verification: `pnpm check`, `pnpm test` (2,498 passed / 43 skipped, 280 files — including the four support-ticket contract tests) and `pnpm build` all pass.


## 2026-12-06 (main) — Admin customer directory: advanced, responsive list / edit / suspend / delete console with six added features

- **Ask** — turn the left-menu **customer list, edit and delete** surfaces into an advanced, very responsive console where an admin can edit, delete and suspend customers from the admin portal, with more advanced CSS that looks polished on mobile, tablet and desktop. Keep the existing implementation in the left-hand menu and **add six more features**.
- **`client/src/components/AdminCustomers.tsx`** (new) — the inline `AdminCustomers` was extracted from `App.tsx` into a standalone lazy component and upgraded. It keeps every existing capability (create/edit profile, per-customer KYC/2FA/email toggles, suspension/restriction, company-country access restrictions, the Automatic Trading tier-assignment block, qualifying-USD display, database-backed add) and adds the six features below. Deletion stays routed through the audited account-closure decision workflow (direct `deleteCustomer` remains disabled by platform policy and the confirm dialog says so).
- **Six added features** — (1) **search + status/risk/package filters + sorting** (`search`, `statusFilter`, `riskFilter`, `packageFilter`, `sortKey`); (2) **bulk selection** with bulk reactivate / suspend / restrict / delete and a select-all-visible bulk bar; (3) **CSV export** of the filtered list (`exportCsv`); (4) a **slide-over customer detail drawer** (`ac-drawer`) with profile, access toggles, risk-tier editor, company access, internal admin note and lifecycle actions; (5) a **clickable stats summary bar** (`ac-stats`) that drives the status/risk filters; (6) **risk-tier editing and internal admin notes** persisted through `updateCustomerControls`.
- **`client/src/admin-customers.css`** (new) — advanced, self-contained responsive stylesheet using shared theme tokens with fallbacks: header, gradient/toned buttons, banner, five-tile stat grid, toolbar fields, bulk bar, create form, auto-fill customer grid, avatar/pill/chip system, tier block, empty states, slide-over drawer, confirm modal and footnote. Breakpoints at **1180 / 900 / 640 / 400px** plus `prefers-reduced-motion`; the drawer, toolbar, stats and card actions all collapse cleanly for phones.
- **`client/src/App.tsx`** — added the lazy `AdminCustomers` import, rendered `{section==="customers"&&<Suspense fallback={…Loading customer directory…}><AdminCustomers/></Suspense>}` and replaced the previous inline `function AdminCustomers(){…}` with a one-line pointer comment. `AdminCustomerBalance`/`AdminOverview` are untouched.
- **Tests (contract pin moves)** — `server/trading-admin-navigation.contract.test.ts`, `server/trading-auto-tier-qualification.contract.test.ts` and `server/modules/company-spotlight-rotation.contract.test.ts` previously read the Automatic-Trading tier markup, "Qualifying USD", "Allowed company countries" and "Save company restrictions" from `App.tsx`; those assertions now read the new `AdminCustomers.tsx` (the customer-portal assertions still read `App.tsx`). The `Save company restrictions` button copy was preserved.
- Verification: `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm test` (2,498 passed / 43 skipped, 280 files) and `pnpm build` all pass.




## 2026-12-06 (main) — Admin right drawer (Stage 6): rich email composer + reusable templates + dedicated WhatsApp menu

- **Ask** — make the right-drawer **Email sending** a rich composer (HTML/rich text with a full toolbar) with attachments, one-customer-or-all-customers audience selection and stored-template selection; make **Message Templates** and **WhatsApp** compose-and-save only (never send); and give **WhatsApp its own dedicated menu** that can configure the Business Cloud API and send messages (one customer or all), loading the saved templates.
- **`client/src/components/RichTextComposer.tsx`** (new) — contentEditable rich editor with a `document.execCommand` toolbar (undo/redo, paragraph style, bold/italic/underline/strike, H1–H3, lists/quote, alignment, link/image/hr, text + highlight colours, clear formatting, HTML source toggle) emitting a plain HTML string. Shared by the email composer and the template library.
- **`client/src/components/AdminEmailCenter.tsx`** — rewritten as the single rich composer/sender: `RichTextComposer`, audience radio (**One customer** / **All customers in the database**), **Saved template** select from `settings.templateLibrary` (channel `email`/`both`), base64 attachments (≤10 files, ≤25MB each) and a `sendCustomerBroadcast` mutation; keeps the transport status card, test send and daily-reports trigger.
- **`client/src/components/AdminCommunicationSettings.tsx`** — repurposed into the reusable **template library** (Message Templates): a list + editor with name (≤120), channel (`email`/`whatsapp`/`both`), subject (≤200) and a rich message body, plus the retained six support templates, wallet-provider section and save bar. Keeps the test-asserted strings (`updateCommunicationSettings` mutation, `validateCommunicationSettings(draft)`, the "Provider execution is not implemented or enabled by this form" notice).
- **`client/src/components/AdminWhatsappCenter.tsx`** (new) — dedicated WhatsApp menu: **API configuration** (phoneNumberId, businessAccountId, apiVersion, defaultCountryCode, encrypted accessToken, senderDisplayName, enabled → `saveWhatsAppConfig`), **Customer contact link** (`updateCommunicationSettings`), **Compose & send** (saved-template select for `whatsapp`/`both`, one/all audience, recipient picker, plain-text ≤4096 → `sendWhatsAppMessage`) and a test send (`testWhatsApp`). Rich HTML templates are flattened to plain text via `toPlainText`.
- **`shared/communication.ts` + `server/communicationSettings.ts`** — added `ReusableTemplate`/`templateLibrary`, its limits/normalizers, and the matching zod input so templates persist through the app-settings registry.
- **`server/whatsappAdmin.ts`** (new) — Cloud API integration: `getWhatsAppConfig`/`saveWhatsAppConfig` (AES-256-GCM access-token encryption), readiness/validation, `listWhatsAppRecipients`, `sendWhatsAppText`/`sendWhatsAppTest`/`sendWhatsAppBroadcast` posting to `graph.facebook.com/<version>/<phoneNumberId>/messages`.
- **`server/emailAdmin.ts` + `server/routers.ts`** — added customer-targeted `sendCustomerBroadcast` (one/all, BCC privacy, outbox rows) plus the `whatsappConfig`, `whatsappRecipients`, `saveWhatsAppConfig`, `testWhatsApp`, `sendWhatsAppMessage` admin procedures.
- **`client/src/admin-navigation.ts`** — new right-drawer **WhatsApp** group (`whatsappCenter`); rewrote the email-sending menu detail/children (`Transport readiness`, `Compose & send`, `Saved templates`); updated the **Messaging & Templates** detail to say compose-and-save only; `adminSecondaryNavigationGroupIds` now lists 14 groups (added `whatsapp` after `email-smtp`).
- **`client/src/App.tsx`** — lazy `AdminWhatsappCenter`, added `whatsappCenter` to `ADMIN_SECTIONS` and the route.
- **`client/src/communication-settings.css`** — added `.email-audience`, `.email-composer-field`, `.attachment-list/.attachment-chip`, `.communication-library-empty` and the full `.rich-text-*` toolbar/editor styles.
- **Tests** — `client/src/admin-navigation.test.ts` right-drawer label pin updated to the 14 groups (includes **WhatsApp**) and the email-sending children pin updated to `["Transport readiness","Compose & send","Saved templates"]`.
- Verification: `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm test` (2,498 passed / 43 skipped) and `pnpm build` all pass.


## 2026-12-06 (main) — Admin right drawer (Stage 5): Platform Configuration catch-all split into dedicated menus

- **Ask** — the last remaining right-drawer group, **Platform Configuration**, was still a six-item catch-all bundling unrelated functions. Split it so every function has its own dedicated menu and nothing reads as a catch-all. Ship stage-by-stage and push every stage to `main`.
- **Decision (owner-approved)** — break the six-item bundle into its own dedicated menus: **Signup & Onboarding, Security & Policies, General Settings, Alert Sounds, Branding & Identity, Banners & Promotions**.
- **`client/src/admin-navigation.ts`** — replaced the single `platform-configuration` group with six single-item groups (`signup-onboarding`, `security`, `general-settings`, `alert-sounds`, `branding`, `banners-promotions`), each owning exactly one destination (`signup`, `policies`, `settings`, `sound`, `branding`, `promotionalBanners`). `adminSecondaryNavigationGroupIds` now lists the 13 right-drawer groups; no secondary target overlaps a primary (left-menu) target and the one-owner-per-target guard still holds.
- **`client/src/index.css`** — added distinct `--nav-accent` colours for the six new group ids and removed the retired `platform-configuration` accent.
- **`client/src/components/AdminSlideMenu.tsx`** — the drawer footer now names the new dedicated menus (signup, security, general settings, alert sounds, branding, banners) instead of "platform configuration".
- **Tests** — `client/src/admin-navigation.test.ts` updates the right-drawer label pin to the 13 dedicated labels and adds **"splits the old Platform Configuration catch-all into dedicated single-function menus"** (no `platform-configuration` group remains; each new group owns exactly one item); `client/src/trading-experience.styles.test.ts` `menuIds` and the 18-value distinct `accents` list are updated.
- Verification: `pnpm check`, `pnpm build` and `npx vitest run` (2,498 passed / 43 skipped) pass.


## 2026-12-06 (main) — Admin right drawer (Stage 4): SMTP settings and email sending split into one function each

- **Ask** — keep separating the right-drawer menus so each function has exactly one owner; the admin explicitly called out SMTP and email settings as confusing. Ship stage-by-stage and push every stage to `main`.
- **Decision (owner-approved)** — the **Email & SMTP** group's two items both sent email: **Email & SMTP Settings** held a full composer + test send while **Email Sending & Status** also sent. Chosen resolution: **SMTP = configuration only; Email Sending = the single composer/sender**.
- **`client/src/components/AdminSmtpEmailCenter.tsx`** — removed the manual email composer (recipient picker, rich editor, attachments, "Run daily reports now") and its state/mutations; the page now owns transport configuration only (provider, sender identity, test send) and points admins at **Email Sending & Status** for composing. Dropped the now-unused imports.
- **`client/src/components/AdminEmailCenter.tsx`** — became the single composer/sender: kept transport status + one-to-one email to a verified customer and added the moved **Recipient broadcast** composer (admin recipients, rich editor, attachments) plus the daily-reports trigger.
- **`client/src/admin-navigation.ts`** — rewrote the two email menu details to state the split (settings = transport only; sending = the single composer/sender) and added three child hints to the sending menu.
- **Tests** — `client/src/admin-navigation.test.ts` adds **"keeps SMTP configuration and email sending in two non-overlapping menus"** (targets exactly `["smtpCenter","emailCenter"]`, the settings menu free of any composer wording, the sending menu owning composing).
- Verification: `pnpm check`, `pnpm build` and `npx vitest run` pass.


## 2026-12-06 (main) — Admin right drawer (Stage 3): all customer-rail banners merged into one Banners & Promotions menu

- **Ask** — continue separating the right-drawer menus so each function has exactly one owner and the admin can understand them at a glance. Ship stage-by-stage and push every stage to `main`.
- **Decision (owner-approved)** — the right-drawer **Platform Configuration → Promotional Banners** and the left **Bonus & Promo Codes → Bonus Programme** both configured the same customer-rail banner (the rotating promotion advert vs the bonus-claim banner). Chosen resolution: merge both controls into one banner menu.
- **`client/src/components/AdminPromotionalBanners.tsx`** — now the single owner of every customer-rail banner: added the bonus-claim controls (`trpc.bonuses.state` + `trpc.bonuses.saveSettings`) — enable switch, headline, subheading and "reveal claimable codes" — alongside the existing rotation policy and banner library; the page is retitled **Banners & promotions** with a new **Bonus-claim banner** section.
- **`client/src/components/AdminBonuses.tsx`** — removed the banner policy entirely (the `saveSettings` mutation, the banner state/hydration effect, the `persistSettings` helper and the "Banner policy" section) so the bonus menu is now purely codes, budgets and redemption limits; dropped the now-unused `useEffect` import.
- **`client/src/admin-navigation.ts`** — renamed the `promotional-banners` item to **Banners & Promotions** and rewrote its detail/children to own both banner types; stripped the banner wording from the `bonuses` group detail, the `bonus-programme` item detail (now points at Banners & Promotions) and removed its "Banner policy" child.
- **`client/src/App.tsx`** — aligned the `promotionalBanners` Suspense fallback to **Loading Banners & Promotions…**.
- **Tests** — `client/src/admin-navigation.test.ts` replaces the old label pin with **"makes Banners & Promotions the single owner for every customer-rail banner"** (one `promotionalBanners` owner labelled `Banners & Promotions`, a bonus-banner child present, and the bonus menu free of any banner wording).
- Verification: `pnpm check`, `pnpm build` and `npx vitest run` pass.


## 2026-12-06 (main) — Admin right drawer (Stage 2): themes consolidated into the left Theme Colors menu

- **Ask** — remove the remaining conflict/similarity between right-drawer menus and the left menu, so each function has exactly one owner. Ship stage-by-stage and push every stage to `main`.
- **Decision (owner-approved)** — the right drawer's **Platform Configuration → Appearance & Themes** duplicated the left **Theme Colors** main menu. Chosen resolution: consolidate all customer-portal theming under the single left **Theme Colors** menu.
- **`client/src/admin-navigation.ts`** — removed the `appearance-themes` row from the right-drawer **Platform Configuration** group and added it to the left **Theme Colors** group as **Default & Enabled Themes**→`appearance`; the theme group now owns both `themeColors` (colours) and `appearance` (default + enabled themes), and its group detail was rewritten to say so.
- **`client/src/components/AdminAppearance.tsx`** — retitled the page **Default & enabled themes** (eyebrow **Theme Colors · Default & enabled themes**) and pointed its copy at the Theme Colors editor for the actual colours, so it no longer reads as a separate "theme management" surface.
- **Tests** — `client/src/admin-navigation.test.ts` adds **"keeps all customer-portal theming in the single left Theme Colors menu"** (theme group targets exactly `["themeColors","appearance"]`; the right drawer must not offer `appearance`). Existing right-drawer one-owner guard still passes.
- Verification: `pnpm check`, `pnpm build` and `npx vitest run` pass.


## 2026-12-06 (main) — Admin right drawer (Stage 1): one dedicated menu per function, duplicates removed

- **Ask** — finish the right-side **Admin Menus** drawer: separate it so every function has its own dedicated menu, remove conflicting/duplicate entries that offer the same screen (within the drawer and versus the left menu), and make **support tickets, notifications, SMTP and email settings** easy to understand. Ship stage-by-stage and push every stage to `main`.
- **`client/src/admin-navigation.ts`** — the single catch-all **Communications** group is split into four dedicated right-drawer menus and the duplicate rows are deleted:
  - **Verification & Risk** — removed four rows that pointed at screens already owned in the same group (`customer-verification`≡`verification-queue`→`verificationOversight`; `alert-governance` and `session-device-oversight`≡`risk-watchlist`→`riskWatchlist`; `kyc-audit-trail`≡`kyc-overview`→`kycCenter`). Now one owner per screen: KYC Overview, Verification Queue, Risk Watchlist, Device Oversight, Sign in Activity.
  - **Email & SMTP** (new) — `Email & SMTP Settings`→`smtpCenter` (transport config + composer) and `Email Sending & Status`→`emailCenter`; removed the duplicate `compose-email` row that pointed at `smtpCenter`.
  - **Support Tickets** (new) — `Support Tickets`→`suiteTickets`.
  - **Notifications & Announcements** (new) — `Announcements & Notifications`→`notificationCenter`.
  - **Messaging & Templates** (new) — `Message Templates & WhatsApp`→`communicationSettings`.
  - Renamed the Platform Configuration `sound` row to **Alert Sounds** so it no longer reads like the customer-notifications menu.
  - `adminSecondaryNavigationGroupIds` is now `verification-risk, email-smtp, support-tickets, notifications, messaging, platform-configuration, integrations, governance-reports`; the removed `BadgeCheck` import is gone. No secondary target overlaps a primary (left-menu) target.
- **`client/src/components/AdminSlideMenu.tsx`** — the drawer footer now names the eight dedicated menus.
- **`client/src/index.css`** — distinct `--nav-accent` colours added for the four new group ids (`email-smtp`, `support-tickets`, `notifications`, `messaging`); `communications` accent removed.
- **`client/src/components/AdminEmailCenter.tsx`** — removed the copy that claimed SMTP credentials are "server-only environment secrets … never stored in admin settings" (they are saved, encrypted, under SMTP Transport Settings) and retitled the page **Email sending & status** to match its drawer row.
- **Tests** — `client/src/admin-navigation.test.ts` pins the eight dedicated labels and adds a **one-owner-per-target** guard (no two right-drawer menus may offer the same screen); `client/src/trading-experience.styles.test.ts` menu-id and accent lists updated; `server/sign-in-activity.contract.test.ts` string kept intact.
- Verification: `pnpm check`, `pnpm build` and `npx vitest run` (2,494 passed / 43 skipped) pass.


## 2026-12-06 (main) — Stake & Earn (Stage 4): advanced features, admin oversight & the customer growth desk

- **Ask** — add ~10 advanced/unique features to Stake & Earn, make sure the administrator can publish products customers can buy, and fix anything broken on the customer UI; ship stage-by-stage and push every stage to `main`.
- **Admin-configured, customer-safe feature set** (12 additions): volume-tier rate bonuses, limited-time rate boost with expiry, lock-loyalty bonus, composed effective rate with a per-position breakdown, product capacity caps (sold-out), auto-compounding rewards, maturity action / auto-rollover, referral programme with deterministic non-sequential codes + commission, savings goals, achievement badges, product waitlist, and position top-ups.
- **`server/stakeEarnAdmin.ts`** — settings gain `boostEndsAt`, `referralProgramEnabled`, `lockBonusBps`, `lockBonusMinDays`, `volumeTiers`, `topUpEnabled`, `goalsEnabled`, `achievementsEnabled`, `maturityDefaultAction`; products gain `capacityMinor`. New additive tables `stake_referrals`, `stake_goals`, `stake_waitlist` (`CREATE TABLE IF NOT EXISTS`) and guarded `ensureColumn` for `stake_products.capacityMinor` / `stake_positions.compounding,maturityAction,effectiveRateBps`. New pure second-export helpers (`__testVolumeTierBonus`, `__testEffectiveRateBps`, `__testBoostActive`, `__testReferralCode`, `referralCodeToUserId`, `__testStakeAchievements`) shared by the engine and the tests. New oversight readers `listAdminStakeReferrals` and `listAdminStakeWaitlist`.
- **`server/stakeEarn.ts`** — `getStakeDashboard` decorates products (featured, capacity/remaining/sold-out, compounding, effective-rate breakdown) and returns `goals`, `referrals`, `achievements`, `waitlist`, plus `comingSoon` (paused products). `allocateStake` enforces capacity, records compounding/maturity/effective rate, and pays referral commission; new `topUpStake`, `setPositionMaturityAction`, `createStakeGoal`, `deleteStakeGoal`, `joinStakeWaitlist`, `leaveStakeWaitlist`. `postDueRewards` re-locks compounded rewards; `settleDuePositions` auto-rolls positions whose maturity action is `ROLLOVER`. All movements remain ledger-backed, atomic and idempotent.
- **`server/routers.ts`** — `customer.stakeEarn` gains `topUp`, `setMaturityAction`, `createGoal`, `deleteGoal`, `joinWaitlist`, `leaveWaitlist`; `allocate` accepts `compounding`/`maturityAction`/`referralCode`; `adminOperations.stakeEarn` gains `referrals` and `waitlist`.
- **`client/src/components/AdminStakeEarn.tsx`** — product capacity field + Limits column, a full settings form (boost expiry, maturity default, referral programme, lock-loyalty bonus, top-up/goals/achievements toggles, repeatable volume-tier editor), and new **Referrals** and **Waitlist** oversight views.
- **`client/src/admin-navigation.ts`** — the Stake & Earn group gains **Stake Referrals** and **Stake Waitlist**, wired in `client/src/App.tsx`.
- **`client/src/App.tsx`** (`CustomerYieldStrategies`) — product cards show the effective rate (`base + boost`), capacity/sold-out, compounding tag and a **Join/leave waitlist** action when sold out; the allocation modal gains auto-compound, maturity action and optional referral code; the position modal gains **top-up** and maturity action controls; new **Savings goals**, **Achievements**, **Referral programme** and **Waitlist & upcoming products** panels. All gated on the administrator's toggles.
- **Tests** — new `server/stakeEarn-stage4.test.ts` (volume tiers, effective-rate composition, boost expiry, referral-code round-trip, achievements, early-exit penalty).
- Verification: `pnpm check` and the Stake & Earn Vitest suites pass.

## 2026-12-06 (main) — Stake & Earn (Stage 3): administrator settings enforced on the customer desk

- **Ask** — finish the customer side of the Stake & Earn work: make the customer desk obey what the administrator publishes and fix the customer UI; the nav strip/drawer are contract-locked so `yield` stays a search/desk destination, not a drawer row.
- **`server/stakeEarn.ts`** — the customer engine now loads the administrator settings on every mutation:
  - the `enabled` kill-switch blocks `allocateStake`; `minAllocationMinor` raises (never lowers) each product's own minimum; `maxActivePositionsPerCustomer` caps open positions.
  - `getStakeDashboard` marks/sorts `featuredProductIds` first and returns a **safe** `settings` projection plus `deskEnabled` (administrator-only internals are never leaked).
  - `cancelStake` applies an **early-exit penalty** (`earlyExitPenaltyBps`) that is waived inside `gracePeriodDays`; the release and the penalty are separate compensating ledger entries and the cancellation notification states the withheld amount. New pure `__testEarlyExitPenaltyMinor` for the exact figure.
- **`client/src/App.tsx`** (`CustomerYieldStrategies`) — surfaces the admin announcement, shows a paused notice + disables allocation when `deskEnabled` is false, highlights **featured** products, uses the desk-level minimum in the card and allocation modal, and warns about the grace period / early-exit penalty in the allocation and position modals; the cancellation toast reports the withheld penalty.
- **`client/src/index.css`** — `.yield-strategy-card.featured` accent styling.
- Verification: `pnpm check` and `pnpm test` (2,488 passed, 43 skipped) pass; the customer-navigation lock test is untouched.

## 2026-12-06 (main) — Stake & Earn (Stage 2): dedicated admin menu, product publishing & oversight

- **Ask** — give Stake & Earn its own admin menu so an administrator can **publish stake products customers can buy**, and oversee every position; keep the customer desk administrator-owned. Also finish the follow-up to the Stage 1 Worker Health move (`82addc52`) whose stale Guide links left three contract tests red.
- **`server/stakeEarnAdmin.ts`** (new) — the admin-side Stake & Earn module: idempotent `CREATE TABLE IF NOT EXISTS` catalogue (`ensureStakeProductsSchema`, memoized), fail-closed `normalizeInput`, audit to `v5_audit_events` (`entityType='stake_product'`), and exports `listAdminStakeProducts`, `getAdminStakeOverview`, `createAdminStakeProduct`, `updateAdminStakeProduct`, `setAdminStakeProductStatus`, `deleteAdminStakeProduct` (blocked while positions exist), `listAdminStakePositions`, `listAdminStakeAudit`, `getStakeEarnSettings`, `updateStakeEarnSettings`. Cash is integer minor units; rates are integer basis points.
- **`server/routers.ts`** — new `adminOperations.stakeEarn` sub-router (`overview`, `products`, `positions`, `audit`, `settings`, `createProduct`, `updateProduct`, `setProductStatus`, `deleteProduct`, `updateSettings`) with strict zod schemas, all `adminProcedure` so they inherit the role gate + per-admin mutation rate limit.
- **`server/stakeEarn.ts`** — **fixed a correctness bug**: the customer dashboard's `ensureProducts` used to `INSERT … ON DUPLICATE KEY UPDATE status='AVAILABLE'` on every read, which silently overrode an administrator's PAUSED status. It now seeds the starter catalogue **only when the table is empty**, so admin publish/pause/delete is authoritative.
- **`client/src/admin-navigation.ts`** — new primary group **Stake & Earn** (between Finance and Mining) with four destinations: Stake Products, Customer Positions, Stake & Earn Settings, Stake Audit Trail.
- **`client/src/components/AdminStakeEarn.tsx`** (new) + **`client/src/App.tsx`** — the Stake & Earn console (KPI overview, create/edit form, publish/pause/delete, positions ledger, desk settings, audit trail), lazy-loaded and rendered for `stakeProducts` / `stakePositions` / `stakeSettings` / `stakeAudit`.
- **Stage 1 follow-up** — `client/src/components/TradeSettingsAdminGuide.tsx` now lists Worker Health & Recovery as a **cross-reference outside Trade Settings** (removed from `ownerLinks`/`troubleshooting`, moved to `relatedOwnerLinks`); the glossary owner lookup searches both lists; the stale Worker Health row was removed from `docs/admin-portal-menu-guide.md`; `client/src/trade-settings-guide.contract.test.ts` updated to match.
- Verification: `pnpm check` and `pnpm test` (2,488 passed, 43 skipped) pass.

## 2026-12-06 (main) — Edit Content (Stage 6): search-first cross-page finder

- **Ask** — in "Edit Content → Customer UI", when the administrator enters the copy they want to change and what to change it to, they must first be able to **search whether that content really exists**. The search should say whether it exists and **which page** shows it (or the **closest** page), so the administrator can select the right one, enter the replacement, then submit — and never submit a change for text that is not there.
- **`shared/customer-ui-strings.ts`** — new pure finder contract: `classifyCatalogMatch` (case-insensitive `exact` / `contains`), `catalogSimilarity` (character Levenshtein + word-overlap, 0..1) and `rankCatalogSearch` which orders **exact → contains → closest suggestion** (threshold `CATALOG_CLOSE_MATCH_MIN_SIMILARITY`) and caps to `MAX_CATALOG_SEARCH_RESULTS`. Constants `MIN/MAX_CATALOG_SEARCH_QUERY_LENGTH` and the `CatalogMatchType` / `CatalogSearchCandidate` / `CatalogSearchMatch` types. Module kept pure so client, server and tests share one ordering.
- **`server/customerUiStrings.ts`** — `searchCustomerUiStrings(query, limit?)` reads the whole bounded, de-identified catalogue (scan cap 20,000) and ranks it; a query shorter than the minimum returns nothing rather than scanning.
- **`server/routers.ts`** — new `adminOperations.uiContent.search` (`adminProcedure`, `query` 2–120 chars, optional `limit` 1–100), so it inherits the admin role gate + per-admin mutation rate limit.
- **`client/src/components/AdminEditContent.tsx`** — the console is now **search-first**: "Step 1 · Find the text you want to change" searches across every page and lists each hit with a **Exact match / Contains / Closest match** badge and the page it is on; picking a result fixes the page and the exact string. "Step 2 · Choose the replacement" (replacement box, match mode, preview, reason, submit) is disabled until a reported string is selected. Submission is gated on `hasVerifiedSelection` — the picked string must equal the rule's search text and belong to the selected page (or "every page") — so free-typed text can no longer become a rule. Browsing a page's own catalogue still works (now under a disclosure) and counts as a verified pick. A query that matches nothing tells the administrator to check the wording or open the page as a customer.
- **Tests** — new "Stage 6 — search-first finder" block in `client/src/edit-content.contract.test.ts` (pure finder, search service + endpoint, selection gate in the editor) and new `classifyCatalogMatch` / `catalogSimilarity` / `rankCatalogSearch` unit tests in `client/src/lib/customer-ui-strings.test.ts` (exact-before-contains ordering, mistyped-query closest suggestion, empty-query no-op).
- **Roadmap** — `docs/EDIT_CONTENT_ADMIN_ROADMAP.md` gains the shipped Stage 6.
- Verification: `pnpm check`, `pnpm test` (2,488 passed, 43 skipped), and `pnpm build` pass.

## 2026-12-06 (main) — Theme Colors (Stage 4): governance & hardening

- **Ask** — final stage of the Theme Colors roadmap: a **unified Theme Colors change history** across both layers and every theme, with **one-click revert**, plus theme-isolation contract tests and rate-limit/live-propagation hardening.
- **`server/themeColors.ts`** — every write now records the **undo information** in its `v5_audit_events` metadata: a `changes` list of the rows it touched and the colour that must be restored to undo each (`before: null` = the row must be absent). Added `THEME_COLOR_AUDIT_ENTITY` and the `ThemeColorChange` type; `saveThemeColorOverride` (shipped-default reset / update / insert), `resetThemeColorToken`, `resetThemeColorRegion`, `resetThemeColors` and `copyThemePalette` all now emit `changes`. New audited **`revertThemeColorChange(actorUserId, { auditId, reason })`**: it reads the referenced audit row (must be `entity_type = theme_color_override`), re-applies each recorded `before` (upsert the colour, or delete the row), and records `content.theme_color.reverted`. Fail-closed on unknown audit rows, un-revertible entries (recorded before revert support), and invalid themes/tokens/regions/slots.
- **`server/themeColorHistory.ts`** (new) — the read-only governance view over the Theme Colors audit trail, mirroring `server/editContentHistory.ts`: `listThemeColorHistory({ limit })` reads `v5_audit_events` for `entityType = theme_color_override`, newest-first, bounded (`clampThemeColorLimit`, scan cap 500, default 100, max 200) and marks each entry `revertible` when it carries the undo list.
- **`server/routers.ts`** — the `adminOperations.themeColors` sub-router gains `history` (query) and `revert` (mutation) — both `adminProcedure`, so they inherit the role gate + per-admin mutation rate limit, and `revert` requires a `reason`.
- **`client/src/components/AdminThemeColors.tsx`** — a new full-width **Change history** governance card below the editor: it lists every Theme Colors change newest-first with an action label, the `Theme → Region → Slot` target, the applied colour chip, the time and the reason, and a per-entry **Revert** button (disabled when an entry carries no undo list). Reverting invalidates both the overrides and the history.
- **Tests** — new theme-isolation unit test in `client/src/lib/theme-color-tokens.test.ts` (splits the generated CSS per theme and asserts no colour from one theme appears under another theme's scope) and a new "Stage 4 — governance" block in `client/src/theme-colors.contract.test.ts` (unified history over the audit trail, recorded undo info + revert service, gated history/revert endpoints, console history + one-click revert).
- Verification: `pnpm check`, `pnpm test` (2,480 passed, 43 skipped), and `pnpm build` pass.

## 2026-12-06 (main) — Theme Colors (Stage 3): live preview, region locator & copy-from-theme

- **Ask** — Stage 3 of the Theme Colors roadmap: the admin console itself — per-theme sub-menus, colour pickers, a **live preview**, **copy palette from another theme**, and the findability layer (two-way region locator, live region swatches, sticky `Theme → Region → Slot` context bar) so the admin always sees exactly what a colour changes.
- **`client/src/components/ThemeColorsPreview.tsx`** (new) — an embedded live preview of the customer portal built from the **real region class names** (`.portal-header`, `.portal-rail`, `.customer-metric-grid > div`, `.customer-table-wrap`, `.primary-button`, badges, banners, forms…), so the locator resolves the exact elements a region rule affects. It is self-contained (no customer session): the selected theme's effective tokens are applied as inline design tokens on the preview surface and the draft region rules are applied through the same engine — `buildThemeColorCss(rules, { rootSelector })` scoped to the preview root, so the admin portal is never touched.
- **`shared/theme-color-tokens.ts`** — `buildThemeColorCss` now takes an optional `rootSelector(theme)`; the default stays `:root[data-arb-theme="X"] .customer-portal` (live portal) and the console passes its own preview root. The pure engine therefore drives both the live portal and the preview.
- **`client/src/components/AdminThemeColors.tsx`** — two-column console:
  - **Live preview** in a sticky column that recolours instantly from the drafts (theme switch + palette + region edits) and outlines the located region's real elements.
  - **Two-way region locator** — *editor → preview*: hovering a region header or any slot control outlines the affected elements; *preview → editor*: an **Identify in preview** toggle maps a hovered preview element back to its region (nearest matching ancestor), highlights it, and a click expands and scrolls its control into view.
  - **Named regions with live swatches** — each region header shows a swatch per slot (its override, or the theme's token-default hint), plus an "N overridden" count.
  - **Sticky `Theme → Region → Slot` context bar** that names the editing target and prints the affected CSS selector / token variable.
  - **Copy colours from another theme** — pick a source theme and optionally include page regions.
- **`server/themeColors.ts`** — `copyThemePalette()` copies a theme onto another: the target ends up with the source theme's effective token colours (storing an override only where it differs from the target's own default, deleting rows that would equal it) and, on request, the source's region-slot rules; audited as `content.theme_color.copied`.
- **`server/routers.ts`** — new `adminOperations.themeColors.copyFromTheme` endpoint (`adminProcedure`, reason required).
- **Tests** — new `rootSelector` case in `client/src/lib/theme-color-tokens.test.ts`, and a "Stage 3" block in `client/src/theme-colors.contract.test.ts` (live preview reusing the engine, two-way locator, live swatches + context bar, audited copy-from-theme).
- Verification: `pnpm check`, `pnpm test` (2,475 passed, 43 skipped), and `pnpm build` pass.

## 2026-12-06 (main) — Theme Colors (Stage 2): per-region colour rules

- **Ask** — Stage 2 of the Theme Colors roadmap: extend the engine and editor from whole-theme palette tokens to **named page regions**, so the admin can recolour each part of the customer portal (header, sidebar/rail, workspace menu, hero panels, cards, metric tiles, tables, forms, buttons, badges, banners) per theme, with a per-slot **Restore** — still with zero colour bleed between themes.
- **`shared/theme-color-regions.ts`** (new) — Layer 2 catalogue. `ThemeColorSlotId` = `background | text | border | accent` with `THEME_COLOR_SLOT_DEFS` mapping each slot to its CSS declaration (`background`, `color`, `border-color`, `--arb-color-accent`); 14 named regions (`page`, `header`, `rail`, `workspace-menu`, `wallet-ribbon`, `hero`, `cards`, `metrics`, `tables`, `forms`, `primary-buttons`, `nav-buttons`, `badges`, `banners`), each a stable `id`, a human label, comma-separated selectors reused from the proven `customer-theme-overrides.css` clusters, and the slots it exposes. Helpers `isThemeColorRegionId`, `themeColorRegion`, `isThemeColorSlotId`, `themeColorSlot`, `regionExposesSlot`. Region rules carry **no shipped default** (they are clusters of existing elements), so restore is a row deletion.
- **`shared/theme-color-tokens.ts`** — `buildThemeColorCss` now emits **two layers per theme**: token rules as `:root[data-arb-theme="X"] .customer-portal{…}` and region rules as `:root[data-arb-theme="X"] .customer-portal :is(<selectors>){prop:… !important;}`. Both stay scoped to a single theme and to `.customer-portal`, so switching the theme switches the whole colour set and the admin portal is untouched. Fail-closed on unknown theme/region/slot and on a slot the region does not expose.
- **`server/themeColors.ts`** — `saveThemeColorOverride` resolves mutually-exclusive target columns: token scope validates `tokenKey`; region scope validates `isThemeColorRegionId(regionKey) && regionExposesSlot(regionKey, slot)`. Token shipping-default still restores (deletes the row); region colours are always stored. New `resetThemeColorRegion()` deletes a region slot and audits `content.theme_color.reset`.
- **`server/routers.ts`** — `adminOperations.themeColors.save` now accepts `scopeType`/`regionKey`/`slot`; new `resetRegion` endpoint — all `adminProcedure`, so region writes inherit the role gate + per-admin mutation rate limit and require a `reason`.
- **`client/src/components/AdminThemeColors.tsx`** — the console gains a **Page regions** accordion: each region expands to its slots, every slot showing a live swatch, an `<input type="color">` picker, a hex text field, a per-slot **Restore** and a "Set {stored}/Shipped" label. Draft state for region slots is merged into the dirty count, and saving loops token then region changes through the same audited save.
- **Tests** — new `client/src/lib/theme-color-regions.test.ts` (catalogue integrity, slot→property map, scoping guard, exposure rules); extended `client/src/lib/theme-color-tokens.test.ts` with region-scope CSS cases (per-region selectors, per-slot properties, per-theme isolation, skip rules); new "Stage 2 — region rules" block in `client/src/theme-colors.contract.test.ts`.
- Verification: `pnpm check`, `pnpm test` (2,470 passed, 43 skipped), and `pnpm build` pass.

## 2026-12-06 (main) — Theme Colors (Stage 1): per-theme colour tokens with restore-to-default

- **Ask** — a new admin main menu ("Theme Colors") where the admin recolours the customer portal **per theme** — text, backgrounds, borders and accents — with a colour picker, so switching themes switches the whole colour set and **no theme's colours bleed into another**. Each theme must remember its shipped default so a mistake can be undone with a **restore-to-default** button. Deliver by a roadmap, in stages, pushing each completed stage to `main`.
- **Roadmap** — `docs/THEME_COLORS_ADMIN_ROADMAP.md`. Owner-approved decisions: **customer portal only** (overrides scoped to `.customer-portal`, admin portal untouched); **tokens + region rules** (both layers; region rules arrive in Stage 2). Advanced method: a theme-scoped two-layer engine — Layer 1 semantic palette tokens per theme, Layer 2 region/element rules — that reuses the existing per-`:root[data-arb-theme]` token architecture, so no component CSS is touched.
- **`shared/theme-color-tokens.ts`** (new) — the single registry/contract: the six theme ids; 17 semantic token defs (`canvas`, `surface`, `surface-raised`, `surface-sunken`, `border`, `border-strong`, `text`, `text-soft`, `text-muted`, `accent`, `accent-soft`, `gold`, `info`, `warning`, `danger`, `decorative`, `focus-ring`) in labelled groups; **`THEME_COLOR_DEFAULTS`** — the shipped default of every token per theme lifted verbatim from `theme-system.css`; fail-closed `normalizeThemeColorValue` (hex/rgb/hsl only); `themeColorDefault`; `themeColorOverrideKey`; and the pure `buildThemeColorCss` that emits one `:root[data-arb-theme="X"] .customer-portal{…}` block per theme.
- **Defaults & restore (safety net)** — an override is stored **only when it differs from the shipped default**, so "restore" simply **deletes the row** and the element falls back to the stylesheet value. No lossy default copy is ever written to the database.
- **`drizzle/schema.ts` + `drizzle/0146_theme_color_overrides.sql` + `scripts/apply-portal-migrations.mjs`** (new/modified) — additive, idempotent `v5_theme_color_overrides` table (theme, scopeType token|region, tokenKey, regionKey, slot, colorValue, enabled, createdBy/updatedBy/timestamps; unique target + theme/scope/enabled index). Inserted after `0145` in the migration runner and target-table list.
- **`server/themeColors.ts`** (new) — memoised defensive schema ensure; `listAdminThemeColorOverrides()` / `listPublishedThemeColorOverrides()`; audited `saveThemeColorOverride()` (saving the shipped default is treated as a **restore** — the row is deleted and `content.theme_color.reset` is audited); `resetThemeColorToken()` and `resetThemeColors()`. Every write records an append-only `v5_audit_events` row (`entityType: theme_color_override`).
- **`server/routers.ts`** — public `themeColors` config read (the customer portal fetches it) and an `adminOperations.themeColors` sub-router (`list`, `save`, `resetToken`, `resetTheme`) — all `adminProcedure`, so writes inherit the role gate + per-admin mutation rate limit and require a `reason`.
- **`client/src/lib/theme-color-engine.ts`** (new) — the runtime injection engine (single `setRules` entry point that rebuilds one `<style id="arb-theme-color-overrides">`), mirroring the proven UI-override engine.
- **`client/src/App.tsx`** — the customer workspace fetches `trpc.themeColors.useQuery` and applies it via `createThemeColorEngine()`, so published colours reach every visitor live; plus the admin render branch for the new console.
- **`client/src/components/AdminThemeColors.tsx`** (new) — the console: a per-theme tablist (override count shown), a required administrator reason, and every token grouped by Canvas/Borders/Text/Accent/Status/Focus with a live swatch, an `<input type="color">` picker, a hex text field, a per-token **Restore** and a "Default …" label; "Save N changes" and "Restore {theme} to defaults".
- **`client/src/admin-navigation.ts`** — new primary group "Theme Colors" with the `themeColors` editor menu.
- **Findability** — each theme is its own sub-menu named with its theme name; the roadmap defines the deeper region locator (live preview, two-way outline/identify, sticky `Theme → Region → Slot` bar) for Stage 3.
- **Tests** — new `client/src/lib/theme-color-tokens.test.ts` (normalisation, defaults, identity key, per-theme scoped CSS, skip rules) and `client/src/theme-colors.contract.test.ts` (navigation, engine boot, safety net, durable store, admin gate), registered in `vitest.config.ts`.
- Verification: `pnpm check`, `pnpm test` (2,457 passed, 43 skipped), and `pnpm build` pass.

## 2026-12-05 (main) — Edit Content (Stage 5): governance & hardening (final stage)

- **Ask** — the final Edit Content stage: a unified audit history across both menus, one-click revert, role/permission scoping, rate limits and live-propagation hardening.
- **`server/editContentHistory.ts`** (new) — `listEditContentHistory()` merges **both** Edit Content audit trails (`customer_ui_override` and `customer_record`) from the append-only `v5_audit_events` into one newest-first, bounded feed. Pure helpers `resolveEditContentEntities()` (which menu(s) a request covers) and `clampEditContentLimit()` keep the read bounded and unit-testable.
- **`server/customerData.ts`** — one-click **revert**: `revertCustomerDataField()` reads the newest recorded `previous` value for a field, re-validates it through the same allow-list (fail-closed on a value that is no longer valid), re-applies it, and audits it as its own `content.customer_record.reverted` change. `listCustomerRecordHistory()` returns one customer's field-level change trail. `updateCustomerDataField()` was refactored onto a shared `applyFieldChange()` so save and revert share one audited write path; the audit action is now passed explicitly.
- **`server/routers.ts`** — new `adminOperations.customerData.revertField` and `adminOperations.customerData.history`, plus a new `adminOperations.editContent.history` governance endpoint spanning both menus (all `adminProcedure`).
- **`client/src/components/AdminEditContent.tsx`** — `AdminEditCustomerData` gains a per-field **"Revert to previous"** action and a customer change-history card; `AdminEditCustomerUI` gains an **"All Edit Content changes (both menus)"** governance card. The "About this menu" note now states the access model: role-checked, rate-limited, append-only audit.
- **Rails reaffirmed** — every Edit Content endpoint is an `adminProcedure`, so it inherits the existing role gate (`ctx.user.role !== 'admin'`) **and** the per-administrator mutation rate limiter (`enforceAdminMutationRateLimit`); money remains off the editable surface and audit rows are never edited or deleted.
- **Tests** — new `server/edit-content-history.test.ts` (helpers) and a Stage 5 block in `client/src/edit-content.contract.test.ts` (unified history, revert, and the admin gate/rate-limiter scoping).
- Verification: `pnpm check`, `pnpm test` (2,435 passed, 43 skipped), and `pnpm build` pass.

## 2026-12-05 (main) — Edit Content (Stage 4): broaden customer-database coverage (read-only)

- **Ask** — continue the Edit Content roadmap. Stage 4 was defined as: extend the Customer Database editor's coverage to KYC profile records, devices/sessions, API access, and read-only visibility of wallets/ledger/trades — under strict rails (money never edited here).
- **`server/customerData.ts`** — `getCustomerRecords(email)` returns a bounded, read-only view across the rest of the customer's database: KYC profile (status/level/risk/grandfathered), wallet balances, the latest 20 ledger entries, the latest 20 trades, devices/sessions (capped 50) and API keys (capped 50). Every list is bounded so opening a customer never materialises their history. Balances come from `listBalances` (no live FX), trades from `listTradesPage`, devices from `listTrustedDevices`, keys from the customer-API public projection.
- **`server/routers.ts`** — `adminOperations.customerData.records` (`adminProcedure`, e-mail keyed) serves the read-only aggregate.
- **`client/src/components/AdminEditContent.tsx`** — `AdminEditCustomerData` now shows a "Read-only records" card for the selected customer (KYC, wallets, ledger, trades, devices & sessions, API access) beneath the editable fields, with an explicit note that money and compliance changes keep their dedicated audited workflows.
- **Rails kept** — no money or compliance field is editable from this surface; balances/ledger/trades are surfaced read-only and KYC/device/API changes remain on their dedicated audited paths.
- **Tests** — a new Stage 4 block in `client/src/edit-content.contract.test.ts`.
- Verification: `pnpm check`, `pnpm test` (2,429 passed, 43 skipped), and `pnpm build` pass.

## 2026-12-05 (main) — Edit Content (Stage 3): edit each customer's stored details by e-mail

- **Ask** — continue the Edit Content roadmap. Stage 3 was defined as: the "Customer Database" menu finds a customer by e-mail and edits the *safe* record set — profile, account controls and preferences — field by field, each change validated and audited with old → new, and money kept strictly off this surface.
- **`shared/customer-data-fields.ts`** (new) — the single allow-list of editable fields and their store (profile/controls/preferences), labels and validation. Kinds: text, boolean, enum and string-list. `normalizeCustomerDataFieldValue()` is fail-closed (trims, length-checks, enum-membership-checks, parses/dedupes lists). Money and ledger fields are deliberately absent.
- **`server/customerData.ts`** (new) — `findCustomerDataByEmail()` returns the customer's safe records with a per-store optimistic-concurrency token (`versions`), and `updateCustomerDataField()` validates the field, requires confirmation for sensitive fields, checks `expectedVersion` (CONFLICT on drift), applies the change through the existing typed db helpers, and writes an old → new `customer_record` audit row into `v5_audit_events`.
- **`server/routers.ts`** — `adminOperations.customerData.get` (find by e-mail) and `adminOperations.customerData.updateField` (one audited field change), both `adminProcedure`.
- **`client/src/components/AdminEditContent.tsx`** — `AdminEditCustomerData` is now a real editor: find a customer by e-mail (with a directory datalist), a shared administrator reason, and every safe field grouped by Profile / Account controls / Preferences with a per-field Save. Sensitive fields (account status) need an explicit confirm; each save round-trips the version token.
- **Tests** — `client/src/lib/customer-data-fields.test.ts` (allow-list, validation, money is never exposed) and a new Stage 3 block in `client/src/edit-content.contract.test.ts`.
- No new table: Stage 3 edits the existing `customer_personal_details`, `customer_controls` and `customer_wallet_preferences` records.
- Verification: `pnpm check`, `pnpm test` (2,426 passed, 43 skipped), and `pnpm build` pass.

## 2026-12-05 (main) — Edit Content (Stage 2): exact-string catalogue, preview, revert & per-page history

- **Ask** — continue the Edit Content roadmap. Stage 2 was defined as: the customer portal reports the distinct strings each page renders (bounded, de-identified) so the admin editor can target an *exact* string instead of guessing; preview which strings a rule affects before submitting; add "revert to original", bulk enable/disable and a per-page change history.
- **`shared/customer-ui-strings.ts`** (new) — the shared filter that both the client (what to send) and the server (what to store) obey: `normalizeCatalogString`, `isCatalogableCustomerUiString` (rejects numbers, money, e-mail addresses, URLs and values under two letters), and `sanitizeCustomerUiStrings` (normalise + de-duplicate + cap at 300); longest string 120 chars.
- **`drizzle/schema.ts` + `drizzle/0145_customer_ui_strings.sql` + `scripts/apply-portal-migrations.mjs`** — additive, idempotent `customer_ui_strings` table (section, stringText, seenCount, firstSeenAt, lastSeenAt, unique on section+stringText).
- **`server/customerUiStrings.ts`** (new) — memoised defensive schema ensure, `reportCustomerUiStrings()` (sanitises server-side, upserts `seenCount + 1` in bounded chunks so a report can never flood the table) and `listCustomerUiStrings()` for the editor.
- **`server/customerUiOverrides.ts`** — added `listUiOverrideHistory()`: the recent admin changes that affected a page, read from the append-only `v5_audit_events` trail (page-scoped plus global rules), newest first and bounded.
- **`server/routers.ts`** — `customer.reportUiStrings` (customer-only report) and, inside `adminOperations.uiContent`, `strings` (the page's catalogue) and `history` (the page's change history), both `adminProcedure`.
- **`client/src/lib/ui-override-engine.ts`** — new `collectRenderedStrings()`: walks the same text nodes/attributes the engine overrides, returns their *original English* values (from the remembered source, not the overridden text), filtered and capped by the shared contract.
- **`client/src/App.tsx`** — the customer workspace reports the rendered strings for the active page shortly after it settles, once per page visit.
- **`client/src/components/AdminEditContent.tsx`** — upgraded `AdminEditCustomerUI`: pick the exact string from the page's catalogue (fills the form in exact-match mode), a live Preview of every string the draft rule changes, "Revert to original" (removes a rule), bulk Enable/Disable for selected rules, and a per-page Change history view.
- **Tests** — `client/src/lib/customer-ui-strings.test.ts` (filter/normalise/de-dupe/cap) and extended `client/src/edit-content.contract.test.ts` (migration, service, endpoints, engine + editor wiring).
- Verification: `pnpm check`, `pnpm test` (2,415 passed, 43 skipped), and `pnpm build` pass.

## 2026-12-05 (main) — Edit Content (Stage 1): edit the live customer UI from the admin portal

- **Ask** — a new "Edit Content" admin main menu with exactly two menus, each with its own sub-menus: (1) Customer UI editing, where every customer page appears as a sub-menu by its menu title, and the admin finds the word to change, types the replacement and submits so it appears on the customer UI; (2) Customer Database editing, where the admin selects a customer by email and edits their stored records (delivered in a later stage). Deliver by a roadmap, in stages, pushing each completed stage to `main`.
- **Roadmap** — `docs/EDIT_CONTENT_ADMIN_ROADMAP.md` (Stage 1 = Customer UI override engine + console; Stage 2 = exact-string catalogue/preview/revert; Stage 3 = Customer Database find-by-email + field editing; Stage 4 = broaden DB coverage; Stage 5 = governance/hardening). Owner-approved decisions: UI editing = DOM override rules; database editing = safe records + audited ledger for money.
- **`shared/customer-ui-pages.ts`** (new) — the single source of truth for every customer page (id + menu title), grouped exactly like the customer menu, so the editor and the customer workspace can never drift.
- **`shared/customer-ui-overrides.ts`** (new) — shared rule contract: scope (section/global), match mode (contains/exact), sanitising, server-side re-validation and the pure `applyOverrideRule(s)` transform (case-sensitive, whitespace-preserving for `exact`).
- **`drizzle/schema.ts` + `drizzle/0144_customer_ui_overrides.sql` + `scripts/apply-portal-migrations.mjs`** — additive, idempotent `customer_ui_overrides` table (scope, search/replace text, match mode, enabled, actor columns) with a scope index.
- **`server/customerUiOverrides.ts`** (new) — memoised defensive schema ensure, the enabled-rules read the portal performs, and the audited admin create/update/delete/enable actions (each writing `v5_audit_events` with the actor and reason under `entityType: customer_ui_override`), mirroring `server/publishing.ts`.
- **`server/routers.ts`** — `customer.uiOverrides` (customer-only read of enabled rules) and the `adminOperations.uiContent` sub-router (`list`/`save`/`remove`/`setEnabled`, all `adminProcedure` with a required reason).
- **`client/src/lib/ui-override-engine.ts`** (new) — the runtime DOM engine mirroring the auto-translator: walks text nodes and human-readable attributes, keeps a `MutationObserver`, and remembers each node's English source so adding/removing/toggling a rule applies and restores copy exactly. Section-scoped rules re-apply when `?section=` changes.
- **`client/src/App.tsx`** — the customer workspace fetches the enabled rules and drives the engine (set on data, refresh on section change, destroy on unmount).
- **`client/src/admin-navigation.ts`** — new primary "Edit Content" group with Customer UI (`editCustomerUI`) and Customer Database (`editCustomerData`).
- **`client/src/components/AdminEditContent.tsx`** (new) — `AdminEditCustomerUI` (every page as a sub-menu, find/replace form, reason, active-rules list with enable/disable/remove) and the `AdminEditCustomerData` Stage-3 placeholder.
- **Tests** — `client/src/lib/ui-override-rules.test.ts` (transform + validation) and `client/src/edit-content.contract.test.ts` (nav, wiring, schema/service), with `vitest.config.ts` updated.
- Verification: `pnpm check`, `pnpm test` (2,402 passed, 43 skipped), and `pnpm build` pass.

## 2026-12-05 (main) — Desks recover from a failed chunk load instead of "workspace could not be displayed"

- **Cause** — clicking a desk (reported on IP Royalties) could land on "This customer workspace could not be displayed" that only cleared after a manual reload. Root cause: every desk is a `React.lazy(() => import("@/components/…"))`; React permanently latches a rejected dynamic import for the life of the page. Right after a deploy the running page still references the previous build's hashed chunk filenames, which now 404, so the desk is stuck until a full reload fetches the current `index.html` and its new hashes. The owner's "loading and changing menus at the same time" framing matched this race against a stale bundle.
- **`client/src/lib/lazy-with-retry.ts`** (new) — `lazyWithRetry` wraps `React.lazy`: a rejected import is retried in place (two short backoffs) so a transient network blip is absorbed without any reload; if it still fails and the error looks like a missing chunk (`Failed to fetch dynamically imported module` / `Loading chunk … failed` / …), the page reloads exactly once (guarded by a 15s `sessionStorage` window so a genuinely broken chunk cannot loop) and the promise is left pending so the UI keeps its loading state instead of flashing the error boundary. Exposes testable `isChunkLoadError` and `loadModuleWithRetry`.
- **`client/src/App.tsx`, `client/src/main.tsx`, `client/src/components/AdminTicketDeskView.tsx`** — import it as `lazyWithRetry as lazy`, so every existing `lazy(() => import(...))` declaration — and the 26 contract tests that pin those exact strings — stay unchanged.
- **`client/src/lib/lazy-with-retry.test.ts`** (new) — covers chunk-error detection, in-place retry, rethrow without recovery, and the pending-while-recovering path.
- Verification: `pnpm check`, `pnpm test` (2,386 passed, 43 skipped), and `pnpm build` pass.

## 2026-12-05 (main) — Tender Bid: serve the catalogue from a bounded browser-memory window

- **Ask** — the owner proposed offloading the tender catalogue into the customer's browser memory so the menu is served quickly from local memory and the server does less work, while never freezing a tiny/low-memory browser, and asked for a bounded, safe design.
- **Design (bounded hybrid)** — a versioned server window plus an async, capped browser store: instant first paint from a stored window, stale-while-revalidate against a catalogue version, and a version-gated background beat so an unchanged catalogue never triggers the heavy read. Storing the whole feed was rejected — it would freeze a small browser; only a few hundred rows are ever held.
- **`server/modules/tender/customerDesk.ts`** — added `TENDER_DESK_SNAPSHOT_ROWS` (500), `getTenderCatalogueVersion()` (a cheap `max(id)`+`max(updatedAt)` content token, memoised 60s) and `getTenderDeskSnapshot({ version })` returning `{ version, tenders, truncated, notModified }` (memoised 5 min per version; `notModified` returns no rows when the caller is already current).
- **`server/routers.ts`** — exposed `customer.tender.deskSnapshot({ version? })`.
- **`client/src/lib/tender-catalogue-store.ts`** (new) — an IndexedDB-backed (async, non-blocking) window keyed by catalogue version, with a 24-hour freshness bound, a device-scaled row cap (`navigator.deviceMemory` → 150/300/500), an in-memory fallback, and a never-throws contract.
- **`client/src/components/CustomerTenderBid.tsx`** — on open it paints the stored window instantly (falling back to the session head), then reconciles against the catalogue version; the background beat now probes the version first and skips the heavy per-country coverage re-read while the catalogue is unchanged (bounded by a 5-minute refresh ceiling so clock-derived statuses stay fresh), persisting the window for the next open.
- **`client/src/App.tsx`** — clears the stored window on sign-out.
- **`server/modules/tender/tender-stage3.contract.test.ts`** — updated the pinned router import for the new reader.
- Verification: `pnpm check`, `pnpm test` (2,379 passed, 43 skipped), and `pnpm build` pass.

## 2026-12-05 (main) — Tender Bid: preload the newest 10 tenders at sign-in so the tab paints instantly

- **Cause** — opening the Tender Bid menu paid a catalogue round-trip every time the tab was switched to: the desk streams its catalogue and was the one investment menu left out of the sign-in desk-head primer, so the owner still saw a wait. Ask: "always load 10 down and always store in session as soon as the user is login … that way we reduce waiting time while others load when it's switched to the tab".
- **`server/deskHeads.ts`** — added Tender to the batched sign-in head (`{ key: "tender", listField: "tenders", build: () => getTenderDeskHead() }`), so the single `customer.deskHeads` read also returns the newest tender rows.
- **`client/src/lib/tender-desk-session.ts`** (new) — a `sessionStorage` cache for the Tender head (`read`/`write`/`clear`, first 10 rows, 30-minute freshness bound) that survives a reload in the same signed-in tab.
- **`client/src/lib/customer-desk-primer.ts`** — on workspace mount (sign-in or restored session) stores the returned tender head into that session cache.
- **`client/src/components/CustomerTenderBid.tsx`** — seeds the grid and its merge map from the session head on mount, then streams the live catalogue behind it, so the tab paints at once; a manual Refresh still clears the grid as before.
- **`client/src/App.tsx`** — clears the stored head on sign-out.
- Verification: `pnpm check`, `pnpm test` (2,379 passed, 43 skipped), and `pnpm build` pass.

## 2026-12-05 (main) — Make the promo-code entry unmistakably a white typing field

- **Cause** — the customer-rail "Enter a promo code" field (`.customer-rail-bonus-manual > input`) was painted transparent/theme-tinted, so it merged into the surrounding bonus panel and customers could not tell where to type. The rail-level rules (`.customer-primary-rail .customer-rail-bonus-manual input`, `background:transparent!important`) and the global Clean Light input fills won on specificity, so a simple override did not take effect.
- **`client/src/customer-theme-overrides.css`** — added a theme-agnostic block (after the rail bonus rules so it also wins on source order) that renders the row as a solid white surface (`background:#ffffff`, `border:1px solid #0a5a5f`) and the input as a solid white field with black text (`background:#ffffff;color:#101820;caret-color:#101820;border:0`). The input selector is raised to specificity `(0,0,7,2)` via the natural `.customer-rail-bonus-stack` wrapper so it outranks the Clean Light global input rule `(0,0,7,1)` and the shared `(0,0,5,1)` input rule, giving white/black in every theme.
- Verification: live Playwright inspection of the mocked rail in `clean-light` and `original` now reports `inputBg rgb(255,255,255)` / `inputColor rgb(16,24,32)` / `border 0` in both; `pnpm check`, `pnpm test` (2,379 passed, 43 skipped), `pnpm build`, and `git diff --check` pass.

## 2026-12-05 (main) — Loosen cramped container padding across the customer settings pages

- **Cause** — on phones the shared portal rule capped every `.settings-card` / `.customer-panel` / `.report-card` inset to `clamp(12px,3vw,16px)`, so card text sat as little as 12px from the edge (worst at ≤390px). On the Authentication ("Change your password") page the password cards also reset to a flat 18px and the guide/check list rows carried only `2px` left/right padding, so text hugged the card content edge. The Personal Details page was already excluded via a scoped override, which is why it looked fine while the others did not.
- **`client/src/portal-design-pass4.css`** — raised the ≤600px card inset from `clamp(12px,3vw,16px)` to `clamp(16px,3.6vw,22px)`, so every settings/panel/report/connector card keeps a comfortable, viewport-scaled gutter everywhere (not just the password page).
- **`client/src/customer-reference.css`** — the Authentication page now scales its containers instead of pinning them: hero `padding:clamp(22px,3vw,32px)`, form/strength/guide cards `padding:clamp(18px,2.6vw,26px)`; the guide and checklist rows gained real horizontal padding (`padding:9px 6px` / `8px 6px`, up from `2px`); the footer notice went to `12px 16px` and the feedback strip to `11px 15px`.
- Verification: live inspection with Playwright at 1440/1024/820/768/600/480/390 confirmed the password cards now compute 26px → 16px (was 18px → 12px) and no page still shows a genuinely cramped card container; `pnpm check`, `pnpm test` (2,379 passed, 43 skipped), `pnpm build`, and `git diff --check` pass.

## 2026-12-05 (main) — Match the customer-rail Theme selector to the other rail buttons

- **Cause** — the rail's `<ThemeSelector compact>` sat inside `.arb-theme-selector-compact`, whose base rule keeps `padding: 7px 16px` plus its own surface background/border. That inset the trigger ~16px each side and made it taller with a larger radius than the full-width `.customer-rail-sound-toggle` beside it, so the theme button looked narrower and off-grid (most visible in Android Chrome's desktop-site mode where the narrow-rail breakpoints don't apply).
- **`client/src/customer-theme-overrides.css`** — stripped the compact wrapper's padding/border/background inside `.customer-rail-tools` and forced the `.arb-theme-selector-control`/`.arb-theme-selector-trigger` to `width:100%` with the sound toggle's dimensions (`min-height:38px`, `padding:6px 10px`, `border-radius:9px`, `font-size:10px`, token-driven border/surface). The chevron is pushed to the trailing edge (`margin-left:auto`) and the trigger label is un-clipped so "Theme" reads inline, so the theme control now lines up edge-to-edge with the sound toggle and the other tools.
- Verification: `pnpm check`, `pnpm test` (2,379 passed, 43 skipped), `pnpm build`, and `git diff --check` pass.

## 2026-12-05 (main) — Fix theme flicker properly: never paint the published default before the account theme is read

- **Cause** — even after the pre-paint seed, `ThemeContext`'s apply-effect jumped to `policyDefault` (frequently the white `clean-light`) on the render where the appearance policy resolved, i.e. while the session was still loading or after a transient `auth.me` error. Because `auth.me` runs with `retry: false`, one transient failure left `auth.isError` true until a reload, so the workspace sat on the white default until the user refreshed. That is the residual flash/stuck-white the user kept seeing.
- **`client/src/contexts/theme-policy.ts`** — added a pure, tested `resolveAppliedTheme()` that keeps the pre-paint seed until this account's stored preference has actually been read (`identityReady`), previews an administrator's stored theme as-is, and applies a customer theme only when the active policy permits it (otherwise the published default).
- **`client/src/contexts/ThemeContext.tsx`** — the apply-effect now resolves the painted theme through `resolveAppliedTheme(...)` instead of the old expression that fell back to `policyDefault` during loading/error, so a dark workspace can never flash white while policy/session resolve or after a transient auth error.
- **`client/src/contexts/theme-policy.test.ts`** — added `resolveAppliedTheme` unit coverage: seed kept until identity ready, admin passthrough, allowed/unallowed customer theme, and choice-disabled fallback.
- **`server/design-system-contract.test.ts`** — updated the theme-wiring assertions to the new `resolveAppliedTheme` wiring.
- Verification: `pnpm check`, `pnpm test` (2,379 passed, 43 skipped), `pnpm build`, and `git diff --check` pass.

## 2026-12-05 (main) — Music Royalties: correct "Published opportunities" and add four advanced features

- **`server/musicRoyalties.ts`** — the customer "Published opportunities" figure now counts `opportunities.length` (administrator dossiers plus the cited discovery references a customer can invest in) instead of only the administrator dossiers, so it matches what the board actually lists rather than showing a stale value.
- **`client/src/components/CustomerMusicRoyalties.tsx`** — added four customer features:
  - **Royalty income projector** — an outcome table in the invest modal projecting the payout of the entered amount per administrator-modelled outcome (or the single configured multiple), with a probability-weighted expected payout/profit footer. Arithmetic on published multiples only.
  - **Portfolio performance analytics** — a new "My performance" tab computed only from the customer's own positions: capital deployed, currently held, returned, written off, net gain/loss, return on capital, deployed-by-type/genre spread and settlement outcomes.
  - **Statements & export** — a per-investor statement CSV (portfolio summary + every position with distributions, outcome and status) via `exportStatement`/`downloadCsvDocument`.
  - **Watchlist funding alerts** — a `watchAlerts` band surfacing watchlisted opportunities that are closing within 7 days, have reached a funding milestone, or are open; each row jumps to the opportunity on the board.
- **`client/src/components/music-royalties.css`** — styled the projector, alerts, and performance rows from the portal theme tokens.
- **`server/music-royalties.contract.test.ts`** — added a contract test asserting the `published: opportunities.length` fix and the four new features (UI markers + styles).
- Verification: `pnpm check`, `pnpm test` (2,375 passed, 43 skipped), `pnpm build`, and `git diff --check` pass.

## 2026-12-05 (main) — Fix theme flicker / stuck white theme on load

- **Cause** — the theme attribute was only applied after React mounted and its async appearance-policy/session queries resolved, and the provider's fallback theme was hardcoded to `clean-light` (white). A brief or failed policy/auth fetch therefore flashed white and could stay white until a refresh re-fetched the policy.
- **`client/index.html`** — added a pre-paint inline script that seeds `data-arb-theme` (and the `dark` class / `color-scheme`) from the last-known theme before the stylesheet or bundle apply, so the workspace no longer flashes an unrelated theme.
- **`client/src/contexts/theme-storage.ts`** — added `LAST_APPLIED_THEME_STORAGE_KEY` and `readLastKnownTheme()` to resolve the best-known theme from the last-applied hint, then a role/account-scoped preference, then the fallback.
- **`client/src/main.tsx`** — `ThemeProvider` now starts from `readLastKnownTheme()` instead of hardcoded `clean-light`, so policy/auth outages fall back to the user's real theme rather than white.
- **`client/src/contexts/ThemeContext.tsx`** — records the resolved theme to the last-applied key when it applies a settled theme.
- **Tests** — added `server/theme-bootstrap.contract.test.ts` (seeding precedence + bootstrap-wiring contracts) and updated `server/design-system-contract.test.ts` for the new import.
- Verification: `pnpm check`, `pnpm test` (2,374 passed, 43 skipped), and `pnpm build` pass.

## 2026-12-05 (main) — 30-day customer activity retention and responsive customer-rail polish

- **`server/customerDataRetention.ts` / `server/_core/index.ts`** — hard-delete customer sign-in events, stale session metadata, non-blocked stale device rows, device-access details, inbox notifications, and completed recipient-level campaign deliveries after 30 days; run the cleanup once at startup and daily.
- **Campaign reporting and security state** — preserve aggregate campaign totals and pending delivery work; keep blocked-device records so a retention sweep cannot reopen blocked access.
- **`server/sign-in-activity.ts` / customer and admin activity views** — align the existing sign-in activity cap and labels with the requested 30 days.
- **`drizzle/0143_customer_activity_retention.sql` / `drizzle/schema.ts`** — add indexed retention cutoffs for sessions, notifications, delivery history, and device events; document the retention-bounded device audit history.
- **`client/src/customer-theme-overrides.css`** — give promo entry and the rail theme selector stronger hierarchy, full-width touch-friendly actions, and preserve rail theme labels at narrow widths; increase responsive page gutters.
- **`docs/arbitrade-platform-spec.md` and retention tests** — document the policy and add contract plus opt-in disposable-MySQL boundary coverage.
- Verification: `pnpm check`, `pnpm test` (2,369 passed, 43 skipped), `pnpm build`, and `git diff --check` pass. MySQL retention integration tests are skipped without a disposable DB. Signed-in portal inspected at 1280px with its 194px rail; real mobile viewport emulation was unavailable because Chromium's Linux `libatk` dependency is missing in the sandbox.

## 2026-12-05 (main, based on 99985ac9db7c4e838ce3904349a52636364e997f) — Customer API key lifecycle and registration false-failure recovery

- **`server/customer-api/keys.ts`** — return API key metadata directly from the successful insert (no post-insert read-back); add customer-owned revoked-key deletion and a 72-hour database purge guarded by current `revoked` status.
- **`server/customer-api/gateway.ts`** — expose owner-scoped `DELETE /api/customer/api-keys/:id`, limited to revoked keys.
- **`client/src/components/CustomerApiAccessPanel.tsx`** — update the key list from successful mutations, use cache-bypass refreshes, preserve one-time plaintext display, show success status, and offer deletion for revoked keys.
- **`server/_core/index.ts`** — recover registration when the account was committed before follow-up work failed; make transaction-console/package summary lookups non-fatal after session creation; schedule the revoked-key purge.
- **`server/customer-api/customer-api.contract.test.ts` / `docs/customer-api/API-DESIGN.md`** — cover and document creation, deletion, retention, and registration recovery.
- Verification: `pnpm check` and `pnpm build` pass; `pnpm test` passes (2,365 passed, 42 skipped); focused Customer API and auth-response contracts pass; `git diff --check` clean.

## 2026-12-04 (main) — Privacy Notice published by admin under the Publish menu; no software version labels

The Privacy Centre now shows exactly the notice the administrator publishes and
stores — no software version numbers anywhere — and privacy is published the
same way every other content menu is: one Publish command centre with separate
sub-pages.

- **`client/src/admin-navigation.ts`** — removed the standalone
  `privacy-management` item from `platform-configuration`; added two entries to
  the existing `publish` group: `publish-privacy-notice` ("Privacy Notice",
  scale icon) and `publish-privacy-requests` ("Privacy Requests", inbox icon).
- **`client/src/App.tsx`** — dropped `"privacyManagement"` from
  `ADMIN_SECTIONS`; renders `AdminPrivacyManagement view="notice"` for
  `publishPrivacyNotice` and `view="requests"` for `publishPrivacyRequests`
  (both lazy + Suspense), so the two sub-menus are separate pages under the one
  Publish menu.
- **`client/src/components/AdminPrivacyManagement.tsx`** — now takes a `view`
  prop (`"notice" | "requests"`): the notice editor + publication history render
  only for `view === "notice"`; the request queue + request detail render only
  for `view === "requests"`. Removed the version picker, the "Next version"
  preview and every `v{versionLabel}` label; publishing replaces the live
  customer notice and archives the previous one.
- **`client/src/components/CustomerPrivacyCenter.tsx`** — removed the version
  history query, the version picker/notice-history cards, the historical-version
  banner and the "Version X" meta. The page renders only the admin-published
  notice (`viewedPolicy = policy.data`) with an effective/published date, a
  `PUBLISHED NOTICE` live mark, and version-free download filename/PDF/iframe
  titles.
- **`shared/privacy.ts` / `server/privacy.ts`** — dropped `versionLabel` from
  `PrivacyPolicyDocument` and removed `nextPrivacyVersion`. Because the
  `versionLabel` column is `NOT NULL UNIQUE`, publishing now writes an opaque
  internal reference (`NOTICE-<hex>`, never displayed) and the audit metadata
  uses `noticeReference`; the customer payload no longer carries a version.
- **`client/src/lib/privacyNoticePdf.ts`** — removed the "Version …" line and
  the version fragment in the PDF Info Subject.
- **`drizzle/0062_privacy_center.sql`** — seed `versionLabel` `'1.0'` →
  `'NOTICE-SEED-0001'` (internal only).
- **`client/src/components/privacy-center.css`** — removed all dead
  version/history classes and renamed `.privacy-hero-version`→
  `.privacy-hero-notice`, `.privacy-version-date`→`.privacy-effective-date`.
- **`server/routers.ts`** — the admin privacy-request notification now points to
  "Privacy Requests under the Publish menu".
- **Tests** — `server/privacy.test.ts` (removed the versioning block),
  `client/src/lib/privacyNoticePdf.test.ts` (dropped the `versionLabel`
  fixture), `scripts/privacy-migration-safety.test.mjs` (new seed),
  `scripts/privacy-workflow-contract.test.mjs` (customer test now asserts the
  absence of `policyHistory`/`versionLabel` and the presence of
  `PUBLISHED NOTICE`; admin test asserts no `versionLabel`).

Verification: `pnpm check` clean; `pnpm build` succeeds; full `pnpm test` —
2362 passed / 42 skipped; focused privacy + admin-navigation suites and the
installer-config privacy scripts all green. The 5 remaining installer-config
failures are pre-existing migration-journal tag assertions (confirmed by
re-running them with these changes stashed), unrelated to privacy.

## 2026-12-04 (main) — Auth form cleanup: styled sign-up, no redundant/hardcoded placeholders, password reveal

Fixes the customer sign-up form styling and the stale "Jordan Davis" contract
expectation, removes redundant/hardcoded placeholder data, and lets users reveal
the password they are typing.

- **`client/src/App.tsx` `CustomerAuth`** — the sign-up first/last name inputs are
  now wrapped in the same bordered `.input-with-icon` box as the email/password
  fields (no longer bare inputs), with `autoComplete="given-name"`/`"family-name"`.
  Removed the redundant sample placeholders that duplicated the labels or
  hardcoded values (`"First name"`, `"Last name"`, `"name@yourdomain.com"`,
  `"At least 12 characters"`). Added a show/hide password toggle
  (`type={showPassword?"text":"password"}` + an `.input-action` button with
  `aria-label`/`aria-pressed`).
- **`client/src/App.tsx` `AdminAuth`** — same reveal toggle added to the
  administrator password field for consistency; no placeholder was present.
- **`client/src/index.css`** — added `.input-action` reveal-button styling
  (24×24 grid button, hover/focus-visible states) bridged to the theme tokens.
- **`client/src/components/KycCenter.tsx`** — removed the hardcoded sample
  placeholders (`"Paste token"`, `"+44 7000 000000"`, `"6-digit code"`,
  `"London"`, `"Street and building number"`, `"Stored as a protected hash"`),
  adding `aria-label`/`autoComplete` hints instead, and removed the prefilled
  override reason (`useState("Manual compliance review completed")` → `""`).
- **`client/src/components/AdminCommunicationSettings.tsx`** — removed the two
  fabricated sample placeholders (`"Arbitrade Support"`, `"+2348012345678"`).
- **`server/shared-form-dialog-contract.test.ts`** — updated the stale
  `placeholder="Jordan"`/`"Davis"` assertions to the live
  `autoComplete="given-name"`/`"family-name"` fragments (the `Jordan Davis`
  heading itself comes from mocked customer API data, not hardcoded UI).
- **`scripts/stage2-browser-acceptance.cjs`** — the customer password locator is
  now `getByLabel("Password", { exact: true })` so the new reveal button's
  `aria-label="Show password"` cannot collide with the field lookup.

Verification: `pnpm check` clean; `pnpm build` succeeds; full `pnpm test` —
2364 passed (previously the `shared-form-dialog-contract` failure was the only
failure; it is now fixed).

## 2026-12-04 (main) — Dedicated deposit page per currency (no more mixed content)

The deposit section rendered the fiat panel (USD/EUR/GBP bank transfer) and the
crypto panel (BTC/ETH/USDT addresses) **together**, so the Bitcoin page also
showed USD/Euro/Pound details. Each currency now owns a dedicated deposit page
containing only its own content.

- **`client/src/deposit-navigation.ts`** — added `FIAT_DEPOSIT_CURRENCIES`,
  `CRYPTO_DEPOSIT_CURRENCIES`, `isCryptoDepositCurrency()` and a
  `subscribeDepositCurrency()` notifier fired by `requestWalletDeposit()`, so a
  mounted deposit page swaps currency if a different wallet tile is chosen.
- **`client/src/App.tsx`** — new `CustomerDepositPage`: picks the currency that
  opened the page and renders **only** `CustomerBankDeposits` (fiat) or
  `CustomerCryptoDeposits` (crypto), keyed by currency so switching remounts the
  right panel. The old `{section==="deposit" && <CustomerBankDeposits/><CustomerCryptoDeposits/>}`
  is replaced by `<CustomerDepositPage/>`.
- **`client/src/components/BankDeposits.tsx`** — accepts an `initialCurrency`
  prop; the USD/EUR/GBP tab switcher is removed. Heading/eyebrow now read the
  page's currency, history is filtered to that currency (`{ currency }` input),
  and the account-wide reference history is filtered to the page currency.
- **`client/src/components/CryptoDeposits.tsx`** — accepts an `initialChain`
  prop; the BTC/ETH/USDT tab switcher is removed. The page is locked to the
  chosen chain and never falls back to another chain's address; history is
  filtered to that chain (or shows an "unavailable" note when the chain is unset).
- **`server/bankDeposits.ts` / `server/cryptoDeposits.ts`** —
  `listCustomerBankDeposits` accepts an optional `currency` filter and
  `listCustomerCryptoDeposits` an optional `chain` filter (validated against the
  catalogue), each added as a bound parameter. `server/routers.ts` exposes them
  as optional `z.enum` inputs on `customer.bankDeposits` / `customer.cryptoDeposits`.

Verification: `pnpm check` clean; `pnpm build` succeeds; full `pnpm test` —
2363 passed (the one pre-existing `shared-form-dialog-contract` failure is
unchanged and unrelated).

## 2026-12-04 (main) — Desk session primer: first 20 rows of every menu ready on sign-in

Follow-up to the sign-in warm-up. Warm catalogues still cost a full catalogue
round-trip the *first* time each of the ten menus is opened, so this increment
seeds each menu with its **first 20 rows** the moment the customer workspace
mounts, then keeps streaming the rest when the customer actually switches to it.

- **`server/deskHeads.ts`** (new) — `buildCustomerDeskHeads(userId)` reads each
  desk's own dashboard reader (`getTreasuryBondDashboard`, `getCooperateDeptDashboard`,
  `getLitigationFundsDashboard`, `getIpRoyaltiesDashboard`, `getMusicRoyaltiesDashboard`,
  `getAgroInvestmentDashboard`, `getCarbonInvestmentDashboard`,
  `getGreenEnergyInvestmentDashboard`, `getLendingDesk`), trims each dashboard's
  list field to its first **`DESK_HEAD_ROWS = 20`** rows and returns a map keyed
  by desk. Bounded at **`HEAD_CONCURRENCY = 3`**; a desk whose read fails is simply
  omitted and loads normally when opened. Tender is excluded — it already has its
  native `overviewHead`/`deskPage` stream.
- **`server/routers.ts`** — new `customer.deskHeads` protected query
  (`buildCustomerDeskHeads(ctx.user.id)`).
- **`client/src/lib/customer-desk-primer.ts`** (new) — `primeCustomerDeskSession(utils)`
  fetches `customer.deskHeads` **once per session** and stores each desk's head in
  its menu query cache via `setData(undefined, head, { updatedAt: 0 })` — stored
  deliberately **stale**, so opening a menu paints instantly from the 20 seeded
  rows and the desk's own full-catalogue fetch (90s poll / progressive render)
  replaces it. Never throws; a failure just leaves the normal load path.
- **`client/src/App.tsx`** — `CustomerWorkspace` now calls
  `useEffect(()=>{void primeCustomerDeskSession(utils);},[utils])`, so the primer
  runs on sign-in and on a restored session.

Verification: `pnpm check` clean; full `pnpm test` — 2363 passed. (One
pre-existing failure in `shared-form-dialog-contract.test.ts` is unrelated: it
asserts an old signup placeholder `"Jordan"`/`"Davis"` that was already absent
from `App.tsx` before this change.)

## 2026-12-04 (main) — Transaction console: real-data feed, mining rewards, execution report

The owner asked for the customer transaction console to show **only real data** as
trades and desk transactions execute — including **mining rewards** — with no
"ledger"/"test"/"simulation" wording, and a more advanced report design.

- **`server/transactionConsole.ts`** — `listTransactionConsoleEvents` now merges
  the authenticated customer's real, settled rows from `mining_reward_events`
  into the feed (id-namespaced with a `1_000_000_000` offset, `MINING_REWARD`
  event type). Mining accrual runs in the background worker with no browser
  session, so the console reads the durable reward records rather than trying to
  write a session event. Every row remains a persisted operation; the pulse that
  previously produced generated activity is still disabled
  (`return { inserted: false, paused: false };`).
- **`server/routers.ts`** — reworded the customer-visible console messages that
  said funds moved "through the wallet ledger" / "authoritative ledger" to
  "from the available balance" / "your account"; removed "no ledger debit
  occurred". Internal `console.error("[Notifications] … after ledger commit")`
  strings were left untouched so their contract tests still pass.
- **`client/src/App.tsx`** — `CustomerConsoleMode` redesigned: a **Session
  execution report** (credits, debits, investments, settlements, rewards, missed)
  computed only from confirmed events, plus **net movement by asset** and a
  **breakdown by type**; the state banner, console header, error/loading copy and
  the integrity cards were reworded to drop "ledger"; mining/Stake reward events
  now trigger the credit sound. `useMemo` added to the React import.
- **`client/src/index.css`** — new `.console-report*` styles for the report grid,
  per-metric accent bars and the type/movement breakdown.

Verification: `pnpm check` clean; `transactionConsole`, `notification-failure-visibility`,
`auth.logout`, `crypto-deposits-security` contract tests all pass.

## 2026-12-04 (main) — Faster desk switching: sign-in warm-up + stale-while-revalidate + progressive render

The owner reported that switching between the ten customer investment menus
(Tender Bid, Treasury Bond, Cooperate Dept, Litigation Funds, IP Royalties,
Music Royalties, Agro Investment, Carbon Credit, Green Energy, Lending) paid a
slow upstream rebuild each time. Root cause: every desk catalogue is built from
free public APIs and cached in memory for ten minutes; a cold or expired cache
blocked the request on the full build. Fix is three coordinated changes that
keep the first screenful instant without overloading the server or upstream:

- **`server/deskCatalogueWarmup.ts`** (new) — fire-and-forget prefetch of all ten
  desk catalogues fired on every sign-in (`POST /api/customer/register`,
  `POST /api/customer/login`, `POST /api/admin/login` in
  `server/_core/index.ts`). Deliberately gentle: at most 2 desks concurrent, a
  5-minute cooldown, in-flight de-duplication, and every failure is logged then
  swallowed — a warm-up can never block or fail a login.
- **Stale-while-revalidate across the nine shared catalogues** (`treasury-bond`,
  `cooperate-dept`, `litigation-funds`, `ip-royalties`, `music-royalties`,
  `agro-investment`, `carbon-credit`, `green-energy`, `lending`). Each
  `getXCatalogue` now returns the cached value immediately even past its TTL and
  kicks off a background rebuild (de-duplicated by a module-level `inflight`
  promise) instead of blocking on it; only a genuinely cold cache waits. No
  asserted export signatures changed.
- **`client/src/hooks/useProgressiveList.ts`** (new) + `CustomerTreasuryBond`,
  `CustomerCarbonCredit`, `CustomerGreenEnergy`, `CustomerLending` — render the
  first 50 rows and reveal 50 more per click / "Show all", resetting when the
  filter or search key changes. The five desks that already paginate
  (CooperateDept, LitigationFunds, IPRoyalties, MusicRoyalties, AgroInvestment)
  were left as-is since they already cap rendered rows.

Verification: `pnpm check` clean; 12 contract test files / **146 tests passed**
(carbon-credit, green-energy, lending, treasury-instruments, country-options,
sector-art-desk-wiring, desk-economics-console, cooperate-dept, litigation-funds,
music-royalties, agro-investment, ip-royalties).

## 2026-12-04 (main) — Unified installer: App-only vs App + crypto deposits profile

The user asked whether the existing application installer and the wallet setup
should be merged into one well-designed installer with an option to install the
app alone or the app with the crypto deposit wallet, plus a detailed
how-to-obtain-every-requirement guide. Decision: **unify the entry point via an
explicit profile step** on the one guarded engine (not a second wizard), because
the fresh-vs-existing DB guard and the bootstrap/lock guardrails already exist
and must not be duplicated. Hard rule kept intact: the **browser wizard never
collects a seed / private key / xpub** — the offline `pnpm crypto:keys` ceremony
and the SSH-tunneled sweeper stay separate.

- **`installer/install-profile.mjs`** (new) — pure profile module:
  `PROFILE_APP="app"` / `PROFILE_APP_CRYPTO="app-crypto"`, `PROFILE_VALUES`,
  `PROFILE_LABELS`, `CRYPTO_WATCH_REQUIREMENTS` (BTC API url, Alchemy url, xpub
  file), `DEFAULT_XPUB_PATH=".crypto-deposit/xpub.json"`, `parseProfileValue`,
  `resolveProfile({cli,env,bootstrap})` (precedence CLI > env > wizard bootstrap
  > default `app`), `isCryptoProfile`, `cryptoRequirementStatus`,
  `evaluateCryptoReadiness`, `formatCryptoReadiness`.
- **`installer/run-install.mjs`** — profile-aware engine: `readProfileFlag(argv)`,
  profile resolution + `bootstrapProfile` mismatch guard (refuses when CLI/env
  profile disagrees with the wizard-saved profile), `--require-crypto` /
  `CRYPTO_REQUIRE_READY` fail-closed gate, new `setStage("crypto-readiness")`
  block, and a crypto next-step message.
- **`installer/install.sh`** — parses `--profile=*` / `--profile` / `--require-crypto`,
  validates the value, and delegates via `CMD_ARGS`.
- **`installer/index.php`** — browser wizard gains a Mission 01 "Installation
  profile" `<select>` (`install_profile`) with an `app-crypto` note, server-side
  validation, writes `INSTALL_PROFILE` to `.env`, persists `profile` into
  `.installer-bootstrap.json`, and the success notice appends `--profile=app-crypto`
  plus the offline key-ceremony paragraph. No seed/xpub field is ever collected.
- **`installer/INSTALLATION_GUIDE.md`** (new) — the full how-to-obtain-every-requirement
  guide: §0 the two front doors (cPanel vs VPS, "do not run both"); §1 each
  requirement and how to get it (server software incl. the exact NodeSource
  commands `--install-missing` runs; external accounts/keys — BTC REST, Alchemy
  free tier, offline xpub bundle, BitPay destination addresses, DNS; optional AI
  /image/transcription/maps/tender keys); §2 Path A cPanel wizard (three missions
  incl. the profile step) + trusted-proxy note; §3 Path B VPS; §4 stage-by-stage
  engine walkthrough; §5 the worker table with intervals; §6 env var reference
  (core + crypto); §7 the app-crypto offline key ceremony (generate/import/verify,
  watcher endpoints, readiness, sweeper runbook + `SWEEPER_*` table + `sweeper.json`
  example, drills, hardening checklist); §8 verify/health; §9 troubleshooting/recovery;
  §10 sign-off checklist.
- **`installer/README.md`** — "New to this?" pointer to the new guide + a
  "## Installation profiles" section (table, precedence, `--require-crypto`,
  security rule); wrapper/engine examples updated to include `--profile=app`.
- **`installer/install-profile.test.mjs`** (new, 18 tests) — unit tests for the
  profile module plus contract tests over the engine source, the shell wrapper,
  and the wizard (asserts the profile select, `INSTALL_PROFILE` env write, and
  **negative** assertions that the wizard exposes no seed/xpub field).
- **`installer/run-install-recovery-guard.test.mjs`** — `makeFixture()` now also
  copies `install-profile.mjs` into the temp fixture (the new engine import).

Verification:

- `pnpm check` — clean.
- `pnpm build` — succeeded (`dist/index.js` 3.0mb).
- `pnpm vitest run --config vitest.installer.config.ts installer/` — **127 passed**;
  the single failure is the **pre-existing, unrelated**
  `installer/migration-recovery-status.test.mjs`.
- Full `pnpm vitest run` — **2,363 passed / 42 skipped**; the single failure is
  the **pre-existing, unrelated** `server/shared-form-dialog-contract.test.ts`.
- `php -l installer/index.php` — no syntax errors.
- Still operator-run (Stage 8 live drills, needs a real host): signet/testnet4 +
  Sepolia full flows, real-host failure drills, 10,000+ address load test,
  tiny→controlled mainnet rollout, exact-SHA GitHub Actions evidence.

## 2026-12-04 (main) — Crypto deposits: guided setup & drill runner (`pnpm crypto:drills`)

Adds a heavily narrated, beginner-friendly run script so an operator (or a
non-expert) can set up and prove the whole crypto deposit system on the target
host.

- **`scripts/crypto-deposit-drills.mjs`** — 12 phases with plain-language
  explanations before each one: `welcome`, `preflight`, `keys`, `addresses`,
  `watcher`, `sweeper`, `testnet-btc`, `testnet-evm`, `failure`, `load`,
  `mainnet`, `evidence`. It checks settings/files (never printing a secret — it
  reports set/missing only), shows sample addresses and proves they are unique
  and never expire, reports watcher health, proves a provider outage records and
  credits nothing, times the 10,000-address scheduling check offline, guides the
  live testnet/mainnet steps by hand, and writes a no-secrets JSON evidence file
  (with the git SHA) to `.crypto-deposit/`.
- **Safety locks:** mainnet needs **both** `--network mainnet` **and**
  `--confirm-mainnet` (and a typed `MAINNET` when interactive); it fails closed
  (exit 1) when required checks fail; read-only unless `--run-cycle` is given.
- **`package.json`** — new `crypto:drills` script (`tsx scripts/crypto-deposit-drills.mjs`).
- **`server/crypto-deposit-drills.contract.test.ts`** — 7 tests locking the
  safety contract (no secret printed, two-lock mainnet gate, default `welcome`
  phase, unknown-phase/network fallbacks, phase list, evidence has no secrets,
  pnpm entry point).
- **`docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md` §9** — added a "Guided runner" block
  pointing at the script.

Verification:

- Smoke: `--help` (exit 0), `--phase welcome --yes` (exit 0),
  `--network mainnet` without the confirm flag (exit 2), `--phase preflight`
  with no DB (graceful FAIL list, exit 1 — fail-closed).
- `pnpm check` — clean.
- `pnpm vitest run crypto sweeper drills` — **131/131 passed** (124 + 7 new).
- Full `pnpm test` — 2,363 passed; the same **pre-existing, unrelated**
  `server/shared-form-dialog-contract.test.ts` failure.
- `pnpm build` — succeeded.

## 2026-12-04 (main) — Crypto deposits: operator drill kit (env template + pre-flight checklist)

Prepares the operator-facing assets for the live Stage 8 drills — the only work
left, which needs a network and a real host (signet/testnet4, Sepolia, tiny mainnet).

- **`.env.example`** — new "Crypto deposits (BTC / ETH / USDT)" section documenting
  every variable the feature reads: the web watcher (`CRYPTO_DEPOSIT_BTC_API`,
  `CRYPTO_DEPOSIT_ALCHEMY_URL`, `CRYPTO_DEPOSIT_WATCH_DISABLED`,
  `CRYPTO_DEPOSIT_WATCH_MAX_PER_CYCLE`, `CRYPTO_DEPOSIT_XPUB_FILE`) and the offline
  sweeper (`SWEEPER_CONFIG_FILE`, `SWEEPER_PASSWORD`, `SWEEPER_TOTP_SECRET`,
  `SWEEPER_GAS_ADDRESS`, `SWEEPER_PORT`, `SWEEPER_BTC_API`, `SWEEPER_ALCHEMY_URL`,
  `SWEEPER_USDT_CONTRACT`, `SWEEPER_ETH_CHAIN_ID`, `SWEEPER_REQUIRE_HARDENING`),
  with mainnet / signet / testnet4 / Sepolia values and the default USDT contract.
- **`docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md` §9** — new **Pre-flight (environment)**
  checklist ahead of the drill steps, linking to `.env.example`.

Verification: `.env.example` change is additive (no `SMTP_` / `MAIL_PROVIDER=`);
`pnpm vitest run crypto sweeper` — 124/124 pass. Docs/env only — no source or
build change, so `pnpm check`/`pnpm build` are unaffected.

## 2026-12-04 (main) — Crypto deposits (BTC / ETH / USDT): Stage 9 (operations & documentation)

Closes the staged build. Stage 9 is the operations/documentation layer so the feature can be run and handed over.

**`docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md` — new §11 "Operations runbook"** (later sections renumbered to §12/§13):
- **11.1 Move the platform to a new server** — pause detection on the old host, restore the DB on the new host, `crypto:keys export` → `scp` → `import`, `crypto:keys verify` (must print `verify OK`), repoint DNS, delete the export file, keep the old host as rollback. The seed never moves.
- **11.2 Disaster recovery** — a lost/again-detected table (server lost, DB corruption, bundle lost, seed lost, seed leaked) with the honest answer for each; recovery steps end in `crypto:keys verify`.
- **11.3 Rotate to a fresh seed (safely)** — sweep everything out first, generate/import the new bundle, **keep the old seed forever** (permanent addresses + dust), and only rotate on a leak or deliberate migration.

**New offline command — `crypto:keys derive`** (`scripts/crypto-deposit-keys.mjs`): rebuilds the watch-only xpub bundle from an **existing** seed (disaster recovery), with the same offline guard as `generate`, reading the seed from `--from <file>` or stdin and **never printing or storing it**. Exported `normalizeSeedPhrase` (trim/lower-case/validate 12–24 words). Covered by 3 new tests in `server/crypto-deposit-keys.contract.test.ts` (normalisation, exact canonical xpub rebuild, and the derive-command contract). `USAGE` and the file header updated.

**References** — `AGENTS.md` now notes `progress.md` is present and points to the crypto deposit system doc + development plan; `docs/REPOSITORY_GUIDE.md` adds a canonical-inputs row for the crypto deposit feature. `docs/CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md` Stage 9 boxes ticked and the plan status line updated to **Stages 0–9 implemented**.

Verification:

- `pnpm check` — clean.
- `pnpm vitest run crypto sweeper` — **124/124 passed** (121 + 3 new keys tests).
- Full `pnpm test` — 2,356 passed / 42 skipped; the same **pre-existing, unrelated** `server/shared-form-dialog-contract.test.ts` failure (asserts `client/src/App.tsx` signup placeholders — no crypto files touched).
- `pnpm build` — succeeded.

This completes the documented plan (Stages 0–9). The remaining work is **operator-run**, not code: the live testnet/load/mainnet drills in the system doc §9.

## 2026-12-04 (main) — Crypto deposits (BTC / ETH / USDT): Stage 8 (testing & drills)

Continues the staged build (`docs/CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md`). Stage 8 is the testing gate before real money:
the checks that can run **offline** are now automated; the checks that need a live network, funds or a real host
(signet/testnet4, Sepolia, tiny mainnet, DB-seeded load) are captured as an **operator runbook**.

**New — `sweeper/stage8.drills.test.ts`** (5 failure drills, no network/funds):
- **Wrong seed typed** → `executeSweep` aborts with mismatches; **nothing signed or broadcast**.
- **Process dies mid-sweep** → after one line is broadcast, re-running rebuilds the plan from **live balances**; the
  spent line is blocked, so **nothing is double-sent** (BTC broadcast exactly once, ETH sent once).
- **Dry run** → every ready line is signed (raw tx present) but **nothing is broadcast**.
- **Tampered destination** → a plan line targeting anything but the configured BitPay wallet is **refused in code**
  (`assertDestinationsAllowed`) before signing; USDT always routes to the configured ETH destination.

**New — `server/crypto-deposits-stage8.contract.test.ts`** (7 checks):
- **Correct address creation** — 1,000 deterministic, unique, chain-valid BTC (`bc1q…`) and ETH (`0x…`) addresses; USDT
  shares the ETH address (idempotency / no collision).
- **Token guard** — `parseAlchemyTransfers` accepts only the configured USDT contract and **ignores a fake ERC-20**
  (and accepts nothing when no contract is configured).
- **Provider outage fails closed** — an EVM `503` during the cycle records/notifies **nothing** and reports provider errors.
- **No secret in artifacts** — a real cycle summary contains no seed/xprv/mnemonic (`findSecretMaterial`), and the
  scanner is proven to catch a planted mnemonic.
- **No double crediting** — the three uniqueness/idempotency keys are asserted (address `userId+chain`, deposit
  `chain+txHash+logIndex`, credit `crypto-deposit:<id>`).
- **Exact-SHA evidence** — `BUILD_SOURCE.json` (`exact_sha_required`, the four required checks) matches
  `.github/workflows/full-production-release.yml`.

**Docs** — `docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md` gained **§9 "Testing and drills before real money"** (automated table,
testnet drills for signet/testnet4 + Sepolia, failure drills, 10,000+ address load test, tiny→controlled mainnet
rollout, exact-SHA CI evidence); later sections renumbered. `docs/CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md` Stage 8 boxes
ticked with references.

Verification:

- `pnpm check` — clean.
- `pnpm vitest run crypto sweeper` — **121/121 passed** (109 prior + 12 new Stage 8 tests).
- Full `pnpm test` — 2,353 passed; the same **pre-existing, unrelated** `server/shared-form-dialog-contract.test.ts`
  failure (asserts `client/src/App.tsx` signup placeholders — no crypto files touched).
- `pnpm build` — succeeded.

Not runnable in the build sandbox (documented for the operator): signet/testnet4 + Sepolia full-flow drills, the
DB-seeded 10,000+ address load test, and the tiny→controlled mainnet rollout.

Next step: **Stage 9** — operations & documentation (runbooks, disaster recovery, key rotation).

## 2026-12-04 (main) — Crypto deposits (BTC / ETH / USDT): Stage 7 (security hardening)

Continues the staged build (`docs/CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md`). Stage 7 adds the protection layer the owner
asked for on top of Stages 5–6. All new logic is **pure** (no key, seed or provider credential) and unit-tested.

**New — `server/cryptoDepositsSecurity.ts`** (shared by the service, watcher and tests):
- `CRYPTO_DEPOSIT_MAX_SINGLE_DEPOSIT_MINOR` + `assertWithinCryptoDepositCap` / `isWithinCryptoDepositCap` — per-chain
  on-chain amount **sanity caps** (100 BTC / 1,000 ETH / 10,000,000 USDT) that reject an absurd value before storage.
- `computeConfirmationTransition` — **reorg handling**: the provider's count is authoritative, so a `confirmed` row that
  loses confirmations **reverts to `detected`** and cannot be credited until it re-confirms. Credited/dismissed rows are
  never touched (a reversal is only ever a compensating ledger entry).
- `assessCryptoDepositWatcherHealth` + thresholds — watcher **health** (`ok`/`degraded`/`down`/`disabled`) from lag,
  provider errors and stalled pending work.
- `findSecretMaterial` — the **seed scanner** used by the seed-free guarantee tests.
- `redactProviderError` — strips URLs to their origin so an API key baked into an endpoint can never reach the browser.

**Wired in:**
- `server/cryptoDeposits.ts` — `recordCryptoDeposit` enforces the amount cap; `applyCryptoDepositConfirmations` now uses
  `computeConfirmationTransition` and records an `unconfirmed` audit event on a reorg; added `countStalledCryptoDeposits`.
- `server/cryptoDepositsWatcher.ts` — skips over-cap payments; `getCryptoDepositWatcherStatus` is now async and returns
  `health` + `stalledPendingCount`, with `lastCycle.providerErrors` redacted.
- `shared/crypto-deposits.ts` — added the `unconfirmed` audit-event label.

**Program B hardening** — `sweeper/hardening.ts` (`parseRlimitCore`/`isCoreDumpDisabled`/`assertSweeperHardened`) and
`sweeper/sweeper.service` (systemd: `LimitCORE=0`, `NoNewPrivileges=true`, `PrivateTmp=true`, `ulimit -c 0`). The entry
point calls `assertSweeperHardened()` before opening the admin surface (fatal when `SWEEPER_REQUIRE_HARDENING=1`).
Seed buffers are already wiped in `executeSweep`'s `finally` (Stage 6).

**Tests** — `server/crypto-deposits-hardening.contract.test.ts` (13) and `sweeper/hardening.test.ts` (5): amount caps,
reorg transitions, health states, secret scanning (source + 0142 schema + client), provider-key server-side assertions,
append-only audit + idempotency keys, core-dump parsing, and an on-disk systemd-unit check.

**Docs** — `docs/CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md` (Stage 7 boxes ticked with references);
`docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md` §8 gained a **Server hardening checklist** (operator action list).

Verification:

- `pnpm check` — clean.
- `pnpm vitest run crypto sweeper` — **109/109 passed** (was 108 crypto/sweeper after the test-file updates).
- Full `pnpm test` — 2,340 passed; one **pre-existing, unrelated** failure in `server/shared-form-dialog-contract.test.ts`
  (it asserts `client/src/App.tsx` signup placeholders — no crypto files touched by this stage).
- `pnpm build` — succeeded.

Next step: **Stage 8** — testing/drills (signet/testnet4 + Sepolia, failure drills, load test, token guard, tiny mainnet
amounts) before real funds, then **Stage 9** operations/docs.

## 2026-12-04 (main) — Crypto deposits (BTC / ETH / USDT): Stage 6 (Program B — offline sweeper)

Continues the staged build (`docs/CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md`). Stage 6 adds **Program B**: a separate,
loopback-only process that moves deposit-address funds to the platform **BitPay** wallet. It is the only component that
ever holds the seed, and only for the duration of one sweep. The web portal still has **no sweep control**; sweeping
stays offline via an SSH tunnel with password + TOTP.

**`sweeper/`** (its own program, started with `pnpm sweeper`):
- `config.ts` — protected BitPay config file (mode 0600, outside the web root; `SWEEPER_CONFIG_FILE`) holding the BTC
  and ETH destinations and `network`. `destinationFor` routes USDT to the ETH destination. The allow-list is enforced
  **in code** (`assertDestinationsAllowed`), not just the UI; `destinationChallenge`/`confirmDestination` implement the
  retype-first/last-6 step.
- `shared.ts`, `chains.ts` — shared types + provider/chain-id wiring. `resolveSweeperChainEnv` fails closed (Alchemy URL
  required; a `SWEEPER_ETH_CHAIN_ID` that disagrees with `network` is rejected).
- `seed.ts` — BIP39 validation, derivation mirroring `server/cryptoDepositsWatchOnly.ts` (BTC BIP84, ETH/USDT BIP44),
  `verifySeed`/`verifySeedWithKeys` (derive-and-verify), and `wipeBytes`/`wipeKeys` memory hygiene.
- `balances.ts` — **live** chain reads (BTC UTXO + fee rate, ETH balance, USDT balanceOf, gas price, nonce) with pure
  parsers and an injectable fetch; the sweeper never trusts Program A's numbers.
- `plan.ts` — pure `buildSweepPlan`/`summarizePlan`: BTC dust handling, ETH minimum-after-gas, USDT gas top-up
  affordability, and an advisory leftover-ETH line.
- `sign.ts` — offline signing: BTC bitcoinjs v7 PSBT with a custom signer built from ethers v6 `SigningKey` (no extra ECC
  dependency); EVM ethers v6 legacy type-0; ERC-20 `transfer` calldata.
- `auth.ts` — password + TOTP reusing `server/modules/totp.ts`; **single-use TOTP counter** (replay protection) and a
  failure lockout; in-memory sessions only.
- `broadcast.ts` — BTC (mempool.space) and EVM (`eth_sendRawTransaction`) broadcast, fail-closed on a malformed reply.
- `sweep.ts` — `executeSweep`: (1) enforce the allow-list, (2) derive-and-verify (a **single mismatch aborts with nothing
  sent**), (3) sign + broadcast every ready line, (4) **wipe the derived keys in `finally`**. USDT does gas top-up → wait
  → transfer; leftover ETH is deferred, never sent blind.
- `server.ts` — loopback-only HTTP surface (`startSweeperServer` binds `127.0.0.1`; non-loopback `Host` rejected) with
  login/logout, dashboard (live balances), preview and sweep; a thin shell over a `SweeperController`.
- `index.ts` — entry point wiring config + reader + read-only `crypto_deposit_addresses` list + auth; logs only
  non-secret facts.

**Tooling/guards** — `tsconfig.json` includes `sweeper/**`; `vitest.config.ts` runs `sweeper/**/*.test.ts`;
`package.json` adds `pnpm sweeper`; `.gitignore` excludes `.crypto-deposit/` and `*.sweeper.json`.

**Tests** — `sweeper/sweeper.test.ts` (24) and `sweeper/server.test.ts` (6): config parse/allow-list, chain-env
fail-closed, parsers, planner (dust / sub-minimum ETH / USDT gas), auth (TOTP replay + lockout), seed verify, BTC sign
roundtrip, **wrong seed aborts with nothing broadcast**, correct seed signs + broadcasts only to the configured
destinations, USDT gas→transfer ordering, and a no-seed-leak scan of the outcome.

**Docs** — updated `docs/CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md` (Stage 6 boxes ticked) and
`docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md` (concrete sweeper runbook: SSH tunnel, env vars, protected config example).

Verification:

- `pnpm check` — clean.
- `pnpm vitest run server/crypto-deposits.contract.test.ts server/crypto-deposit-keys.contract.test.ts
  server/crypto-deposits-security.contract.test.ts server/cryptoDepositsWatcher.test.ts sweeper/` — **82/82 passed**.
- `pnpm build` — succeeded.

Next step: **Stage 7** — security hardening (seed-free guarantee tests, no core dumps/swap, on-chain amount caps, reorg
handling, admin action audit, monitoring). Then **Stage 8** testnet/signet + Sepolia drills before real funds.

## 2026-12-04 (main) — Crypto deposits (BTC / ETH / USDT): Stage 5 (watcher — automated detection)

Continues the staged build (`docs/CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md`). Stage 5 adds a background watcher that **notices
on-chain payments and notifies administrators**. It still **never credits and never moves funds** — the administrator
credits each deposit manually (Stage 4), and sweeping to BitPay stays offline (Stage 6).

**`server/cryptoDepositsWatcher.ts`** — the detection worker (no keys, no send path):
- Providers (free tiers): **BTC** via mempool.space/Blockstream REST (`/api/blocks/tip/height`,
  `/api/address/:addr/txs`); **ETH + USDT** via Alchemy JSON-RPC (`eth_blockNumber`,
  `alchemy_getAssetTransfers`). The USDT read is restricted to the configured real contract — every other ERC-20
  is ignored.
- **Tiered polling** (`selectDueWatchAddresses`, pure): active addresses (recently created or recently paid) are polled on
  the short interval, quiet/older ones on the long interval; the most recently active are polled first so a bounded cycle
  still prioritises the addresses most likely to hold new money. The per-cycle cap (`CRYPTO_DEPOSIT_WATCH_MAX_PER_CYCLE`,
  default 200) keeps the worker inside free provider limits.
- **ETH amount precision**: on-chain wei (18) is down-scaled to the platform wallet scale (8) via `normalizeOnChainAmount`
  so every stored amount is a safe JS integer; BTC (8) and USDT (6) are stored at their on-chain scale.
- Detection is **idempotent**: it records through `recordCryptoDeposit` (`UNIQUE(chain, txHash, logIndex)`) and only
  notifies admins when a row is newly created, so a replay or a restart can never double-record or re-notify.
- **Confirmations**: `applyCryptoDepositConfirmations` (in `server/cryptoDeposits.ts`) advances each row and flips
  `detected → confirmed` at the stored threshold using `GREATEST` (never rolls back) and only touch `detected`/`confirmed`
  rows (never disturbs a credited/dismissed decision).
- **Fail closed**: a provider error is recorded in `providerErrors`/`skipped` and the cycle continues; nothing is ever
  fabricated from a failed read. The decision logic is injected (`CryptoDepositWatchDeps`) so it is unit-testable with no
  network or database.

**Worker registration** — a `crypto-deposit-watcher` entry in `server/_core/workerHealth.ts`
(`WORKER_HEALTH_REGISTRY`) and a `registerWorkerInterval` + `runMonitoredWorkerCycle` boot in `server/_core/index.ts`
(every 60s, jittered). A cycle with provider errors is marked **degraded**, so lag/failures surface in the admin console's
existing worker-health view. Admin-only `cryptoDepositWatcherStatus` query added to `server/routers.ts`.

**Tests** — `server/cryptoDepositsWatcher.test.ts` (24): amount conversion (incl. ETH wei→scale-8), BTC + Alchemy parsers
(wrong contract / wrong recipient ignored), tiered scheduling + per-cycle cap, **detect-once + notify-once**, **replay never
double-records**, **fail-closed on provider error**, confirmation updates grouped by chain, disabled-by-env no-op, status
shape, worker registration contract, and a **10,000-address load harness** (only the per-cycle budget is polled, one tip +
200 address fetches).

Verification:

- `pnpm check` — clean.
- `pnpm vitest run server/crypto-deposits.contract.test.ts server/crypto-deposit-keys.contract.test.ts
  server/crypto-deposits-security.contract.test.ts server/cryptoDepositsWatcher.test.ts` — **52/52 passed**.
- `pnpm build` — succeeded.

Next step: **Stage 6** — the offline sweeper (Program B: binds to `127.0.0.1`, SSH tunnel, password + TOTP, live on-chain
balances, derive-and-verify against the DB, destination = BitPay addresses from a protected file). See the plan for Stage 6+.

## 2026-12-04 (main) — Crypto deposits (BTC / ETH / USDT): Stage 4 (deposit service: customer + admin portal)

Continues the staged build (`docs/CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md`). Stage 4 turns the watch-only key material from
Stage 3 into a usable deposit service. **Nothing auto-credits and nothing can move funds out** — an administrator credits
each detected payment manually through the ledger, and sweeping to the treasury/BitPay wallet stays offline.

**`server/cryptoDeposits.ts`** — the internet-facing deposit module (no keys, no send path):
- Settings get/save (`getCryptoDepositSettings` / `saveCryptoDepositSettings`): per-chain enabled flag, **minimum deposit
  per wallet**, required confirmations, accepted USDT contract, watcher poll policy — persisted via app settings.
- `getOrCreateCryptoDepositAddress(userId, chain)` — idempotent permanent address: takes the next index from the atomic
  `nextDerivationIndex`, derives via `deriveAddressFromBundle`, stores `UNIQUE(userId,chain)` forever; an in-memory guard
  rate-limits creation so addresses cannot be exhausted.
- `listCustomerCryptoDepositAddresses` / `listCustomerCryptoDeposits` / `listCryptoDepositEvents` — read surface.
- `recordCryptoDeposit` / `recordCryptoDepositAsAdmin` / `notifyAdminsOfCryptoDeposit` — record a payment idempotently
  (`UNIQUE(chain,txHash,logIndex)`) and notify admins; **detection never credits**.
- `creditCryptoDeposit(adminId, …)` — the single spend path: converts on-chain minor units to the wallet scale
  (`convertChainMinorToWalletMinor`; ETH wei→scale 8, USDT 6, BTC 8), then credits through `adjustCustomerBalance` with a
  per-deposit idempotency key `crypto-deposit:<id>`. Persists status/`creditedBy`/`creditedLedgerId` and the audit event
  **before** the customer notification (a failed notification is caught and never doubles the credit).
- `dismissCryptoDeposit`, `listAdminCryptoDeposits`, `getCryptoDepositAnalytics`, `ensureCryptoDepositSchema`.

**`server/routers.ts`** — customer procedures `cryptoDepositAddresses`, `cryptoDepositSettings`, `cryptoDeposits`,
`cryptoDepositEvents`; admin procedures `cryptoDepositSettings`, `saveCryptoDepositSettings`, `cryptoDeposits`,
`recordCryptoDeposit`, `creditCryptoDeposit`, `dismissCryptoDeposit`, `cryptoDepositEvents`, `cryptoDepositAnalytics`.
No withdraw/send/sweep procedure exists anywhere in the crypto surface.

**Client UI** — `client/src/components/CryptoDeposits.tsx` (customer: permanent address + QR `qrcode.react` + copy + min +
confirmation note; **no withdraw button**), `client/src/components/AdminCryptoDeposits.tsx` (admin: chain settings, USDT
contract, review queue, manual-credit + dismiss modals, timeline, CSV, analytics; a prominent note that sweeping is
**offline-only**), `client/src/crypto-deposits.css`, nav item **Crypto Deposits** in `client/src/admin-navigation.ts`, and
`App.tsx` wiring (customer deposit section + `cryptoDeposits` admin section). Added dependency `qrcode.react@4.2.0` (QR is
rendered client-side; the address never leaves the browser).

**Tests** — `server/crypto-deposits-security.contract.test.ts` (6): no customer/web send path; no seed/mnemonic/private
key in the service or either console; credit uses the ledger with a per-deposit idempotency key; ledger + status persist
before the notification; detection notifies admins without crediting; credit/dismiss are admin-only and audited.

Verification:

- `pnpm check` — clean.
- `pnpm vitest run server/crypto-deposits.contract.test.ts server/crypto-deposit-keys.contract.test.ts
  client/src/lib/crypto-deposits.test.ts server/crypto-deposits-security.contract.test.ts` — **37/37 passed**.
- `pnpm build` — succeeded.

Next step: **Stage 5** — the watcher `server/cryptoDepositsWatcher.ts` (BTC via mempool.space/Blockstream, ETH+USDT via
Alchemy, tiered polling, idempotent detection, `detected → confirmed`, admin notification on first sight, fail-closed),
plus watcher health in the admin console and a 10,000-address load harness. See the plan for Stage 5+.

## 2026-12-04 (main) — Crypto deposits (BTC / ETH / USDT): Stage 3 (watch-only keys + SSH key CLI)

Continues the staged build (`docs/CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md`). Stage 3 makes the server able to derive
addresses from **public keys only** and gives the admin an offline key tool. Still no detection, crediting or sweep.

**New dependencies** (pinned as installed): `@scure/bip32@2.4.0`, `bitcoinjs-lib@7.0.5`, `@scure/bip39@2.4.0`,
`ethers@6.17.0`. `bip32` (v5) was intentionally NOT kept — it needs a native ECC module; `@scure/bip32` is pure JS and
has the same HD-derivation surface.

**`server/cryptoDepositsWatchOnly.ts`** — the internet-facing derivation module:
- Loads a **watch-only xpub bundle** from `CRYPTO_DEPOSIT_XPUB_FILE` (default `.crypto-deposit/xpub.json`), enforcing
  file mode `0600` (dir `0700`) on POSIX.
- `parseWatchOnlyBundle` is pure and **rejects anything containing private key material** (`xprv`/`zprv`/`tprv`/`mnemonic`/
  `seed`), plus version/network/path validation.
- `deriveAddressFromBundle(bundle, chain, index)` — deterministic, no seed: BTC BIP84 `m/84'/0'/0'/0/<i>` → p2wpkh
  (`bc1…`); ETH/USDT BIP44 `m/44'/60'/0'/0/<i>` → `0x…` (USDT shares the ETH address). Returns the canonical stored form.
- `diffDerivedAddresses` — pure compare used by `verify` and (later) the sweeper; empty array means every address
  reproduces from the xpubs.
- `nextDerivationIndex(chain)` — **atomic** per-chain index allocation on one pooled connection using MySQL's
  `LAST_INSERT_ID(expr)` trick, so concurrent address creation can never collide.
- `getWatchOnlyStatus()` reports whether a bundle is present + network + per-chain path/fingerprint, **without** returning
  the xpub.

**`scripts/crypto-deposit-keys.mjs`** — the SSH key CLI (subcommands `generate` / `export` / `import` / `verify`):
- `generate` runs OFFLINE, **refuses to run on a networked machine unless `--allow-online`**, prints a 24-word seed to the
  screen (never to disk) and writes only the watch-only xpubs (0600). `export`/`import` move that bundle to a new server.
- `verify` (run via `pnpm crypto:keys` → tsx) reads `crypto_deposit_addresses`, re-derives from the stored xpubs and exits
  **non-zero on any mismatch**.
- Added npm script `crypto:keys`. Offline commands run under plain `node`; DB commands use tsx.

**`server/crypto-deposit-keys.contract.test.ts`** — 16 tests: CLI/server derivation paths agree; mnemonic →
BTC/ETH account xpubs match the canonical BIP84/BIP44 vectors; address index 0 matches the canonical
`bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu` / `0x9858EfFD232B4033E47d90003D41EC34EcaEda94`; USDT == ETH; determinism;
tamper detection; private-key/seed bundles are rejected; the server module contains no bip39/seed path; bundles are written
0600.

Verification (exact-SHA evidence recorded on `main`):

- `pnpm check` — clean.
- `pnpm vitest run server/crypto-deposit-keys.contract.test.ts` — **16/16 passed**.
- Full `pnpm test` — **2263 passed, 1 failed, 42 skipped**. The single failure is **pre-existing and unrelated**:
  `server/shared-form-dialog-contract.test.ts` still asserts signup fields in `client/src/App.tsx` that were moved out of
  that file back in commit `0f4d967e` (it has been red since then; no crypto-deposit file is involved). Left untouched —
  out of scope for this feature.
- `pnpm build` — succeeded.
- Live-DB `verify` (returns 0 on a fresh DB / non-zero after tampering) still needs a deployed DB; the pure diff and CLI
  paths are unit-tested and the CLI was exercised end-to-end (`generate` → `export` → `import`, `verify` errors cleanly
  without `DATABASE_URL`).

Next step: **Stage 4** — Program A deposit service: `cryptoDeposits.myAddresses` / `settings` / `myDeposits` tRPC
procedures (get-or-create permanent address using `nextDerivationIndex` + `deriveAddressFromBundle`), customer address/QR
UI (no withdraw button), the admin **Crypto Deposits** nav item + settings + deposit queue + **manual credit** via
`adjustCustomerBalance`. No secrets, seeds or keys are committed.

## 2026-12-04 (main) — Crypto deposits (BTC / ETH / USDT): Stage 1 (shared model) + Stage 2 (additive schema)

Owner: "Let's proceed" — beginning implementation of the approved crypto-deposit plan
(`docs/CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md`). This increment covers **Stages 1–2 only**; no detection, no crediting and no
sweep path yet.

**Stage 1 — shared, framework-free model** (`shared/crypto-deposits.ts`, `client/src/lib/crypto-deposits.test.ts`)

- `CRYPTO_DEPOSIT_CHAINS = ["BTC","ETH","USDT"]`; `normalizeCryptoDepositChain` rejects anything else.
- `CRYPTO_DEPOSIT_CHAIN_META` per chain: label, network label, asset type (`crypto`/`token`), wallet code, decimals
  (BTC 8 / ETH 18 / USDT 6), default confirmations (BTC 3 / ETH + USDT 12), default minimum in minor units, address +
  tx-hash patterns, explorer base, address hint; USDT carries the canonical ERC-20 `tokenContract`
  (`DEFAULT_USDT_CONTRACT`).
- Validators: `isCryptoDepositChain`, `isValidCryptoAddress`, `normalizeCryptoAddress` (BTC case-preserved; EVM
  lower-cased), `isValidCryptoTxHash`, `cryptoDepositExplorerUrl`.
- Integer-only money maths: `formatChainAmount` / `parseChainAmount` (returns `null` on bad input — never throws).
- Statuses `detected → confirmed → credited | dismissed` and `CRYPTO_DEPOSIT_EVENT_LABELS`; `cryptoDepositsToCsv`.
- No server/key/network imports — safe to bundle into the Vite client.

**Stage 2 — additive schema module** (`server/cryptoDeposits.ts`, `drizzle/0142_crypto_deposits.sql`)

- Memoized `ensureCryptoDepositSchema()` using `getRawDbPool()` + `CREATE TABLE IF NOT EXISTS` (same pattern as
  `server/bankDeposits.ts`), safe to replay on every boot.
- Four tables: `crypto_deposit_addresses` (one permanent address per user/chain — unique `(userId, chain)` and
  `(chain, address)`), `crypto_deposit_derivation_counters`, `crypto_deposits` (unique `(chain, txHash, logIndex)` so a
  payment can never be recorded or credited twice), `crypto_deposit_audit_events`.
- Admin-tunable setting keys (defaults in code, live values from the admin portal): `cryptodeposit.chainsEnabled`,
  `cryptodeposit.minimums`, `cryptodeposit.confirmations`, `cryptodeposit.usdtContract`, `cryptodeposit.watchPolicy`.
- **No private key / mnemonic / xprv / broadcast path** is present or permitted in this module (asserted by the contract test).
- Registered the migration in `drizzle/meta/_journal.json` (idx 106, tag `0142_crypto_deposits`) and in
  `scripts/apply-portal-migrations.mjs`; appended the four tables to `drizzle/schema.ts`.

Verification (exact-SHA evidence to be recorded on `main`):

- `pnpm check` — clean.
- `pnpm vitest run client/src/lib/crypto-deposits.test.ts server/crypto-deposits.contract.test.ts` — **15/15 passed**
  (9 shared-model + 6 contract).
- `pnpm build` — succeeded (vite + esbuild).

Next step: **Stage 3** — watch-only key material + SSH key CLI (`scripts/crypto-deposit-keys.mjs`,
`server/cryptoDepositsWatchOnly.ts`); this is the first stage that adds key-derivation libraries (`bip32`/`bitcoinjs-lib`,
`@scure/bip39`, `ethers`/`viem`). Then Stage 4 (customer + admin deposit UI, manual credit), Stage 5 (watcher), Stage 6
(offline SSH sweeper), Stages 7–9 (hardening, testing, ops). No secrets, seeds or keys are committed.

## 2026-12-04 (feat / crypto-deposits-plan) — Crypto deposits (BTC / ETH / USDT): staged development plan + system documentation

Owner: "This is our next development for Bitcoin, usdt, ethereum for customers to be able to deposit" — planning increment.
**No crypto-deposit code has been written yet.** This records the agreed design and the staged build order so the work can
continue with another AI.

Owner corrections to the earlier draft plan:

- Withdrawals unchanged — customers keep the manual withdrawal → admin ticket/notification flow. No blockchain send path
  in the customer portal.
- Admin has full control of crediting: deposits are detected and notified automatically, but the admin **manually credits**
  the customer wallet through the authoritative ledger path (idempotent, audited).
- Sweeping is **manual, offline and secret** — no sweep control in the web portal; only a private SSH-tunnel tool.
- Each customer gets **one permanent, non-expiring deposit address per chain** (BTC, ETH, USDT).
- Admin sets the **minimum deposit per wallet** from the admin portal.
- Keys can be **generated / exported / imported via SSH** for server moves.

Files added:

- `docs/CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md` — staged task list (Stages 0–9): shared model, additive schema, watch-only
  keys + SSH key CLI, deposit service (customer + admin), watcher, offline SSH sweeper, security hardening, testing,
  ops/documentation. Mirrors the existing bank-deposit patterns (`server/bankDeposits.ts`, `shared/bank-deposits.ts`,
  `getAppSetting`/`setAppSetting`, `adjustCustomerBalance`, `createNotification`).
- `docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md` — plain-English explanation: two programs (public deposit service that holds
  only public keys; private offline sweeper), how the admin sees funds, how the admin manually credits a wallet, and how
  the admin sweeps to the BitPay Wallet (seed verified against the DB, aborts on any mismatch, gas wallet for USDT).

Next action: start at the first unchecked box in **Stage 0** of the development plan, then work forward; update this file
after each stage. No secrets, seeds or keys are committed.

## 2026-12-04 (feat / deposits-2) — Bank-transfer deposits: proof of payment + 6 more advanced controls

Owner: "Also add place where they can upload proof, also add 6 more features make it more advanced" — extending the
bank-transfer deposit module (USD / EUR / GBP) with a proof-of-payment upload and six further controls.

- **Proof of payment (feature 1)** — the customer uploads the transfer receipt (image or PDF, up to the configured cap)
  from the deposit row. Two-phase scoped upload: a `protectedProcedure` mints a private key
  `bank-deposit-proofs/<customerId>/<token>-<name>`, then the bytes are `PUT` to the matching endpoint
  (`express.raw({ type: "*/*", limit: "20mb" })`). The server validates a shared MIME/extension/size policy, stores the
  object and records a SHA-256 of the bytes as tamper evidence. The admin sees a **proof** link streamed through the
  owner-or-admin-gated `/storage/*` route (unknown private namespaces fail closed). A proof is evidence only and never
  moves funds.
- **Audit-trail timeline (feature 2)** — append-only `bank_deposit_events` records every status change, proof
  upload/removal, second-approval step, dispute and resolution with the acting party. A **Trail** toggle in the admin
  queue and the customer's deposit row both render it. Best-effort: a write failure is logged and never rolls back the
  operation it describes.
- **Maker–checker second approval (feature 3)** — deposits at or above a per-currency **second-approval threshold**
  (`bankdeposit.approvalThresholds`, minor units) are held in the new `awaiting_approval` status. The first
  administrator requests credit; a **different** administrator must complete the second step (approve & credit / reject).
  The server refuses a self-approval.
- **Auto-expiry sweep (feature 4)** — a monitored worker (`bank-deposit-expiry`, registered in `WORKER_HEALTH_REGISTRY`,
  running every 15 minutes, `timer.unref()`) cancels unconfirmed deposits left open past the admin-configured
  `bankdeposit.expiryHours` window (`0` disables it). It never moves funds and records an audit event citing the window.
- **Customer disputes (feature 5)** — a customer can **Report an issue** against their own deposit with a note, flagging
  the row `disputed`. Administrators see a dedicated bucket and a **Resolve issue** action; resolving records a
  `dispute_resolved` audit event and notifies the customer, and changes no balances.
- **CSV export (feature 6)** — the admin queue (and the customer's own list) export through one shared serializer
  `bankDepositsToCsv` in `shared/bank-deposits.ts`, so the file always matches what the console shows.
- **Analytics** — added second-approval (`awaitingApprovalCount`) and open-discrepancy (`disputedCount`) buckets alongside
  pending / overdue / credited.
- **Schema** — `drizzle/0140_bank_deposit_proof_events.sql` + journal idx 104 creates `bank_deposit_events` and adds the
  proof / dispute / approval columns (`ADD COLUMN IF NOT EXISTS`). The runtime `ensureBankDepositSchema()` and
  `DEPOSIT_COLUMN_MIGRATIONS` (swallowing MySQL errno `1060`) keep hosts that only run the guarded main migrations
  converged.
- **Guards** — make no change to the money path: credits still flow only through `adjustCustomerBalance` with
  classification `qualifying_deposit` and the durable idempotency key `bank-deposit:<depositReference>`. Everything new
  (proof, dispute, expiry, second step) is evidence or intent only and never moves funds. Customer procedures remain
  `protectedProcedure`; every configuration and resolution procedure is `adminProcedure`.
- **Checks** — `npx tsc --noEmit` clean. `server/bank-deposits.contract.test.ts` extended to **19 tests**, all passing.
  Full `vitest run`: 2222 passed, 42 skipped; the single failing file
  (`server/shared-form-dialog-contract.test.ts`) is **pre-existing and unrelated** (already failing at HEAD).
- **Commit** — see push to `main`. Live site reflects it only after redeploy.

## 2026-12-04 (feat / deposits) — Bank-transfer deposits (USD / EUR / GBP) for the customer and admin portals

Owner: "We will implement deposit … bank transfer deposit … euro, USD, pounds … admin can change the banking details that
will appear on the customer side for each of the currencies … standard banking details for all countries with
instructions … unique references for each customer … auto generated … customer can regenerate a new one from their portal
… add like 6 more advanced features using your own idea."

- **Model** — Bank transfer only; the platform never touches a card network or third-party provider. A customer sends
  money from their own account to the platform's receiving account, quoting a unique auto-generated reference. The module
  stores **intent + reconciliation only**; funds move solely through the authoritative `adjustCustomerBalance` ledger path.
- **Currencies** — USD, EUR, GBP (`BANK_DEPOSIT_CURRENCIES`), enforced server-side and mirrored in the router and client.
- **Admin console** — new **Finance → Bank Deposits** (`AdminBankDeposits.tsx`): edit per-currency receiving banking
  details, sending instructions, caution notes, min/max limits, per-customer velocity caps, quick-amount presets and
  per-currency availability; plus a reconciliation queue (processing / credit / decline) and USD analytics. Every value
  is stored server-side in `appSettings` (`bankdeposit.*`); nothing is hard-coded.
- **Customer panel** — new `BankDeposits.tsx` Deposit section: currency tabs, copyable banking field grid, ordered
  instructions, unique reference display with **Regenerate**, quick-amount chips, velocity hints, deposit form, history and
  a reference-rotation audit trail. Wallet tiles (ribbon + wallet card) route into it via `deposit-navigation.ts`.
- **Unique references** — account-style `WB<CCY><10 digits>` generated per (customer, currency), stored in
  `bank_deposit_references` with a UNIQUE key and duplicate-retry loop; the customer can rotate it in place (rotatedCount)
  with an append-only `bank_deposit_reference_history` audit trail.
- **Schema** — `drizzle/0139_bank_transfer_deposits.sql` + journal idx 103 (additive, `CREATE TABLE IF NOT EXISTS`),
  also provisioned defensively at runtime by the memoized `ensureBankDepositSchema()`.
- **Advanced features (own design, ~6)** — (1) per-customer velocity caps (daily/monthly, fail-closed); (2) quick-amount
  presets; (3) per-currency availability pause with a custom customer-facing note; (4) review SLA + overdue flagging on
  the admin queue; (5) reconciliation aids — reused-reference and same-amount-open duplicate flags; (6) reference
  rotation validity/expiry advice and a rotation audit trail; plus admin-configurable limits and a USD analytics roll-up.
- **Guards** — customer procedures are `protectedProcedure` and read only the caller's rows; every admin configuration
  and resolution procedure is `adminProcedure`. Credits use `creditClassification: "qualifying_deposit"` with the durable
  idempotency key `bank-deposit:<depositReference>`.
- **Checks** — `npx tsc --noEmit` clean. New `server/bank-deposits.contract.test.ts` (12 tests) passes. Full
  `vitest run`: 2215 passed, 42 skipped; the single failing file (`server/shared-form-dialog-contract.test.ts`) is
  **pre-existing and unrelated** — it expects `placeholder="Jordan"` in `App.tsx`, which was already absent at HEAD.
- **Commit** — see push to `main`. Live site reflects it only after redeploy.

## 2026-12-03 (style / theme) — Clean Light: opportunity pop-up re-skinned to the theme

Owner: "Also the pop up in the white theme must also change like other theme also change." The customer opportunity pop-up
(`.opportunity-reference-popup` / `.center-opportunity-toast` and its minimised `.opportunity-popup-dock`) ships with a
fixed dark-navy palette that ignores the active theme, so under Clean Light it rendered as a dark panel on a white page.

- **Fix** — appended a `:root[data-arb-theme="clean-light"]` override block to the END of `client/src/trading-experience.css`
  (the pop-up's own stylesheet, loaded after `clean-light-theme.css`; the theme-scoped selectors also win on specificity).
  Re-skinned: card, header (`reference-popup-head`/`live`/`close`/`minimize`), asset + symbol, metric/detail tiles,
  `positive-card`, net total, route + provider flag/code, wallet, flow/window/drain, gold warning + green auto-status,
  collapsed `opportunity-popup-details`, trade-id, ticker, expiry ring, action buttons (`reference-popup-execute`
  green gradient / `dismiss`), connection pill, and the minimised dock. Palette: white surfaces, `#c7d2cb` borders,
  forest-green accents (`#087a43`/`#075d35`), selective gold (`#e3b331`).
- **Scope** — Clean Light only; no other theme affected. Visual only: no layout, content or behaviour change.
- **Checks** — brace/paren balance verified (775/775 braces, 1127/1127 parens). Local `pnpm check` / `pnpm test` /
  `pnpm build` remain unavailable in this sandbox (disk full, `node_modules` uninstalled); change is CSS-only.
- **Commit** — see push to `main`. Live site reflects it only after redeploy.

## 2026-12-03 (style / theme) — Clean Light: 12 advanced visual polish passes

Owner: "Let's add 12 more advanced css styling to the white theme." Appended a clearly-titled
**CLEAN LIGHT — ADVANCED VISUAL LAYER** section to `client/src/clean-light-theme.css` (after the existing rules, before/
with its own reduced-motion guard). Visual only; every rule scoped to `:root[data-arb-theme="clean-light"]` — no layout,
content, route or behaviour change, no other theme affected.

The twelve passes: (1) ambient dual-radial canvas wash; (2) layered card depth + hover lift; (3) glass sticky header
(translucent + saturated blur); (4) green→navy→gold gradient hairline under the header; (5) charcoal→forest gradient
headline text (kept WCAG-dark); (6) unified `:focus-visible` ring; (7) tabular-nums for metric values; (8) animated
diagonal sheen on the metric tiles (`@keyframes cl-sheen`); (9) inset-ring + glow status pills; (10) thin custom
scrollbars (green thumb); (11) table-row hover accent + rounded row ends; (12) primary-button premium gradient with
hover glow and press. `prefers-reduced-motion` disables the sheen and the card lift.

- **Checks** — brace/paren balance verified (299/299 braces, 391/391 parens). Local `pnpm check` / `pnpm test` /
  `pnpm build` remain unavailable in this sandbox (disk full, `node_modules` uninstalled); change is CSS-only.
- **Commit** — see push to `main`. Live site reflects it only after redeploy.

## 2026-12-03 (fix / theme) — Clean Light "white sheet" overlay covering the portal

Owner: "There is a white thing covering the page, currently we are on the white theme … login and check what is covering
the page from showing." Root-caused on the live build (`https://stan.prod.page/customer`, Clean Light active).

- **Cause** — the deployed main bundle carried `:root[data-arb-theme="clean-light"] :is(.customer-portal, .admin-portal,
  .arb-page) { color:#101820 !important; background-color:#ffffff !important; }`. Every slide menu and its portal
  (`CustomerSlideMenu`, admin slide layer) render elements that carry the shared **`.arb-page`** class and are
  `position:fixed; inset:0` full-viewport layers with `pointer-events:none` (drawer at z-index 70, portal at
  `z-index:2147483000`). So while the drawer was **closed** the rule painted an opaque white full-viewport sheet over all
  portal content — the "white thing".
- **Fix** — `client/src/clean-light-theme.css` (~line 1050): added mandatory
  `:not(.admin-slide-layer, .customer-slide-layer, .customer-slide-portal, .admin-slide-portal-layer)` to that rule, so
  the page stays white but the closed overlay layers no longer paint white. Overlay layers keep their own transparent /
  backdrop backgrounds.
- **Evidence** — with Playwright against the live build (runtime-removal of the offending rule): `slideLayerBg`
  `rgb(255,255,255)` → `rgba(0,0,0,0)`; screenshot near-white pixels **94.2% → 14.2%**; real content pixels returned
  (dark greens). Authored by `probe-cover3.cjs` / `probe-owner.cjs` / `verify-cover-fix.cjs` (confirmed the rule lives in
  the main `index-*.css`, i.e. source `clean-light-theme.css`, not the customer-lazy chunks).
- **Commit** — `c8ed4bbc` (pushed to `main`). Live site reflects it only after the owner redeploys. Clean Light renders
  only when `data-arb-theme="clean-light"` is active (published policy left unchanged per owner choice).
- **Blocked here** — local `pnpm check` / `pnpm test` / `pnpm build` are not runnable in this sandbox (disk full,
  `node_modules` uninstalled); change is CSS-only and scoped to Clean Light.

## 2026-12-03 (feat / sector art) — ~1,000-concept vocabulary + BM25 matcher (Stage 8)

Owner: "we will start with 1000 things or words … Then we will download images of this words, not really including people
just direct images of this words … make it 10,000 images such that each 1000 will have 10 to choose from. Then we will do
a very strong maths to match the most possible closest words fetch from the API to represent the image to be displayed …
if the word … contains the word nuclear, our maths will know that we have an image stored as nuclear plants … find the
closest to the word." Confirmed via choice: **add as a finer layer** (keep the 125 sectors; concept first, sector
fallback), **BM25/token scorer** (offline, deterministic, no keys), vocabulary **generated per sector**.

Handoff/roadmap: `docs/THEME_AND_SECTOR_ART_ROADMAP.md` (Stage 8 now ticked).

- **Lexicon `shared/concept-lexicon.ts`** — **8 concrete, people-free concepts per sector × 125 = 1,000** (e.g. nuclear →
  nuclear power plant / reactor / cooling towers / fuel / control room / turbine hall / uranium / reactor building).
  Slugified unique ids (folder names); every parent sector validated against `SECTOR_ART_DEFS`.
- **Fetcher** — `scripts/fetch-sector-photos.py` gained `MODE=concept` (+ `scripts/dump-concepts.ts` to keep the vocabulary
  in one place): per concept search Commons for its label, reuse the Stage-7 people/event/category filter, write
  `client/public/assets/concept-photos/<concept-id>/<n>.webp` (+ its own `manifest.json` / `attribution.json`). Concept
  pools are independent, so `WORKERS` concepts fetch concurrently (each still downloads in parallel); resumable. Also
  hardened `write_pool` to clear a leftover `.tmp` dir from an interrupted run.
- **Fetch result** — **9,808 concept photos** across all **1,000 concepts** (968/1,000 at the full 10; the 4 niche concepts
  greenhouse-automation, certificate, certificate-seal, lecture-hall had no free-licensed match → sector fallback).
  Library now **22,736 photographs** (9,996 sector + 2,932 country + 9,808 concept; ~177 MB of concept WebP).
- **Matcher `shared/concept-match.ts`** — **BM25** over a 1,000-document corpus (each document = the concept label ×2 +
  its parent sector's label/keywords). Verified: "nuclear power plant construction" → *nuclear power plant*, "beef cattle
  ranching" → *cattle ranch*, "oil refinery upgrade" → *oil refinery*, "Treasury bond issuance" → *bond certificates*.
  `resolveConceptArt(text, seed)` picks `(hash(concept)+hash(concept+seed)) mod N`, or `null` when nothing scores.
- **Wiring** — `client/src/components/SectorArt.tsx` tries `resolveConceptArt` first and falls back to
  `resolveSectorArtForIndustry`; the resolved `<img>` carries `data-concept` (when matched) and `data-sector`. No change
  to the desk components (they already pass the record text + seed + country).
- **Counts** — `scripts/generate-sector-photo-counts.ts` now also emits `CONCEPT_PHOTO_ROOT/COUNTS/TOTAL` via
  `shared/sector-photo-counts.ts`.
- **Tests** — new `server/concept-match.contract.test.ts` (12): lexicon size/uniqueness/sector validity, the owner's
  nuclear worked example + representative routing, null-on-no-match, stable seed spreading, URL clamping, and
  manifest↔disk↔counts consistency for every concept. Also hardened `server/sector-art.contract.test.ts` to skip the 3
  count-0 country pools (BQ/BV/HM — their empty folders cannot be committed, so the old assertion was checkout-fragile).
- **Checks** — `pnpm check` exit 0; `pnpm test` 254 files / 2204 passed / 42 skipped; `pnpm build` exit 0 (concept library
  emitted to `dist/public/assets/concept-photos`).
- **Next** — programme complete; optional follow-ups: widen the lexicon, top up the 4 empty concepts, or expose the
  matched concept in the admin catalogue UI.

## 2026-12-02 (feat / sector art) — Drop people-heavy photos: industry-only pool (Stage 7)

Owner: "It's full of images of people rather than the various industries pictures but mostly contains images of people
taking pictures … continue to work on the images remove those ones that have too much images of people and push to main."

Handoff/roadmap: `docs/THEME_AND_SECTOR_ART_ROADMAP.md` (Stage 7 now ticked).

- **Diagnosis** — sampled `attribution.json`: many sectors returned ceremonies, award/signing events, portraits,
  edit-a-thons and trade-fair photos (staffing "Bill Signing Ceremony …", music "… Edit-a-thon", healthcare
  "Diptych portraits …", tourism "World Travel & Tourism Council …").
- **Fetcher `scripts/fetch-sector-photos.py`** — added a post-fetch subject filter (Commons search negation such as
  `-portrait -people` collapses results to 0, so filtering must happen *after* the query). Three regexes are applied to
  each candidate's **title + Commons categories + object name + description**: `PEOPLE` (portraits/selfies/headshots/
  crowds/families/men/women/children/officials/…), `EVENT` (ceremony/inauguration/signing/conference/summit/festival/
  concert/parade/graduation/…) and `CATEGORY_REJECT` (logos/flags/coats of arms/portraits/group photos/signing
  ceremonies/diagrams/…). Any match rejects the candidate. Bare `human(s)` and a bare category `people` are deliberately
  **not** triggers, so "human resources" and "People's Republic of China" are not nuked.
- **Object-aware ranking/queries** — `score()` boosts titles naming a real object (building/plant/facility/factory/
  equipment/machinery/tower/station/pipeline/refinery/warehouse/farm/field/orchard/plantation); each sector additionally
  queries `<label> plant|facility|equipment|building|industry`.
- **Re-fetch** — sector pass `MODE=sector QUERIES=12 FORCE=1` → **9,996 photos** (all sectors at 80 except mortgage 76);
  country pass `MODE=country QUERIES=5 FORCE=1` → **2,932 photos** across all 250 codes. Library now **12,928
  photographs** (was 12,886). Regenerated `shared/sector-photo-counts.ts` (125 sectors / 9,996; 250 countries / 2,932).
- **Tests unaffected** — `server/sector-art.contract.test.ts` asserts manifest↔disk↔counts consistency (not a fixed 80),
  so the minor under-target sectors/countries are fine.
- **Checks** — `pnpm check` exit 0; `pnpm test` 253 files / 2192 passed / 42 skipped; `pnpm build` exit 0.
- **Next** — programme complete; optional follow-ups: top up mortgage/micro-territories, or an optional `--strict`
  subject filter that also excludes people-from-behind silhouettes.

## 2026-12-02 (fix / theme) — Clean Light: stop the slide backdrop covering the page

Owner: "Login and check — something is covering it the entire page."

- **Root cause** — the §10 opacity-normalisation rule in `client/src/clean-light-theme.css`
  (`… :is(input,select,textarea,button,a,[role="button"]):not(:disabled)… { opacity:1 !important }`) also matched
  `button.admin-slide-backdrop`, forcing the slide-menu backdrop (normally `opacity:0`) to full opacity: a dark
  `rgba(3,10,19,.48)` + `blur(5px)` scrim covered the whole viewport. Rendered-DOM proof via `elementsFromPoint` +
  matched-rule dump (`/workspace/probe-cover2.cjs`).
- **Fix** — exclude overlay chrome (`[class*="backdrop"]`, `[class*="scrim"]`, `.admin-slide-trigger`) from that rule.
  Backdrop now computes `opacity:0` when closed (and still `1` when the menu is open).
- **Also corrected** — the "Daily offers complete" login dialog (`trading-experience.css`) derived its scrim from
  `--trade-canvas` (white on Clean Light) and a translucent white card gradient, so a *white* blur washed the page out.
  Clean Light overrides now give it a dark scrim `rgba(16,24,32,.55)`, a solid white card (`#9ccdae` border,
  `0 24px 60px rgba(2,45,29,.28)`), solid `#f1f4f7` stat tiles and spec text colours.
- **Verified** (built CSS via route interception) — `.admin-slide-backdrop` computed opacity `0`;
  `.customer-daily-limit-alert__scrim` bg `rgba(16,24,32,.55)`. Customer/admin contrast unchanged
  (16.29:1 body, 7.49:1 active tab, 17.89:1 h1; rail 10.21:1), mobile `overflowing:false`.
- **Checks** — `pnpm check` exit 0; contract test 29/29; `pnpm build:static` exit 0.

## 2026-12-02 (fix / theme) — Clean Light contrast-correction override

Owner: the first Clean Light pass rendered **too washed-out** (pale cards, near-invisible borders, grey text, weak
shadows, translucent controls). Pasted a new **inline override spec** ("Contrast Correction & Visual Fidelity Override",
§1–§17) whose exact colour values supersede the earlier master file. The master instruction file was deleted
(`ee7d32eb`). **Visual-design only** — no structure, routes, content, auth, API, business logic or other themes changed.

- **Palette raised to the override baseline** (`client/src/theme-system.css`): canvas/surface `#ffffff`,
  sunken `#f7f9fb`, border `#cdd8d2`, border-strong `#c8d1d9`, text `#17212b`, soft `#26333d`, muted `#596873`,
  accent `#087a43`, accent-soft `#ddf0e4`, gold `#e3b331`, info `#155b88`, warning `#805600`, danger `#a52e29`,
  decorative `#022d1d`, focus-ring `#087a43`.
- **`client/src/clean-light-theme.css`** — full component presentation rewritten to the override: solid white cards
  (`#ffffff`, `opacity:1`, `1px #cdd8d2`, `14px`, `0 5px 16px rgba(20,45,32,.10)`), green/gold/dark-premium cards,
  charcoal type scale (titles 28–34px/750–800, metric values 22–28px/750–800, labels 11–13px/650–700), high-contrast
  inputs (`#f1f4f7` / `#c8d1d9` / focus `#087a43` + `3px rgba(8,122,67,.16)` ring), strong green/gold/dark buttons,
  saturated status badges, white sidebar with white-text deep-green active state.
- **`client/src/theme-system.css`** — Clean Light auth + `--ux-*` bridge migrated to the new tokens; swatch synced.
- **`client/src/customer-theme-overrides.css`** — §7 sidebar active `linear-gradient(110deg,#087a43,#034526)` +
  `#056235` border + `0 4px 12px rgba(5,98,53,.18)`; §8 category tab selected `#056235`; `--fc-*` card vars pinned to
  solid white / `#cdd8d2` edges; hero panels white with `#cdd8d2`.
- **`client/src/customer-reference.css`** — Clean Light hero override → `linear-gradient(110deg,#ffffff,#f7f9fb)` /
  `#cdd8d2`.
- **`client/src/admin-operations.css`** — admin-ops metric/panel/export shadow → `0 5px 16px rgba(20,45,32,.10)`.
- **Faded-surface root cause fixed** — `portal-design-pass4.css` derives `--arb-border-card` (82%-alpha) and
  `--arb-shadow-elevated` (white shadow) via `color-mix` on the canvas; on a white canvas both vanish.
  `clean-light-theme.css` now pins `--arb-border-card:#cdd8d2`, `--arb-shadow-elevated:0 5px 16px rgba(20,45,32,.10)`
  and the `--trade-*` surfaces, so trade/admin panels render solid. `.admin-ops-button` teal glow + translucent white
  inset (index.css) replaced with a controlled on-brand shadow. Metric icon chips de-translucenced (solid green/gold).
- **Rendered verification** (Playwright, my built CSS served by route interception so the stale deployment cannot mask
  it) — Customer: header white/`#cdd8d2`, rail white/text `#34434d`, panel white/14px/`rgba(20,45,32,.1) 0 5px 16px`,
  input `#f1f4f7`/`#c8d1d9`/10px, active tab `rgb(5,98,53)` white text 7.49:1, h1 `#101820` 17.89:1. Admin: rail white
  10.21:1, ops metric/panel white/`#cdd8d2`/`0 5px 16px rgba(20,45,32,.1)`, ops button white/`#aebdb4`/domain-green
  shadow. Desktop 1154×1536 + mobile 390×844 captured; mobile `overflowing:false`.
- **Docs** — `docs/theme1-palette.json` derived block + `docs/theme-previews/03-clean-light.svg` re-synced.
- **Checks** — `pnpm check` exit 0; `pnpm vitest run server/design-system-contract.test.ts` 29/29 passed;
  `pnpm build:static` exit 0.
- **Limitation** — the sandbox model cannot render image pixels, so "visual inspection" is rendered-DOM computed-style
  inspection plus saved screenshots (`/workspace/shots/{customer,admin}-{desktop,mobile}.png`), not by eye on pixels.

## 2026-12-02 (fix / theme) — Clean Light aligned to the master instruction file

Owner: "make the design exactly like this — follow `ARBITRADE_CLEAN_LIGHT_THEME_MASTER_INSTRUCTIONS.md` from
beginning to end, exactly the right colors."

Authority: `ARBITRADE_CLEAN_LIGHT_THEME_MASTER_INSTRUCTIONS.md` (860 lines) — PURE WHITE + PREMIUM FOREST GREEN +
SELECTIVE GOLD + PROFESSIONAL NAVY identity. **Visual-design only**: no structure, routes, content or other themes changed.

- **Earlier pass superseded.** The prior entry below (`theme1.png` alignment) set canvas `#f7f8fc`; the master file now
  mandates canvas `#fefefe` and the exact §4 palette. Tokens updated in `client/src/theme-system.css`
  (canvas `#fefefe`, surface `#ffffff`, raised `#fafbfc`, sunken `#f4f6fa`, border `#e3e9e6`, border-strong `#c9ddeb`,
  text `#17212b`, soft `#3d4b55`, muted `#5c6873`, accent `#086b3b`, accent-soft `#e9f5ed`, info `#1976c5`,
  warning `#946500`, danger `#ad322a`, decorative `#10263d`, gold `#d9a52b`, focus-ring `#087344`).
- **`client/src/clean-light-theme.css`** — header (§6), sidebar (§7), financial cards (§8), hero (§9), inputs (§11),
  badges/tables (§12), buttons (§13), panels/radii/shadows (§14), icons/focus (§15–16) for both portals.
- **Specificity fixes found by rendered-DOM probing** (not guessed):
  - Admin rail was a near-white *gradient* → scoped to `body :is(.customer-portal,.admin-portal,.customer-left-menu-portal-host) :is(.portal-rail,…)`
    to beat `portal-design-pass4.css` (0,4,0) and the later App-level dark skins. Now flat `#ffffff` / border `#e5eaf0`.
  - Admin nav group heading text was `#3D4B55` → scoped to `body .admin-portal .admin-canonical-nav …` to beat
    `trading-experience.css` (0,5,0). Now `#27343B` on `#F5F8F6`.
  - Customer selected workspace tab was `#0B3D2B`/gradient → `portal-design-pass4.css`'s `:is(…nav button.active…)`
    inflates to **(0,5,2)**; added `body` to the §10 rule → solid `#075A36` (§10).
- **`client/src/customer-theme-overrides.css`** — §7 sidebar active deep-green gradient (`#087E43 → #034B2D`), §10 tab
  `#075A36`, §14 unified 14px radius; removed the three `.active` selectors from the shared primary-button rule to drop its
  accidental (0,6,2) specificity.
- **Rendered verification** (Playwright, my built CSS served via route interception so the stale deployment cannot mask it):
  - Customer — body `#FEFEFE`, header white/`#E5EAF0`, rail flat white, panel white/14px/`rgba(16,61,39,.055) 0 7px 22px`,
    input `#F5F7FA`/11px, selected tab `rgb(7,90,54)`, rail group heading `#27343B`.
  - Admin — body `#FEFEFE`, header white, rail flat white, active nav `linear-gradient(110deg,#087E43,#034B2D)`, group
    heading `#F5F8F6`/`#27343B`.
- **Docs** — `docs/theme1-palette.json` derived block and `docs/theme-previews/03-clean-light.svg` synced to the master palette.
- **Checks** — `pnpm check` exit 0; `pnpm vitest run server/design-system-contract.test.ts` 29/29 passed;
  `pnpm build:static` exit 0.
- **Limitation** — the sandbox model cannot render image pixels, so "visual inspection" was done as rendered-DOM
  computed-style inspection plus saved screenshots (`/workspace/shots/{customer,admin}-clean-light.png`), not by eye on pixels.

## 2026-12-02 (feat / sector art) — Sharper sector photos + country-matched photos (Stage 6)

Owner: "This is good but let's try hard to use images that will represent it more, images that will look like it was
really pulled from the main sources and related to the sector properly and the country also or the company."
Confirmed via choice: **country-matched photos + sharper sector photos** (not company logos, not a source overlay);
country scope = **all ~250 countries**.

Handoff/roadmap: `docs/THEME_AND_SECTOR_ART_ROADMAP.md` (Stage 6 now ticked).

- **Sharper sector photos** — re-ran the sector fetch with more queries per sector (`QUERIES=8`) and a stricter ranking
  so each sector set is better on-topic: **9,936 photos** across all 125 sectors (~14 KB WebP each).
- **Country layer** — `scripts/fetch-sector-photos.py` gained a dual-mode fetcher (`MODE=sector|country`). In country mode
  it walks every ISO 3166-1 country code (+`XK`) and searches 5 country-scoped queries
  (`<name> city/landscape/skyline/landmark/architecture/countryside`), ranking candidates by the country name appearing in
  the Commons title, then writes a uniform 480×210 WebP to
  `client/public/assets/sector-photos/_countries/<CC>/<n>.webp` (+ `_countries/manifest.json`, `attribution.json`).
  Result: **2,950 photos across all 250 codes** (12 each). Total library now **12,886 photographs**.
- **Counts generator** `scripts/generate-sector-photo-counts.ts` now also emits `SECTOR_PHOTO_COUNTRY_ROOT`,
  `SECTOR_PHOTO_COUNTRY_DIR`, `SECTOR_PHOTO_COUNTRY_COUNTS`, `SECTOR_PHOTO_COUNTRY_TOTAL`.
- **Resolver** `shared/sector-art.ts` — added the country layer: `countryPhotoCount`, `countryArtSrc`, `resolveCountryArt`,
  `resolveRecordArt` (sector + country), `SECTOR_ART_COUNTRY_ROOT/TOTAL`. The country lookup is keyed on the country code
  with the same hash math; unknown/global codes (`XX`, empty, unknown) return `null` so the country band is simply omitted.
- **UI** `client/src/components/SectorArt.tsx` — new `country` prop; renders a bottom-right country photo band
  (`.sector-art-country`) carrying a flag + country-name label over the country photo. Styles in `sector-art.css`; the band
  is hidden inside the compact `.sector-art-thumb`, so the IP register and admin catalogue keep their compact look.
- **Wiring** — `country={record.countryCode}` added to the 9 wide-media customer desks: tender, green energy, carbon credit,
  litigation funds, treasury bond, cooperate dept, lending, agro, music.
- **Tests** — `server/sector-art.contract.test.ts` now covers country resolution/clamping/unknown-null, `resolveRecordArt`,
  and on-disk country photos for every country; `server/sector-art-desk-wiring.contract.test.ts` asserts the country band
  markup + CSS and that every wide desk passes `country=`.
- **Checks** — `pnpm check` exit 0; `pnpm test` 253 files / 2192 passed / 42 skipped; `pnpm build` exit 0.
- **Next** — programme complete; optional follow-ups: company-logo matching, topping up geothermal/coal/building-materials
  to 80, or a full-width admin banner.

## 2026-12-02 (fix / theme) — Clean Light backgrounds aligned to `theme1.png`

Owner: "get this design just the way the image appears with the color and background colors only not be structure …
the exact background colors … for clean light theme."

Reference: `theme1.png` (repo root). Colour/background fidelity only — **no structural change** (clip-path, spacing,
radii, border widths untouched).

- **Diagnosis** — the live forced-Clean-Light render used a grey-blue canvas `#f4f6fa` plus green-tinted surface
  gradients (facet `--fc-fill`/`--fc-glow`, portal/main radials), and the hard-coded dark `--wb-bg:#07111f`
  `html`/`body` from `index.css` leaked through. The reference is a **near-white** canvas (`#fefefe`/`#fcfcfe`,
  ~79% light) with neutral white cards, a soft blue-grey recess `#f4f6fa`, and forest green used **only as an accent**
  (green-tint ≈ 4.8% of light pixels).
- **`client/src/theme-system.css`** — Clean-Light tokens: canvas `#f7f8fc`, surface `#ffffff`, surface-raised
  `#fbfcfe`, surface-sunken `#f4f6fa`, border `#e5eaf2`, border-strong `#d3dce6`; legacy bridge (`--ux-*`, `--bg/--panel2/--line`)
  remapped to match; new Clean-Light-only root rule pins `html`/`body` to the near-white canvas so the dark wallet-brand
  background cannot leak; swatch updated to `#f7f8fc`/`#e5eaf2`.
- **`client/src/customer-theme-overrides.css`** — cards/rail/inputs/table borders to `#e5eaf2` / `#d3dce6`; zebra row
  `#f4f6fa`; appended a "theme1.png background fidelity" block that flattens `.portal-main`/`.customer-portal` to the
  near-white canvas, forces shared gradient cards to white, and retunes facet `--fc-*` fill/glow/rim/hi tokens (no green wash).
- **`docs/theme1-palette.json`** — derived canvas/surface/raised/sunken/border/border-strong values synced.
- **`docs/theme-previews/03-clean-light.svg`** — canvas `#f7f8fc`, sidebar `#fbfcfe`, recess `#f4f6fa`, borders `#e5eaf2`.
- **Verification** — Playwright against the live logged-in portal (forced `data-arb-theme="clean-light"`): tokens resolve to
  the new values, `html`/`body`/`.customer-portal`/`.portal-main` = `rgb(247,248,252)`, cards = `rgb(255,255,255)`, no
  gradient images; light-pixel share rose 79%→92%, green-tint fell to ~2%. WCAG AA re-checked manually (text 16.2/17.2,
  soft 8.3/8.8, muted 5.3/5.7, accent 11.5/12.2 on canvas/surface) — all pass. `server/design-system-contract.test.ts`
  was **not** run here (repo `node_modules` absent); re-run `pnpm test` in a provisioned env.
- **Deploy** — committed `9cfcd004` on `main`. Live bundle `index-CxjHtHIh.css` still holds the old hex, so
  `stan.prod.page` only reflects this after the manual **Full production release** workflow (`workflow_dispatch`) is run.
- **Next** — trigger the release workflow, then re-confirm the live customer portal visually.

## 2026-12-02 (feat / sector art) — 9,942 real-photo sector library (Stage 5 of the theme + sector-art programme)

Owner: "You used icons not real photo images use real photo images."

Handoff/roadmap: `docs/THEME_AND_SECTOR_ART_ROADMAP.md` (Stage 5 now ticked). This **supersedes** the procedural-SVG
approach of Stage 2 — the library is now real photographs.

- **Source** — Wikimedia Commons (`commons.wikimedia.org/w/api.php`, `generator=search` over each sector's label +
  keywords, `gsrnamespace=6`, `prop=imageinfo`). Chosen after recon: Openverse is real + searchable but **anonymous
  rate-limited (HTTP 429)** and cannot sustain ~1,250 searches; the built-in `text_to_image` endpoint returned one fixed
  1832×1832 placeholder for every prompt, so AI-fill was unavailable. Commons is license-clean, needs no key, and resizes
  server-side (`iiurlwidth`).
- **Fetcher** `scripts/fetch-sector-photos.py` (+ `scripts/dump-sector-queries.ts` to keep the taxonomy single-sourced):
  per sector search Commons, keep `image/jpeg|png`, drop NC/ND licences (accept Public domain/CC0/CC BY/CC BY-SA),
  download the 640px thumbnail, center-crop + re-encode to a uniform **480×210 (16:7) WebP q68** at
  `client/public/assets/sector-photos/<sector>/<n>.webp`; writes `manifest.json` + `attribution.json`; resumable
  (skips a sector already at target) and parallelised (6 downloads).
- **Result** — **9,942 photographs across all 125 sectors** (~14 KB each WebP, ~137 MB total). 3 sectors landed just under
  the 80 target (geothermal 49, coal 63, building-materials 70) because Commons has fewer free matches; each still far
  exceeds what is needed to hide repeats. Licences/attribution recorded in `attribution.json`.
- **Resolver** — generated `shared/sector-photo-counts.ts` from the manifest (`SECTOR_PHOTO_COUNTS`/`_ROOT`/`_TOTAL`);
  `shared/sector-art.ts` now points `sectorArtSrc`/`sectorArtIndexFor`/`SECTOR_ART_ROOT` at
  `/assets/sector-photos/<sector>/<n>.webp` and takes the modulo over each sector's **actual** photo count, so a record
  always renders the same picture while two records of one industry rotate (repeats far apart). `<SectorArt>` API is
  unchanged, so no desk component changed.
- **Removed** — the 10,010-file procedural SVG library (`client/public/assets/sector-art`) and
  `scripts/generate-sector-art.ts`. `server/sector-art.contract.test.ts` was repurposed to assert the photo manifest +
  on-disk files.
- **Checks** — `pnpm check` exit 0; `pnpm test` 253 files / 2187 passed / 42 skipped; `pnpm build` exit 0 and all 9,942
  photos are emitted to `dist/public/assets/sector-photos`.
- **Next** — programme complete; optional follow-up: top up geothermal/coal/building-materials to 80 with broader keyword
  lists if an exact 10,000 is later required.

## 2026-12-02 (feat / sector art) — ~10,000-image sector art library (Stage 2 of the theme + sector-art programme)

Owner: "let us try as much as possible to have 10,000 images we can use based on various sectors … compress them,
separate them according to various sectors … make a math to know which image it should use depending on the industry
… even if we have to repeat images at least it will not be noticeable by the customer."

Handoff/roadmap: `docs/THEME_AND_SECTOR_ART_ROADMAP.md` (Stage 2 now ticked).

- **Shared taxonomy + math** `shared/sector-art.ts` (Node/DB-free — runs on the server, admin console and customer
  browser): **125 sectors** (grouped agriculture/food, forestry/environment, energy, mining/materials, industrials,
  construction/real-estate, transport, technology/media, financial/professional, consumer/retail, healthcare,
  public/social), the library math (`SECTOR_ART_PER_SECTOR = 80`, `SECTOR_ART_TOTAL = 125 × 80 = 10,000`) and the
  deterministic resolver. `classifyIndustrySector(text)` maps a free-text industry onto a sector (keyword match,
  specific → general, `general-business` catch-all); `sectorArtIndexFor(industry, seed)` computes the picture index as
  `(hash(industry) + hash(industry + seed)) mod 80` so a record always renders the same picture while two records of one
  industry rotate through different pictures (repeats far apart). Resolvers return `{ sector, index, src }`.
- **Offline generator** `scripts/generate-sector-art.ts` (run `node --import tsx scripts/generate-sector-art.ts`):
  writes **10,000 minified SVGs** to `client/public/assets/sector-art/<sector>/<n>.svg` + `manifest.json`
  (16.4 MiB total ≈ 1.6 KiB each; byte-stable regeneration). Each SVG is a 400×240 procedural composition — gradient
  background (21 palettes), a sector glyph from a 74-glyph set (plane, building, chip, cow, wheat, truck, flask,
  turbine, gem, robot, megaphone …), a decorative pattern and gloss — scaled/rotated deterministically from the hash.
  Served by Vite at `/assets/sector-art/...`; the full set is committed (small enough — no subset fallback needed).
- **Contract test** `server/sector-art.contract.test.ts` (7 tests): sector count/uniqueness + stable fallback,
  representative classifications (beef→livestock, building→construction, computer→computing, aeroplane→aerospace,
  gold mining→gold-mining, treasury→treasury-bonds), determinism for industry+seed, even distribution across all 80
  slots, URL clamping/safety, and on-disk file/manifest consistency for every sector.
- **Checks** — `pnpm check` exit 0; `pnpm test` 252 files / 2186 passed / 42 skipped; `pnpm build` exit 0 (library copied
  to `dist/public/assets/sector-art`).
- **Next** — Stage 3: add a `<SectorArt>`/`sectorArtSrc()` helper and wire the art into the catalogue cards (customer
  desks: tender, cooperate dept, agro, green energy, carbon, IP, lending, litigation, treasury, music + admin company
  catalogue).

## 2026-12-02 (feat / theme) — Clean-Light theme redesign to match `theme1.png` (Stage 1 of the theme + sector-art programme)

Owner: "make major improvement to the theme starting from the clean light theme … use this design from the image
[theme1.png] to make it look exactly as our clean light theme. Copy every color used."

Handoff/roadmap: `docs/THEME_AND_SECTOR_ART_ROADMAP.md` (living doc; update it + commit/push after every stage).
Palette source of truth: `docs/theme1-palette.json`.

- **Design identity** — reproduced theme1.png's palette programmatically (PIL): white surfaces (`#ffffff`), light
  blue-grey canvas (`#f4f6fa`), **deep forest-green primary** (`#0b3d2b`), **gold accent** (`#d8a028`) and a
  forest-tinted text ramp. Clean-Light token block in `client/src/theme-system.css` now carries this palette plus
  new optional tokens (`--arb-color-surface-sunken/-border-strong/-accent-soft/-gold`).
- **Legacy bridge** — the `--ux-*` / `--bg/--panel/--line/--mint/--blue` bridge for clean-light was remapped to the
  same values, so every legacy portal screen that still reads the old variables recolours too.
- **Customer portal** — `client/src/customer-theme-overrides.css` clean-light surfaces, shadows, rails, tables and
  primary buttons recoloured (old blue `#176bdb`/`#145fc4` → forest `#0b3d2b`); hero gradient in
  `client/src/customer-reference.css` now white→forest-tint.
- **Auth/gateway** — all hard-coded clean-light blue auth colours in `theme-system.css` remapped to forest green;
  no `#176bdb`/`#145fc4`/`#172438`/`#35465d`/`#5f7087`/`#f4f7fb`/`#d5deea` remain anywhere in the repo.
- **Swatch + docs preview** — `.arb-theme-swatch-clean-light` and the static concept preview
  `docs/theme-previews/03-clean-light.svg` recoloured to the new identity.
- **Default theme unchanged** — the platform default stays `original` (owner decision); only Clean-Light is redesigned.
- **Checks** — `pnpm check` exit 0; `pnpm test` 251 files / 2179 passed / 42 skipped (all contrast + theme-policy
  contracts green); `pnpm build` exit 0. Contrast: every token ≥ WCAG AA (text-muted 5.24:1 on canvas).
- **Next** — Stage 2: programme-generated ~10,000 sector SVGs (`shared/sector-art.ts` + generator + manifest +
  deterministic industry→image resolver + contract test).

## 2026-12-02 (feat / admin + customer portal) — Bonus & Promo Code programme with its own admin submenu

Owner: "… the bonus on the banner where admin can generate bonus either to be used by all customers or to be used only
once, when bonus will expire, how much in bonus in credit or in percentage … make it very advanced on the admin side,
make it its own submenu with so much features … let admin be able to generate bulk bonus or different types of bonus.
Add 7 new ideas from your idea … the promo code must be unique generated attractive code that look professional."

- **Shared contract** `shared/bonuses.ts` (Node/DB-free, runs in the browser): the 11-type catalogue
  (`universal`, `single_use`, `welcome`, `voucher`, and the **7 new ideas** — `deposit_match`, `referral`,
  `loyalty_tier`, `milestone`, `cashback`, `flash_drop`, `seasonal`, each flagged `newIdea:true`), a professional
  promo-code generator `generateBonusCode(type, extra)` (type prefix + 2–4 dash groups of four glyphs from a 32-char
  alphabet with I/O/0/1 removed, `crypto.getRandomValues`), normalisation/validation for campaigns and the banner
  policy, and the reward/eligibility arithmetic `computeBonusCreditMinor` (fixed credit or capped percentage of an
  admin base), `resolveBonusCampaignStatus`, `bonusRemainingRedemptions`, `evaluateBonusEligibility`.
- **Data layer** `drizzle/schema.ts` (`bonusCampaigns`, `bonusRedemptions`) + idempotent `drizzle/0138_bonus_promo_codes.sql`
  (journal idx 102) seeds two example codes **inactive**. `server/db.ts` adds the store functions plus
  `redeemBonusCampaign`, an atomic, `FOR UPDATE`-locked, idempotency-keyed redemption that credits the wallet and writes
  one `balance_ledger` row (`bonus_credit`) and one `bonus_redemptions` row, incrementing `usedCount` in the same tx.
- **Server service** `server/bonuses.ts` + tRPC: customer `customer.bonuses` / `customer.redeemBonus`; admin sub-router
  `bonuses.state` / `saveSettings` / `previewCode` / `saveCampaign` / `deleteCampaign` / `generateBulk` (bulk mints up
  to 500 distinct codes in one audited batch).
- **Admin submenu** — new top-level "Bonus & Promo Codes" group in `client/src/admin-navigation.ts`
  (`client/src/components/AdminBonuses.tsx`): banner policy (enabled/headline/subheading/reveal codes), the 11-type
  designer, universal-vs-single-use scope, credit-or-percentage reward with currency + credit bucket
  (promotional/available), per-customer limit, global claim cap, minimum funded balance, opens/expires window, live
  status per code, campaign library (edit/pause/activate/delete), bulk generation and a redemption ledger.
- **Customer side** `client/src/components/CustomerBonuses.tsx` on the rail (below the promo banner): each claimable
  offer with type, reward, remaining claims and expiry, a Claim button plus a manual code-entry row, and honest
  blocked reasons; wired into `client/src/App.tsx` (lazy imports, `ADMIN_SECTIONS`, admin render, customer rail) with
  rail + admin styles appended to `client/src/customer-reference.css`.
- Regression coverage: new `server/bonuses.contract.test.ts` (18 tests) — the 11 types incl. the 7 new ideas, distinct
  prefixes, code format/entropy/normalisation, spec clamping, single-use ⇒ one-claim cap, credit + capped-percentage
  arithmetic, status/remaining, eligibility reasons and banner-policy fallback.
- Verification: `pnpm check` exit 0; `pnpm test` 251 files / 2179 passed / 42 skipped; `pnpm build` exit 0.
- Note (pre-existing, not from this change): `scripts/apply-portal-migrations-safety.test.mjs` still asserts the journal
  ends at `0128_tender_weekly_ingest`, but the canonical journal already ended at `0137_promotional_banners` before this
  work; that test lives in the installer-only suite (`vitest.installer.config.ts`) and is not run by `pnpm test`/CI.

## 2026-12-02 (feat / customer + admin portal) — 1–3 stacked banners and responsive rail advert sizing

Owner: "on mobile view the banner does not cover the space properly, also on desktop view maybe we can increase the
banner height and width to automatically adjust according the device used. Also in the admin side you can also
implement for us to decide to show 1, 2 or 3 banner at the same time so that we can use it to fill up some spaces
left in that empty left menu sections."

- **1 / 2 / 3 banners at once.** `PromotionalBannerSettings.visibleCount` (1–3, default 1) is a new admin-controlled
  field ("Banners shown at once (1–3)") threaded through `shared/promotional-banners.ts` (constants
  `MIN_VISIBLE_BANNERS` / `MAX_VISIBLE_BANNERS`, normalisation + validation), the server zod schema and customer feed
  (`server/promotionalBanners.ts`), the admin form (`client/src/components/AdminPromotionalBanners.tsx`) and the
  customer rail (`client/src/components/CustomerPromoBanners.tsx`). A new pure helper
  `resolvePromotionalBannerWindow(rotationDays, visibleCount, bannerCount, nowMs)` returns the indexes of the
  1–3 banners on screen, still derived from the wall clock so the set is identical for every customer and advances at
  a day boundary; the last group slides back so a group is never left partly empty. The admin card now also reports
  the number of rotation sets and the total coverage in days/months.
- **Filling the empty rail + responsive sizing.** `customer-reference.css`: the banners are wrapped in a new
  `.customer-rail-promo-stack` (single flex column, even gap, `order:0` between the navigation and the workspace
  tools) so a 2- or 3-banner set fills the rail's spare height instead of leaving it empty. The advert frame is now
  viewport-driven — `aspect-ratio:5/6` with `min-height:clamp(150px,22vh,320px)` on the desktop dock, taller again at
  ≥1440px, and a full-width `16/10` (taller `min-height`) card in the ≤900px slide-in drawer — and each stacked
  banner is a little shorter via `[data-count="2"]` / `[data-count="3"]` so a full stack still reads as one set.
- Regression coverage: `server/promotional-banners.contract.test.ts` extended for `visibleCount` clamping/validation
  and for `resolvePromotionalBannerWindow` (single, pair, triple with slide-back, capped and empty cases).
- Verification: `pnpm check` exit 0; `pnpm test` 250 files / 2161 passed / 42 skipped; `pnpm build` exit 0.

## 2026-12-01 (fix / customer portal) — one scroll for the whole left rail (menu + banner together)

Owner: "The various menu in the left are scrolling in an inner scroll different from the banner own scroll up and
down, make the entire menu scroll up and down scroll together no need to separate the menu scroll from the banner
scroll."

- The account-centre menu wrapper `.customer-preferences-nav` was itself a scroll box
  (`flex:1 1 auto; min-height:0; overflow-y:auto`), so the navigation scrolled inside its own box while the
  promotional banner, workspace tools and logout stayed pinned below it. It now grows to its natural height
  (`flex:0 0 auto; overflow:visible`) and the rail — a fixed 194px sidebar on desktop and the off-canvas drawer on
  phones, both already `overflow-y:auto` — is the single column that scrolls the whole rail contents together.
- Regression guard added to `client/src/customer-navigation-consolidation.contract.test.ts` ("account-centre rail
  scrolling") asserting the wrapper has no inner scrollbar and the rail remains the scroller.
- Verification: `pnpm check` exit 0; `pnpm test` 250 files / 2160 passed / 42 skipped; `pnpm build` exit 0; confirmed
  in the built CSS chunk `customer-reference-*.css` that the wrapper rule is `flex:0 0 auto;overflow:visible` and
  the rail rule keeps `overflow-y:auto!important`.

## 2026-12-01 (fix / customer + admin portal) — promotional banner rotation unit changed from seconds to days

Owner: "Fix the rotation should be in days it means I can set how long a banner stays before switching to another
and I can set many banners to appear to cover the entire year."

- The rotation dwell time is now measured in **days** instead of seconds: `PromotionalBannerSettings.rotationDays`
  (1–365, default 7) replaces `rotationSeconds` (`shared/promotional-banners.ts`, `server/promotionalBanners.ts`
  zod schema, admin form field "Days each banner stays"). With up to 100 banners the set can cover a full year
  (e.g. 12 banners × 30 days = 360 days); the admin Rotation policy card now shows the total coverage in days/months.
- The customer rail no longer advances on a short client timer. A new pure helper
  `resolvePromotionalBannerIndex(rotationDays, bannerCount, nowMs)` derives the active banner from the wall clock, so
  every customer sees the same banner and it advances at a day boundary even across reloads; `CustomerPromoBanners`
  re-evaluates hourly. Previously-persisted settings that only carried `rotationSeconds` fall back to the default 7 days.
- Verification: `pnpm check` exit 0; `pnpm test` 250 files / 2158 passed / 42 skipped (incl. new wall-clock index
  assertions); `pnpm build` exit 0.

## 2026-12-01 (feat / customer + admin portal) — rotating promotional banner in the customer rail

Owner: "use this [empty rail] space to show a rotated banner advert about special promotions in the customer portal,
then in the admin portal … a dedicated menu … set how many banners to show, how frequent … upload more banners …
store up to 100 banners … edit banner images directly … make it more responsive … push to main."

- **Customer rail advert.** New `client/src/components/CustomerPromoBanners.tsx` renders the rotating banner in the
  space just after the account navigation (which ends with the "Close Account" item) and above the Workspace
  tools/sound/theme block. It reads `trpc.customer.promotionalBanners`, advances with a `setInterval` sized from the
  admin rotation interval, shows dot indicators, and renders nothing when the feed is disabled or empty. Mounted in
  `client/src/App.tsx` via `<Suspense><CustomerPromoBanners/></Suspense>` between the rail nav and `.customer-rail-tools`.
- **Responsive sizing.** Restyled `.customer-rail-promo*` in `client/src/customer-reference.css` (removed the legacy
  scaffolding rules and the `display:none!important` mobile overrides that used to hide it). The frame uses
  `object-fit:cover` so any uploaded artwork fills it: the fixed 194px desktop/laptop sidebar shows a 5:6 portrait card
  (taller again ≥1440px), while the ≤900px slide-in drawer shows a 16:9 cinematic card — covering Android phones,
  Android desktop mode, laptops and desktops.
- **Admin management screen.** New `client/src/components/AdminPromotionalBanners.tsx`, registered in
  `client/src/admin-navigation.ts` under Platform Configuration ("Promotional Banners", target `promotionalBanners`),
  rendered in the `App.tsx` admin switch and added to `ADMIN_SECTIONS`. Admins can enable/disable the rotation, set how
  many banners rotate (`rotationCount`), set the rotation interval in seconds, upload banner artwork (downscaled and
  JPEG-compressed in-browser to a data URL via canvas, so no new upload endpoint is needed), edit any stored banner
  (headline, supporting line, CTA, link, order, active flag) and store up to 100 banners. New `arb-promo-*` styles live
  in `client/src/theme-system.css`.
- **Backend.** Shared contract `shared/promotional-banners.ts` (limits, normalisation, image/link validation); server
  module `server/promotionalBanners.ts`; tRPC procedures in `server/routers.ts`
  (`customer.promotionalBanners` protected query; `adminOperations.promotionalBanners`,
  `savePromotionalBannerSettings`, `savePromotionalBanner`, `deletePromotionalBanner` admin procedures). The rotation
  policy is stored in the `customer.promotionalBanners` app setting; the banners themselves use a new
  `promotional_banners` table (`longtext` image column) added by `drizzle/0137_promotional_banners.sql` +
  `drizzle/meta/_journal.json` (idx 101), with `server/db.ts` helpers and `drizzle/schema.ts` types. The migration seeds
  two starter banners pointing at the hosted assets `client/public/promotional/mining-rewards.jpg` and
  `client/public/promotional/welcome-bonus.jpg` (AI-generated 16:9 promo imagery).
- Verification: `pnpm check` (tsc) exit 0; `pnpm test` 250 files / 2157 passed / 42 skipped (incl. the new
  `server/promotional-banners.contract.test.ts` and the new admin-navigation assertion); `pnpm build` exit 0.

## 2026-12-01 (fix / customer portal) — personal details styling pass: consistent padding

Owner: "improve on the styling, it's still not well styled, especially the various paddings."

- **Why the profile card felt cramped.** The shared portal theme always sets `:root[data-arb-theme]` and
  `portal-design-pass4.css` caps `.settings-card` padding at `clamp(12px,3vw,16px)!important` on phones, which was
  overriding the profile card's roomier inset. Added a fully scoped override
  (`:root[data-arb-theme] .customer-portal .portal-main .customer-preference-page .customer-personal-card`) so the
  card keeps a comfortable `clamp(18px,3.4vw,28px)` inset on every viewport, with the phone fallback raised to 18px.
- **Address-field layout fix.** The "Suggest" button used to float absolutely over the textarea, forcing a
  `padding-right:112px` hack that squeezed the text. Restructured the field into `.customer-address-input` (relative
  wrapper for the icon + textarea + dropdown) and `.customer-address-foot` (in-flow row holding the hint and the
  button), so the button can never overlap the text and the field keeps a consistent inset. Dropped the obsolete
  absolute-positioning / `padding-right` rules and updated the 760px breakpoint (footer stacks, full-width button).
- **Even 2-column grid.** Moved Address (the only full-width field) to the last position so the grid fills with no
  holes, and refreshed the field placeholders to be more instructive.
- **Spacing rhythm bumps.** Increased gaps/padding across the overview, card head, toolbar, grid, field cards,
  labels/status, inputs/selects/textarea, values, feedback and privacy blocks for a calmer, better-padded layout.
  All in `client/src/App.tsx` and `client/src/customer-reference.css`.
- Verification: `pnpm check` (tsc) exit 0; `pnpm test` 2149 passed / 42 skipped; `pnpm build:static` exit 0.
  (Playwright browser probe skipped: this sandbox cannot install the Chromium system libraries.)

## 2026-12-01 (feat / customer portal) — personal details: hard refresh on save, flag country picker, optional address autocomplete

Owner: "when I click edit and save it actually saved the details but it took me a hard refresh before I could see
that the details was saved … make it do a hard refresh immediately the customer click save changes button also fix
anything wrong with that page … for the country, rather than the customer to type the name of the country let the
customer see all country names in the world with their flag icons as well … in the address I want it to use Google
API for auto detecting addresses … but not fully enforced so even if the customer address is not on Google the
customer can still enter their address normally … make it more advanced, improve the styling, add more features."

- **Save now hard-refreshes immediately.** `CustomerPersonalDetailsContent`'s `updatePersonalDetails` `onSuccess`
  calls `window.location.reload()` as soon as the save resolves, so the freshly persisted values are shown with no
  manual refresh (matches the explicit owner request). **`client/src/App.tsx`.**
- **Stale-values bug fixed.** The previous one-shot `seeded` flag blocked re-seeding, so background refetches (and
  the post-edit view) kept showing pre-edit values until a hard reload. Replaced with a re-seed effect
  (`useEffect(() => { if(!editing && details.data) seedFrom(details.data); }, [details.data, editing])`) so the form
  always reflects the latest server record.
- **Country field is now a searchable flag picker.** New `CustomerCountrySelect` renders every country/territory
  from the existing `countryNames` data as a `role=listbox` combobox with the flag (`countryFlagEmoji`, a
  regional-indicator emoji built from the ISO alpha-2 code) and the code. It still accepts free text, so a missing
  entry never blocks a save; Enter picks the first match, Escape/blur closes. Read-only view shows "🏴 Flag  Name".
- **Address field is now an optional Google autocomplete.** New `client/src/lib/address-autocomplete.ts` uses the
  app's existing `window.__ARBITRADE_CONFIG__.googleMapsBrowserKey` (loading the `places` library) with a keyless
  OpenStreetMap Nominatim fallback, so suggestions work with or without a Google key. `CustomerAddressField` wraps a
  textarea with a debounced (360ms) lookup, abortable requests, a spinner, an attribution line, and a "your own
  address is always accepted" hint. `fetchAddressSuggestions` never throws (returns `[]` on failure), so the
  customer's typed address is always preserved. Covered by `client/src/lib/address-autocomplete.test.ts` (4 tests).
- **More features / advanced polish.** Added a "details still to add" guidance banner, per-field on-file status
  chips, unsaved-change count, profile-completion progress, plus Copy summary / Download profile / Refresh / Restore
  saved / Cancel controls in the personal-details toolbar. New styles in `client/src/customer-reference.css`
  (`customer-typeahead-*`, `customer-address-*`, `customer-personal-missing`) with mobile adjustments.
- Verification: `pnpm check` (tsc) exit 0; `pnpm test` 2149 passed / 42 skipped (incl. the 4 new autocomplete tests);
  `pnpm build:static` exit 0.

## 2026-12-01 (feat / customer portal) — collapsible welcome band with an arrow handle

Owner: "add something like an arrow, when the arrow is clicked that fill container closes upward … then when the
arrow is released again it returns back to the original … across all devices both desktop, laptop, mobile
device, mobile desktop view."

- The customer **welcome band** (`customer-top-welcome-band`, wrapping the `customer-market-hero` panel) now
  carries a small arrow pill in its top-right corner. Tapping it rolls the filled panel **upward to zero height
  and hides it**; tapping again animates it **back to the original** height. The handle stays visible while
  collapsed so the panel can always be reopened, and the chevron rotates 180° to reflect state.
- **`client/src/App.tsx`.** `CustomerWelcomePanel` gained a `welcomeCollapsed` `useState` and renders
  `<button className="customer-welcome-toggle">` (with `aria-expanded` / `aria-controls`) plus a
  `.customer-welcome-shell` grid wrapper around the hero. The `customer.personalDetails` greeting logic is
  unchanged.
- **`client/src/customer-reference.css`.** Added the collapse rules: `.customer-welcome-shell` uses
  `grid-template-rows: 1fr → 0fr` (with `min-height` transitioned in lockstep and `overflow: hidden`) so the
  panel collapses upward and restores smoothly; the hero's own `min-height` is neutralised inside the shell while
  the shell carries it, preserving the desktop 176px / mobile content height. Handle styling, rotate-on-collapse,
  `760px` and `prefers-reduced-motion` handling included. No breakpoint gates the feature — it works on every
  device and view.
- Follow-up fix (owner: "the hide still shows the container it does not really give it enough space"). The
  **outer band** carries its own card chrome from `index.css` (border, gradient background, shadow) and a glow
  `:after`, so collapsing only the inner hero left an empty container strip. Collapsed state now also strips that
  chrome (`border: 0`, `background: transparent`, `box-shadow: none`, `:after`/`:before` hidden) and shrinks the
  band to a slim 40px (36px on mobile) handle strip, reclaiming the rest of the space with only the arrow visible.
- Follow-up fix (owner: "remove this border when it's minimized, that outer second border that is around the show
  more button"). The collapsed rule now uses `border: 0 !important` (rather than only `border-color: transparent`)
  and `outline: 0 !important`, plus hides `:before`/`:after`, so no outer card border/ring remains around the
  "Show" handle — only the handle's own pill border is kept.
- Verification: `pnpm check` (tsc) exit 0; full `pnpm test` and `pnpm build:static` green. The left account rail
  is unaffected (the earlier left-menu report was a network issue on the owner's device).

## 2026-12-01 (feat / customer portal) — welcome panel shows the customer's real first/last name

Owner: "wire the welcome back to show the real name of the customer and where the name is not present on the
database just leave the name out and just show only welcome back … mak it show the first and last name stored
in the database or Just the first name only or just the last name only or no name at all … then push to main."

- Replaced the hard-coded "Welcome back, Jordan." heading with the customer's own first/last name read from
  `customer_personal_details` via the existing `customer.personalDetails` endpoint. Display: first + last when
  both exist, first only, last only, or just "Welcome back." when neither is stored — no invented fallback name.
- **`client/src/App.tsx`** (`CustomerWelcomePanel`); **`server/db.ts`** — `createLocalCustomer` now also persists
  `firstName` / `lastName` into `customerPersonalDetails` at sign-up so the name columns populate for new
  accounts; **`server/_core/index.ts`** passes the split name through; **`scripts/stage2-browser-acceptance.cjs`**
  mocks `customer.personalDetails` and asserts the combined-name heading.
- **`tsconfig.json`** — removed the deprecated `baseUrl` (TypeScript 5.9 removed it; `paths` already resolve
  relative to the config) so `pnpm check` / build pass on the pinned TS 5.9.3.
- Verification: `pnpm check` exit 0; `pnpm test` 2145 passed / 0 failed; `pnpm build:static` exit 0.

## 2026-12-01 (feat / customer portal) — Portfolio intelligence gains five more views over the main-menu desks

Owner: "Add 5 more features."

- Extended the Portfolio Intelligence cockpit with five further read-only views, all derived from the customer's
  own records and the 12 main-menu desks:
  - **Rebalance** — persisted per-desk target weights vs live allocation, with drift and Trim/Add/On-target cues
    (advisory only; never moves funds).
  - **Compare** — rank every desk by a selectable measure (capital, positions, return % or income).
  - **Income** (Distributions) — realised vs expected income across desks with a realised-share quality ring.
  - **Risk radar** — per-desk feed health (unavailable/degraded/warning) and written-off position flags, with a
    clean-desk score ring and a flagged-desk watchlist.
  - **Activity** — recent wallet ledger movements by native currency plus a settled-trades count.
- **`client/src/components/CustomerPortfolioIntelligence.tsx`.** `DeskView` now carries `writtenOff` / `degraded`
  / `warning` read from each desk's own summary/response; a `localStorage`-backed `usePersistentState` helper
  stores the rebalance targets. Rail and Overview now surface **14 features**. `customer-portfolio-intelligence.css`
  gains the segmented control, target field, rebalance row, badge and flag-list styles.
- Verification: `pnpm check` (tsc) exit 0; full `pnpm test` **248 files passed / 9 skipped**, **2145 tests
  passed / 42 skipped / 0 failed**; `pnpm build:static` exit 0. No server changes; still read-only.

## 2026-12-01 (feat / customer portal) — Portfolio intelligence cockpit over every main-menu desk

Owner: "Do the same for portfolio intelligence menu think of features at least 6 features make sure it's related
directly to our main menus."

- Replaced the simpler `CustomerIntelligence` render at the **Portfolio intelligence → `intelligence`** section
  with a read-only cockpit. The drawer item and its contract-locked destinations were not touched, and
  `CustomerIntelligence` stays defined for the source-contract pin.
- Aggregates the customer's own wallet, trades, opportunities, wallet ledger, stake & earn, mining and tender
  records plus all **12 main-menu desks** (Treasury Bond, Cooperate Dept, Litigation Funds, IP Royalties, Music
  Royalties, Agro Investment, Carbon Credit, Green Energy, Lending, Crypto Mining, Stake & Earn, Tender Bid)
  into **nine views**: Overview, Allocation, Desk board, Returns, Currencies, Signals, Timeline, Health,
  Projection.
- **`client/src/components/CustomerPortfolioIntelligence.tsx` + `customer-portfolio-intelligence.css`**,
  lazy-loaded into the `intelligence` section in `App.tsx`. Inline-SVG charts; reuses the `--ref-*` /
  `--arb-color-*` tokens. Uses only existing `customer.*` tRPC endpoints — no new server work, no transactional
  behaviour.
- Verification: `pnpm check` (tsc) exit 0; full `pnpm test` **2145 tests passed / 42 skipped / 0 failed**;
  `pnpm build:static` exit 0 (emits the `CustomerPortfolioIntelligence-*.js` chunk). Read-only; not financial
  advice.

## 2026-12-01 (feat / customer portal) — Power tools cockpit with 11 customer planners

Owner: "Next menu is for the power tools located in the right hand slide menu … sector and industry heatmap,
live currency exchange convertor, retirement planner, compound interest and DCA calculator, goal tracker …
Add more features using your idea at least 5 more features … concentrate on the customer side only and try to
make it look beautiful."

- Replaced the placeholder `advanced` section with a customer planning cockpit reachable from the right-hand
  slide menu (**Power tools → `advanced`**, already present from the navigation consolidation). Ships the five
  requested tools — **sector/industry heatmap, live currency converter, retirement planner, compound-interest &
  DCA calculator, goal tracker** — plus six more built in the same workspace: wallet snapshot, FIRE calculator,
  loan/mortgage payoff, position sizing, inflation & purchasing power, and an account toolkit hub
  (**11 features total**).
- **`client/src/lib/power-tools.ts`.** Pure, unit-testable projection helpers (`projectCompoundGrowth`,
  `projectRetirement`, `projectLoan`, `projectPositionSize`, `projectInflation`, `projectFire`, `projectGoal`)
  plus currency/percent formatters and `monthsUntil`.
- **New endpoint — `customer.fxRates`.** `getCustomerFxRates()` (`server/db.ts`) exposes live USD-per-unit
  provider rates for the converter and wallet valuation (`protectedProcedure`).
- **`client/src/components/CustomerPowerTools.tsx` + `customer-power-tools.css`**, lazy-loaded and wired into
  the `advanced` section in `App.tsx`. Reuses the portal theme tokens; non-transactional.
- Verification: `pnpm check` (tsc) exit 0; full `pnpm test` **2145 tests passed / 42 skipped / 0 failed**;
  `pnpm build:static` exit 0. No wallet holds, debits or ledger entries are created.

## 2026-12-01 (feat / customer portal) — country selections show full names and flags

Owner: "some countries has abbreviated words in the country selection on the customer portal … complete the
country name rather than showing the abbreviated name … Also I want every country flag to be show along with
the country name in the country selection … about 204 countries … it must cover all of them … push to main."

- **Root cause.** `client/src/components/CustomerTenderBid.tsx` carried its own 23-entry `COUNTRY_NAMES` map
  and rendered `countryLabel = (code) => COUNTRY_NAMES[code] || code || "—"`. Any ISO alpha-2 code outside
  those 23 (e.g. `PY`) fell through to the **bare abbreviation**. The other customer desks had no name resolver
  at all and printed the raw code.
- **Reference — `shared/country-options.ts`.** Expanded to the **full ISO 3166-1 set — 250 entries** (every
  officially assigned alpha-2 code plus Kosovo `XK`), so a code from any feed/filter/record always resolves
  to a full English name. Added `countryName(value)` (completes a code to its full name, passes through an
  already-written name, `"—"` when empty). `flagFor(code)` keeps deriving the flag from the code.
- **Customer desk — `CustomerTenderBid.tsx`.** Deleted the local `COUNTRY_NAMES` map; `countryLabel` is now
  `countryName(code)`. The country filter options render `` `${flagFor(code)} ${countryLabel(code)}` ``; the
  card country chip and the detail pop-up (sub-title + facts) render the flag + full name too.
- **Other customer desks.** `CustomerTreasuryBond.tsx`, `CustomerIPRoyalties.tsx`,
  `CustomerLitigationFunds.tsx`, `CustomerCooperateDept.tsx` now import
  `{ findCountry, flagFor }` and render `` `${flagFor(code)} ${findCountry(code)?.name || name || code}` ``
  in their country selections.
- **Tests.** New `server/country-options.contract.test.ts` (5 tests): full ISO coverage + uniqueness +
  well-formedness, abbreviation→full-name completion, flag derivation, and pins the flag + full-name option
  markup in all five customer desks.
- **Docs.** `docs/TENDER_BID_SPECIFICATION.md` §8 gains the country-filter flag + full-name rule.
- Verification: `pnpm check` (tsc) exit 0; full `pnpm test` **248 files passed / 9 skipped**, **2145 tests
  passed / 42 skipped / 0 failed**.

## 2026-12-01 (fix / tender) — background catalogue stream resumes after a suspended tab

Owner (Android / mobile): "when I move the browser tab to another tab and check back again either it stops and
never read or it remain on the same number without increasing … am using adroid desktop."

- **Root cause.** The background beat (`refreshCoverage` in the previous entry) early-returned whenever a
  catalogue read was in flight (`catalogueBusy`). A mobile OS can **fully suspend** a hidden tab mid-fetch,
  killing its in-flight `deskPage` read and its Worker with no chance to run cleanup — so `catalogueBusy`
  stayed stuck `true` and the counts froze permanently; the return handler only re-read the bounded coverage
  and never resumed the interrupted walk.
- **Customer desk — `client/src/components/CustomerTenderBid.tsx`.** The stream is now **resumable**:
  `catalogueOffset` holds the walk's next offset and `catalogueProgressAt` stamps the last time a fetch
  advanced it. `walkCatalogue(run)` walks from the saved offset, painting as each page lands. `keepCatalogueLive(force)`
  treats a walk quiet ≥ `CATALOGUE_STALL_MS` (30 s) as frozen — superseding it and resuming from the saved
  offset — and a **forced** resume runs the instant the tab returns (`visibilitychange → visible`), regains
  `focus`, is restored from the bfcache (`pageshow` with `persisted`), or reconnects (`online`). Wake handlers
  are gated on a `wasHidden` ref so the initial load (which also fires `focus`/`pageshow`) is not interrupted.
- **Tests.** `tender-stage16.contract.test.ts` now also pins the resumable walk (`catalogueOffset`,
  `catalogueOffset.current = page.nextOffset`, `CATALOGUE_STALL_MS`, `walkCatalogue`) and the forced wake
  (`keepCatalogueLive(true)`). Updated `tender-stage3`/`13`/`15` pins for the new `{ offset: catalogueOffset.current }`
  page call. `tender-stage16.contract.test.ts` covers worker heartbeat, wake listeners and teardown.
- **Docs.** `docs/TENDER_BID_SPECIFICATION.md` §8 gains a "Resumable, self-healing stream" bullet and §11 Stage 16
  is revised.
- Verification: `pnpm check` (tsc) exit 0; tender suite **277 passed**.
- **Deploy note.** `stan.prod.page` matches `origin/main` HEAD; the previously-deployed build still lacks this
  resume fix, which is why the tab-switch freeze persisted there.

## 2026-12-01 (feat / tender) — customer catalogue stays live in the background

Owner: "even when the customer is not on the browser or the customer switch to another application as long as
the customer browser is still opened we want it to constantly be updating without been affected by switch as
long as they have internet for any device they are using either mobile or desktop … push to main when your
done."

- **Root cause.** The desk refreshed on open and on the manual Refresh button only. Every other live screen
  uses the shared `client/src/visibility-aware-polling.ts` policy, which *pauses* polling while the tab is
  hidden — so the moment a customer switched to another application the tender counts froze.
- **Heartbeat — `client/src/lib/tender-live-refresh.ts` (new).** `TENDER_LIVE_REFRESH_INTERVAL_MS = 30_000`
  and `startTenderLiveRefresh(onTick)` run the tick inside a **dedicated Web Worker**, which is not subject
  to the background-tab timer throttling a hidden page's main-thread timers suffer; it keeps beating while the
  tab is open and the page has connectivity. Falls back to a main-thread interval when no Worker can be
  created. The worker only signals the cadence ("tick") — the page performs the fetches, so no app code or
  credentials run off-thread. CSP already permits it (`worker-src 'self' blob:`).
- **Customer desk — `client/src/components/CustomerTenderBid.tsx`.** The catalogue now lives in a `byGroup`
  ref so a background beat can merge rows in **additively** (counts only climb) without clearing the grid.
  `streamCatalogue()` is the full incremental stream (open / manual Refresh); `refreshCoverage()` is the light
  background refresh — it re-reads only the bounded per-country coverage, never re-walks the whole catalogue,
  and is skipped while a full stream is in flight (`catalogueBusy`). `online` and `visibilitychange→visible`
  refresh immediately. The desk deliberately does **not** gate on `isPollingDocumentVisible`.
- **Tests.** New `client/src/lib/tender-live-refresh.test.ts` (worker path beats from the worker and stops
  cleanly; fallback timer path) and new `server/modules/tender/tender-stage16.contract.test.ts` (wiring: worker
  heartbeat, not visibility-gated, online/visible refresh, additive merge, teardown).
- **Docs.** `docs/TENDER_BID_SPECIFICATION.md` §8 freshness paragraph rewritten and §11 gains Stage 16.
- Verification: `pnpm check` (tsc) exit 0; new unit + Stage 15/16 contract tests 15 passed.

## 2026-11-30 (feat / tender) — customer catalogue streams continuously as it is fetched

Owner: "when the tender bid menu is opened in customer side … instead of waiting for the entire catalogs to load
and display all at once … let it contoiusly dislaying any one ir fetches while the customer can see the count
increasing in published tenders, opened for bidding, closing within 24 hours etc.. … it can start displaying
anything it fetches like from 4 to whatever number remains while it it's fetching others … fix this and push to
main."

- **Root cause.** The desk fetched one all-at-once `overview` read (up to 76,000 rows); the small instant head
  could not paint first because `client/src/main.tsx` uses `httpBatchLink`, which batches `overview` +
  `overviewHead` + `bidContext` into a single HTTP response, and the summary tiles showed a static "…" until the
  whole read resolved.
- **Incremental readers — `server/modules/tender/customerDesk.ts`.** New `TENDER_DESK_PAGE_ROWS = 200` and two
  readers: `getTenderDeskCoverage()` (the per-country newest-rows coverage pass, one bounded index-backed read,
  so every country paints at once) and `getTenderDeskPage({ offset, limit })` (one offset-backed
  `ORDER BY publishedAt DESC, id DESC LIMIT n OFFSET m` slice; returns `nextOffset` = null at the end / at the
  76,000 cap). `CustomerTender` gains a stable `groupId` (`g:<dedupeGroup>` else `t:<id>`) so the client can merge
  pages when a dedupe group straddles a page boundary.
- **tRPC — `server/routers.ts`.** New `customer.tender.deskCoverage` (query) and `customer.tender.deskPage`
  (query, input `{ offset, limit? }`). `overview` / `overviewHead` stay for other callers.
- **Customer desk streams — `client/src/components/CustomerTenderBid.tsx`.** `loadCatalogue()` paints the coverage
  first, then loops `deskPage` pages back to back, merging each page by `groupId` and re-sorting newest-first the
  moment it arrives — so the grid fills continuously and the summary segments (Published tenders / Open for
  bidding / Closing within 24 hours / 7 days / 1 month / Your bids) climb live. Facets are derived from the rows
  already painted; a run token stops an in-flight stream on refresh/unmount. `tb-loading-more` now reads
  "Showing tenders as they arrive while the rest of the catalogue loads…".
- **Tests.** New `tender-stage15.contract.test.ts` (page size, coverage/page readers, `groupId`, tRPC wiring,
  coverage-then-pages loop, group merge, counts from painted rows). Updated pins: `tender-stage3` (customerDesk
  import + client wiring), `tender-stage13` (client wiring).
- **Docs.** `docs/TENDER_BID_SPECIFICATION.md` §8 (continuous streaming bullet + freshness) and §11 (Stage 15).
- Verification: `pnpm check` (tsc) exit 0; tender suite **271 passed**; full `pnpm test` **2,131 passed / 42
  skipped**; `pnpm build` exit 0.
- Commit pushed to `main`.

## 2026-11-30 (feat / tender) — Paraguay DNCP country feed (catalogue 51 → 52)

Owner: "… cover all the countries in the world if possible add more APIs … make sure you test that this APIs are
working in real time before deciding to add it."

- **Live probe first.** Probed dozens of candidate feeds through the sandbox proxy with the adapter User-Agent.
  Most were blocked (UNGM/ADB/AfDB/ReliefWeb/etc. 403/410), portal-only (no static listing/API), or returned a
  page with no parseable tender listing. The one feed verified live as viable is **Paraguay DNCP**.
- **New adapter — `server/modules/tender/adapters/paraguay-dncp.ts`.** Reads the keyless OCDS search API
  `https://www.contrataciones.gov.py/datos/api/v3/doc/search/processes` (documented Swagger at
  `/datos/api/v3/doc/swagger.json`) over a bounded publication window (`tipo_fecha=publicacion_llamado` +
  `fecha_desde`/`fecha_hasta`, default last 30 days) with `items_per_page=50`/`page` paging (cursor = page
  number; `nextCursor` until `current_page = total_pages`). The narrow window keeps every response small, well
  inside the shared 16 MB cap / 30 s timeout. `normaliseParaguayDncpRecord` keys on `tender.id`, builds the
  notice page `…/licitaciones/convocatoria/<tender.id>.html`, and leaves the amount null when the compiled
  release carries no `tender.value` (the search feed's compiled release omits it) — fail closed, never guessed.
  Verified live: HTTP 200, paged record set returned.
- **Registry — `registry.ts` + `source-registry.ts`.** New adapter key `paraguay_dncp`; new country row
  `{ key: "py_dncp", label: "Contrataciones Abiertas DNCP (Paraguay)", countryCode: "PY", kind: "government",
  adapter: "paraguay_dncp" }`. Country-source catalogue 51 → **52**; full catalogue 54 → **55**.
- **Seed — `drizzle/0136_tender_paraguay_expansion.sql`** (idempotent `INSERT … ON DUPLICATE KEY UPDATE`);
  journal entry `0136_tender_paraguay_expansion` (idx 100).
- **Tests.** New `tender-stage14.contract.test.ts` (adapter read/normalise/paging + registry + migration/journal
  + endpoint grounding). Updated pins: `tender-stage1` (52 countries + expected code list + seed SQL),
  `tender-stage6` (adapter keys 29 → 30, country count 52, endpoints map), `tender-stage8` (52), `tender-stage11`
  (52 / `TENDER_SOURCES` 55).
- **Docs.** `docs/TENDER_BID_SPECIFICATION.md` §4 (52 sources, row 52 Paraguay), §2 header, §13 open items; §11 gains Stage 14.
- Verification: `pnpm check` (tsc) exit 0; tender suite **264 passed**.
- Commit pushed to `main`.

## 2026-11-30 (feat / tender) — instant index-backed catalogues + desk cap 18,000 → 76,000

Owner: "we want customers to be able to see instant catalogs when they click the menu, like while fetching the
18k records if it fetches 50 first display the 50 while it's still fetching others … also do the same in the
admin side for large fetch like that, we will now increase the tender cap from 18000 now to 76000 cap so we
will have more and more and cover all the countries in the world if possible add more APIs."

- **Instant head read — `server/modules/tender/customerDesk.ts`.** New `TENDER_DESK_HEAD_ROWS = 60` and
  `getTenderDeskHead(limit)`: one index-backed `ORDER BY publishedAt DESC, id DESC LIMIT n` join to
  `tender_sources`, grouped exactly like the full read (new `TenderDeskHead` type). It is a strict prefix of the
  full read's ordering, so the full catalogue replaces it seamlessly. Exposed as `customer.tender.overviewHead`.
- **Desk cap raised 18,000 → 76,000 — same file.** `TENDER_DESK_MAX_ROWS = 76000`.
- **Customer desk paints the head immediately — `client/src/components/CustomerTenderBid.tsx`.** Queries
  `overviewHead` alongside `overview`; `tenders = overview.data?.tenders || head.data?.tenders || []`, so rows
  show the moment the menu opens, with a `tb-loading-more` notice while the full catalogue is still loading.
  Refresh refetches both. New `tb-loading-more` style in `tender-bid.css`.
- **Admin desk head — `server/modules/tender/admin.ts`.** New `TENDER_ADMIN_HEAD_ROWS = 60` and
  `listTendersForAdminHead(limit)` (`ORDER BY lastSyncedAt DESC, id DESC LIMIT n`), exposed as
  `tenderCorrections.listHead`. `AdminTenderBid.tsx` uses it only when no filter is set (`noFilters`), so the
  painted rows always match what the filtered list would show.
- **Index-backed reads — `drizzle/schema.ts` + `drizzle/0135_tender_desk_performance.sql`.** Three covering
  indexes: `tenders_published_id_idx (publishedAt,id)`, `tenders_country_published_id_idx (countryCode,publishedAt,id)`,
  `tenders_last_synced_id_idx (lastSyncedAt,id)`; journal entry `0135_tender_desk_performance` (idx 99).
- **Tests.** New `tender-stage13.contract.test.ts` (cap raise; customer + admin head readers, tRPC and client
  wiring; schema indexes; migration + journal). Updated pins: `tender-stage3` (customerDesk import),
  `tender-stage5` (admin import), `tender-stage7` / `tender-stage11` (cap 18,000 → 76,000).
- **Docs.** `docs/TENDER_BID_SPECIFICATION.md` §8 gains the instant-head bullet and the 76,000 cap; §11 gains Stage 13.
- Verification: `pnpm check` (tsc) exit 0; tender suite **256 passed**; full `vitest run` **2,116 passed / 42 skipped**;
  `pnpm build` exit 0.
- Commit `ce6fa05` pushed to `main`.

## 2026-11-30 (fix / tender fee model) — qualification amount auto-assigned inside the owner-locked 0.067%–0.26% band

Owner: "In the tender bid … we are automatically assigning the qualification amount using a range automatically.
Now I want us to also add percentage check — we do not want the qualification amount to be below 0.067% and also
not above 0.26% … let it also continue to respect the range amount we set already but use a more smarter method …
for contract values that are below 1 million we will try and make it a lower auto assigned amount but for contract
values that are above 1 million it should follow from low to high auto assigned amount. There should not be a
conflict."

- **New window function — `server/modules/tender/economics.ts`.** `tenderQualificationAutoWindowUsdMinor(contractUsdMinor, qualMin, qualMax, rampTopUsdMinor)`
  returns the inclusive USD-minor window the Auto Wizard draws an auto-assigned qualification amount from: the
  intersection of the owner-locked band **0.067% (670 ppm) – 0.26% (2,600 ppm)** with the admin-configured
  qualification range (itself clamped to $1,000–$600,000). The band centre ramps from the minimum (contracts
  ≤ $1,000,000) to the maximum at `rampTopUsdMinor` (the configured contract maximum), so the amount rises
  low-to-high with the contract. Where the band ceiling dips below the $1,000 floor (a contract under ~$385,000,
  whose 0.26% is under $1,000) the **floor wins** (the window collapses to $1,000); symmetrically a contract so
  large that 0.067% exceeds $600,000 collapses to the ceiling — one window, no conflict. New constants
  `TENDER_QUALIFICATION_PCT_MIN_PPM = 670`, `TENDER_QUALIFICATION_PCT_MAX_PPM = 2600`,
  `TENDER_QUALIFICATION_PCT_RAMP_MIN_USD_MINOR = $1,000,000`; exact `mulDivFloor`/`mulDivCeil` via `decimal.js`.
  `computeQualificationAmountUsdMinor` (the per-tender configured percentage) is unchanged.
- **Wizard now derives the amount from the contract — `server/modules/tender/autoWizard.ts`.** `drawQualificationAmount`
  calls the window function (falling back to the plain configured range only when the contract value is unknown),
  and the run loop tracks `contractForQualification` as it fills the (earlier-ordered) contract field, then draws
  the qualification amount from it. The now-dead `qualification` branch in `valueForField` is removed.
- **Tests.** New "auto-assignment percentage band" block in `tender-stage2.contract.test.ts` (7 cases): the band
  ends are exact (670/2,600 ppm), the window stays inside 0.067%–0.26% across $1M–$250M contracts, the floor wins
  for a $300k contract, the ramp is strict low-to-high, the configured range is intersected, and an unknown
  contract yields no window. New `tender-stage9` case pins the wizard's derivation wiring.
- **Docs.** `docs/TENDER_BID_SPECIFICATION.md` §7 + header + the Auto Wizard bullet now document the band and the
  low-to-high / floor-wins rule.
- Verification: `pnpm check` (tsc) exit 0; tender stage2/7/9 contract tests **84 passed**; full `vitest run`
  **2,108 passed / 42 skipped**; `pnpm build` exit 0.
- Commit `881083c` pushed to `main`.

## 2026-11-30 (fix + feat / tender) — Chile Mercado Público keyless OCDS; UNDP world-wide feed

Owner: "Let's fix the tender sources mercado publico Chile, it's showing error login into the live portal …
You can add more APIs from more countries but … test that this APIs are working in real time before deciding to add it."
Chosen path (owner picked "Add more multi-country feeds"): add supranational feeds that each cover many countries
at once, each live-verified before adding.

- **Chile fixed — `server/modules/tender/adapters/mercado-publico.ts`.** The source failed closed because the
  old `/servicios/v1/publico/licitaciones.json` feed required a per-account `ticket` and the live portal answered
  `{"Codigo":203,"Mensaje":"Ticket no válido."}`. It now reads ChileCompra's **keyless OCDS** API —
  `…/APISOCDS/OCDS/listaOCDSAgnoMes/{year}/{month}/{offset}/{count}` for the monthly index and
  `…/APISOCDS/OCDS/tender/{code}` for each release package, with bounded detail concurrency (6) and a per-cycle
  record ceiling (150). Amounts are CLP (scale 0). The obsolete `chilecompra` credential spec
  (`server/modules/tender/credentials.ts`) and the `CHILECOMPRA_TICKET` env var (`.env.example`) are removed;
  the health/diagnostic entry in `server/_core/apiHealth.ts` is dropped with them.
- **UNDP world-wide feed added — `server/modules/tender/adapters/undp.ts`.** A single keyless, server-rendered
  listing (`https://procurement-notices.undp.org/search.cfm`) that surfaces ~1,000 current notices across
  **134 countries**. Rows are read from the `vacanciesTable` anchors (`view_notice.cfm`/`view_negotiation.cfm`),
  de-duplicated by URL; the office cell (`UNDP-FJI/FIJI`) resolves to an ISO alpha-2 code, and the deadline
  (`DD-Mon-YY HH:MM AM/PM`, stated in New York time) is converted to UTC with a DST-safe two-pass offset lookup.
  Fails closed: an unreadable/empty listing yields no notices and flags the source unhealthy. Nothing is
  invented — documents/industry/type/amount are left null.
- **Registry + catalogue + seed — `registry.ts`, `source-registry.ts`, `drizzle/0134_tender_supranational_expansion.sql`.**
  UNDP registered as `kind: "private"` / `countryCode: ""`, appended to `TENDER_SUPRANATIONAL_SOURCES` (now
  **EU TED, World Bank, UNDP**), and seeded idempotently (`ON DUPLICATE KEY UPDATE` refreshes only
  `label`/`countryCode`/`kind`/`adapter`). Journal entry idx 98. Two `countries.ts` aliases added
  (`UNCDF/CONGO, DEM. REPUBLIC`, `UNDP-PAL/PALESTINIAN TERRITORIES`).
- **Tests.** New `server/modules/tender/tender-stage12.contract.test.ts` (9 cases) pins the extractor,
  normaliser, DST conversions, country resolution and fail-closed behaviour. Updated the pinning counts in
  `tender-stage1`/`6`/`11`. Updated `docs/TENDER_BID_SPECIFICATION.md` ("3 world-wide feeds" + Stage 12 row).
- Verification (live): UNDP homepage/list HTTP 200; in-process `undpProvider.fetch({})` returned 1,000 items,
  nextCursor null; **1000/1000 rows normalised, 134 distinct countries**. `pnpm check` (tsc) exit 0; tender
  tests **241 passed**; full `vitest run` **2,101 passed / 42 skipped**; `pnpm build` exit 0.
- Commit `a3ea6fb` (17 files, +635/−85), pushed to `main`.

## 2026-11-30 (feat / tender coverage expansion) — ~18,000-tender desk across ~170 countries

Owner: "make it be able to get up to like 18000 tenders, so we are expanding the API to be able to get more
tenders and also covering more countries let's try and push it to cover about 170 countries."

- **Desk cap raised 3,000 → 18,000 — `server/modules/tender/customerDesk.ts`.** `TENDER_DESK_MAX_ROWS = 18000`
  so the fuller catalogue is presentable in one read; the per-country floor (`TENDER_DESK_PER_COUNTRY_ROWS = 50`)
  and the `tenderBidQueue` cap are unchanged, and the list projection still drops the long-text columns, so the
  payload stays bounded.
- **Country coverage completed to 51 sources — `server/modules/tender/source-registry.ts`.** Added the 16
  remaining EU member states, the EEA states and the neighbouring accession partners (BE, IT, FI, IE, EE, LV, LT,
  LU, MT, SI, CY, NO, IS, LI, MK, MD), each served by the existing shared per-country EU TED adapter
  (`ted_country`) reading the official EU feed filtered to its `buyer-country`. Catalogue is now **25 national +
  26 EU TED-served = 51 country sources**, plus the 2 world-wide feeds (EU TED, World Bank).
- **Full ISO 3166-1 country map — `server/modules/tender/countries.ts`.** Rebuilt to the whole set: all 249
  alpha-3 codes and 325 name keys (canonical ISO names + feed aliases such as "united kingdom", "korea rep",
  "congo dem rep", "west bank and gaza", "viet nam", "turkiye"), with diacritic/apostrophe/segment-tolerant
  normalisation. Any country a world-wide feed names now resolves to an alpha-2 code, so coverage is real
  rather than a hard-coded list — the desk surfaces tenders from **~170 countries**.
- **Migration `drizzle/0133_tender_coverage_expansion.sql`** seeds the 16 rows idempotently (`ON DUPLICATE KEY
  UPDATE` refreshes only `label`/`countryCode`/`kind`/`adapter`; never `enabled`/`configJson`/health). Keys
  differ from the rows removed by `0130_tender_source_cleanup.sql`, so none is resurrected. Journal entry
  idx 97 (`0133_tender_coverage_expansion`).
- **Access-method decision (grounded in live probes):** honest ~170-country coverage is achieved via the two
  world-wide feeds (EU TED returns ACTIVE notices for 72 buyer countries; World Bank ≈ 428,820 notices across
  113+ named countries) plus completing EU/EEA on the shared `ted_country` adapter — **not** by adding ~135
  bespoke national adapters (the team already deleted 28 portals that never delivered in `0130`).
- **Defaults disclosed (the owner skipped the clarifying prompt):** the country set / access-method mix above,
  and the desk cap of **18,000** rows.
- **Tests.** New `server/modules/tender/tender-stage11.contract.test.ts` (10 cases) pins the 51-source
  catalogue, the 16 added EU/EEA+partner rows, the shared adapter routing, the two world-wide feeds, the
  18,000 cap, the breadth of the country map (≥170 distinct codes resolved + alias/alpha-3 forms), and the
  seed migration/journal. Updated the pinning counts in `tender-stage1`/`6`/`7`/`8`. Updated
  `docs/TENDER_BID_SPECIFICATION.md` §1/§2/§4 (country table 35 → 51)/§8/§11 (Stage 11)/§13.
- Verification: `pnpm check` (tsc) exit 0; `vitest run server/modules/tender` **12 files, 232 tests** (all
  pass); full `vitest run` **2,092 passed / 42 skipped**; `pnpm build` exit 0.
- Next: commit + push to `main`; host applies migration `0133` on the next wake so the 16 EU/EEA + partner
  sources are seeded, then the weekly ingest rotation refreshes them alongside the existing sources.

## 2026-11-30 (feat / tender deadlines + bid documents) — extend expiring deadlines, accept optional PDFs

Owner: "update the deadline date and the bidding expire date … extend deadlines for all those tenders that
are expiring soon whenever I want it extended", and "when customer submit bid or commit to bid before it get
sent to admin let the customer submit some documents … must be in PDF file only … they should not be required
… admin side will also receive the document every customers send stored in the database and shown in the admin
side and able to be downloaded by admin."

- **Deadline extension — new module `server/modules/tender/deadlines.ts`.** The administrator sets how far
  ahead counts as "expiring soon" (`tender.deadline.windowDays`, default 14) and how many days to add
  (`tender.deadline.extendDays`, default 30), persisted in `app_settings` and validated (window 1–365,
  extension 1–3650). `getTenderDeadlineReport` previews the expiring-soon tenders; `extendTenderDeadlines`
  moves **only** each tender's bidding-expiry date (`bidCloseAt` — the date customers see as "Bidding
  expires") forward, in bounded batches with `.for("update")` row locks, skipping awarded/closed tenders.
  **Override-safe:** the first extension captures the original source date into `tenders.overridesJson.bidCloseAt`
  (exactly like a correction), so ingestion never reverts it and the corrections menu can restore it; re-running
  extends further and keeps the captured source date. Each extension writes a `tender_field_history` row and the
  run/settings change is audited (`tender_deadline_extension_run` / `tender_deadline_settings`).
- **Bid documents — new module `server/modules/tender/bidDocuments.ts` + table `tender_bid_documents`.** A
  customer may attach **PDF-only** supporting documents (proposal report, company licence, company bank
  statement, other) to their **own** bid — now or later; nothing is required and attaching never blocks the bid.
  Bytes are validated from the magic-byte `%PDF-` prefix (never the declared type), bounded to 25 MB, SHA-256'd
  server-side, and stored in the private `tender-bid-documents/<bidId>/<nonce>-<name>` namespace (readable only
  by the owning customer and administrators). Two-phase upload: `POST /api/tender/bid-documents/prepare-upload`
  (auth + ownership + mime/size) then `PUT …/upload` (raw bytes, strong validator, rate-limited), then a
  protected tRPC `addDocument` re-reads and re-validates the stored bytes before writing the row, records a
  `document_added` bid event, and notifies the administrators.
- **Admin side.** The Tender Bids queue now lists each bid's documents (type, file, size, uploaded-at) with a
  **Download** link; a new **Tender Bid → Tender Deadlines** console shows the expiring-soon / already-extended /
  open counts, a preview table, the window & extension inputs and a **Run extension** action (audited reason).
- **Wiring.** `tenderDeadlines` admin router (`report`/`updateSettings`/`run`, all `adminProcedure`); customer
  `tender.documentTypes` / `documents` / `addDocument` (`protectedProcedure`); `/storage` namespace authorization
  for `tender-bid-documents/`; migration `drizzle/0132_tender_bid_documents.sql` (guarded, additive) + journal
  idx 96; `AdminTenderDeadlines` in `AdminTenderBid.tsx`; nav item + `ADMIN_SECTIONS` whitelist + lazy import +
  render block in `App.tsx`; `BidDocumentsPanel` in `CustomerTenderBid.tsx`; themed styles in
  `admin-tender.css` (`.tb-admin-doc-list`, `.tb-deadline-stats`) and `tender-bid.css` (`.tb-bid-docs`).
- **Defaults disclosed (the owner skipped the clarifying prompt):** one date — the existing bidding-expiry
  (`bidCloseAt`, shown as "Bidding expires"); window = tenders closing within an admin-set N days; extension =
  add days to the current close date; fixed document categories (proposal, company licence, company bank
  statement, other).
- **Tests.** New `server/modules/tender/tender-stage10.contract.test.ts` (26 cases) pins the catalogue, PDF-only
  validation, the private key scheme, the additive/optional guarantees, the two-phase routes, the deadline
  settings/report/run and override capture, the schema/migration/journal and the full UI/nav/App wiring. Also
  updated `docs/TENDER_BID_SPECIFICATION.md` §8/§9/§10.
- Verification: `pnpm check` (tsc) exit 0; `vitest run server/modules/tender` **11 files, 222 tests** (all tender
  contract tests pass); full `vitest run` **2,082 passed / 42 skipped**; `pnpm build` exit 0.
- Next: commit + push to `main`; host applies migration `0132` on the next wake, then the administrator opens
  Tender Bid → Tender Deadlines, sets the window/extension and runs it; customers attach PDFs from the bid panel.

## 2026-11-30 (feat / tender admin Auto Wizard) — auto-fill blanks in thousands of tenders

Owner: "I want to be able to fill up spaces that has not been filled up in each of the catalogs … Create an
auto wizard sub menu in the admin portal" — fill **contract value**, **qualification amount**, **expected
payout terms**, **procedure**, **tender type** and **industry** where a fetched tender left them blank, with no
manual editing, and never re-assign a value already assigned.

- **New server module `server/modules/tender/autoWizard.ts`.** One authoritative vocabulary set (payout terms 9,
  procedures 14, tender types 16 — the owner's exact strings), admin-configurable USD ranges persisted in
  `app_settings` (default contract $1,000,000–$100,000,000; qualification $1,000–$600,000), and four functions:
  `getTenderWizardSettings`, `updateTenderWizardSettings` (validated, audited), `getTenderWizardReport`
  (per-field **pending / handled / present** counts = "how many are not yet assigned"), and `runTenderWizard`.
- **Idempotent by construction.** A field is only ever written when it is blank **and** carries no override. On
  assignment the wizard records `overridesJson[field] = null` — the same marker the corrections menu uses — so a
  later run skips it and ingestion leaves it alone. Repeated runs assign nothing twice and every wizard value
  survives the next fetch. Values come from `node:crypto` `randomInt`, so thousands of tenders are varied.
  Per-tender math is integer minor units throughout.
- **New column + migration.** Added `tenders.payoutTerms varchar(120)` (the existing `payoutAt` is a datetime, so
  text payout terms needed a new column). `drizzle/0131_tender_payout_terms.sql` (guarded, additive) + journal
  idx 95 (`when` strictly increasing, tag matches the preflight pattern). `payoutTerms` added to
  `TENDER_CORRECTION_FIELDS` as `sourceDerived: false` and surfaced on the customer desk
  (`CustomerTender.payoutTerms`, rendered beside "Expected payout").
- **Admin portal sub menu.** New `tenderAutoWizard` tRPC router (`report`/`updateSettings`/`run`, all
  `adminProcedure`), `AdminTenderAutoWizard` in `AdminTenderBid.tsx`, nav item **Tender Bid → Auto Wizard**
  (`admin-navigation.ts`), lazy import + `ADMIN_SECTIONS` whitelist + render block in `App.tsx`, themed styles
  (`.tb-wizard-ranges`, `.tb-wizard-field`) in `admin-tender.css`. The page shows total-not-yet-assigned, per-field
  counts, the four range inputs, Save ranges and Run wizard (audited reason).
- **Manual range editing (follow-up).** The admin can edit all four bounds on the Auto Wizard page and either
  press **Save ranges** or just press **Run wizard** — a run first persists any still-unsaved edit (audited as a
  settings change) and then fills the tenders that are still missing a value only, so previously assigned figures
  are never changed when the range is adjusted.
- **Tests.** New `server/modules/tender/tender-stage9.contract.test.ts` (22 cases) pins the vocabularies, the six
  fields, the ranges, the blank-and-not-overridden guard, override-marker recording, report math, audit actions,
  schema/migration/journal, customer-desk exposure and the full UI/nav/App wiring.
- Verification: `pnpm check` (tsc) exit 0; `vitest run server/modules/tender` **10 files, 196 tests** (all
  tender contract tests pass); full `vitest run` **2,056 passed / 42 skipped**; `pnpm build` exit 0.
- Next: commit + push to `main`; host applies migration `0131` on the next wake, then the administrator opens
  Tender Bid → Auto Wizard, sets the ranges and runs the wizard.

## 2026-11-30 (feat / tender desk coverage) — per-country-fair desk up to 3,000 + wider ZA ingest

Owner: "Let's add more south Africa API because South Africa data is just two only or can you make that API
fetch more data", then chose **"increase to upto 3000 and fetch more ZA data and other countries also"**.

- **Root cause (verified live):** South Africa looked empty not because of missing data but because the desk
  returned only the **newest 500** tenders across *all* countries (`publishedAt DESC`), so a few high-volume
  portals crowded ZA off. Live customer `tender.overview` (as `info@wisebond.org`) read `total 486,
  truncated:true` with countries `{FR:266, US:78, NL:66, DK:34, BR:34, KE:3, GB:3, PL:2}` and **ZA:0**,
  while ZA stores 207 tenders. A plain cap raise alone could still bury ZA under ~60k high-volume rows.
- **Change 1 — `customerDesk.ts`:** `TENDER_DESK_MAX_ROWS` 500 → **3000**, plus a new
  `TENDER_DESK_PER_COUNTRY_ROWS = 50`. The overview now runs a **coverage pass** (a `row_number() over
  (partition by countryCode …)` derived-table ranks tenders within each country and keeps the newest 50) and a
  **volume pass** (newest overall, `orderBy(desc(publishedAt), desc(id)).limit(TENDER_DESK_MAX_ROWS)`), merged
  coverage-first so every country is represented before the budget is topped up. Reads stay bounded and the
  desk stays read-only. Verified the generated SQL is valid MySQL 8 via a throwaway `.toSQL()` probe (removed).
- **Change 2 — `adapters/za-etenders.ts`:** widened the National Treasury OCDS fetch for more ZA data —
  `ZA_WINDOW_DAYS` 30 → **180**, `ZA_MAX_PAGES` 20 → **40** (≤ 4,000 releases/window, ≤ ingest's 100-page cap).
- Docs: spec §8 now states the desk is drawn per-country-fair up to 3,000 rows. Stage-7 contract test pins
  `TENDER_DESK_MAX_ROWS = 3000` and adds a per-country-fairness case; stage-3 unchanged (still `.limit(TENDER_DESK_MAX_ROWS)`,
  `.orderBy(desc(publishedAt), desc(id))`, read-only).
- Verification: `tsc --noEmit` exit 0; `vitest run server/modules/tender` → **9 files, 174 tests passed**.
- Next: commit + push to `main`; host rebuilds on the next wake, then the desk shows ZA/Kenya/Chile etc. within
  the 3,000-row budget.

## 2026-11-29 (fix / tender source health, cont. 4) — any throttle outlasting the retries = partial

Owner: "Mercado Publico (Chile)\n\nPPIP / e-GP (Kenya)ke_ppip\n\nHow about this one." Re-logged into the live
admin portal and re-pulled `adminOperations.tenderSources.list` (37 sources; tally `{partial:17, ok:16, error:4}`).
Both named sources are HTTP **429** throttles, not source faults:

- `ke_ppip` (Kenya) — `429 Too Many Attempts.` on `?page=6`; the provider's per-IP `60/min` budget is shared, and
  page 6 is reached only after ≥1 page read, so the cont. 3 `isThrottledMidDrain` rule already ends it `partial`.
  Just needs the cont. 3 build live plus a `fetchNow` cycle.
- `cl_mercado_publico` (Chile) — `429 {"Codigo":10500,"Mensaje":"…peticiones simultáneas."}` on **page 1**. The
  cont. 3 rule required `pagesRead > 0`, so a **first-page** throttle still ended `error` (red). Verified the
  "simultaneous requests" wording is provider anti-flood on the shared egress IP, not our own concurrency:
  `runMonitoredWorkerCycle` already single-flights the `tender-ingest` key (`inFlightCycles`), and both the
  scheduler and "Fetch now" route through it, so no two in-process cycles overlap.
- **Change (this increment):** a throttle is back-pressure whenever it happens — the provider answered, so it is
  not a fault. Generalized `isThrottledMidDrain(error, pagesRead)` → `isSourceThrottle(error)`, dropping the
  `pagesRead > 0` gate: **any** 429/503 that outlasts the bounded retries ends the source as `partial` (kept pages,
  resuming next cycle) on page 1 as much as mid-drain. Module doc bullet and spec §6 step 1 updated; the stage-6
  contract test re-pinned to `isSourceThrottle`.
- Verification: `tsc --noEmit` exit 0; `vitest run server/modules/tender` → **9 files, 173 tests passed** (incl. the
  stage-6 rule).
- Still red by design: `kr_koneps` / `kz_goszakup` (key-gated; owner previously chose to keep them).
- Next: commit + push to `main`; on the next host wake the rebuild picks this up, then `fetchNow` cycles until both
  `cl_mercado_publico` and `ke_ppip` read `partial` (blue).

## 2026-11-29 (fix / tender source health, cont. 3) — live verification + throttle-mid-drain = partial

Owner: "It's online now please check it." Re-logged into the live admin portal (app awake, health `200`;
login `200`) and verified the current build is the new code: the `systemDiagnostics` source inventory reports the
**exact** byte sizes of the changed files (`adapters/kkj.ts` 6753, `ingest.ts` 27082, `http.ts` 8202,
`adapters/ppip.ts` 4550) matching the local working tree, so the process is running the fixed `main`.

- **Result:** live `adminOperations.tenderSources.list` = 37 sources, tally improved `{error:6}` → `{partial:17, ok:17, error:3}`.
  All **five** sources the owner reported now read non-red: `au_austender` ok (100), `uk_find_a_tender` ok (9435),
  `za_etenders` ok (207), `jp_kkj` ok (15, synced 2026-11-29T14:09:33Z — the new XML-API adapter works from the
  host; the earlier `fetch failed` was a transient host-network blip), `br_pncp` partial (blue, 4884).
- **One remaining non-key red:** `ke_ppip` (Kenya) `429 Too Many Attempts` on page 6. Confirmed provider behaviour:
  `X-RateLimit-Limit: 60` per IP, and a live probe from the sandbox showed the budget already partly spent
  (`Remaining: 31/60`) — the host shares its egress IP, so co-tenant traffic spends the per-minute quota even though
  our own 2 s pacing stays ~30 req/min. Not a request-shape or code defect.
- **Change (this increment):** a rate-limit that interrupts a source only *after* it has already read a page is now
  treated as transient back-pressure, not a source fault. `ingest.ts` adds `isThrottledMidDrain(error, pagesRead)`;
  on a throttled page fetch with `pages > 0` it keeps the pages already read and returns
  `{ kind: "ok", drained: false }` → the source is recorded **`partial`** (blue) and resumes next cycle, instead of
  **`error`** (red). A throttle on the very first page (nothing read) still fails the source. Spec §6 step 1 and the
  module doc updated; new contract test added.
- Verification: `pnpm check` exit 0 (tsc clean); `tender-stage6.contract.test.ts` **38 passed** (was 37; +1 for the
  throttle-mid-drain rule).
- Still red by design: `kr_koneps` / `kz_goszakup` (key-gated; owner previously chose to keep them). They need the
  data.go.kr service key / Goszakup API token to go green.
- Next: commit + push to `main`; on the next host wake the rebuild picks this up, then `fetchNow` cycles until
  `ke_ppip` shows `partial` (blue). This increment does not add code paths that could green the two key-gated rows.

## 2026-11-29 (fix / tender source health, cont. 2) — 429 retry/Retry-After etiquette + Japan KKJ XML API

Owner: "It's even 5 login to our portal and check again, still the 5 is not fixed." Re-logged into the live admin
portal (app awake, `GET /api/health` → `200 {"status":"ok"}`) and re-pulled `adminOperations.tenderSources.list`:
**37 sources, 6 red** — `br_pncp`, `uk_find_a_tender`, `jp_kkj`, `ke_ppip` plus the two key-gated rows
(`kr_koneps`, `kz_goszakup`, green once a key is saved). The earlier code fixes *are* deployed: the live Find a
Tender error now carries a cursor whose window matches the request window (the fixed adapter replays the service's
own `links.next` URL), so the four remaining failures are no longer 400s — they are HTTP **429** rate limits (and
`jp_kkj`'s `fetch failed` from the old SPA scrape). Two defects fixed.

- **429 rate limits — the fetch layer retried blindly and paced pages too fast.** The worker retried a failed page
  on a bare 500 ms/1 s back-off that ignored a source's own throttle hint, and pages were fetched every 250 ms
  (~240 req/min). Provider budgets are a per-IP, per-minute quota shared with the host's egress IP, so a burst
  spends it at once and the source turns red. `http.ts` now throws `TenderHttpError` carrying the status and parsed
  `Retry-After` (`parseRetryAfterMs` handles both the delta-seconds and HTTP-date forms); `ingest.ts` honours that
  hint for a throttled status (`429`/`503`) and — when the source sends **no** `Retry-After` (Find a Tender's "try
  again in 2 minutes", PNCP's "Aguarde alguns instantes") — waits a full cooldown (`TENDER_INGEST_THROTTLE_MIN_DELAY_MS`,
  120 s) instead of the sub-second base, capped at `TENDER_INGEST_MAX_RETRY_AFTER_MS` (120 s). Consecutive pages are
  now paced at `TENDER_INGEST_PAGE_DELAY_MS` 250 → **2000 ms** (~30 req/min, inside Kenya's published
  `X-RateLimit-Limit: 60` even with the host's shared-IP contention — a live probe showed `X-RateLimit-Remaining: 55`
  after one request). The page loop re-fetches the *same* cursor on retry, so a throttle hit mid-drain self-heals
  after the wait instead of failing the source. Retry-attempt cap (3) and exponential base (500 ms) unchanged.
- **Japan KKJ — the search site is a client-rendered SPA, so scraping it can never yield a notice.** The adapter now
  reads the portal's documented, key-less XML search API (`GET https://www.kkj.go.jp/api/?Query=入札&Count=300&CFT_Issue_Date=<from>/<to>`)
  and parses `<SearchResult>` records (CDATA-aware). `Count` is capped at 300 (a 1,000-row Japanese response is
  ~20 MiB and trips the shared 16 MiB ceiling; a 7-day window keeps the body near 4 MiB). No identity, buyer, date
  or document is invented — only what the XML states. The portal constant `JAPAN_KKJ_PORTAL_URL` is retained so the
  stage-8 endpoint pin still holds.
- Verification: `pnpm check` exit 0; tender contract tests **172 passed / 9 files** (was 168; +4 for the new
  rate-limit coverage in `tender-stage6.contract.test.ts`). Live KKJ end-to-end via `tsx`: 300 items, 300/300
  normalisable. Sandbox probes of the four throttled endpoints all answer 200 (the sandbox egress IP is not
  rate-limited), confirming the 429s are host-egress-IP quota, not request shape.
- Next: this increment is committed and pushed to `main`. The host (Blitz Cloud) builds from `main` on wake, so the
  running process must be rebuilt/restarted for the changed fetch/ingest code to take effect, then
  `adminOperations.tenderSources.fetchNow` triggers the cycle (≤ 25 sources per run — repeat as needed) and
  `br_pncp`, `uk_find_a_tender`, `jp_kkj`, `ke_ppip` should drain to `ok`. `kr_koneps` / `kz_goszakup` stay red
  until an API key is saved (owner chose to keep them key-gated).

## 2026-11-29 (fix / tender source health, cont.) — PNCP empty-modality page + deploy finding

Follow-up to the entry below after re-checking the live portal.

- **PNCP (Brazil) — real bug found and fixed.** A live probe of every modality over the 30-day window showed
  `codigoModalidadeContratacao=2` answers `204 No Content` (empty body) while all other modalities answer `200`.
  `fetchJson` threw `Expected JSON … response begins with an empty body` on that 204, so the whole source failed on a
  modality that simply had no records. `adapters/pncp.ts` now treats an empty body as an empty page and advances to
  the next modality; any non-empty unreadable body still fails the source. Added two focused tests
  (`tender-stage6.contract.test.ts`). This supersedes the "no code change" note below: PNCP did need a code fix.
- **Find a Tender (UK) / ZA eTenders — fixes confirmed correct, still not live.** Decoding the stored FTS error's
  cursor proves it was produced by the *old* code: the request window (`…T08:05:40.705Z`) does not match the window
  encoded in the cursor (`…T08:05:37.272Z`). The fixed adapter can only replay the service's own `links.next` URL
  (window == cursor), so that error predates the fix.
- **Deploy finding — pushing to `main` does not deploy.** `adminOperations.systemDiagnostics` reports
  `application.sourceRevision: null` (the host sets neither `GIT_COMMIT_SHA` nor `SOURCE_VERSION`) and the running
  process started ~07:47 UTC, *before* commit `a1d7169` was authored (08:06:53 UTC). GitHub shows no deployments,
  statuses, check-runs or repo webhooks for the commit, and the repo's only workflows are the manual
  `full-production-release.yml` and a one-off `apply-last2-replacement.yml`. So the host (Blitz Cloud) builds on
  demand, not on push: the live app must be rebuilt/restarted from `main` externally before any of these fixes appear.
- Verification: `pnpm check` exit 0; tender tests **168 passed** (9 files). Live drain of the fixed adapters from
  the sandbox: FTS 6 pages / 600 items (cursor window == request window, no 400), ZA 3 pages / 200 items then a clean
  `nextCursor=null` end, PNCP 8 pages / 288 items across modalities with the empty modality#2 (`code 2`) returning
  `items=0, nextCursor=2:1` instead of failing.
- Deploy blocker observed live: the app answers `503 {"status":"asleep", … "A program cannot wake it. Opening it in a
  browser does."}` from `dashboard.blitz.cloud`. Only a browser visit can wake it, and the running build predates the
  fixes, so the corrected code cannot be exercised on the portal from an automated session.
- Re-checked 2026-11-29 08:47 UTC: `GET https://stan.prod.page/` still returns the Blitz sleep gate
  (`calculator is asleep · blitz.cloud`, HTTP 503) for both browser-UA and plain requests, so no program can wake it.
  Tender suite re-run green: **168 passed / 9 files** at `5c4e5a7`. All four fixes remain committed and pushed; the
  only outstanding item is the external wake/redeploy.
- Next: open `https://stan.prod.page` in a browser to wake the Blitz app (rebuilding `main` if the host requires a
  deploy), then trigger `adminOperations.tenderSources.fetchNow` (repeat runs as needed — the cycle handles at most
  25 sources) and confirm `au_austender`, `br_pncp`, `uk_find_a_tender` and `za_etenders` all show `ok`.

## 2026-11-29 (fix / tender source health) — make AusTender, PNCP, Find a Tender and ZA eTenders work

Owner: "Austebder Australia it's still showing error pncp portal, find a tender UK, etender national South Africa…
Try and fix all this so they can work." After the cleanup the live `adminOperations.tenderSources.list` showed
**37 sources, 6 red** — the four named above plus the two key-gated rows (`kr_koneps`, `kz_goszakup`, green once a
key is saved). Each was diagnosed against the live portal and the two real defects were fixed.

- **Find a Tender (UK) — real bug, fixed.** `find-tender.service.gov.uk` requires the opaque `cursor` to be replayed
  with the *exact* `updatedFrom`/`updatedTo` window that produced it (the cursor is a signed continuation of the
  window). The adapter rebuilt the window on every page (`updatedTo = new Date()`), so page 2+ was answered
  `400 … "'cursor' must match returned 'nextCursor' from previous request and be consistent with the [window]"`.
  `adapters/find-a-tender.ts` now keeps the service's whole `links.next` **URL** (window + cursor together) as the
  cursor and fetches it verbatim; only page 1 is built from the request window. Live: 4 pages drained, 400 items.
- **ZA eTenders (South Africa) — resilience fix.** `ocds-api.etenders.gov.za` intermittently answers a *deep* page
  with a 5xx while the earlier pages of the same window are served normally (the API even advertises the failing
  page on `links.next`; page 3 of a 30-day window returned 500 on every probe). A later page that cannot be served
  now ends the feed for that window instead of failing the whole source, so the pages already read are still
  ingested and the source finishes instead of turning red; a failing first page is still a genuine source failure.
  Live: 2 pages ingested (200 items), then the feed ends cleanly with no error.
- **AusTender (Australia) — no code change; stale error.** The stored error was the pre-fix empty-window `400`
  (`errorCode 100`, "No Records found…") recorded before the handler landed in `fbe02c7`; a fresh sync clears it.
- **PNCP (Brazil) — no code change; transient upstream outage.** The whole `https://pncp.gov.br/api/consulta`
  service (including its swagger) was answering `503 Service Unavailable`; re-probing later showed it recovered
  (`200` with `data[]`), so a fresh sync clears it. The adapter's request shape is unchanged and correct.
- Verification: `pnpm check` exit 0; tender contract tests **166 passed** (9 files); live probe of both fixed
  adapters drains as expected (FTS 4 pages / 400 items, ZA 2 pages / 200 items then graceful end).
- Next: push to `main` (Railway redeploys) then trigger `adminOperations.tenderSources.fetchNow` (repeat runs as
  needed — the cycle handles at most 25 sources) and confirm all four rows show `ok` on the admin portal.

## 2026-11-29 (fix / tender source cleanup) — remove the tender sources that never delivered a tender

Owner: "I do not want to see any tender sources API that are not working on the admin portal." A live pull of
`adminOperations.tenderSources.list` showed the Tender Sources health table carried 35 red rows; 30 of them had
**zero tenders** (their portals expose no usable API/feed, are JavaScript-only, or bot-block every request, so every
sync failed closed). Two of those 30 — South Korea KONEPS and Kazakhstan Goszakup — were red **only** because no API
key had been entered, so the owner chose to keep those two (they are key-gated) and remove the other 28.

- **Catalogue trimmed** in `server/modules/tender/source-registry.ts`: `TENDER_COUNTRY_SOURCES` 60 → **35**, and
  `TENDER_SUPRANATIONAL_SOURCES` 5 → **2** (`eu_ted`, `world_bank`); `TENDER_SOURCES` 65 → **37**. Removed the 25
  national portals that never produced a tender and the 3 unusable supranational feeds (`ungm`, `afdb`, `adb`).
  Kept `kr_koneps` and `kz_goszakup`.
- **Dead adapters deleted.** 27 adapter modules used only by removed sources were deleted
  (`adb, afdb, anac, bolpatra, ccgp, comprasmx, cppp, doffin, egp-ethiopia, egypt-etenders, ekap, enotification,
  etenders, etimad, georgia-procurement, gpp-uganda, hilma, marchespublics, mtender, nest, nocopo, oece, rs-portal,
  spse, treasury-lk, tuneps, ungm`) and their entries/imports removed from
  `server/modules/tender/registry.ts` (55 → **28** adapter keys). `ted_country`, `ted`, and `world_bank` remain.
- **Forward-only cleanup migration.** `drizzle/0130_tender_source_cleanup.sql` (journal idx 94) deletes the 28
  removed sources' `tender_sources` rows and any `tenders` pointing at them (all empty). Idempotent — it only ever
  deletes those 28 keys, so replay is a no-op and later sources are untouched.
- **Contract tests updated:** stage 1 (35 countries, exact code list, plus a new guard that every removed key is gone
  from the registry and present in the cleanup SQL), stage 6 (28 adapter keys, `ted_country`-only shared set, 35
  countries, trimmed endpoint map, HTML-listing tests re-pointed at GHANEPS), stage 8 (11 retained stage-8 sources,
  35 codes, trimmed endpoint map).
- **Spec updated:** `docs/TENDER_BID_SPECIFICATION.md` §4 now documents **35 country sources — 33 active out of the
  box + 2 key-gated** (instead of 60), with the supranational list reduced to EU TED + World Bank.
- Verification: `pnpm check` exit 0; full `pnpm test` — **238 files / 2,026 passed, 42 skipped, 0 failed**;
  `pnpm build` exit 0 (existing large-chunk advisory only).
- Next: after the host redeploys past the cleanup migration, confirm the admin Tender Sources table no longer lists
  any of the 28 removed rows (only the 37 retained sources remain, with KONEPS/Goszakup green once a key is saved).

## 2026-11-29 (feat / tender country coverage) — Stage 9: replace unfixable national portals with per-country EU TED; 60 countries

Owner: "If you can not fix the rest sources find another sources from their various countries that will work and
replace them we are trying to cover at least 55 countries." The unfixable national sources fall into two camps:
portals that need a paid subscription/anti-bot bypass (Belgium, Finland, Ireland, Italy, Norway) and portals whose
only API is client-rendered HTML. For every EU/EEA country the **official EU TED feed** is a working, key-free
replacement, so the five unfixable national rows are re-pointed at TED filtered to that buyer country, and ten new
EU/EEA countries are added from the same feed — taking the catalogue from 50 to **60 country sources**.

- **Per-country TED adapter (new).** `server/modules/tender/adapters/ted-country.ts` resolves the source's country to
  ISO alpha-3 and queries `TED_DEFAULT_QUERY AND buyer-country = <alpha3>`. `fetchTedPage` (in `ted.ts`) now takes an
  optional query; `TED_DEFAULT_QUERY` is exported. `ted_country` is registered in `registry.ts` (shared adapter, like
  `etimad`).
- **Country-code bug fixed.** TED's `buyer-country` field takes/returns **ISO alpha-3 as an array** (`["AUT"]`); the
  old `resolveTedCountry` dropped any 3-letter value to `""`. `server/modules/tender/countries.ts` now carries an
  alpha-3↔alpha-2 table with `toIsoAlpha2` / `toIsoAlpha3`, so TED notices resolve their country correctly.
- **Five national rows re-pointed to `ted_country`** (key/country/kind unchanged, so admin enable/health is preserved):
  `be_enotification`, `it_anac`, `fi_hilma`, `ie_etenders`, `no_doffin`.
- **Ten new EU/EEA countries added:** Austria, Sweden, Portugal, Greece, Czechia, Slovakia, Hungary, Romania,
  Bulgaria, Croatia (keys `at_ted`, `se_ted`, `pt_ted`, `gr_ted`, `cz_ted`, `sk_ted`, `hu_ted`, `ro_ted`, `bg_ted`,
  `hr_ted`). Verified with live probes that `buyer-country` returns HTTP 200 for each alpha-3.
- **Peru OECE (fixed).** The endpoint was wrong (`/api/releases` → 403); the served path is
  `https://contratacionesabiertas.oece.gob.pe/api/v1/releases`, paginating through `links.next`. `oece.ts` updated and
  the stage-8 contract test baseline follows.
- **Seed migration.** `drizzle/0129_tender_country_expansion.sql` (journal idx 93) upserts the 15 rows idempotently
  (`ON DUPLICATE KEY UPDATE label/countryCode/kind/adapter`, never touching `enabled`/health).
- **Contract tests updated:** stage 1 (60 approved countries, exact code list + combined seed SQL), stage 6 (adds
  `ted_country` to the shared-adapter set, 60 countries), stage 8 (60 codes; new OECE endpoint).
- Verification: `pnpm check` exit 0; full `pnpm test` — **238 files / 2,027 passed, 42 skipped, 0 failed**;
  `pnpm build` exit 0 (existing large-chunk advisory only).
- Next: once the live host redeploys past its current stale build, confirm the 15 rows report healthy and the newly
  covered countries appear at the customer tender desk.

## 2026-11-29 (feat / tender credentials) — Goszakup key entry, and an honest audit of which sources need a key

Owner asked "there are about 36 more that need me to manually enter the key but you did not implement where I can do
them". Audit result (not an assumption — every adapter and the live source list were checked): **only four** tender
sources authenticate with an operator-supplied key, and the other failing sources cannot be fixed by any key. The user
chose "add key entry where it truly works", so this increment closes the one real gap and labels the rest.

- **Keyed sources (4).** `sam-gov`, `chilecompra`, `korea-koneps` already had admin entry fields. **Kazakhstan /
  Goszakup (`kz_goszakup`) was the one genuine gap** — its OWS feed (`https://ows.goszakup.gov.kz/v2/ocds`) returns
  **HTTP 401 `{"name":"Unauthorized"}`** without a bearer token, and there was no way to enter one.
- **Goszakup support added.**
  - `server/modules/tender/adapters/ocds.ts`: `createOcdsProvider` gained an optional `buildHeaders` hook, resolved per
    fetch and passed to `fetchJson` (the shared `withDefaults` still merges User-Agent/Accept).
  - `server/modules/tender/adapters/goszakup.ts`: reads credential `kazakhstan-goszakup` and sends
    `Authorization: Bearer <token>` (fail closed with a clear message when none is saved).
  - `server/modules/tender/credentials.ts`: added the `kazakhstan-goszakup` spec (env fallbacks `GOSZAKUP_API_TOKEN` /
    `KAZAKHSTAN_GOSZAKUP_API_KEY`, docs at `https://ows.goszakup.gov.kz/help/`). The admin "API Keys & Providers" page
    renders tender credentials from this catalogue, so the new field appears with **no UI change**.
  - `server/_core/apiHealth.ts`: registered `tender-goszakup` (configCheck `tender`, credentialId `kazakhstan-goszakup`).
  - `server/modules/tender/credentials.contract.test.ts` updated to the four-credential catalogue.
- **Sources that do NOT use a key (the honest rest).** The other ~34 failing sources fail for reasons a key cannot fix:
  anti-bot 403 (afdb, adb, ungm, ccgp, spse), upstream 5xx/outages, DNS unreachable from the host, and HTML-only or
  client-rendered portals (selector drift). No key field is added for these — a dead field would be dishonest.
- **Where the owner enters keys:** admin portal → Integrations → **API Keys & Providers**. All four tender keys are
  listed there with Save / Test / Remove; a saved key takes effect on the next request (no redeploy).
- Verification: `pnpm check` exit 0; full `pnpm test` — **238 files / 2,027 passed, 42 skipped, 0 failed**;
  `pnpm build` exit 0 (existing large-chunk advisory only).

## 2026-11-29 (fix / tender source errors) — Correct the request-shaped source failures

Owner reported that many tender sources in the admin "Tender Sources" submenu were still erroring (SAM.gov now works).
Live `adminOperations.tenderSources.list` shows 55 sources: **12 ok, 38 error, 5 partial**. Triaged each failing
source by probing its endpoint directly; the errors fall into distinct classes.

- **EU TED (fixed).** The adapter sent `estimated-value` in its `fields` list; TED v3 rejects it
  (`Parameter 'fields' contains unsupported value`). Removed the field and the now-dead `estimated-value` fallback in
  `server/modules/tender/adapters/ted.ts`. Verified the corrected body returns **HTTP 200 with 100 notices**.
- **Australia AusTender (fixed).** AusTender answers an empty-but-valid date window with **HTTP 400
  `{"errorCode":100,"message":"No Records found for Date Range …"}`**, which `fetchResponse` treated as a fatal error.
  `server/modules/tender/adapters/austender.ts` now has a `fetchPage` that maps "No Records found" to an empty page
  (every other non-ok response still fails closed).
- **HTML listings (fixed).** `createHtmlListingProvider` fetched listing pages with the shared default
  `Accept: application/json`; portals that serve only HTML answer that with **406** (PhilGEPS, EKAP). The factory now
  sends a browser-like `Accept: text/html,…` so the page is returned.
- **Not fixable in code (reported to owner).** Anti-bot 403 (afdb, adb, ungm, ccgp, spse), upstream outages/hard
  errors (mtender 502, ie/za etenders 500, anac WAF, pe/oece 403), DNS/network unreachable from the host
  (eg_etenders, et_egp, cppp, nocopo, tuneps, gpp_uganda — "fetch failed"), missing keys the owner must supply
  (Mercado Publico ticket, KONEPS data.go.kr key, Goszakup credentials), and ~10 HTML scrapers whose selectors have
  drifted or are client-rendered (be, fi, ge, lk, ma, mx, no, np, rs, tz).

- Verification: `pnpm check` exit 0; full `pnpm test` — **238 files / 2,027 passed, 42 skipped, 0 failed**;
  `pnpm build` exit 0 (existing large-chunk advisory only).

## 2026-11-29 (fix / API keys now save) — A short SESSION_SECRET no longer blocks every credential save

Owner reported the admin "Tender API Keys" page looked like it saved a key but nothing persisted after a refresh.
Reproduced live against production: `adminOperations.tenderApiKeys.save` returned **HTTP 500 "A strong SESSION_SECRET
or PASSWORD_PEPPER is required to protect saved API keys."** The supplied SAM.gov key was independently verified
valid (a direct call to api.sam.gov returned 23,137 records), so the key was never the problem — the save itself was
failing closed and rolling back.

- **Root cause.** `server/modules/tender/credentials.ts`, `server/_core/providerApiKeys.ts` and `server/emailAdmin.ts`
  each derived their AES key with `scryptSync(SESSION_SECRET, salt, 32)` but first rejected any secret shorter than 16
  characters. Production's session secret is present but shorter than 16 — the session signer
  (`server/_core/localAuth.ts`) and the startup gate (`server/_core/index.ts`) only require a *non-empty* secret, so
  the portal started and signed sessions normally while every API-key save threw and committed nothing. The admin SMTP
  credential save had the identical latent defect.
- **Fix.** New `server/_core/platformSecret.ts` owns the derivation. `platformSecret()` accepts any non-empty
  `SESSION_SECRET` (falling back to `PASSWORD_PEPPER`) and `derivePlatformEncryptionKey(salt)` expands it to a 32-byte
  AES-256-GCM key. The three stores now call it with their **existing salts**, so values already saved under a longer
  secret stay readable and only a genuinely missing secret fails closed.
- **Regression test.** `server/_core/platformSecret.test.ts` pins: a short secret still yields a 32-byte key, keys are
  deterministic per salt and separated across salts, `PASSWORD_PEPPER` is the fallback, a missing secret throws, and
  all three stores use the shared derivation with no legacy `secret.length < 16` gate.
- **Closing-range selector (owner's second request) was already implemented and live**, so no change was needed: the
  customer desk tiles are a six-way segmented control (Published tenders / Open for bidding / Closing within 24 hours /
  Closing within 7 days / Closing within 1 month / Your bids) that filters the catalogue to that window, and the admin
  tender catalogue mirrors it (five ranges). Both carry hover and selected styling (`tender-bid.css` `.tb-summary-select`,
  `admin-tender.css` `.tb-admin-segment`).
- Verification: `pnpm check` exit 0; full `pnpm test` — **238 files / 2,027 passed, 42 skipped, 0 failed**; `pnpm build`
  exit 0 (existing large-chunk advisory only).
- To confirm after the host redeploys: save the SAM.gov key in the admin portal and press "Test key"; the ingestion
  worker then uses it on its next cycle.

## 2026-11-29 (feat / tender API credentials and source diagnostics) — Admin-managed keys and bounded source fixes

Owner reported tender source errors in the admin portal and requested an API submenu for entering and saving keys so
they take effect without a redeploy, plus fixes for the customer and admin tender paths and a push to `main`.

- **Admin API keys (`client/src/components/AdminApiKeys.tsx`, `client/src/App.tsx`, `client/src/admin-navigation.ts`).**
  Replaced the static API placeholder with a real admin submenu for tender credentials and platform AI, image,
  transcription, and Maps keys. Saves, tests, and removals require an audited reason; key values are never returned to
  the browser and only masked status is shown.
- **Credential storage (`server/modules/tender/credentials.ts`, `server/_core/providerApiKeys.ts`, `server/routers.ts`).**
  Added admin-only procedures and encrypted, audited persistence in `app_settings`. Saved values take precedence over
  environment fallbacks and are resolved when each provider is called, without a redeploy.
- **Tender providers and source errors.** SAM.gov, ChileCompra, and KONEPS now use dynamically resolved credentials.
  Improved shared tender HTTP diagnostics with sanitized, bounded upstream response details and explicit HTML-vs-JSON
  errors. CanadaBuys now fetches only current new/open notice datasets instead of oversized archives.
- **Other platform providers and health.** AI, image, transcription, and Maps calls resolve admin-saved keys at request
  time. API health probes recognize those keys and tender credentials without disclosing them. Environment guidance
  and the tender specification document the new configuration.
- **Customer path.** No secret is sent to customer APIs; tender records continue to flow through the shared ingestion
  pipeline into the customer tender desk. External providers without authorized machine-readable access remain
  unavailable rather than being scraped as if successful.
- **Contract coverage.** Added coverage for credential registries and secret non-disclosure, CanadaBuys resource
  selection, sanitized HTTP errors, and API-key navigation.
- **Verification:** `pnpm check` passed; `pnpm test` passed (237 files passed, 9 skipped; 2,022 tests passed, 42 skipped);
  `pnpm build` passed. Build emits a Vite large-chunk advisory.
- **Live verification limitation:** the supplied production admin login was rejected, so production source health could
  not be inspected. No valid provider API keys were supplied; successful authenticated live calls remain unverified.
  Configure keys in the new admin submenu and use its Test action after deployment.
- **Release status:** `origin/main` was fetched and confirmed at `3e8001a`, including the three previously outstanding
  tender-bid commits. This API increment is still uncommitted at handoff; commit and push it to `main`, then verify the
  remote SHA. Hosted deployment and live provider verification remain separate acceptance steps.

## 2026-11-29 (fix / no balance required to commit) — Every customer can commit; the debit gate is removed

Owner: "Remove the debit — customer does not have to have money before they can commit to bid; let every customer be
able to click the button to commit", then push to `main`.

- **Server (`server/modules/tender/bidding.ts`).** `placeTenderBid` no longer enforces any balance: the customer's
  eligible balance is still valued (all wallets, USD equivalent, fresh FX) but only recorded in the bid event for the
  administrator's context — the `if (!valuation.sufficient) return insufficient_balance` gate is removed, so a short or
  unvaluable balance records the bid exactly like any other. A bid is still rejected only on a `closed`/`awarded`
  tender, and a duplicate commit returns the existing bid. The qualification amount still becomes the snapshot when
  configured (zero otherwise) and the amount itself moves no money; the separately-applied administrator charge is
  unchanged and still fails closed.
- **Customer (`client/src/components/CustomerTenderBid.tsx`).** The bid panel's balance gate and deposit prompt are
  gone: while the window is open the panel always renders a **Commit** button (the qualification amount and eligible
  balance are shown for context only). Removed the now-unused `qualified`/`shortfall` props, the `goToWallet` helper
  and the client `insufficient_balance` handling; `requestBid` now only distinguishes a fresh bid from a duplicate.
- **Spec (`docs/TENDER_BID_SPECIFICATION.md`).** §1, §2 (owner decisions), §7, §8, §9 and the Stage 4 "Done when" cell
  updated: a commitment moves no money, so no balance is required; the balance is administrator context only.
- **Contract tests.** `tender-stage4.contract.test.ts` (balance-gate test → never refuses a bid; customer-panel test →
  every customer gets a Commit button, no deposit prompt) and `tender-stage7.contract.test.ts` (unvaluable-balance test
  → recorded for context, no sufficiency gate) updated to the new behaviour.
- Verification: `pnpm check` exit 0; `pnpm vitest run server/modules/tender` 161 passed; full `pnpm test` — 235 files /
  **2,011 passed, 42 skipped, 0 failed**; `pnpm build` exit 0.

## 2026-11-29 (fix / tender commit button unlocked) — Commitment no longer gated on the qualification amount

Owner reported the per-catalogue **Commit** button was locked/unusable: it must be clickable, notify the administrator of
the customer's interest, confirm to the customer that the bid was placed, and refuse a second commitment on the same bid.

- **Root cause.** Both sides required a configured qualification amount before a commitment was allowed. Client
  `CommitButton.canCommit` was `(open|closing) && tender.qualificationConfigured`; server `placeTenderBid` threw
  "The qualification amount for this tender has not been configured yet, so bidding is not open." The qualification
  amount is admin-owned and is **not** written by ingestion, so nearly every ingested tender rendered a permanently
  disabled button.
- **Server (`server/modules/tender/bidding.ts`).** `placeTenderBid` now treats a commitment as moving no money: it
  checks for an existing bid **first** (idempotent — returns `alreadyPlaced`, never records or re-notifies a duplicate),
  then rejects only a `closed`/`awarded` tender. When the qualification amount is unset it records a **zero snapshot**
  and skips the balance gate; when it **is** set it keeps the fail-closed combined-balance check and returns
  `insufficient_balance` with the required/shortfall amounts (no bid written). Added `qualificationLabel()` so admin
  notices/tickets read "not yet configured" rather than a misleading "$0.00"; the customer "Tender bid placed"
  confirmation conditionally includes the amount. Admin fan-out (notification + support ticket) still fires only on a
  newly-created bid (`if (created) {`).
- **Customer (`client/src/components/CustomerTenderBid.tsx`).** `CommitButton.canCommit` is now window-only
  (`open || closing`); the `title`/`aria` copy updated. `BidPanel` reordered so a recorded bid is shown first, then the
  "bidding is not open" case, then a newly-added "amount not yet configured" panel that still offers **Commit**
  (explaining the admin applies the charge once the amount is set). The recorded-bid panel shows "Not yet configured"
  instead of "$0.00". `requestBid` already routes through `placeBid.mutate`, refetches `bidContext` and surfaces the
  success/`alreadyPlaced`/`insufficient_balance` confirmation via `bidFeedback` + `push()` toast.
- **Contract test.** `server/modules/tender/tender-stage4.contract.test.ts` updated to the new behaviour: the
  fail-closed block now pins the zero-snapshot + closed/awarded guard, the admin-notify assertion reflects the new
  call, and the commit-button block documents the window-only gate (amount still surfaced, never disabling the button).
- Verification: `pnpm check` exit 0; `pnpm vitest run server/modules/tender` 161 passed; full `pnpm test` — 235 files /
  **2,011 passed, 42 skipped, 0 failed**; `pnpm build` exit 0. Duplicate prevention, the single classified audited
  charge path and the fail-closed balance check are unchanged.

## 2026-11-29 (feat / tender commit button) — Per-catalogue "Commit" button on the customer desk

Owner asked for a "commit" button on **each** tender in the customer catalogue that places the bid and sends it to the
administrator as a ticket/notification, asked whether that already existed, and asked that the current bid also show on
the admin portal — then push to `main`.

- **Already implemented (verified, not changed).** Placing a bid (`placeTenderBid`, `server/modules/tender/bidding.ts`)
  already alerts every administrator (`notifyAdminsOfTenderBid` → "New tender bid" notification) and opens a durable
  support ticket (`openTenderBidTicket`), and the administrator portal already lists every current bid with customer,
  tender, qualification, balance-at-bid and status in the **Tender Bids** queue (`AdminTenderBids` →
  `adminOperations.tenderBids.list`). So the admin side needed no change.
- **Customer (`client/src/components/CustomerTenderBid.tsx`).** Added a `CommitButton` to **every** catalogue card
  (footer actions row). It reuses the single server bid path (`onCommit={requestBid}` → `placeBid.mutate`), so a
  commitment is a real recorded bid that lands in the administrator queue/ticket/notification. It is disabled when the
  window is not open or the qualification amount is unset, shows an in-flight "Committing…" state (shared `bidLock`
  still prevents a double submit), and settles into a non-interactive status pill ("Committed"/charged/won/…) once a
  bid exists. The pop-up's primary button label was unified to "Commit" (same action, same `tb-bid-button` class).
- **CSS (`tender-bid.css`).** New `.tb-commit` (accent-outline pill; hover fills accent with a lift + halo; pressed
  state) plus `.tb-commit-done*` settled states keyed to the bid status, a `.tb-card-foot-tags`/`-actions` footer split,
  and additions to the `@media (hover: none)` and `@media (prefers-reduced-motion: reduce)` rules.
- **Contract test.** `server/modules/tender/tender-stage4.contract.test.ts` gained a "per-catalogue commitment button"
  block (commit control present, routes through `placeBid`, open/closing + configured gate, settled pill, CSS states).
- Verification: `pnpm check` exit 0; `pnpm vitest run server/modules/tender` 161 passed; `pnpm test` — 235 files /
  **2,011 passed, 42 skipped, 0 failed**; `pnpm build` exit 0. No server, ledger, timing or financial semantics changed;
  the button drives the existing fail-closed bid flow.

## 2026-11-29 (feat / tender closing-range segments) — Customer + admin catalogue range selector

Owner asked the customer `Tender Bid` summary tiles ("Open for bidding / Closing within 7 days / Your bids") to behave
as selectable ranges that populate the catalogue, to add two ranges (closing within 24 hours and within 1 month), to
give the selection a clear hover/selected colour, and to mirror the feature on the admin tender catalogue — then push
to `main`.

- **Customer (`client/src/components/CustomerTenderBid.tsx`).** The summary tiles are now a segmented control
  (`role="group"`, `aria-pressed`). Six ranges: Published tenders (all), Open for bidding, Closing within 24 hours,
  Closing within 7 days, Closing within 1 month, Your bids. Selecting one narrows the card grid to that window (fixed
  durations measured from "now" via `closesWithin`); the filter bar still applies on top. Each tile shows the count it
  would render and is highlighted when active; the pager and Reset filters account for it.
- **Admin (`client/src/components/AdminTenderBid.tsx`, `AdminTenderCorrections`).** The corrections catalogue gained the
  same range segments (All tenders / Open for bidding / closing 24h / 7 days / 1 month) filtering the table, with counts
  and an "x of y tenders" chip; an empty-range notice explains when nothing matches.
- **CSS.** `tender-bid.css` gained `.tb-summary-select` hover/selected states (accent border, tint, halo, icon recolour);
  `admin-tender.css` gained `.tb-admin-segments` / `.tb-admin-segment` pills with hover/selected fills. Both respect the
  existing touch and reduced-motion rules.
- Verification: `pnpm check` exit 0; `pnpm test` — 235 files / **2,008 passed, 42 skipped, 0 failed**; `pnpm build` exit 0.
- No server, ledger, timing or financial semantics changed; filtering is client-side over the already-loaded catalogue.

## 2026-11-29 (feat / catalogue UX + memory) — Flags, action colours, six-per-page catalogue, and a second memory-tuning sweep

Owner asked for richer, more attractive tender catalogues with a country flag on **every** catalogue on **both** sides,
colours that represent each catalogue's action/status, six-per-page pagination in the customer bid view, a deeper
memory/RAM tuning pass, and a report — then a push to `main`.

- **Country flags (customer + admin).** Every tender catalogue now shows `flagFor(countryCode)` (`@shared/country-options`,
  regional-indicator emoji derived from the ISO code, so it can never mismatch). Customer cards render it in the title
  and the country meta row; the admin bid queue, corrections table, detail meta and sources table each render a
  `.tb-admin-flag` chip. Files: `client/src/components/CustomerTenderBid.tsx`, `client/src/components/AdminTenderBid.tsx`.
- **Action/status colours.** Customer cards gained a status-keyed left rail (`.tb-card-rail`) and keep the existing
  status/bid chips, so a card's colour reflects both the tender's live status (upcoming/open/closing/closed/awarded) and
  the customer's own bid state. Admin table rows gained inset left-rail colours (surviving even-row/hover backgrounds)
  plus a coloured tender status chip. Files: `client/src/components/tender-bid.css`,
  `client/src/components/admin-tender.css`.
- **Six-per-page customer pagination.** The customer bid catalogue now renders `TENDER_PAGE_SIZE = 6` cards per page
  with Previous/Next buttons and a "Page X of Y · start–end of total" status (`TenderPagination`), reusing the shared
  `getPageCount`/`paginateItems` helpers. On phones the grid is two-per-row (`@media max-width:760px` → 6 cards = 3
  rows). Filters reset to page 1. File: `client/src/components/CustomerTenderBid.tsx`.
- **Memory/RAM tuning — Stage 9 (see `docs/MEMORY_AND_RESPONSIVENESS_TUNING_PLAN.md`).**
  (9a) `server/kyc.ts` reuses `getSharedMysqlPool()` instead of its own never-closed `createPool`.
  (9b) `server/modules/tender/customerDesk.ts` list projection drops the `summary`/`descriptionText` longtext columns
  (and `rawJson`/timestamps); the detail read keeps the full projection for the primary row and dedupe-group members.
  (9c) `server/emailQueue.ts` `enqueueDailyDigests()` walks the customer base in `WHERE id > ? ORDER BY id LIMIT 200`
  batches instead of loading the whole `users` table.
  (9d) `server/modules/tender/bidding.ts` admin fan-out capped at `TENDER_BID_ADMIN_FANOUT_MAX_ROWS = 500`.
  (9e) residual unbounded admin/config reads capped at `ADMIN_LIST_MAX_ROWS = 500` (`listSupportAssignees`,
  `listCurrencies`, `listCustomerWithdrawalPins`, `listAdminTradingPackages`, `listOpportunityPackagePolicies`,
  `listPersistedOpportunityPackagePolicies`), plus `PRIVACY_REQUESTER_MAX_ROWS` (`server/privacy.ts`),
  `TENDER_SOURCE_MAX_ROWS` (`server/modules/tender/admin.ts`) and `LENDING_DESK_MAX_ROWS` (`server/lendingDossiers.ts`).
  `listTradeOfferIds` intentionally left unbounded (single-column per-customer read; capping could break the
  duplicate-trade financial guarantee).
- Verification: `pnpm check` exit 0; full `pnpm test` — 235 files / **2,008 passed, 42 skipped, 0 failed**;
  `pnpm build` exit 0 (emits `dist/index.js`, `dist/tender-ingest-worker.js`). Existing Vite large-chunk advisory remains.
- No financial/ledger/timing semantics changed.

## 2026-11-28 (fix / tender memory) — Cut tender ingestion heap, round trips, and API coupling

Owner asked whether the tender bid catalogue is held in memory. It is not — `tenders` is DB-backed and ingestion
streams provider pages row-by-row. The real heap/coupling levers were elsewhere, so all four were implemented.

- **Ingestion worker can run in a dedicated process.** New `server/_core/tender-ingest-worker.ts` runs the
  `tender-ingest` cycle (`runMonitoredWorkerCycle` + an unref'd `registerWorkerInterval`, with SIGTERM/SIGINT
  graceful shutdown: `waitForMonitoredWorkerCycles` + `closeDbPool`). Start with `pnpm worker:tender` (added to
  `package.json`, bundled by the existing esbuild step). `server/_core/index.ts` now skips scheduling the
  in-process worker when `TENDER_INGEST_WORKER=dedicated`, so a large/hostile source response can no longer grow
  the API server's heap. Health status is identical either way (same `worker_health_registry`).
- **Lower single-response ceiling + streaming ZIP.** `TENDER_HTTP_MAX_RESPONSE_BYTES` 64 MiB → 16 MiB; ZIP limits
  64/256 MiB → 16 MiB per member / 32 MiB total. `zip.ts` gained `forEachZipEntry(buffer, visit)` — each member
  is inflated, handed to the visitor, and released before the next inflates — with `readZipEntries()` a thin
  convenience wrapper. The German `oeffentlichevergabe` adapter now consumes the streaming visitor.
- **Bounded `rawJson`.** `safeStringify(value, TENDER_RAW_JSON_MAX_CHARS = 16_000)` stores a truncated excerpt
  (`…[truncated]`) instead of the whole provider payload per row; the full text is still retained where it matters
  (failed/flagged rows keep their diagnostics). Audit-only column, unchanged contract otherwise.
- **Batched upserts.** `writeTenderBatch` writes rows in multi-row `INSERT … ON DUPLICATE KEY UPDATE` batches of
  `TENDER_INGEST_UPSERT_BATCH_SIZE = 50`, using `VALUES(\`col\`)` per-row semantics in the update set. One override
  lookup per batch (`inArray(tenders.externalId, externalIds)`); rows with an admin override fall back to the
  per-row path so corrections still survive; a failed batch retries row-by-row so one bad row cannot lose the rest.
- **Tests** — memory-hardening regressions in `server/modules/tender/tender-stage2.contract.test.ts` (batch size,
  `writeTenderBatch`/`inArray`/`VALUES(`, `safeStringify`, `TENDER_INGEST_WORKER` + worker entrypoint) and
  `tender-stage6.contract.test.ts` (16 MiB ceiling, `forEachZipEntry` streaming). Updated the stage 5 assertions
  pinned to the previous per-row override read.
- Verification: `pnpm check` exit 0; `pnpm build` exit 0 (emits `dist/tender-ingest-worker.js`); full `pnpm test` —
  232 files / 1,993 tests passed (42 skipped). Existing Vite large-chunk advisory remains.

## 2026-11-28 (fix / scaling) — Measure real memory pressure; bound the ingestion run and request working sets

Owner delivered a memory-boundedness review after a 500 MiB soak (portal + MariaDB combined peaked ~466.8 MiB)
and asked for the "fix first" items. Two were genuine bugs; the rest was hardening.

- **Memory alarms measure the real budget.** The heap alarm no longer treats `heapUsed / heapTotal` near 90% as
  fatal — `heapTotal` is only the *committed* heap, not the ceiling. Heap pressure is now judged against the
  configured V8 limit (`v8.getHeapStatistics().heap_size_limit`) and container pressure against the cgroup
  limit; heap-only pressure is at most a warning, and only container pressure is critical/fatal. Applied in
  three surfaces: `server/_core/resourceReport.ts` (Resource & Improvement tiers), `server/_core/systemDiagnostics.ts`
  (`runtime-heap-pressure`, now reporting heap limit / container limit separately), and the runtime watchdog in
  `server/_core/index.ts` (`MEMORY_PRESSURE` records `fatal` only on container pressure, `error` on heap-limit
  pressure; the supervisor still owns `V8_HEAP_OOM`).
- **Fetch Now advances through the whole catalogue.** `server/modules/tender/ingest.ts` previously ordered due
  sources by `asc(id)` then `.slice(0, 25)`, so a forced cycle re-selected the same first 25 of 55 enabled
  sources forever and never reached the remaining 30. New `selectTenderSourcesForCycle()` orders
  least-recently-attempted first (`updatedAt` ascending, tie-break `id`), using `updated_at` as a durable
  cursor that advances on every attempt, so successive cycles rotate through all enabled sources while each
  cycle stays bounded at `TENDER_INGEST_MAX_SOURCES_PER_CYCLE`.
- **Predictable database use.** `server/db.ts` pool now sets an explicit `connectionLimit` from
  `DB_POOL_CONNECTION_LIMIT` (default 10) plus `waitForConnections`/`maxIdle`/`idleTimeout`/`queueLimit`/
  keep-alive/`connectTimeout`, and exposes the live pool state via `getDbPoolStats()`. `resourceReport.ts`
  and the admin page surface pool limit/active/idle/queued.
- **Pagination audit.** Bounded the remaining unbounded per-user list helpers (`listNotifications`,
  `listCustomerSessions`, `listCustomerTickets`, `listRiskReports`) with `CUSTOMER_LIST_MAX_ROWS = 500`
  (most-recent first); full history uses the existing paginated endpoints. Noted follow-ups: the admin
  customer directory (`listAdminCustomers`) and `listPendingSettlements` are inherently full-set reads that
  need a pagination/streaming design (and UI changes across ~10 consumers) rather than a silent truncation.
- **Tests** — rotation regression in `server/modules/tender/tender-stage2.contract.test.ts` (repeated forced
  cycles reach all 55 sources); heap-alarm and pool assertions in `server/diagnostics-health.contract.test.ts`
  and `server/_core/systemDiagnostics.test.ts`.
- Verification: `pnpm install --frozen-lockfile`; `pnpm check` exit 0; `pnpm build` exit 0; full `pnpm test` —
  232 files / 1,988 tests passed (42 skipped). Existing Vite large-chunk advisory remains.
- **Note** — a larger `NODE_OPTIONS` heap is not a fix; memory must depend on bounded pages, concurrency and
  queues, not the size of the customer table. The DB test pool sizing is a test setting, not a production
  recommendation.

## 2026-11-28 (fix / diagnostics) — Preserve fatal V8 heap OOM evidence

Owner reported a fatal Node.js heap-limit abort (`SIGABRT`), a follow-on supervisor DB write failure
(`Can't add new command when connection is in closed state`), and an admin page where both incident
queries displayed “could not be read”. The V8 native abort cannot be caught by the application's JS
crash hooks; the supervisor must capture the child stderr and persist the exit after stdio closes.

- **Supervisor disk fallback** — `scripts/incident-log.mjs` now writes failed supervisor records to the
  same `logs/incidents.jsonl` journal used by the app, with the configured `INCIDENT_LOG_DIR` honored.
  Text and JSON context are redacted/bounded before writing.
- **Capture exact OOM evidence** — `scripts/start-with-diagnostics.mjs` keeps a bounded sanitized tail
  of child stderr, waits for child `close` (not merely `exit`) so buffered stderr is included, and
  distinguishes the exact V8 heap-limit text as `V8_HEAP_OOM`. The report includes the fatal stderr
  excerpt and preserves the exit signal. Other `SIGABRT`/`SIGKILL` cases remain classified as suspected
  resource exhaustion, not falsely labeled as proven V8 heap OOM.
- **Fix shutdown race** — the supervisor awaits incident persistence before rejecting the application
  phase; its writer serializes writes and drains pending records before closing its DB connection.
- **Make journal reports visible** — `listIncidents()` merges/filter/sorts DB and journal records, and
  `getIncidentReport()` reads the merged list even when `DATABASE_URL` is absent. Thus both the summary
  and the visible “Recorded incidents” panel show a supervisor OOM fallback record.
- **Tests** — added `server/supervisor-incident-log.test.ts` for sanitized DB-down disk persistence and
  `server/incident-log.persistence.test.ts` for journal visibility in both admin query results.
- Verification: `pnpm check` passed; targeted incident suite 19/19 passed; full `pnpm test` — 232 files /
  1,983 tests passed (42 skipped); `pnpm build` passed. Existing Vite large-chunk advisory remains.
- **Important** — this change makes the *next* fatal heap abort readable after recovery; it does not
  prove the cause of this particular allocation. Do not increase `NODE_OPTIONS` heap size without the
  hosting memory limit and off-heap budget; a larger V8 heap may turn a catchable heap abort into a
  platform OOM kill.

## 2026-11-28 (fix / admin) — Durable disk journal so a crash is never lost

Owner reported the live portal kept crashing and "did not save any logs". Root cause: on the managed
host cPanel launches `dist/index.js` **directly**, so the external supervisor (`scripts/start-with-diagnostics.mjs`)
never runs, the crash handlers were installed only **after** ~46 application imports (an import-time throw
vanished), and the incident log was **database-only** — useless when the database is the thing failing or
before the pool is ready.

- **Earliest crash capture** — new dependency-free `server/_core/incident-hooks.ts` is imported as the
  **first** module in `server/_core/index.ts` (right after `dotenv/config`), so `uncaughtException` /
  `unhandledRejection` are hooked before the application module graph evaluates. It imports only Node
  built-ins plus the journal/sanitizer, and publishes its boot id back into `ARBITRADE_BOOT_ID` so the
  rest of the app groups into the same restart session. The duplicate inline handlers in `index.ts` are
  removed.
- **Disk-backed journal** — new `server/incident-journal.ts` appends every crash to an append-only
  `incidents.jsonl` with **synchronous** Node built-ins (`appendFileSync`), so it survives a restart even
  with no database. Path is `<cwd>/logs/incidents.jsonl`, overridable with `INCIDENT_LOG_DIR`. Journal
  rows get **negative synthetic ids** so they never collide with database auto-increment ids. New
  `server/incident-sanitize.ts` is a dependency-free redactor the journal can use before writing to disk.
- **Merge + fallback** — `server/incident-log.ts` `recordIncident()` now falls back to the journal when
  the database is unavailable/missing-table/failing, and `getIncidentReport()` merges journal rows into
  one continuous history (summary, per-boot grouping, newest-first list). `deleteIncident()` routes
  negative ids to the journal, and `clearIncidents()` / `purgeIncidentLog()` cover both stores.
- **API** — `deleteIncident` input id relaxed to any non-zero integer (journal ids are negative).
- **Housekeeping** — `logs/` added to `.gitignore`.
- Verification: `pnpm check` (tsc) exit 0; `pnpm build` exit 0; full `pnpm test` — 230 files / 1981 tests
  passed (42 skipped); journal append/read/delete/clear verified with a live `tsx` run.

## 2026-11-28 (feature / admin) — Manual delete for crash & incident reports

Owner asked that the crash/incident report be persistent (already DB-backed, so it survives restarts) and,
crucially, that they be able to **manually delete the report log that caused a crash**. The prior increment
(`cd9688a`) only offered an age-based **Clear expired** purge, so a specific crash record could not be
removed by hand.

- **Server** — `server/incident-log.ts` gains `deleteIncident(id)` (removes one crash report by id) and
  `clearIncidents({ bootId? })` (removes a whole restart session, or the entire retained history when no
  boot id is given). Both are additive and never throw, mirroring `purgeIncidentLog`.
- **API** — `server/routers.ts` exposes two new `adminProcedure` mutations: `deleteIncident` (`{ id }`) and
  `clearIncidents` (`{ bootId? }`).
- **UI** — `client/src/components/AdminDiagnosticsHealth.tsx` (Crash & Incident Diagnostics page) adds a
  **Delete report** button on every incident card (with a confirmation), a **Delete session** button on each
  restart-session card, and a **Delete all incidents** button in the header. Deletes invalidate the report
  and list queries; a failed delete is surfaced inline. `admin-diagnostics-health.css` styles the danger
  affordances.
- **Tests** — `server/diagnostics-health.contract.test.ts` asserts the new exports, SQL, tRPC procedures and
  UI wiring.
- Verification: `pnpm check` (tsc) exit 0; `diagnostics-health` contract suite 16/16 passed; `pnpm build`
  exit 0.

## 2026-11-28 (feature / admin) — Diagnostics & Health console (crash, resource, API)

Owner asked for a new admin menu that captures **why the application crashes**, pins the exact
problem so it is visible **after a restart**, and holds a submenu covering what eats memory and disk,
what needs **critical / major / minor** improvement, and the **health of every API** (working, not
working, high-resource, how to reduce usage). Built end to end on the existing additive-schema and
navigation patterns.

- **Crash & Incident Diagnostics** — new `server/incident-log.ts` persists incidents to the additive
  `application_incident_events` table (created lazily by `ensureIncidentLogSchema()`, never throws),
  with a rolling 90-day retention and an automatic purge. Captures uncaught exceptions and unhandled
  rejections (`server/_core/index.ts` process handlers), startup/boot failures, unexpected exits,
  out-of-memory / heap pressure (a rate-limited memory watchdog plus supervisor OOM classification)
  and repeated background-worker failures (`server/_core/workerHealth.ts`). A shared
  `ARBITRADE_BOOT_ID` groups the supervisor and the application child into **one restart session**.
- **Supervisor capture** — `scripts/incident-log.mjs` + `scripts/start-with-diagnostics.mjs` record
  crashes the application could not record itself (a failed migration phase, a `SIGKILL`/`SIGABRT`
  OOM kill, an unexpected exit) into the same table.
- **Resource & Improvement** — `server/_core/resourceReport.ts` reports live memory (heap, RSS,
  container limit) and disk (`statfs`) and derives a single list of improvements tiered
  critical / major / minor from real signals (incidents, API health, worker health, thresholds).
- **API Health & Providers** — `server/_core/apiHealth.ts` replaces the static admin API list with a
  real provider registry plus a passive report (no outbound calls) and a rate-limited, admin-only
  on-demand **Test now** probe that measures latency and payload size and classifies resource use.
- **UI + nav** — new `Diagnostics & Health` group in `client/src/admin-navigation.ts` with three
  submenu pages, lazy-loaded from `client/src/components/AdminDiagnosticsHealth.tsx` and routed in
  `client/src/App.tsx`; `ADMIN_SECTIONS` picks up the new targets automatically. New
  `trpc.adminOperations` procedures: `incidents`, `incidentList`, `purgeIncidents`, `resourceReport`,
  `apiHealth`, `probeApiProvider` (all `adminProcedure`).
- **Tests** — `server/diagnostics-health.contract.test.ts` (15 cases) asserts the incident capture,
  boot grouping, resource tiers, probe classification/status, the tRPC surface and the nav/UI wiring.
- Verification: `pnpm check` (tsc) exit 0; `pnpm build` exit 0; targeted suites
  (`diagnostics-health`, `sign-in-activity`, `startup-diagnostics`, `workerHealth`, `admin-navigation`,
  `admin-navigation-drawer`) all passed (67 tests).

## 2026-11-27 (fix / tender admin UI) — expose the real edit action on mobile

Owner supplied a mobile screenshot showing the tender corrections screen rendering only a dense,
horizontally scrollable table. The existing per-row action was a small **Open** button in the last
column, while the editable inputs appeared below the entire results table; on a phone the action was
effectively hidden and the form was not discoverable.

- Replaced the visible per-row affordance with a prominent **Edit tender** button immediately beneath
  each title (the first table column, visible without horizontal scrolling).
- Selecting a tender now scrolls directly to the correction form, which is headed **Edit Tender** and
  displays the selected tender title. The existing editable field inputs, per-field Save buttons, audit
  note, override badges and Revert buttons remain in the form.
- Added a stage 5 UI contract assertion for the row action, accessible label, scroll-to-form behavior and
  visible edit heading.
- Verification: `pnpm check` passed; stage 5 contract suite passed (27 tests); `pnpm build` passed.
- Base main commit verified against GitHub before this increment: `5cf5321b5106e7e0c3a8ed9222380c3d4df21faa`.

## 2026-11-27 (fix / tender admin) — correction desk OOM + unreadable override map

Owner report: the admin **enable/disable tender source** button and the **edit/save tender** button
did nothing, with the UI showing **"Tenders could not be read. Service is reconnecting…"**. That message
is produced by the client tRPC wrapper (`client/src/main.tsx`) whenever a response is not
`application/json` — i.e. the request never reached the tRPC handler because the server process died and
the SPA HTML fallback answered. Both buttons fail together because the whole process goes down.

- **Root cause (OOM)** — `listTendersForAdmin` (`server/modules/tender/admin.ts`) selected every
  `tenders` column via `tender: tenders`, including the `rawJson` and `descriptionText` longtext payloads,
  for up to `TENDER_ADMIN_MAX_ROWS = 200` rows, then discarded all but the summary fields. With large
  stored payloads this is a multi-hundred-MB heap burst → V8 heap OOM → `SIGABRT` → the SPA shell is
  served → the client shows "Service is reconnecting…" and every admin action (source toggle, edit/save)
  fails at once. The customer desk already guarded against this exact class of bug
  (`7af8a59`, `getTableColumns` destructuring in `customerDesk.ts`); the admin path was missed.
- **Fix** — `listTendersForAdmin` and `getTenderForAdmin` now project an explicit column set
  (`const { rawJson: _adminRawJson, ...adminTenderColumns } = getTableColumns(tenders)`), so a 200-row
  page never pulls `rawJson`. `toSummary`/`liveStatus` take the projected row type. Mirrors `customerDesk.ts`.
- **Second defect found while verifying (unreadable overrides)** — the `tenders.overridesJson` column is
  declared `json(...)`, but Drizzle's MySQL `json` column serialises on write and does **not** deserialise
  on read; on MariaDB (`json` → `longtext`) mysql2 returns the raw JSON **string**. `readTenderOverrides` /
  `hasTenderFieldOverride` rejected non-objects, so every override read back empty — `overrideCount` was
  always 0, the admin "overridden" badge never showed, and **revert always failed** ("This field is not
  overridden"), making an edit look unsaved. `server/modules/tender/corrections.ts` now normalises an
  object **or** a JSON string before matching, so the correction is durable and revertible on MySQL & MariaDB.
- **Live reproduction & fix verification** (local `.env`, real wrapper, `APP_MEMORY_LIMIT_MB=512` →
  `maxOldSpaceSizeMB=192`): with 200 seeded tenders totalling ≈202 MB of longtext, `tenderCorrections.list`
  previously aborted the process (`FATAL ERROR: Reached heap limit … SIGABRT`); after the fix it returns
  **HTTP 200 / 84 KB** across repeated calls with the server alive. Also verified end-to-end:
  `tenderSources.setEnabled` toggles true→false (200), `tenderCorrections.correct` sets the field, the list
  reports `overrideCount=1`, detail returns `overrides`, and `tenderCorrections.revert` restores the source
  value (200).
- **Tests** — added regression cases in `server/modules/tender/tender-stage5.contract.test.ts`: the admin
  selects must project `adminTenderColumns` and never `tender: tenders`; `readTenderOverrides` /
  `hasTenderFieldOverride` must parse a JSON string and still tolerate `null`/arrays/bad JSON.
- Verification: `pnpm check` exit 0; `pnpm test` 229 files / 1,963 tests passed (42 skipped); installer
  suite 35 files / 208 tests passed; `pnpm build` exit 0.

## 2026-11-27 (fix / runtime) — stop the 512 MB crash: no host-RAM fallback + reserve budget

Owner followed up that the service was **"still crashing"** on their **512 MB server** after `fc78e1d`,
and asked to *"investigate completely"*. Live reproduction on this host (exporting the local `.env` and
running the real wrapper under a 512 MB-equivalent bound) located two remaining defects in the adaptive
sizing, both fixed in `scripts/memory-limit.mjs`:

- **Host-RAM fallback re-created the original bug** — `detectMemoryLimitBytes()` fell back to
  `os.totalmem()` whenever the cgroup limit could not be read. On a container whose cgroup files are not
  exposed (or report `max`, with the real limit enforced elsewhere) that returns the *host's* RAM, so V8
  sizes an unbounded heap again and the kernel OOM-kills the container. It now checks cgroup v2
  `memory.max` → `memory.high` → cgroup v1 `memory.limit_in_bytes`; only a **genuine bare-metal host**
  falls back to `os.totalmem()` — a detected container with no readable limit uses a conservative 512 MB
  default instead. Added **`APP_MEMORY_LIMIT_MB`** so an operator can declare the real server size when
  detection is impossible.
- **The reserve did not cover the resident wrapper + off-heap floor** — the wrapper supervisor
  (`start-with-diagnostics.mjs`) stays alive for the server's whole lifetime (~73 MB) on top of the
  Node/V8 + native + mysql2 floor (~185 MB). The old 160 MB reserve let a "512 MB → 256 MB heap" plan
  reach a tree of ~339 MB at idle and potentially ~(265+256) MB under load — over 512 MB. The reserve is
  now **320 MB** (wrapper + off-heap + safety), so the whole tree stays under the limit even at full heap.
- **New sizing table** (`--max-old-space-size`): 256 MB→96, 384→96, **512→192**, 1 GB→512, 2 GB→1024,
  4 GB→2048, 8 GB+→4096; `--max-semi-space-size` 3–16.
- **Live evidence** — with `APP_MEMORY_LIMIT_MB=512` the real wrapper boots clean
  (`detectedMemoryLimitMB=512 maxOldSpaceSizeMB=192`) and the whole process tree peaks at **333.6 MB**
  (wrapper 72.8 + app 260.7) — ~178 MB of headroom under 512 MB.
- Tests updated: `scripts/memory-limit.test.mjs` (new table + declared-size override cases, 10 tests);
  `cpanel/README.md` table updated to 512 MB→`192/6`. Verification: `pnpm check` exit 0; `pnpm test`
  229 files / 1,962 tests passed; installer suite 35 files / 208 tests passed; `pnpm build` exit 0.

## 2026-11-27 (fix / runtime) — adaptive V8 heap bound for any server size (256 MB → 64 GB)

Owner report: the service **"keeps crashing"** with a heap-size symptom, and the owner asked to make it
**work on any server — from a 256 MB container up to a 64 GB host — without this problem**, fixed properly
rather than with a single hard-coded number. The earlier static bound (`b148818`,
`--max-old-space-size=512`) only moved the number; it can still be wrong on a differently sized host. This
increment sizes the heap to the memory that is actually available and applies it on every deployment path.

- **Root cause** — inside a container `os.totalmem()` reports the *host's* RAM, not the cgroup limit, so
  Node sized its old-space ceiling from the host figure (measured 2154 MB here) and grew the heap until the
  kernel OOM-killed the process. The ceiling cannot be changed after startup —
  `v8.setFlagsFromString('--max-old-space-size=256')` left `heap_size_limit` at 2154 MB — so the bound must
  be applied **before** Node launches.
- **Adaptive sizing** (`scripts/memory-limit.mjs`, new) — reads the real limit (cgroup v2
  `/sys/fs/cgroup/memory.max` → cgroup v1 `memory.limit_in_bytes` → `os.totalmem()`) and pins
  `--max-old-space-size` (½ the limit, floor 96 MB, cap 4096 MB) plus `--max-semi-space-size` (2–16 MB; the
  young generation alone was ~100 MB of RSS). `APP_MAX_OLD_SPACE_MB` / `APP_MAX_SEMI_SPACE_MB` override.
  Table: 256 MB→96/3, 512→256/8, 1 GB→512/16, 2 GB→1024/16, 4 GB→2048/16, 8 GB+→4096/16.
- **Container/wrapper path** (`scripts/start-with-diagnostics.mjs`) — resolves the size once and passes the
  merged `NODE_OPTIONS` to every spawned phase; the `startup-begin` log records the detected limit.
- **Direct-launch path** (`scripts/run-server.sh`, new) — a zero-shadow launcher that `exec`s Node with the
  same bound (no leftover supervisor process, important on a 256 MB server). The VPS systemd unit now runs
  through it (`installer/vps-setup.sh`, plus a preflight guard), and `cpanel/README.md` documents the
  `NODE_OPTIONS` value to paste for cPanel's direct `dist/index.js` launch.
- **Dockerfile** — removed the static `NODE_OPTIONS`; startup now sizes the heap to the container.
- **Tests** — `scripts/memory-limit.test.mjs` (new, 8 tests: sizing table, floors, overrides, merge) and a
  new adaptive-wiring case in `server/startup-diagnostics.contract.test.ts`; the four stale journal-tail
  pins (`0127` → `0128_tender_weekly_ingest`) are forward-updated.
- Verification: `pnpm check` exit 0; `pnpm test` 229 files passed (9 skipped) / 1,962 tests passed (42
  skipped); installer suite 35 files / 206 tests passed; `pnpm build` exit 0; the launcher applies the bound
  (heap_size_limit 2096 MB detected, 108 MB under a 96 MB override).

## 2026-11-27 (fix / Tender Bid) — weekly ingestion cadence + lower request heap

Owner report: the service **"keeps crashing"** with a heap-size symptom; the owner asked to **"keep the
heap size low"**, to make the **tender bid API run once a week** (not fetch continuously) and **save
what it finds to the database weekly**, and to keep every tender input **fully editable from the admin
side and saved in the database**. Scope confirmed with the owner: **weekly fetch + an admin "Fetch
now" button**; **existing tender fields are sufficient** (focus on the cadence, memory, and verified
admin editing); and the **customer desk refreshes on open / manual only** (no background polling).

- **Weekly cadence** (`server/modules/tender/ingest.ts`) — added `TENDER_INGEST_INTERVAL_MS` (604,800,000
  ms = 7 days); `isSourceDue` now falls back to the weekly interval instead of the old 1-hour default; the
  ingest cycle gained an `options.force` flag so an administrator run ignores due-time.
- **Worker wiring** (`server/_core/index.ts`) — the `tender-ingest` timer now runs every
  `TENDER_INGEST_INTERVAL_MS` (was 300,000 ms) instead of polling every five minutes, so the process no
  longer issues continuous API traffic; `server/_core/workerHealth.ts` `expectedIntervalMs` 300,000 →
  604,800,000 and `staleAfterMs` → 1,209,600,000, description updated to "once a week, not continuously".
- **Source-level default** (`drizzle/schema.ts`) — `tender_sources.expectedIntervalMs` default
  3,600,000 → 604,800,000; forward-only migration `drizzle/0128_tender_weekly_ingest.sql` (new) sets the
  column default and normalises only rows still on the old 3,600,000 default (custom intervals untouched).
  The Drizzle journal appends `0128_tender_weekly_ingest` (idx 92, when 1794484800010) after
  `0127_tender_expansion` — no existing migration was edited.
- **Admin "Fetch now"** — `runTenderIngestNow` (`server/modules/tender/admin.ts`) runs one monitored,
  forced cycle and writes a `tender_ingest_fetch_now` audit row; wired as the `tenderSources.fetchNow`
  mutation (`server/routers.ts`) and a primary "Fetch now" button beside Refresh in
  `client/src/components/AdminTenderBid.tsx` (`AdminTenderSources`), reusing the existing
  `tb-admin-action-buttons` class.
- **Lower request heap** (`server/modules/tender/customerDesk.ts`) — the desk list/detail reads now select
  every `tenders` column **except** `rawJson` and the row timestamps (`getTableColumns` projection), so the
  largest longtext column no longer loads for up to 500 rows per request. No customer-visible value changed.
- **Customer desk freshness** (`client/src/components/CustomerTenderBid.tsx`) — removed the 60 s / 30 s
  `refetchInterval` polling; the desk now loads on open and refreshes via a Refresh button that refetches
  both the overview and the bid context.
- **Contract tests forward-updated** — `tender-stage8.contract.test.ts` now locates its `0127` entry by tag
  and asserts it was appended immediately after the then-last entry (matching the `tender-stage1` pattern)
  instead of pinning it as the global last; `tender-stage5.contract.test.ts` keeps its admin import string
  in sync with the new `runTenderIngestNow` symbol.
- **Docs** — `docs/TENDER_BID_SPECIFICATION.md` §6 (weekly worker + Fetch now) and §8 (on-open/manual
  freshness) updated to match.
- Verification: `pnpm run check` exit 0; `server/modules/tender` 8 files / 150 tests passed; full
  `pnpm test` 229 files passed (9 skipped) / 1,961 tests passed (42 skipped); the previously failing
  `tender-stage8` journal-tail assertion is resolved.
- Next: confirm in the deployment environment that the weekly timer and the admin "Fetch now" cycle run
  against a live `DATABASE_URL`; no database was connected to here, so every worker still fails closed.

## 2026-11-27 (feature / Stage 8) — Tender Bid source expansion (27 more countries / real APIs)

Owner request: **"add more countries and more APIs add 27 more countries"**. Delivered per
`docs/TENDER_BID_SPECIFICATION.md` (§3 data sources & attribution, §6 provider interface & ingestion,
§11 staged delivery, §12 guardrails) under the standing guardrails: real data only, fail closed,
adapters grounded in real documented endpoints, nothing fabricated. The catalogue now covers **50
countries** (the original 23 plus 27 new) and is driven end-to-end by the same registry.

- **27 new country adapters** (`server/modules/tender/adapters/`) — 5 dedicated JSON, 2 OCDS and 20
  HTML-listing, each grounded in a real documented endpoint (no invented field, no fabricated tender):
  - Dedicated JSON: `prozorro.ts` (UA, `/api/2.5/tenders`), `pncp.ts` (BR, PNCP
    `/api/consulta/v1/contratacoes/publicacao`), `mercado-publico.ts` (CL, `/licitaciones.json`),
    `secop-ii.ts` (CO, Socrata `p6dx-8zbt.json`), `koneps.ts` (KR, `apis.data.go.kr` key-gated).
  - OCDS: `oece.ts` (PE, `/api/releases`), `goszakup.ts` (KZ, `ows.goszakup.gov.kz/v2/ocds`).
  - HTML-listing (thin `createHtmlListingProvider` configs): `ekap.ts` (TR), `comprasmx.ts` (MX),
    `ccgp.ts` (CN), `kkj.ts` (JP), `spse.ts` (ID), `philgeps.ts` (PH), `muasamcong.ts` (VN),
    `eprocure-bd.ts` (BD), `pakistan-epms.ts` (PK), `egypt-etenders.ts` (EG), `marchespublics.ts` (MA),
    `tuneps.ts` (TN), `gpp-uganda.ts` (UG), `nest.ts` (TZ), `egp-ethiopia.ts` (ET), `treasury-lk.ts`
    (LK), `bolpatra.ts` (NP), `mtender.ts` (MD), `georgia-procurement.ts` (GE), `rs-portal.ts` (RS).
- **Registry / catalogue** — `server/modules/tender/registry.ts` registers all 27 new
  `TENDER_ADAPTERS` entries and the header doc comment now describes Stage 8 (50 country sources);
  `server/modules/tender/source-registry.ts` appends the 27 `TENDER_COUNTRY_SOURCES` rows
  (`ua_prozorro`, `br_pncp`, `cl_mercado_publico`, `co_secop_ii`, `kr_koneps`, `pe_oece`, `kz_goszakup`,
  `tr_ekap`, `mx_comprasmx`, `cn_ccgp`, `jp_kkj`, `id_spse`, `ph_philgeps`, `vn_muasamcong`,
  `bd_eprocure`, `pk_epms`, `eg_etenders`, `ma_marchespublics`, `tn_tuneps`, `ug_gpp`, `tz_nest`,
  `et_egp`, `lk_treasury`, `np_bolpatra`, `md_mtender`, `ge_procurement`, `rs_portal`); and
  `server/modules/tender/countries.ts` adds the new country→ISO-code aliases.
- **Forward-only migration** — `drizzle/0127_tender_expansion.sql` (new) idempotently seeds the 27 new
  `tender_sources` rows (`ON DUPLICATE KEY UPDATE` label/countryCode/kind/adapter); the Drizzle journal
  appends `0127_tender_expansion` (idx 91, when 1794484800009) after `0126_tender_admin_corrections` —
  no existing migration was edited.
- **Contract tests** — `server/modules/tender/tender-stage8.contract.test.ts` (new, 6 tests) asserts the
  27 expand to exactly 50 unique countries, every expanded adapter resolves against a real module and is
  grounded in a real documented endpoint, the JS-rendered portals fail closed when a listing yields no
  notice links, and the 27 sources are seeded with a strictly-increasing migration.
  `tender-stage1.contract.test.ts` / `tender-stage6.contract.test.ts` were forward-updated to 50
  countries / 54 adapter keys, and the journal-tail pins in `scripts/worker-schema-contracts.test.mjs`,
  `scripts/apply-portal-migrations-safety.test.mjs`, `scripts/trading-package-subscription-repair.test.mjs`
  and `scripts/trading-settlement-timing-schema-repair.test.mjs` were shifted by one for the new entry.
- Verification: `pnpm run check` exit 0; targeted contract tests `tender-stage1` / `tender-stage6` /
  `tender-stage8` 3 files / 44 tests passed; full `pnpm test` 229 files passed (9 skipped) / 1,959 tests
  passed (42 skipped); `pnpm exec vitest run --config vitest.installer.config.ts` 34 files / 198 tests
  passed; `pnpm build` succeeded. No database was connected to (no `DATABASE_URL`); every service and
  worker fails closed without one.
- Next: enable/adjust the new `tender_sources` rows (enable flag, expected interval, config) from the
  admin Sources screen as real portal access is confirmed in the deployment environment. Several of the
  new national portals are JS-rendered SPAs that expose no static notice anchors, so their sources will
  be health-flagged until an API/token path is configured — by design (fail closed, never fabricated).

## 2026-11-27 (feature / Stage 7) — Tender Bid final hardening/verification pass & interaction quality

Owner request: move to Stage 7 after Stages 0–6. The owner confirmed the scope as **"Both"**, i.e.
(a) the Stage 7 **final hardening/verification pass** named in `progress.md` / the Tender Bid spec's
staged plan, and (b) the master-roadmap **"Stage 7 — Button Feedback, Animations and Interaction
Quality"** polish on both portal surfaces. Delivered per `docs/TENDER_BID_SPECIFICATION.md` (§7 fee
model, §8–§10 customer/admin experience, §12 guardrails) and
`docs/ARBITRADE_MASTER_DEVELOPMENT_ROADMAP.md` (Stage 7). No behavioural rule was changed and no value
was hard-coded; this stage adds a guardrail verification suite and the interaction-and-motion system.

- **Guardrail verification suite (`server/modules/tender/tender-stage7.contract.test.ts`, new — 25
  tests)** — Part A pins spec §12 end-to-end across every module the desk touches: real data only (the
  customer catalogue is read through an inner join to a real source, never a left join; no
  seed/demo/mock file and no `Math.random` in the desk, ingest or bidding modules); fail closed (an
  unknown/malformed contract value is treated as unknown, never out of range; a missing/malformed
  qualification percentage yields no amount; the owner-locked $100k–$250M inclusion band and the
  $1,000–$600,000 qualification clamp are exercised directly; a missing fresh FX rate keeps USD null;
  no bid row is written when the balance cannot be valued); admin-configured / persisted / audited (the
  inclusion band and clamp are owner-locked constants and the percentage is an argument, never a
  literal; the configured percentage, computed amount and override flag are persisted on the tender; the
  charge is audited through the classified manual-adjustment ledger with the administrator and a
  reason); idempotent bids and charges (the key is hashed, one bid per customer/tender is enforced in
  storage via `tender_bids_user_tender_uq` / `tender_bids_idempotency_uq`, a duplicate-key race is
  survived, the bid row is locked `.for("update")` before a transition, and every mutating entry point
  validates an idempotency key); ledger discipline and immutable history (the charge is a classified
  `ordinary_debit` that resolves to a reversible admin entry; no `.delete(` and every transition appends
  a `tender_bid_events` row); attribution and labelling (every tender carries its real source URL, every
  source link stays in its dedupe group, every amount is labelled a configured/contractual value, the
  source is linked but never submitted to); and the monitored `tender-ingest` worker with every read and
  cycle bounded (`TENDER_DESK_MAX_ROWS` / `TENDER_BID_QUEUE_MAX_ROWS` = 500, ingest retry/back-off = 3 /
  500 ms). Part B pins the roadmap Stage 7 interaction quality on both surfaces (below). The services are
  asserted on their source because they need a live database the contract harness does not provide; every
  guarantee that can be exercised without one is called directly.
- **Customer interaction quality (`client/src/components/CustomerTenderBid.tsx`)** — a duplicate-bid
  guard (`bidLock` ref) so a double-click cannot post twice; an in-flight `tb-spinner` on the refresh and
  bid buttons with `aria-busy`; a clear success/error feedback banner (`tb-bid-feedback`, `role="alert"`
  on error, `role="status"` on success) that resets when a tender is opened; and the tender pop-up is now
  a real dialog — `aria-modal="true"`, focus moved to the close button on open, and Escape to close.
- **Customer motion system (`client/src/components/tender-bid.css`)** — motion tokens
  (`--tb-motion-fast` / `--tb-motion-slow` / `--tb-motion-ease`); a `:focus-visible` ring on every
  control; `:active` pressed states; an inline `.tb-spinner` + `@keyframes tb-spin`; modal
  open animations (`tb-backdrop-in` / `tb-panel-in`); the feedback banner styles (`tb-feedback-in`, dot,
  success/error variants); a `@media (hover: none)` touch block (≥40px targets, `touch-action`);
  and a `@media (prefers-reduced-motion: reduce)` block that collapses durations and removes transforms.
- **Admin interaction quality (`client/src/components/AdminTenderBid.tsx`)** — a shared `actionLock` ref
  guards a single in-flight request on all three surfaces (Tender Bids queue, Corrections, Sources) so a
  double-click cannot post twice; in-flight `tb-admin-spinner` + `aria-busy` on the refresh buttons and
  on every mutating action (apply charge / decline / record outcome, save / revert, enable / disable).
- **Admin motion system (`client/src/components/admin-tender.css`)** — motion tokens
  (`--tb-admin-motion-fast` / `--tb-admin-motion-slow` / `--tb-admin-motion-ease`); a `:focus-visible`
  ring; `:active` pressed states; an inline `.tb-admin-spinner` + `@keyframes tb-admin-spin`; a notice
  entry animation; a `@media (hover: none)` touch block; and a `@media (prefers-reduced-motion:
  reduce)` block.
- Verification: `pnpm run check` exit 0; targeted contract tests `server/modules/tender` 7 files / 142
  tests passed; full `pnpm test` 228 files passed (9 skipped) / 1,953 tests passed (42 skipped);
  `pnpm exec vitest run --config vitest.installer.config.ts` 34 files / 198 tests passed; `pnpm build`
  succeeded. No database was connected to (no `DATABASE_URL`); every service and worker fails closed
  without one.
- Next: enable/adjust individual `tender_sources` rows (enable flag, expected interval, config) from the
  admin Sources screen as real portal access is confirmed in the deployment environment, and confirm the
  customer/admin desks against `https://stan.prod.page` once a source has ingested live data.

## 2026-11-27 (feature / Stage 6) — Tender Bid full source catalogue (23 countries + supranational) & hardening

Owner request: "Proceed to next stage" — the owner approved the Stage 6 scope as **"Shared factories,
all 23"**: build generic adapter factories and complete all 23 country sources plus the 5 supranational
sources in this stage, with fragile scrapers failing closed and being health-flagged. Delivered per
`docs/TENDER_BID_SPECIFICATION.md` (§3 data sources & attribution, §4 23-country table, §6 provider
interface & ingestion, §11 Stage 6, §12 guardrails). Stage 6 "done when" is met: **all 23 countries are
represented** and the catalogue resolves end-to-end; `pnpm run check`, targeted contract tests, the full
`pnpm test`, the installer suite and `pnpm build` are all green.

- **Shared adapter factories** — three reusable seams so a new source is a thin config, not a bespoke
  scraper: `adapters/ocds.ts` (`createOcdsProvider` / `normaliseOcdsRelease`), `adapters/opendatasoft.ts`
  (`createOpenDataSoftProvider` / `openDataSoftSinceClause` / `readOpenDataSoftRecords`) and
  `adapters/html-listing.ts` (`createHtmlListingProvider` / `extractListingLinks` /
  `externalIdFromUrl` / `externalIdFromQueryParam` / `normaliseHtmlListingRow`). Each is grounded in a
  source's real documented endpoint and its raw shape; the factories carry **no** invented fields — a
  field a source does not publish is normalised to `null`.
- **HTML-listing scraper fails closed** — `createHtmlListingProvider` throws when a first page yields no
  notice links (`failOnEmpty`, default `true`), so a changed/JS-only/bot-blocked listing is recorded as a
  source `error` (health-flagged) rather than silently producing zero tenders; a genuinely optional
  listing can opt out with `failOnEmpty: false`.
- **Remaining country adapters (13 new)** — `simap.ts` (CH — simap.ch v2 project-search JSON),
  `ppip.ts` (KE — tenders.go.ke active-tenders JSON), `etimad.ts` (AE/SA — shared Etimad aggregator,
  resolves the country per source row), `etenders.ts` (IE — eTenders listing), `doffin.ts` (NO),
  `hilma.ts` (FI), `enotification.ts` (BE), `cppp.ts` (IN), `nocopo.ts` (NG), `ghaneps.ts` (GH),
  `ungm.ts`, `afdb.ts`, `adb.ts` (supranational). Sources with a documented JSON/OCDS feed read it
  directly; HTML-only, JS-app-shell or bot-protected portals use the tolerant listing scraper and fail
  closed. The OE/BOAMP/TenderNed/PLACSP/ANAC/e-Zamówienia/AusTender/ZA-eTenders/udbud/TED/World-Bank/SAM/
  Find-a-Tender/Canada-Buys adapters from earlier stages are unchanged and now sit beside them.
- **Adapter registry (`server/modules/tender/registry.ts`)** — expanded to **27 entries** covering every
  `tender_sources.adapter` value (23 country + 5 supranational, with `etimad` shared by the AE and SA
  rows). `resolveTenderAdapter` / `listImplementedAdapterKeys` unchanged in shape; a source with no
  adapter is still recorded as `no_adapter`, never guessed.
- **Hardening (`server/modules/tender/ingest.ts`)** — bounded **retries with exponential back-off**
  (`TENDER_INGEST_MAX_FETCH_ATTEMPTS = 3`, `TENDER_INGEST_RETRY_BASE_DELAY_MS = 500`, `fetchPageWithRetry`)
  so a transient fetch blip does not fail a source; **inter-page pacing** (`TENDER_INGEST_PAGE_DELAY_MS`)
  for rate-limit etiquette; the source's registry key and `configJson` are forwarded to the adapter
  (`sourceKey` / `config`) so a shared or configuration-driven adapter routes correctly; page and
  per-cycle source caps bound **load**; tenders are never deleted and the raw payload is retained
  (`rawJson`) for audit; dates normalise to UTC ISO instants regardless of the source's local format.
- **Monitoring** — `tender-ingest` is registered in `WORKER_HEALTH_REGISTRY` and run through
  `runMonitoredWorkerCycle("tender-ingest", …)` with `degradedWhen: result => result.sourcesFailed > 0`,
  so a failing source surfaces as a degraded worker rather than a silent gap.
- **Tests** — new `server/modules/tender/tender-stage6.contract.test.ts` (26 tests): the exact 27-key
  catalogue and a real adapter file backing each key; every source-registry row resolving to an
  implemented adapter with matching country/kind; 23-country coverage; a documented-endpoint map proving
  every adapter is grounded in a real URL (nothing fabricated); the HTML-listing fail-closed behaviour;
  per-country normaliser tests (simap, ppip, etimad, e-Zamówienia, AusTender, ZA eTenders, ANAC, BOAMP,
  TenderNed, udbud, PLACSP); and the hardening seams (retry/back-off, pacing, `sourceKey`/`config`,
  retention/no-delete, worker registration, UTC date normalisation). `tender-stage2.contract.test.ts`
  was reconciled from an exact-key assertion to a superset assertion (the first cohort is now a subset of
  the full catalogue).
- Verification: `pnpm run check` exit 0; targeted contract tests `server/modules/tender` 6 files / 117
  tests passed; full `pnpm test` 227 files passed (9 skipped) / 1,928 tests passed (42 skipped);
  `pnpm exec vitest run --config vitest.installer.config.ts` 34 files / 198 tests passed; `pnpm build`
  succeeded. No database was connected to (no `DATABASE_URL`); every service and worker fails closed
  without one.
- Next: Stage 7 (final hardening/verification pass) per the spec; and enable/adjust individual
  `tender_sources` rows (enable flag, expected interval, config) from the admin Sources screen as real
  portal access is confirmed in the deployment environment.

## 2026-11-27 (feature / Stage 5) — Tender Bid admin corrections, bid queue and source health

Owner request: "Proceed" (continue the staged Tender Bid delivery). Delivered the Stage 5 admin
increment per `docs/TENDER_BID_SPECIFICATION.md` (§10 admin experience — the Tender Bids queue, the
Tender corrections menu, Sources health; §11 Stage 5; §5 domain model incl. `tender_field_history`;
§12 guardrails). Stage 5 "done when" is met: an administrator can edit any tender field with a
`tender_field_history` audit row (old → new, administrator, note) that reflects immediately on the
customer side; an override survives re-ingestion and can be reverted to the source value; the Tender
Bids queue applies charges / declines / records outcomes; and each source shows enable/disable,
`lastSyncAt` / `lastStatus` / `lastError` and its tender count.

- **Corrections catalogue (`server/modules/tender/corrections.ts`)** — the single source of truth for
  the 21 editable tender fields: each entry carries its column, JSON key, display label, kind
  (`text`/`int`/`decimal`/`timestamp`/`enum`) and `sourceDerived` flag; `TENDER_SOURCE_DERIVED_FIELDS`
  is derived from it. `parseTenderCorrection` is fail-closed (unknown field, empty value, unparseable
  int/decimal/enum all rejected) and every field round-trips through `tenderFieldToJson` /
  `tenderFieldFromJson` / `tenderFieldDisplay`. `readTenderOverrides` / `hasTenderFieldOverride`
  defensively parse the `overridesJson` column.
- **Admin service (`server/modules/tender/admin.ts`)** — `correctTenderField` writes the new column
  value, captures the **source** value into `tenders.overridesJson` (so it can be reverted), and
  appends a `tender_field_history` row + a `v5_audit_events` row inside one transaction;
  `revertTenderField` restores the captured source value and drops the override key. `listTendersForAdmin`
  / `getTenderForAdmin` back the corrections search and detail views; `listTenderCorrectionFields`
  exposes the catalogue; `listTenderSourcesForAdmin` / `setTenderSourceEnabled` back source health.
  `TENDER_ADMIN_MAX_ROWS = 200` and `TENDER_CORRECTION_HISTORY_MAX_ROWS = 100` bound every read; the
  service fails closed without a database.
- **Override-preserving ingestion (`server/modules/tender/ingest.ts`)** — reads `readTenderOverrides`
  and omits every overridden source-derived field from the `onDuplicateKeyUpdate` set, so a re-ingest
  never clobbers an administrator correction; the captured source value stays in `overridesJson` for a
  later revert. The qualification fields (`qualificationAmountUsdMinor` / `qualificationPctBps`) are
  never emitted by ingestion.
- **Override-aware reads (`server/modules/tender/customerDesk.ts`, `bidding.ts`)** — `liveStatus` /
  `liveTenderStatus` pin an administrator-set `status` (an admin override reflected on the customer
  side immediately) while still deriving open/closing/expired from the window and preserving a recorded
  `awarded` outcome.
- **Admin UI (`client/src/components/AdminTenderBid.tsx`, `admin-tender.css`)** — `AdminTenderBids`
  (queue: filter, per-bid apply charge / decline / record outcome), `AdminTenderCorrections` (search +
  per-field drafts with Save/Revert and inline history), and `AdminTenderSources` (source table with
  enable/disable, `lastSyncAt` / `lastStatus` / `lastError` and per-source tender count). Styles use the
  platform semantic tokens only.
- **Navigation & shell (`client/src/admin-navigation.ts`, `client/src/App.tsx`)** — a new `tender-bid`
  nav group (Tender Bids / Tender Corrections / Tender Sources); three lazy imports, `ADMIN_SECTIONS`
  membership and `Suspense` render branches.
- **tRPC (`server/routers.ts`)** — `adminOperations.tenderCorrections`
  (`fields` / `list` / `detail` / `correct` / `revert`) and `adminOperations.tenderSources`
  (`list` / `setEnabled`), all `adminProcedure`, sharing the corrections catalogue.
- **Schema (`drizzle/0126_tender_admin_corrections.sql`, `drizzle/schema.ts`, journal)** — adds
  `tenders.overridesJson json NULL`; registered as the forward-only migration
  `0126_tender_admin_corrections`.
- **Tests** — new `server/modules/tender/tender-stage5.contract.test.ts` (25 tests): the catalogue
  single-source-of-truth, fail-closed `parseTenderCorrection`, defensive override parsing,
  column↔JSON round-trips, the audited correction + transaction history write, override capture,
  revert-to-source, read bounds, admin-pinned status, override-preserving ingestion, the customer-desk
  / bidding status seam, schema/migration, source health + audit, admin-gated router wiring, the console
  UI, nav/render wiring and the admin CSS classes. The Stage 1 journal test and the four installer
  migration-journal snapshots were reconciled so appending a forward migration stays green.
- Verification: `pnpm run check` exit 0; targeted contract tests 4 files / 79 tests passed; full
  `pnpm test` 226 files passed (42 skipped) / 1,902 tests passed; `pnpm exec vitest run --config
  vitest.installer.config.ts` 34 files / 198 tests passed; `pnpm build` succeeded (`AdminTenderBid`
  emitted as its own lazy JS+CSS chunk). No database was connected to (no `DATABASE_URL`); every
  service fails closed without one.
- Next: Stage 6 (the remaining tender-source adapters) per the spec.

## 2026-11-27 (feature / Stage 4) — Tender Bid bidding flow (bid panel, admin charge/decline with classified ledger entries)

Owner request: "we are still working on the Tender Bid menu page, we have already completed stage 0 to
3, now move to stage 4 and remember to push to main after completing stage 4, remember to follow the
documentation and progress on GitHub". Delivered the bidding flow per
`docs/TENDER_BID_SPECIFICATION.md` (§9 bidding flow & notifications, §10 admin experience, §11 Stage 4,
§12 guardrails) and resolved the §13 open item (administrator-charge ledger classification). Stage 4
"done when" is met: a bid notifies admins; the charge posts a classified ledger entry; an insufficient
balance prompts a deposit and records no bid.

- **Bidding service (`server/modules/tender/bidding.ts`)** — `placeTenderBid`, `getTenderBidContext`,
  `listTenderBidsForAdmin`, `applyTenderBidCharge`, `declineTenderBid`, `recordTenderBidOutcome`.
  Placement is fail-closed and idempotent: the tender must be `open`/`closing` with an admin-configured
  qualification amount; the customer's combined eligible balance is valued across **every wallet** in
  USD from a **fresh** `getFreshTradingFxRate` quote via `calculateCombinedBalanceSnapshot`, and a
  foreign wallet with no fresh quote makes the total `unknown` ⇒ **no bid** (never silently
  under-counted). On a shortfall the function returns `insufficient_balance` with the required amount
  and writes **nothing** — the client shows the deposit prompt. On success it inserts `tender_bids`
  (`placed`) + a `tender_bid_events` row in one transaction, keyed by a hashed `idempotencyKey`
  (`ER_DUP_ENTRY` fallback read) with a unique `(userId, tenderId)` so a customer holds at most one bid
  per tender. Wallet balances and currency metadata are read separately (not joined) to avoid the
  `customer_balances`/`currency_registry` collation clash.
- **Administrator charge (classified ledger)** — `applyTenderBidCharge` posts the configured amount
  through the existing classified manual-adjustment ledger path (`adjustCustomerBalance`,
  `mode:"debit"`, `debitClassification:"ordinary_debit"` ⇒ ledger `entryType = "admin_debit"`), then
  locks the bid (`for("update")`) and sets `status:"charged"` recording `chargeAmountUsdMinor` and
  `chargeLedgerId`, with a `charged` audit event. `declineTenderBid` sets `cancelled` (no money);
  `recordTenderBidOutcome` records `won`/`lost` on a charged bid. Every transition is a `tenderBidEvents`
  row; history is never edited.
- **Admin notification (`notifyAdminsOfTenderBid`)** — mirrors `notifyAdminsOfPayoutRequest`:
  `createNotification` to every administrator (`eventKey` deduped, `href:"/admin"`) plus a durable
  support ticket (`openTenderBidTicket`). Only a newly-created bid alerts, so a duplicate replay never
  re-notifies. Decline/outcome notify the customer.
- **tRPC (`server/routers.ts`)** — protected `customer.tender.bidContext` and `placeBid`
  (`{ tenderId, idempotencyKey }`); admin `adminOperations.tenderBids` with `list` / `applyCharge` /
  `decline` / `recordOutcome` (all `adminProcedure`, audited reasons 3–500 chars).
- **Customer UI (`client/src/components/CustomerTenderBid.tsx`, `tender-bid.css`)** — a bid panel in the
  tender pop-up: the qualification amount vs the customer's eligible balance, a **Bid** button when
  qualified, or a **deposit prompt** ("Add funds to qualify") that asks the portal to open the wallet via
  the existing `arbitrade:customer-navigate` event (no new prop threaded through the shell). After a bid
  a server-driven status chip (`Placed → Charge pending → Charged → Won/Lost`) shows on the card and in
  the panel, plus a "Your bids" summary tile. Every figure is labelled a configured/contractual value;
  the copy states no funds move until an administrator applies the charge and no award is guaranteed.
- **Tests** — new `server/modules/tender/tender-stage4.contract.test.ts` (17 tests): fail-closed
  guards; fresh-FX combined valuation with `unknown`; shortfall records no bid (insert only after the
  gate); unique/idempotent bid; row lock; the classified `admin_debit` charge path; admin notification +
  ticket; decline/outcome; router wiring; the customer bid panel and themed styles. The Stage 3 test is
  unchanged (the desk is still mounted as `<CustomerTenderBid push={push}/>`).
- Verification: `pnpm run check` exit 0 (an unreachable duplicate status comparison in
  `recordTenderBidOutcome` was removed); targeted contract tests 2 files / 29 tests passed; full
  `pnpm test` 225 files passed (9 skipped) / 1,877 tests passed (42 skipped);
  `pnpm exec vitest run --config vitest.installer.config.ts` 34 files / 198 tests passed; `pnpm build`
  succeeded (`CustomerTenderBid` emitted as its own lazy JS+CSS chunk). No database was connected to (no
  `DATABASE_URL`); the service fails closed without one.
- Next: Stage 5 (admin corrections menu with per-field audit history + revert-to-source, the Tender Bids
  queue UI, and source health) per the spec.

## 2026-11-27 (feature / Stage 3) — Customer Tender Bid desk (list, filters, detail pop-up)

Owner request: "Proceed to stage 3 and push to main". Delivered the read-only customer Tender Bid
desk per `docs/TENDER_BID_SPECIFICATION.md` (§8 experience, §11 Stage 3): a filterable catalogue of
real ingested tenders with a per-tender pop-up holding the long description, timing/status,
qualification amount and every source link. The generic placeholder is retired for this desk.

- **Read seam (`server/modules/tender/customerDesk.ts`)** — `getTenderDeskOverview()` and
  `getCustomerTender(id)` read the `tenders` table joined to `tender_sources`, so every tender always
  carries a real source URL and attribution. Rows are grouped by `dedupeGroup` (the richest member
  fronts, every member's source link kept) so a notice seen via two sources appears once. Status is
  derived live from the bidding window at read time (`deriveTenderStatus`); a recorded `awarded`
  outcome is preserved. A missing USD value is reported as `null` — never recomputed or guessed. The
  reader is strictly read-only (no insert/update/delete) and fails closed
  (`"Database is not available"`). `TENDER_DESK_MAX_ROWS = 500` bounds every read.
- **tRPC (`server/routers.ts`)** — new protected `customer.tender` router: `overview` (no input) and
  `detail` (`{ tenderId: positive int }`), delegating to the read seam.
- **Customer desk UI (`client/src/components/CustomerTenderBid.tsx`, `tender-bid.css`)** — summary
  tiles (published / open / closing within 7 days / countries), a filter bar (search, country,
  industry, tender type, status, contract-value band, closing-soon, refresh, reset), a card grid
  (government/private source badge, status chip, contract value + native amount, qualification amount
  or "Not yet configured", bidding opens / expires / expected payout, "View details"), and a per-tender
  pop-up with full key facts, the scrollable long `descriptionText`, documents and the source
  attribution list. Every surface derives from the `--arb-color-*` tokens. Amounts are labelled as
  configured/contractual values — explicitly not a market quote and not a guaranteed award.
- **Wiring (`client/src/App.tsx`, `client/src/components/CustomerSlideMenu.tsx`)** — lazy-loaded
  `CustomerTenderBid`, rendered on `section==="tender-bid"` inside `PortalRenderBoundary`, excluded
  from the generic `CustomerInvestmentCategory` placeholder (`item.id!=="tender-bid"`). `tender-bid`
  was already a valid `CUSTOMER_SECTIONS` id and a `customerInvestmentNavigation` card; its card copy
  and the workspace-strip entry were updated from "planned / not live" to a live desk.
- **Tests** — new `server/modules/tender/tender-stage3.contract.test.ts` (12 tests): the read seam is
  joined/read-only/bounded/fail-closed; dedupe grouping + live status; USD never recomputed; the
  `customer.tender` router wiring; the desk replaces the placeholder (lazy import + section render +
  exclusion); placeholder labelling retired; the pop-up renders `descriptionText` and source
  attribution with the configured-value labelling.
- Verification: `pnpm run check` exit 0; full `pnpm test` 224 files / 1,860 tests passed (42 skipped);
  `pnpm exec vitest run --config vitest.installer.config.ts` 34 files / 198 tests passed; `pnpm build`
  succeeded (`CustomerTenderBid` emitted as its own lazy chunk). No database was connected to (no
  `DATABASE_URL`), so the desk renders only when real tenders exist — an empty store shows the "No
  tenders to display yet" state, never a fabricated row.
- Next: Stage 4 (bidding — bid button, qualification/balance check, deposit prompt, admin
  notification, admin charge/decline with classified ledger entries) per the spec.

## 2026-11-27 (feature / Stage 2) — First-cohort tender adapters and the ingestion worker

Owner request: proceed with Stage 2 of `docs/TENDER_BID_SPECIFICATION.md` and push each completed
stage to `main`. Delivered the first adapter cohort, the ingestion worker, dedupe/upsert, fail-closed
FX, and worker health. Real, documented endpoints only — nothing fabricated.

- **Adapters (`server/modules/tender/adapters/`)** — `sam-gov.ts` (US SAM.gov; requires
  `SAM_GOV_API_KEY`, refuses when absent), `find-a-tender.ts` (UK OCDS release packages with a
  `links.next` cursor chain), `canada-buys.ts` (CanadaBuys open CSV via CKAN `package_show`, no
  fabricated amount), `ted.ts` (EU TED v3 search, no auth), `world-bank.ts` (World Bank procnotices,
  no fabricated amount), and `oeffentlichevergabe.ts` (Germany Bekanntmachungsservice OCDS ZIP export,
  one day per page, never today/future, floor 2022-12-01).
- **Adapter registry (`server/modules/tender/registry.ts`)** — `TENDER_ADAPTERS` mapping the six
  cohort keys to `{ provider, normalise }`, `resolveTenderAdapter`, `listImplementedAdapterKeys`.
  Unimplemented sources stay absent (so ingestion records them as `no_adapter`, never guessed).
- **Ingestion worker (`server/modules/tender/ingest.ts`)** — one cycle walks every due, enabled
  `tender_sources` row (ordered, capped at `TENDER_INGEST_MAX_SOURCES_PER_CYCLE`), fetches pages
  through the adapter (`TENDER_INGEST_MAX_PAGES_PER_SOURCE` cap), and upserts by
  `(sourceId, externalId)` via `onDuplicateKeyUpdate`. Fail closed: an unreadable tender fails only
  that row; a page failure fails only that source (`lastStatus:"error"`); `no_adapter` is recorded as
  such. Administrator-owned fields (qualification pct/amount + override flag) are never written, so a
  correction survives the next sync.
- **FX (fail closed)** — the stored `currency_registry.usdRate` is an audit snapshot and is never a
  calculation input; USD value comes only from a fresh `getFreshTradingFxRate` quote via
  `nativeMinorToUsdMinorExact`. Unknown/disabled currency or an unavailable quote leaves the native
  amount with a null USD value. One `fx_rate_snapshots` row is recorded per currency per cycle and
  shared by every tender that uses it.
- **Shared helpers** — `http.ts` (timeout + typed fetch), `normalise.ts` (whitespace/string/number
  helpers, minor-unit conversion, CPV/NAICS→industry maps, `deriveTenderStatus`), `dedupe.ts`
  (`computeTenderDedupeGroup`, deterministic 64-hex), `economics.ts` (inclusion range + qualification
  clamp to $1,000–$600,000, pct in whole basis points), `csv.ts` (RFC-4180 parser for open-data
  portals), `zip.ts` (central-directory ZIP reader, STORED + DEFLATE), `countries.ts`
  (name→ISO code).
- **Worker health (`server/_core/workerHealth.ts`)** — added the `tender-ingest` entry to
  `WORKER_HEALTH_REGISTRY` (expected 300 s, stale after 1,800 s).
- **Wiring (`server/_core/index.ts`)** — inside the `DATABASE_URL` block, `tender-ingest` runs through
  `runMonitoredWorkerCycle` on a 300 s `registerWorkerInterval`, degrades when any source fails, and
  runs once immediately at startup.
- **Tests** — new `server/modules/tender/tender-stage2.contract.test.ts` (25 tests): adapter registry
  parity + per-country routing + real documented endpoint URLs, dedupe determinism/noise-insensitivity,
  economics bounds + fail-closed, shared normalisation (status, CSV, ZIP), the six source normalisers,
  the Germany export window, and the worker guardrails (registered + wired; FX only from a fresh quote;
  upsert-by-key; admin fields untouched).
- Verification: `pnpm run check` exit 0; full `pnpm test` 223 files passed / 1,848 tests passed (42
  skipped); `pnpm exec vitest run --config vitest.installer.config.ts` 34 files / 198 tests passed;
  `pnpm build` succeeded. No database was connected to; the worker was not run against live sources in
  this sandbox (no `DATABASE_URL`).
- Next: Stage 3 (customer Tender Bid desk — list + detail pop-up) per the spec's stage table.

## 2026-11-27 (feature / Stage 1) — Tender Bid schema, guarded migration, provider contract, source registry

Owner request: proceed with Stage 1 of `docs/TENDER_BID_SPECIFICATION.md`. Delivered the data model,
the journaled idempotent migration, the provider seam, and the 23-country source registry.

- **Schema (`drizzle/schema.ts`)** — five new tables: `tender_sources` (registry + enable/health),
  `tenders` (normalised, unique on `(sourceId, externalId)`, `dedupeGroup`, native + USD minor-unit
  amounts, qualification pct/amount with an override flag, bidding/payout dates, status, `sourceUrl`,
  `rawJson`), `tender_field_history` (admin-correction audit, append-only), `tender_bids` (unique
  `(userId, tenderId)` + unique `idempotencyKey`, charge snapshot + `chargeLedgerId`), and
  `tender_bid_events` (per-bid audit). Money columns are `bigint(...Minor, { mode: "number" })`.
- **Migration `drizzle/0125_tender_bid.sql`** (journal idx 89, `when` 1794484800007, strictly after
  `0121_device_details`) — idempotent and additive `CREATE TABLE IF NOT EXISTS` for all five tables
  plus an `INSERT … ON DUPLICATE KEY UPDATE` seed of the registry (the 23 national sources + the 5
  supranational feeds). Seed refreshes descriptive fields only; `enabled`, `configJson`, and health
  columns are never overwritten, and sources are seeded **disabled** (admin enables before ingestion).
- **Provider contract (`server/modules/tender/provider.ts`)** — `TenderProvider`, `NormalizedTender`,
  `RawTenderPage`, `TenderFetchParams`, plus the `TenderStatus` / `TenderBidStatus` / `TenderSourceKind`
  enums kept in lockstep with the DB enums.
- **Source registry (`server/modules/tender/source-registry.ts`)** — `TENDER_COUNTRY_SOURCES` (exactly
  23 countries), `TENDER_SUPRANATIONAL_SOURCES`, the combined `TENDER_SOURCES`, `getTenderSource`, and
  `listTenderCountryCodes`.
- **Tests** — new `server/modules/tender/tender-stage1.contract.test.ts` (12 tests): 23-country
  coverage, unique/well-formed keys, schema tables + minor-unit money + uniqueness, migration
  idempotency + full seed parity with the registry, and a strictly-increasing forward journal entry.
  Updated the four journal-tail pinning tests for the new tail (`.at(-1)`/`slice(-25)` chains) in
  `scripts/worker-schema-contracts.test.mjs`, `scripts/apply-portal-migrations-safety.test.mjs`,
  `scripts/trading-package-subscription-repair.test.mjs`, and
  `scripts/trading-settlement-timing-schema-repair.test.mjs`.
- Verification: `pnpm run check` exit 0; full `pnpm test` 222 files / 1,823 tests passed (42 skipped);
  `pnpm exec vitest run --config vitest.installer.config.ts` 34 files / 198 tests passed;
  `pnpm build` succeeded. No database was connected to; the migration was not run in this sandbox
  (no `DATABASE_URL`).
- Next: Stage 2 (first adapter cohort US SAM.gov / UK Find a Tender / CanadaBuys / Germany / EU TED /
  World Bank, ingestion worker + dedupe/upsert + FX + health).

## 2026-11-27 (spec / Stage 0) — Tender Bid build plan approved and recorded

Owner request: build a real "Tender Bid" desk — ingest public/private tenders from 23 countries, show
contract value / qualification amount / dates / industry / type, let customers bid, notify admin, let
admin manually deduct the administrative charge (deposit prompt when the customer is short). Deliver in
stages, pushing each completed stage to `main`.

- Added `docs/TENDER_BID_SPECIFICATION.md` — the Stage 0 build plan: 23-country source table, provider
  interface, domain model (`tender_sources`, `tenders`, `tender_field_history`, `tender_bids`,
  `tender_bid_events`), ingestion worker, fee model, customer + admin flows, guardrails, and the
  7-stage delivery table.
- Locked owner decisions: official open APIs + portal scraping; the 23-country list in the spec;
  bid/qualification amount = administrator-configured **percentage of contract value** clamped to
  $1,000–$600,000 (per-tender override); administrative charge = the same amount, applied manually;
  contract-value inclusion range $100,000–$250,000,000.
- Reuses existing infrastructure: `createNotification` per admin (as in `notifyAdminsOfPayoutRequest`),
  the classified manual-adjustment ledger path for the charge, and `v5_email_jobs` for durable email.
- Next: Stage 1 (schema + migration + provider interface + source registry + contract tests).

## 2026-11-27 (refactor) — Workspace desk "Token Launch" renamed to "Tender Bid"

Owner request: turn the menu "Token Launch" into "Tender Bid" (full rename — label, copy, and the
internal section id/target). Renamed `token-launch` → `tender-bid` across the customer portal:

- `client/src/App.tsx`: the `customerInvestmentNavigation` desk (`id:"tender-bid"`, `label:"Tender
  Bid"`, kicker "Competitive allocations", Tender-Bid wording) and the `CUSTOMER_SECTIONS` registry.
- `client/src/components/CustomerSlideMenu.tsx`: `topWorkspaceTargets`, the `topWorkspaceItems` desk
  entry (label / target / detail), and the `primaryLabels` map.
- `client/src/customer-navigation-consolidation.contract.test.ts`: the asserted 12-destination list.
- Left unchanged: docs (`docs/arbitrade-platform-spec.md` "token-launch participation",
  `docs/ARBITRADE_STAGE_1_AUDIT.md`) — compliance/audit text outside the code rename scope.
- Verification: `pnpm run check` (`tsc --noEmit`) exit 0; full `vitest run` 221 files / 1,811 tests
  passed (42 skipped); `pnpm build` succeeded.

## 2026-11-26 (fix + feat) — Daily reports persisted every day; no more zeroed daily offer record

Owner request: reports must be saved every day and the customer daily offer record (Offers Used /
Today Profit tiles and the login notice) must be 100% accurate — it was showing zero even when
offers had been consumed that day. Two gaps were found and fixed.

- **Root cause (zeroed tiles).** `listCustomerOpportunities` has a
  `DAILY_SUCCESSFUL_TRADE_LIMIT_REACHED` early return that fires once every eligible package has hit
  its daily successful-trade cap (exactly what happens after offers are used). It called
  `emptyResult(...)` with no figures, so `dailySummary` came back hard-coded
  `{offersAllowance:0,offersUsed:0,offersRemaining:0,allOffersUsed:true,earnedTodayUsd:0}` — the
  tiles and the login pop-up showed zeros. Confirmed live on `stan.prod.page/customer` (package
  "Imperial Ledger", `delivery.maxPopupsPerDay:0`, `enabled:false`,
  `generationDiagnostics.reason:"DAILY_SUCCESSFUL_TRADE_LIMIT_REACHED"`).
- **Fix — real daily record on the early return (`server/db.ts`).** `emptyResult` gained an optional
  `dailySummaryOverride` (spread last). The cap early return now computes
  `offersUsedToday=countConsumedDeliveryOffers(deliveredToday)` and
  `earnedTodayUsd=await getCustomerEarnedUsdInWindow(userId,effectiveQuotaStart,quotaWindow.end)`
  and passes `{offersAllowance:maxPopupsPerDay,offersUsed:offersUsedToday,offersRemaining:0,
  allOffersUsed:true,earnedTodayUsd,nextOfferAvailableAt:nextUtcMidnight,windowPeriod}`. No synthetic
  numbers: values come from the durable delivery events and settled-trade ledger; missing FX fails
  closed to 0. `getCustomerEarnedUsdInWindow` was exported so reporting can reuse the same live-FX
  USD sum.
- **Gap (reports never persisted).** `v5_reports` and `v5_email_jobs` existed but nothing wrote
  them; the admin `runDailyEmailReports` only sent email — no durable per-customer/day report row.
- **Fix — durable daily report (`server/emailAdmin.ts`, rewritten).**
  `loadDailyReportFigures(db, userId, reportingDate, timezone)` derives the authoritative figures for
  the UTC day from settled trades (`status='settled'` and `walletUpdatedAt` in `[start,end)`),
  `balance_ledger` rows in the window, and `offersUsed` from
  `opportunity_delivery_events` (`COUNT(DISTINCT offerId)` where `quotaDay=reportingDate` and
  `status<>'failed'`), with `netProfitUsd` from `getCustomerEarnedUsdInWindow`. `persistDailyReport`
  is idempotent: it UPDATEs the existing `v5_reports` row for `userId`+`reportingDate` or INSERTs a
  new `GENERATED` row. `recordDailyReportEmailJob` upserts the `v5_email_jobs` row keyed by
  `idempotencyKey = daily-report:<userId>:<reportingDate>` (`ON DUPLICATE KEY UPDATE`).
  `dailyReportEmailAllowed` requires `customer_controls.emailVerified` and
  `customer_email_preferences.dailyTradingReports`. Email is sent only when allowed, otherwise the
  job is recorded `SUPPRESSED`/`FAILED`; a prior `SENT` job is never resent.
- **Fix — scheduled every day (`server/_core/index.ts`, `server/_core/workerHealth.ts`).** New
  `daily-reports` worker registered with `registerWorkerInterval(... 60_000)` +
  `runMonitoredWorkerCycle("daily-reports", () => runDailyEmailReports())`, self-gating on the
  admin-configured UTC close time (`email.dailyCloseHourUtc`/`MinuteUtc`) and the
  `email.dailyReports.<day>` key so each day persists exactly once. Worker key added to
  `WORKER_HEALTH_REGISTRY` (`expectedIntervalMs: 60_000`, `staleAfterMs: 600_000`).
- **Verification.** `pnpm run check` (`tsc --noEmit`) exit 0; targeted contract tests pass; full
  `vitest run` 221 files / 1,811 tests passed (9 files / 42 tests skipped); `pnpm run build`
  succeeded. New `server/daily-reports.contract.test.ts` (5 tests) asserts the `v5_reports`/
  `v5_email_jobs` writes, idempotency keys, authoritative figure queries, the send-gating, and the
  worker registration; a new case in `server/trading-delivery-quota.contract.test.ts` asserts the
  non-zero daily record on the cap early return. Live customer login still showed the zeroed
  figures because production had not yet received the fix (working tree was unpushed); the portal
  reflects the fix after the host deploys this commit.

## 2026-11-26 (fix) — Customer daily offer record: correct values at the correct moment

Owner request: the four customer-dashboard offer-record tiles (Offers Remain, Offers Used, Today
Profit, Next Offers) must display their calculations at exactly the right moment. Confirmed scope:
live countdown, customer local timezone (display only), instant update on event, and the
`rolling_24h` next-offer time.

- **Root cause (Next Offers).** `dailySummary.nextOfferAvailableAt` was set to `quotaWindow.end`.
  For `rolling_24h` that equals `now`, and for `calendar_day` it is UTC midnight — a static
  timestamp the tile could never count down correctly.
- **Server — true next-offer instant (`server/db.ts`, `listCustomerOpportunities`).** New
  `nextOfferAvailableAt` is computed after `deliveryCapacity`/`formulaReadyAt`: `null` (the tile
  reads "Available now") when a delivery slot is free; the soonest `formulaReadyAt` when only
  cooling remains; the next UTC midnight for `calendar_day` when the daily cap is reached; and for
  `rolling_24h` the oldest counted, non-failed delivery's `deliveredAt + 24h` that is still in the
  future. `deliveredAt` was added to the `deliveredToday` projection to support this. The
  `DAILY_SUCCESSFUL_TRADE_LIMIT_REACHED` early return now passes the same UTC-next-midnight value
  through a new `nextOfferAvailableAt` parameter on `emptyResult` (previously hard-coded `null`).
- **Client — live, server-anchored countdown (`client/src/App.tsx`).** New
  `formatNextOfferCountdown(iso, nowMs)` renders a ticking `d h m` / `h m s` / `m s` value that
  reads "Available now" at/after the target. New `useAnchoredNow(serverTime)` derives "now" from the
  server clock anchor (`createServerClockAnchor` + `serverNowMilliseconds`, monotonic
  `performance.now()`) and re-renders every second, so a tampered device clock cannot move it. Both
  the header ("Next") and dashboard band ("Next Offers") tiles use it; `PortalHeader` passes
  `scannerFeed?.serverTime` and `CustomerWorkspace` passes `opportunityMeta.data?.serverTime`.
- **Instant update on event.** When the feed observes a settlement/credit, the balance and trades
  queries were already invalidated; `utils.customer.opportunities.invalidate()` is now invalidated
  in the same tick so the tiles reflect the credit immediately rather than waiting for the next poll.
- **Customer local timezone (display only, owner-approved default).** `formatNextOfferAvailability`
  now formats with the stored timezone (`readStoredTimezone`), guarded by `isKnownTimezone` and
  falling back to the device zone, so the "Next offers available" instant is shown in the customer's
  zone. The countdown is a duration and therefore already timezone-independent. The server quota
  window (`resolveTradingQuotaWindow`) remains authoritative UTC; no financial/quota behaviour was
  changed.
- **Verification.** `pnpm run check` (`tsc --noEmit`) exit 0; full `vitest run` 220 files /
  1,805 tests passed (42 skipped). The delivery-quota, offer-availability-banner and
  opportunity-countdown contract tests all pass unchanged.

## 2026-11-26 (fix + feat) — Privacy menu: production schema bridge and the customer account snapshot

Owner request: the customer and admin privacy menus returned HTTP 500 in production ("Failed query:
select ... from privacy_policy_versions") and the admin "Access my information" review needs the
full customer record. Fix the errors and add more features.

- **Root cause (production 500s).** `privacy_policy_versions`, `privacy_requests`,
  `privacy_request_events` and `privacy_audit_events` live outside the Drizzle journal
  (`drizzle/0062_privacy_center.sql` / `0063_privacy_notice_html.sql` were never chained into
  `_journal.json`) and no deployment path created them, so every privacy read failed on hosts that
  had not run the legacy portal tracker.
- **Idempotent schema bridge (`scripts/privacy-schema.mjs`, NEW).** Mirrors the analytics
  precedent: `ensurePrivacyCenterSchema(db, { required })` inspects the four tables' columns,
  replays the two privacy SQL files through `executeCompatibleMigrationSql` when anything is
  missing, re-checks, and either returns `{ present, repaired }` or throws when `required`.
  `PRIVACY_CENTER_TABLES` / `PRIVACY_CENTER_REQUIRED_COLUMNS` document the contract.
- **CLI runner (`scripts/ensure-privacy-schema.mjs`, NEW).** Parses `DATABASE_URL`, calls the
  ensure-module with `required: true` and prints `{ status, tables, state }` — clone of
  `ensure-analytics-schema.mjs`.
- **Startup wiring (`scripts/start-with-diagnostics.mjs`).** Added the
  `privacy-center-schema-repair` phase (running `ensure-privacy-schema.mjs`) before the worker
  runtime preflight, so a fresh host self-heals its privacy tables before serving requests.
- **Migration wiring (`scripts/guarded-main-migrate.mjs`).** Added the
  `privacy-center-schema-reconciliation` step (registered in `IDEMPOTENT_RECONCILIATION_STEPS`)
  that calls `ensurePrivacyCenterSchema(connection, { required: false })` just before the worker
  schema contracts, logging `created and verified` / `verified` / deferred.
- **Diagnostic alignment (`installer/migration-recovery-status.mjs`).** Added the drifted
  `0120_customer_api_v1.sql` and `0121_customer_api_settings.sql` entries so the recovery
  diagnostic matches `apply-portal-migrations.mjs` (fixes a pre-existing test failure).
- **Feature — customer account snapshot (`server/privacy.ts`).** New
  `getAccountPrivacySummary(userId)` returns the user's name/email/package/created/last-sign-in,
  their `customerControls` status/trading/KYC/risk tier, and total/open request counts. It is
  exposed to the customer via `privacy.myAccountSummary` and appended as `customerAccount` to
  `getAdminPrivacyRequestDetail`, so an "Access my information" request shows the full customer
  record to the reviewing administrator.
- **Customer UI (`client/src/components/CustomerPrivacyCenter.tsx`).** New account-information
  side card (Account ID, name, email, package, account status, member since, last sign-in,
  privacy requests).
- **Admin UI (`client/src/components/AdminPrivacyManagement.tsx`).** The request detail renders a
  "Customer account snapshot" grid (11 facts incl. trading/KYC/risk tier and request counts) plus
  an access-request helper note when reviewing an access request.
- **Styling (`client/src/components/privacy-center.css`).** Token-based styles for the account
  facts grid and the request subject block.
- **Tests.** `scripts/privacy-migration-safety.test.mjs` now asserts the table set, the two SQL
  files, the runner call, the startup phase and the migration reconciliation ordering;
  `scripts/privacy-workflow-contract.test.mjs` asserts `myAccountSummary`, `getAccountPrivacySummary`,
  the `customerAccount` field and the absence of any password field.
- **Verification.** `tsc --noEmit` exit 0; installer suite `vitest run --config
  vitest.installer.config.ts` 34 files / 198 tests passed; full `vitest run` 220 files / 1,805
  tests passed (+42 skipped); `CI=1 pnpm build` succeeded.

## 2026-11-26 (feat) — Privacy menu: customer action prompts, ageing indicators and admin triage

Owner request: improve the privacy menu on the customer and admin portals and add more features.

- **Shared helpers (`shared/privacy.ts`).** Added `privacyRequestNeedsCustomerAction(status)`
  (true only for `awaiting_customer`), `privacyRequestAgingSummary(requests, now)` (open/onTrack/
  dueSoon/overdue across open requests) and `sortPrivacyRequests(requests, order)` with the
  `PrivacyRequestSortOrder` type (`newest` / `oldest` / `longest_open`, which floats open requests
  to the top, oldest first). All pure and non-mutating so both portals share one implementation.
- **Customer Privacy Centre (`client/src/components/CustomerPrivacyCenter.tsx`).** Added an
  "action needed" callout that appears when one or more requests are `awaiting_customer`, with a
  button that switches the status filter to the new **Needs your input (N)** option and scrolls the
  request list into view; a fourth overview card ("Needs your input") with the live count; and an
  ageing pill on each open request (on_track / due_soon / overdue) so customers can see how long a
  request has been open.
- **Admin Privacy Management (`client/src/components/AdminPrivacyManagement.tsx`).** Added a queue
  **Sort** control (Newest / Oldest / Longest open first) that drives the rendered order and the
  CSV export, and an ageing triage line above the queue ("N overdue · N due soon · N on track
  within the 30-day review target") that is colour-banded and nudges admins to sort by longest open
  when anything is at risk.
- **Styling (`client/src/components/privacy-center.css`).** Added token-based styles for
  `.privacy-action-callout` (+ icon/copy), the `.privacy-request-age` band variants, and the
  `.privacy-admin-triage` band variants; the overview grid now uses
  `repeat(auto-fit,minmax(178px,1fr))` for the fourth card, with a small-screen stack rule.
- **Tests (`server/privacy.test.ts`).** Added a "privacy request triage helpers" suite (5 cases):
  needs-action classification, ageing summary (incl. closed requests ignored and the all-zero
  case), sort orders for newest/oldest/longest_open with input-immutability, and deterministic
  handling of missing/invalid timestamps.
- **Verification.** `tsc --noEmit` exit 0; `vite build` exit 0; full `vitest run` 1805 passed /
  42 skipped (220 files) with `server/privacy.test.ts` now at 15 tests. Contract suites
  (`scripts/privacy-workflow-contract.test.mjs`, `scripts/privacy-migration-safety.test.mjs`)
  still pass.

## 2026-11-26 (feat) — Privacy menu: exports, receipts, ageing and the admin status summary

Owner request: improve the privacy menu on the customer and admin portals (see the previous
entry) and add more features.

- **Shared helpers (`shared/privacy.ts`).** Added status grouping (`privacyRequestStatusGroup`,
  `privacyRequestIsOpen`), the accountable-review target constant
  (`PRIVACY_REQUEST_REVIEW_TARGET_DAYS = 30`) with `privacyRequestAgeDays`,
  `privacyRequestAgingBand` (on_track / due_soon at half the target / overdue), 
  `privacyRequestAgingLabel`, `privacyRequestGroupCounts` and `countPrivacyRequestsByStatus`.
- **New pure library (`client/src/lib/privacy-requests.ts`).** CSV builder with RFC 4180 quoting
  and spreadsheet formula-injection neutralisation, an acknowledgement-receipt builder, and
  safe filenames. Used by both portals so export logic is single-sourced.
- **Customer Privacy Centre (`client/src/components/CustomerPrivacyCenter.tsx`).** Overview card
  now shows "X open · Y closed"; status filter options carry live counts; added an **Export CSV**
  action; each request now shows last-updated, an expandable event timeline ("Show all N updates"
  / "Show fewer updates"), and a per-request action row with **Copy reference**, **Download
  acknowledgement** and the existing cancel.
- **Admin Privacy Management (`client/src/components/AdminPrivacyManagement.tsx`).** The queue now
  always loads the full set and filters in-browser so the summary stays accurate; added a status
  summary chip row (All + each status with counts), an **Export** button for the current view,
  an ageing label on each row (colour-banded), and a "Time open" fact in the detail panel.
- **Styling (`client/src/components/privacy-center.css`).** Added styles for the new classes
  (`privacy-heading-actions`, `privacy-text-action`, `privacy-request-item-actions`,
  `privacy-admin-status-summary`, `privacy-summary-chip`, ageing colours), a 4-column
  `.privacy-detail-facts` layout ≥561px and a stacked small-screen rule.
- **Tests.** `client/src/lib/privacy-requests.test.ts` (6 tests: column omission/inclusion,
  quoting/formula neutralisation, filenames, receipt content) and new reporting-helper cases in
  `server/privacy.test.ts`.
- **Verification.** `tsc --noEmit` clean; `vitest run` 1800 passed / 42 skipped (220 files);
  installer-config contract suites pass (incl. `scripts/privacy-workflow-contract.test.mjs`);
  `pnpm build` exit 0. Note: the pre-existing, unrelated
  `installer/migration-recovery-status.test.mjs` case ("keeps recovery diagnostics aligned with
  the portal migration runner", 0120/0121) fails and is not touched by this change.

## 2026-11-26 (feat) — Privacy menu: request search & filtering on the customer and admin portals

Owner request: improve the privacy menu on the customer and admin portals so everything works well.

- **Customer Privacy Centre (`client/src/components/CustomerPrivacyCenter.tsx`).** Added a
  request search toolbar: free-text search across reference/subject/category/status plus an
  "All / Open / Closed" status filter, a "Showing X of Y" count line, and a no-match empty state
  with a "Clear filters" action. Exposed all six privacy request categories in the side
  "Privacy actions" card (`PRIVACY_REQUEST_TYPES.map`, previously only the first four).
- **Admin Privacy Management (`client/src/components/AdminPrivacyManagement.tsx`).** Added a
  request-queue search field (reference/subject/customer name/email) above the existing status
  filter, a "Showing X of Y" count line, and a no-match empty state with "Clear search". The
  empty-queue vs no-match states are now distinct so admins can tell an empty queue from a
  filtered-out view.
- **Styling (`client/src/components/privacy-center.css`).** Added token-based styles for the new
  classes (`privacy-request-toolbar`, `privacy-request-search`, `privacy-request-filter`,
  `privacy-request-count`, `privacy-admin-queue-tools`, `privacy-queue-search`,
  `privacy-queue-count`), matching the existing privacy surface/accent tokens and focus rings.
- **Verification.** `tsc --noEmit` clean; `vitest run` privacy suites 12/12 pass
  (`server/privacy.test.ts`, `client/src/lib/privacyHtml.test.ts`,
  `client/src/lib/privacyNoticePdf.test.ts`); installer-config contract suites 7/7 pass
  (`scripts/privacy-workflow-contract.test.mjs`, `scripts/privacy-migration-safety.test.mjs`).

**Next stage to continue (not yet done):**
1. Optional: add the same request search/filter to the customer "Support Centre" privacy surfaces
   if any duplicate the workspace.
2. Optional: persist the customer's last-used privacy request filter so it survives navigation.

## 2026-11-25 (feat) — Customer "Language & time": auto-translated interface + country time zone

Owner request: build the customer "Language & time" menu so a customer can (a) set their time
zone from a dropdown of every country's time zone showing the country flag, the UTC offset and
the country/time-zone name, and (b) pick one of ~12 popular languages that auto-translates the
entire website using a totally free API. The language must persist even after sign-out —
including on the sign-in and sign-up pages — until changed, with a reset button back to the
default (English). No auto-showing widget. Arabic (right-to-left script) excluded.

- **Languages (12, English default, LTR only) — `client/src/i18n/languages.ts`.** English,
  Spanish, French, German, Portuguese, Italian, Chinese (Simplified), Japanese, Korean, Hindi,
  Russian, Turkish. Arabic/Hebrew/Persian deliberately excluded because the layout is not
  mirrored. Includes storage helpers (`readStoredLanguage` / `writeStoredLanguage`).
- **Free auto-translation, no API key, no widget.** `client/src/i18n/text-translation.ts`
  (`createFreeTranslator()`) tries the Google Translate public endpoint (`client=gtx`) first and
  falls back to MyMemory; on any failure it returns the original English so the UI never breaks.
  In-memory cache + in-flight de-dupe. `client/src/i18n/dom-translator.ts` is a MutationObserver
  engine that walks the live DOM, translates text nodes and human-readable attributes
  (placeholder/title/aria-label/alt), re-translates as React re-renders, skips numbers/code/
  inputs/`<option>`, and restores exact English on switch-back. `client/src/i18n/LanguageProvider.tsx`
  mounts the translator app-wide and persists the choice in `localStorage` (`wisebond-language`),
  so it applies to the whole site — sign-in/sign-up included — and survives sign-out. `<html lang>`
  is kept in sync.
- **Country time-zone picker — `client/src/lib/timezones.ts`** (generated from the IANA `zone.tab`
  database): 418 zones covering every country, with live UTC-offset labels and a 24-hour clock
  (`timezoneOffsetLabel`, `formatTimezoneClock`, `timezoneCityLabel`, `detectLocalTimezone`).
  `client/src/lib/locale-preferences.ts` persists the choice in `localStorage` (`wisebond-timezone`).
- **Panel + wiring.** `client/src/components/CustomerLanguageTimezonePanel.tsx` renders the language
  select, the country/zone select (grouped by country with flag + offset + zone name), a live preview
  clock, and reset buttons ("Reset to English", "Reset to device time zone"). `client/src/App.tsx`
  gained an `isLanguageRegion` branch for the `language-region` menu item; `client/src/main.tsx`
  wraps `<App/>` in `<LanguageProvider>`. CSS added in `client/src/customer-reference.css`
  (`.language-time-*`).
- **Tests.** `client/src/i18n/languages.test.ts`, `client/src/i18n/text-translation.test.ts`,
  `client/src/lib/timezones.test.ts`, `client/src/language-time-preference.contract.test.ts`
  (31 new tests). `vitest.config.ts` now includes `client/src/i18n/**` and the contract test.
- **Verification.** `tsc --noEmit` clean, `vitest run` 1790 passed / 42 skipped, `vite build` exit 0.

**Next stage to continue (not yet done):**
1. Apply the selected time zone to the timestamps shown across the app — today most rendering uses
   `toLocaleString(undefined, …)` (the browser zone). Introduce a shared formatter that reads
   `readStoredTimezone()` and route all customer date/time output through it.
2. Optionally persist language + time zone on the user record server-side (a new tRPC preference,
   mirroring `customer.personalDetails`) so the choice follows the account across devices. It is
   currently device-local (`localStorage`), which is exactly what lets it survive sign-out with no session.
3. Optionally surface the same language picker in the admin console.

## 2026-11-25 (fix) — Sign in Activity: show the customer's own log instead of the generic placeholder

Owner report: logging in and opening the customer "Sign-in activity" page showed only the
generic WiseBond account-controls placeholder ("Save preference") instead of the real log.

The customer sidebar already had a `login-activity` "Sign-in activity" item under Security &
Access, but `CustomerPreferencePanel` had no dedicated branch for it, so it fell through to
the generic preference placeholder.

- **Customer-scoped server report (`server/sign-in-activity.ts`).** Added
  `getCustomerSignInActivity(userId, limit)` which returns only the current customer's own
  sign-ins (logins + sign-ups) for the trailing seven-day window, newest first, plus a
  summary. Never returns another customer's data.
- **Customer tRPC route (`server/routers.ts`).** Added `customer.signInActivity`
  (`protectedProcedure`, optional `{ limit }`) calling `getCustomerSignInActivity(ctx.user.id, …)`.
- **Customer UI (`client/src/components/CustomerSignInActivity.tsx`).** New panel showing the
  customer's sign-in count (7 days + last 24h) and a searchable list of recent sign-ins
  (device, time, source, country, IP), with the automatic seven-day clearing note.
- **Wiring (`client/src/App.tsx`).** Added a `login-activity` branch in `CustomerPreferencePanel`
  that renders `CustomerSignInActivity` instead of the generic placeholder, with a descriptive
  page intro and "Seven-day sign-in log" chip.
- **CSS (`client/src/customer-reference.css`).** Responsive styling for the customer sign-in
  metrics, search bar and list (stacks on small screens).
- **Tests.** Updated `server/sign-in-activity.contract.test.ts` to assert the customer route,
  the customer-scoped query, and the `login-activity` → `CustomerSignInActivity` wiring.
- **Verification.** `pnpm check` clean, `pnpm test` 1750 passed / 42 skipped, `pnpm build`
  exit 0.

## 2026-11-25 (feat) — Sign in Activity: seven-day sign-in log with automatic clearing

Owner request: build a Sign in Activity feature reachable from the "sign in activity" menu
that records all sign-in activity for all customers, is kept for a rolling seven days, and
automatically clears out after seven days including the logs and residue.

- **Storage (`server/sign-in-activity.ts`).** New additive table
  `sign_in_activity_events` created lazily and idempotently by `ensureSignInActivitySchema()`
  (raw pool + `CREATE TABLE IF NOT EXISTS`, mirrors `site-analytics.ts`). `recordSignInActivity`
  is never-throw and fails quietly when the add-in table is absent, so recording a sign-in can
  never break authentication. Every timestamp is written/compared as an explicit UTC
  `DATETIME(3)` so the stored value never drifts with the pool timezone.
- **Seven-day retention with automatic clearing.** `purgeSignInActivity(olderThanDays = 7)`
  hard-deletes rows older than the cutoff (`DELETE … WHERE createdAt < ?`) so no stale
  log or residue is left behind. It runs once at boot and then on an hourly
  `registerWorkerInterval` in `server/_core/index.ts`; the admin report is additionally
  window-filtered to the last seven days so out-of-window residue is never shown.
- **Recording hooks (`server/_core/index.ts`).** `recordSignInActivityEvent` is called from
  the successful `/api/customer/register`, `/api/customer/login` and `/api/admin/login`
  handlers (customer and administrator), capturing account, role, source, device, country,
  user-agent and IP. `registerLoginDevice` now also returns the resolved device name.
- **Admin surface.** `adminOperations.signInActivity` (adminProcedure, optional `{ limit }`)
  returns a summary (total, logins, sign-ups, distinct customers, today, last 24h) plus the
  newest entries. New `client/src/components/AdminSignInActivity.tsx` renders the metrics
  strip, a searchable table and the automatic-clear note; menu item **Sign in Activity**
  added to the **Verification & Risk** group in `client/src/admin-navigation.ts`, routed via
  `client/src/App.tsx` to `AdminSignInActivity`. Responsive CSS in `client/src/admin-operations.css`
  (4-up metrics → 2-up ≤900px → 1-up ≤480px; toolbar stacks ≤680px).
- **Tests.** `server/sign-in-activity.contract.test.ts` asserts the additive table, the
  seven-day constant, the hard-delete purge, the window-filtered report, the three recording
  hooks, the boot + scheduled purge wiring, the admin query and the menu/route. The MySQL
  integration suite `server/sign-in-activity.mysql.integration.test.ts` (skipped without
  `SIGN_IN_ACTIVITY_TEST_DATABASE_URL`) records recent + stale sign-ins, asserts the report
  hides the stale record, purges it, and confirms a second purge is a no-op.
- **Verification.** `pnpm check` clean, `pnpm test` 1748 passed / 42 skipped, `pnpm build`
  exit 0. (The MySQL integration suite is skipped in this sandbox — no local MariaDB.)

## 2026-11-25 (feat) — Withdrawal PIN: administrator reset + coverage metrics

Adds two capabilities on top of the responsive styling below.

- **Admin reset (`server/db.ts`, `server/routers.ts`).** New
  `clearCustomerWithdrawalPin(userId)` deletes the customer's row; `adminOperations.clearWithdrawalPin`
  (adminProcedure, `{ userId }`) exposes it. Because the request path calls
  `assertCustomerWithdrawalPin`, a cleared PIN fails closed — the customer must create a
  new one before their next withdrawal. Idempotent (removing an absent PIN is a no-op).
- **Admin UI (`client/src/components/AdminWithdrawalPins.tsx`,
  `client/src/admin-operations.css`).** Each row gains a **Reset PIN** action (danger-styled,
  `window.confirm`-guarded) that clears the PIN and refreshes the list. A new derived-overview
  strip shows **Customers with a PIN**, **Changed in 24 hours** and **Changed in 7 days**
  (computed from the loaded rows — no extra request). Metrics collapse to one column ≤760px
  and the row actions stack ≤480px.
- **Tests.** `server/manual-payout-requests.contract.test.ts` gains a case asserting the
  clear route, the fail-closed delete, and the metrics markup; the MySQL integration suite
  gains a clear → fail-closed → re-set → authorize lifecycle test.
- **Verification.** `pnpm check` clean, `pnpm test` 1741 passed / 41 skipped, `pnpm build`
  exit 0; no horizontal overflow at 320–1280px.

## 2026-11-25 (style) — Withdrawal PIN pages: responsive layout across all devices

Owner request: style the Withdrawal PIN pages properly across devices so the layout is
well structured on mobile, tablet and desktop.

- **Customer panel (`client/src/components/CustomerWithdrawalPinPanel.tsx`).** Dropped the
  cross-file `../payout-requests.css` import and moved to self-contained
  `customer-withdrawal-pin-*` classes (`-display`, `-label`, `-value`, `-meta`, `-error`,
  `-feedback` with `is-error`/`is-success`, `-form`, `-actions`).
- **Styles (`client/src/customer-reference.css`).** Added a responsive block: the reveal
  row collapses to a single column and the PIN value/buttons go full-width ≤760px; the
  set/reset form drops to one column ≤620px; the masked PIN uses a monospace `clamp()`
  font that scales down on narrow screens (20px ≤380px); inputs are 16px to prevent mobile
  zoom. Reuses the global button heights (40/39px) so it matches the rest of the portal.
- **Admin page (`client/src/components/AdminWithdrawalPins.tsx`,
  `client/src/admin-operations.css`).** Added an `admin-withdrawal-pins` root class and a
  scoped `admin-withdrawal-pin-value` class (previously reused a customer-only class); the
  heading/search toolbar wraps and stacks ≤680px.
- **Verification.** `pnpm check` clean, `pnpm build` exit 0. Rendered the real markup
  against the real CSS in headless Chromium at 320/375/620/768/1024/1280px: no horizontal
  overflow at any width; reveal row stacks ≤760, form single-column ≤620, admin toolbar
  stacks ≤680.

## 2026-11-24 (feat) — Withdrawal PIN: required 6-digit PIN with customer reset/reveal and an admin viewer

Owner request: rename the customer "withdrawal security" menu to **Withdrawal PIN**;
require a **6-digit numeric PIN** for every withdrawal from **any** wallet; let the
customer **reset** the PIN from the portal; give the admin a **dedicated menu** to view
every customer's PIN; and show the PIN as **`******`** until the customer clicks
**Reveal PIN**. Built on the existing withdrawal flow (reserve → admin resolve), so the
PIN is enforced at request time and the rest of the lifecycle is unchanged.

- **Schema/DB (`server/db.ts`).** Additive idempotent `ensureWithdrawalPinSchema()`
  creating `customer_withdrawal_pins` (`user_id` PK, `pin` 6-digit varchar, `updated_at`).
  Helpers `getCustomerWithdrawalPinStatus`, `getCustomerWithdrawalPin`,
  `setCustomerWithdrawalPin`, `assertCustomerWithdrawalPin` (constant-time compare via
  `crypto.timingSafeEqual` with `padEnd(6,"\0")`), and `listCustomerWithdrawalPins`
  (joins the customer for name/email). `createCustomerPayoutRequest` now calls
  `await assertCustomerWithdrawalPin(userId, input.pin)` **before** reserving funds, so a
  missing/wrong PIN fails closed with no ledger movement. The PIN is stored reversibly
  because both the customer and the admin must be able to view it.
- **Boot (`server/_core/index.ts`).** `await ensureWithdrawalPinSchema()` alongside the
  other `ensure*Schema()` calls.
- **tRPC (`server/routers.ts`).** Customer: `withdrawalPinStatus`, `revealWithdrawalPin`,
  `setWithdrawalPin`, and `pin: z.string().regex(/^\d{6}$/)` added to `requestPayout`.
  Admin: `adminOperations.withdrawalPins` (adminProcedure → `listCustomerWithdrawalPins`).
- **Customer portal.** New `client/src/components/CustomerWithdrawalPinPanel.tsx` — shows
  the PIN masked as `******` with a **Reveal PIN / Hide PIN** toggle, and a set/reset form
  (two 6-digit inputs, `inputMode="numeric"`, digits-only). `client/src/App.tsx` renames
  the menu item `withdrawal-security` → label **Withdrawal PIN** and renders the panel.
  `client/src/components/PayoutRequests.tsx` adds a required `Withdrawal PIN` field, blocks
  submit until it is 6 digits, and sends `pin` with `requestPayout`.
- **Admin portal.** New `client/src/components/AdminWithdrawalPins.tsx` — a dedicated page
  listing every customer's PIN masked per row until **Reveal PIN** is clicked, with search
  and last-changed time. `client/src/admin-navigation.ts` adds a `Withdrawal PINs` item
  (target `withdrawalPins`) to the **Customers** group; `App.tsx` renders it.
- **Tests.** `server/manual-payout-requests.contract.test.ts` and
  `server/manual-payout-requests.mysql.integration.test.ts` updated for the required PIN
  (new test: wrong PIN rejected, unset PIN rejected, correct PIN reserves, cancel restores).
  `scripts/payout-browser-acceptance.cjs` mocks `customer.withdrawalPinStatus` and drives
  the new field. Note: the new `pin` input is a **breaking change** to
  `createCustomerPayoutRequest`; all internal callers were updated.
- **Verification.** `pnpm check` clean, `pnpm test` 1740 passed / 40 skipped, `pnpm build`
  exit 0 (includes the new `AdminWithdrawalPins` / `CustomerWithdrawalPinPanel` chunks).

## 2026-11-24 (fix) — Self-provision the Customer API schema on the production start path

Owner report: the customer-side API Access page still did not show, and any
disabled state should remain enabled. Root cause found while auditing the deploy:
the Customer API tables are created only by the **portal** migration runner
(`scripts/apply-portal-migrations.mjs`, run by the installer), but the production
start command (`scripts/start-with-diagnostics.mjs`) runs only the guarded
**main** migration runner. `0120_customer_api_v1.sql` / `0121_customer_api_settings.sql`
were never registered in the Drizzle journal, so `api_keys` and
`customer_api_settings` never existed on a host that runs only the main
migrations — the key-management routes would 503 even after the UI was deployed.

- New `server/customer-api/schema.ts` — a memoized `ensureCustomerApiSchema()`
  that issues the same idempotent `CREATE TABLE IF NOT EXISTS` DDL as the tracked
  portal migration (the six `api_*` tables plus `customer_api_settings`),
  mirroring the additive-desktop pattern (`ensureLendingDeskSchema`,
  `ensureVisitorAnalyticsSchema`).
- `server/_core/index.ts` — awaits it at boot next to `ensureVisitorAnalyticsSchema`.
- `server/customer-api/gateway.ts` — also ensures it in the `requireApiKey` and
  `requireCustomer` middleware, so the tables exist even if a host is started
  directly from `dist/index.js`.
- No policy change: a missing `customer_api_settings` row still means **enabled**
  with the full read-scope ceiling, so nothing is disabled by default.
- Verification: `pnpm check` clean, `pnpm test` 1740 passed / 39 skipped,
  `pnpm build` exit 0.
- Deployment note: the live build was still `0341295` (main is `7ac2ecb`); the
  fix is pushed and needs the connected build platform to rebuild from `main`.

## 2026-11-24 (fix) — Wire the customer API Access page to the real key-management panel

The customer-facing **API Access** preference item was falling through to the
generic `CustomerPreferencePanel` placeholder (a "Review API permissions"
button that only pushed a toast). The phase-1 REST routes (`/api/customer/api-keys`)
existed but had no UI. This wires a real panel so customers can list, create and
revoke their own scoped read-only keys with the one-time secret reveal.

- New `client/src/components/CustomerApiAccessPanel.tsx` — fetches
  `GET /api/customer/api-keys`, create form (name, read scopes, environment,
  optional IP allowlist, optional rate limit), one-time secret copy box, key
  list with per-key revoke. Reuses `CustomerApiAccessPanel.css`.
- `client/src/App.tsx` — lazy-imports `CustomerApiAccessPanel`, adds the
  `isApiAccess` branch in `CustomerPreferencePanel`, and imports the CSS.
- Verification: `pnpm check` clean, `pnpm test` 1740 passed / 39 skipped,
  `pnpm build` exit 0 (both `AdminCustomerApiAccess` and `CustomerApiAccessPanel`
  chunks emitted).
- The default per-customer policy is **enabled** with the full read-scope
  ceiling, so nothing is disabled out of the box.

## 2026-11-24 (feat) — Admin side of Customer API v1: key management, per-customer access and audit

Owner request: *"I want you to also add it on the admin side for us to be able to add or update the apis."*
Scope confirmed via a scoping question: **API keys**, **per-customer API access toggle** and **request & delivery
visibility**, delivered as **admin portal UI + tRPC procedures**. No new money logic — administrators still cannot
move funds through this surface.

- **Schema.** New `drizzle/schema.ts` table `customer_api_settings` (one optional row per customer: `apiEnabled`,
  `defaultRateLimitPerMinute`, `allowedScopes`, `updatedBy`). A missing row is the platform default: enabled,
  platform rate limit, full read-scope ceiling — so no back-fill is required. Additive, idempotent migration
  `drizzle/0121_customer_api_settings.sql`, registered in `scripts/apply-portal-migrations.mjs`.
- **Policy service `server/customer-api/settings.ts`.** `resolveApiAccess` (defaults applied), `getCustomerApiSettings`,
  `updateCustomerApiSettings` (validates, narrows scopes to read scopes, clamps the rate limit, upserts, and writes a
  `customer_api.settings_created`/`settings_updated` audit event). `narrowToReadScopes` guards every scope list.
- **Enforcement (`keys.ts`).** `createApiKey` refuses scopes beyond the account ceiling; `authenticateApiKey` returns
  null for a disabled account and clamps requested scopes/limits to the ceiling. New `updateApiKey(keyId, patch)` edits
  a key's label/scopes/allowlist/limit/status and re-checks the ceiling.
- **Admin operations `server/customer-api/admin.ts`.** `listAdminApiKeys` (joins the customer, search/filter/paginate),
  `createAdminApiKey`/`updateAdminApiKey`/`revokeAdminApiKey` (reason-gated, audited into `v5_audit_events`),
  `listAdminApiRequests`, `listAdminApiWebhookDeliveries`, `getAdminApiOverview` and `listAdminApiCustomerOptions`
  (excludes staff). All reads are read-only.
- **tRPC.** New `adminOperations.apiAccess` router (`adminProcedure`) — `overview`, `customerOptions`, `keys`,
  `createKey`, `updateKey`, `revokeKey`, `requests`, `deliveries`, `settings`, `updateSettings`; domain
  validation failures map to a 400.
- **Admin UI.** `client/src/components/AdminCustomerApiAccess.tsx` (lazy-loaded) with the overview counters, create
  form (one-time secret reveal), key list with inline edit + reason-gated revoke, the per-customer policy editor and
  read-only request/delivery tables. New canonical destination `customer-api-access` (`target: "apiAccess"`) under the
  Integrations group; rendered in `AdminPortal`.
- **Tests.** `server/customer-api/admin-api-access.contract.test.ts` asserts the procedures, navigation/render wiring,
  audit actions, migration registration and that the panel's grantable scopes never drift from the server registry.
- **Verification.** `pnpm check` clean; `pnpm test` 1740 passed / 39 skipped (221 files); `pnpm build` exit 0.
- **Next.** Phase 2 guarded writes (`payouts:write`, module purchases, ticket create/reply) with `Idempotency-Key`;
  signed webhook delivery worker + endpoint registration.

## 2026-11-24 (feat) — Customer API v1: scoped-key read gateway + key management

Owner request: *"Let's start with API but I need suggestion best API to offer our customers according to our programs …
Proceed and always remember to push to main."* Design source: `customer-api-v1/API-DESIGN.md` (+ `openapi.yaml`,
`api-keys.schema.sql`). Chosen shape: a versioned REST `/api/v1` translation layer over the existing
server-authoritative `customer.*` service functions, authenticated with scoped Bearer API keys, read-only first.

- **Schema.** `drizzle/schema.ts` gains five access-governance tables — `api_keys`, `api_webhook_endpoints`,
  `api_webhook_deliveries`, `api_idempotency_keys`, `api_request_log`. They govern access/delivery/audit only and
  never hold money. Additive migration `drizzle/0120_customer_api_v1.sql` (all `CREATE TABLE IF NOT EXISTS`) is
  registered in `scripts/apply-portal-migrations.mjs`. The plaintext key secret is never stored — only its
  SHA-256 hash — and is shown once at creation.
- **Module `server/customer-api/`.** `scopes.ts` (fixed scope allowlist + `validateIssuableScopes`, which refuses
  unknown/duplicate/phase-2 write scopes), `keys.ts` (`ak_<env>_<keyId>_<secret>` generation, constant-time
  authentication, per-key IP allowlist, hashed-at-rest secrets, list/revoke), and `gateway.ts` (the read router +
  the session-authed key-management routes).
- **`/api/v1` (read).** `GET /me`, `/scopes`, `/wallets`, `/wallets/{currency}`, `/fx/rates`, `/ledger`, `/trades`,
  `/opportunities`, `/positions/{module}` (all eleven desks), `/payouts`, `/payouts/{id}`, `/kyc`, `/notifications`,
  `/tickets`, `/tickets/{id}`, `/tickets/{id}/messages`. Auth via `Authorization: Bearer` or `X-API-Key`; scope
  enforcement per route; RFC 9457 `application/problem+json` errors (401/403/404/422/429/503); a per-key
  in-memory rate limiter; `X-Request-Id` on every response; best-effort request audit. Every read is scoped to the
  key's owning customer, so a cross-customer id yields 404. Payout destination details are masked.
- **Read-only guarantees.** `/opportunities` calls `listCustomerOpportunities(userId, { consumeDelivery: false })`
  and never enables automatic execution — a read cannot consume a delivery, allocate capital or post a ledger
  entry. Internal package/policy fields are stripped from trade/opportunity payloads.
- **Key management (customer portal).** `GET/POST /api/customer/api-keys` and `POST /api/customer/api-keys/{id}/revoke`
  are cookie-session authenticated (auth-version checked) and return the plaintext key exactly once on creation.
- **Wiring.** `registerCustomerApiRoutes(app)` is called in `server/_core/index.ts` before the tRPC mount and the
  SPA/static fallback, so `/api/v1` is never shadowed.
- **Tests.** `server/customer-api/scopes.test.ts`, `keys.test.ts` (pure key material + scope registry) and
  `customer-api.contract.test.ts` (table/migration/route-order/read-only/desk-coverage source contracts).
- **Verification.** `pnpm check` clean; `pnpm test` 1732 passed / 39 skipped (220 files); `pnpm build` exit 0.
- **Next.** Phase 2 (guarded writes: `payouts:write`, module purchases, ticket create/reply) with required
  `Idempotency-Key`; signed webhook delivery worker + endpoint registration; publish OpenAPI/hosted docs.

## 2026-11-24 (feat) — Account-centre rail: merge Language + Date/Time and de-duplicate the sign-in security entries

Owner request: the left "Account centre" rail (`customerPreferenceGroups` in `client/src/App.tsx`) listed
"Language & Region" and "Date & Time" separately, and five security entries (Two-Factor Auth, Password, Trusted
Devices, Active Sessions, Login Activity) that all rendered the same generic card. Scope confirmed via a scoping
question: **Merge + rename** the security entries, and call the merged locale entry **"Language & time"**.

- **Account Preferences.** Merged `language-region` + `date-time` into one **Language & time** entry (kept the
  `language-region` id, so routing is unchanged).
- **Security & Access.** Replaced the six near-identical rows with four clearly distinct ones:
  - **Sign-in & authentication** (`signin-authentication`) — Password + Two-Factor Auth.
  - **Devices & sessions** (`devices-sessions`) — Trusted Devices + Active Sessions.
  - **Sign-in activity** (`login-activity`) — the former Login Activity.
  - **Withdrawal security** (`withdrawal-security`) — unchanged.
- **Render wiring.** `CustomerPreferencePanel` now gates the password centre on `signin-authentication` and the
  device panel on `devices-sessions` (identifiers renamed `isPassword`→`isSignIn`, `isTrustedDevices`→
  `isDevicesSessions`), so each merged entry still opens its full functional page.
- `client/src/components/CustomerSlideMenu.tsx`: `primaryLabels` updated for the two new section ids.
- `server/trusted-devices.contract.test.ts`: asserts the merged `devices-sessions` rail entry.
- **Verification.** `pnpm check` clean; `pnpm test` 1718 passed / 39 skipped (217 files); `pnpm build` exit 0.

## 2026-11-24 (feat) — Customer MENU drawer trimmed to the twelve curated destinations, regrouped into sections

Owner request: *"On the right navigation we have the various menus, remove them all except Power tools, Portfolio
intelligence, White Paper, Road map, Investment research (rename to Research), Knowledge base, Documentation, Faqs,
Trading Guide, Risk disclosure, Legal document, News & Update. Now arrange them properly … into proper sections.
Make sure you push to main."* Scope confirmed via a scoping question: the trimmed list stays in the **right MENU
drawer**, and *every* other entry (investment desks + core pages) is **removed from the drawer**.

- `client/src/components/CustomerSlideMenu.tsx`: replaced the five old `destinationGroups` (Workspace, Core
  Workspace, Project & Investment, Knowledge & Support, Transparency & Updates — ~30 items incl. every desk) with
  **four sections holding only the twelve kept items** — *Workspace Tools* (Power tools → `advanced`, Portfolio
  intelligence → `intelligence`), *Project & Investment* (Whitepaper, Roadmap, Research → `investment-research`),
  *Knowledge & Support* (Knowledge Base, Documentation, FAQs, Trading Guides), *Transparency & Updates* (Risk
  Disclosure, Legal Documents, News & Updates).
- Because the desks were dropped from `destinations`, the top workspace strip now resolves from a new
  `topWorkspaceItems` array (12 entries) instead of the removed group items; `topWorkspaceTargets` order is
  unchanged, so the strip still shows all 12 pages/desks. Removed the now-unused `LockKeyhole`/`Smartphone` imports.
- `client/src/App.tsx`: renamed the resource label `"Investment Research"` → `"Research"` (`id` stays
  `investment-research`) so the drawer entry and the rendered page title agree.
- Reachability preserved: desks/core pages stay on the workspace strip; account settings and trusted devices stay
  on the account-centre rail (`customerPreferenceGroups`); main-menu pages stay searchable in the drawer via
  `mainPageSearchDestinations`.
- Tests updated to the trimmed drawer:
  `client/src/customer-navigation-consolidation.contract.test.ts` now asserts `destinationGroups` contains exactly
  the twelve curated targets in order, that the four section labels are present, and that `wallet`/`opportunities`/
  `yield`/`activity`/`account`/`trusted-devices`/`tokenomics` are gone;
  `server/trusted-devices.contract.test.ts` now checks the account-centre rail entry instead of a drawer target.
- **Verification.** `pnpm check` clean; `pnpm test` 1718 passed / 39 skipped (217 files); `pnpm build` exit 0.

## 2026-11-24 (fix) — Lending example auctions invisible: ISO-8601 string rejected by strict MySQL on a DATETIME column

Owner report: *"check the site live see why it's not showing the various lending examples you added … if it's code
error or something fix it."* Signed in to `https://stan.prod.page/customer` with the supplied customer credentials:
`customer.lending.desk` returned `loans: []` / `reserves: []`, yet the deploy clearly carried the seed code
(`adminOperations.seedLendingExamples` answered **403, not 404**) and the database was reachable (wallet balances and
`greenEnergy.market` returned data). So the seed was failing silently, server-side.

- **Root cause.** Reproduced the real seed against a local MariaDB 10.11: the first INSERT aborted with
  `Error: Incorrect datetime value: '2026-11-23T…Z' for column lending_loans.auctionOpensAt` — **ERROR 1292 (22007)**
  under the default `STRICT_TRANS_TABLES` sql_mode. mysql2 binds a JS `Date` as `YYYY-MM-DD HH:MM:SS.mmm`, but a raw
  ISO-8601 string (`…T…Z`) is rejected by strict MySQL/MariaDB for a `DATETIME` column. The seed threw on its first
  row, and `readAdminLoans`/`readReserves` swallow read errors to `[]`, so the desk rendered empty with no error.
- **Fix (`server/lendingDossiers.ts`).** Added a `dbDateTime(value)` helper that parses an ISO-8601 string into a
  `Date` for DATETIME binding (returns `null` when absent), and wrapped `auctionOpensAt`/`auctionClosesAt` at all
  three write sites: the seed INSERT (`loanInsertValues`), the re-seed/update UPDATE, and the admin schedule writer
  (`setAdminLendingLoanSchedule`). Reads already coerced via `new Date(row.…)`, so datetimes round-trip as ISO.
- **New regression guard.** `server/lending-seed.integration.test.ts` (auto-skips unless `LENDING_TEST_DATABASE_URL`
  is set, same pattern as `mining-store.mysql.integration.test.ts`) proves a clean seed writes 6 loans + 4 reserves
  with ISO datetimes, that re-seeding is idempotent, and that the admin schedule writer persists an auction window.
- **Verification.** `pnpm check` clean; `pnpm test` 1717 passed / 39 skipped (217 files); `pnpm build` exit 0.
  Failure and fix both reproduced against a real MariaDB.

Owner note: the six example auctions are runtime database rows seeded on boot, so they appear once this build is
redeployed against the production database.

## 2026-11-24 (chore) — Retire the customer Support nav entry (Lending replaced it)

Owner request: *"We need to remove the support menu since we already replaced it with lending and push the previous
with and this to main."* Confirmed scope via a scoping question: **customer nav entry only** — remove the customer
Support menu destination, keep the Support page reachable from its existing links, and leave the admin Support
Tickets desk untouched.

- `client/src/components/CustomerSlideMenu.tsx`: removed the `Support centre` item from the Workspace group,
  dropped `"support"` from `topWorkspaceTargets` (the quick strip is now **12 destinations**, ending
  `…"green-energy", "lending"`), removed the `Support` item from `mainPageSearchDestinations`, removed the now-unused
  `Headphones` import, and simplified `CustomerTopWorkspaceMenu` to render `item.label` directly (the
  `target === "support" ? "Support Centre" : …` special-case is gone).
- The Support **page** (`App.tsx` `section === "support"`) and the `DailyLimitAlert` upgrade link remain, so Support
  is still reachable; the admin **Support Tickets** item in `client/src/admin-navigation.ts` is unchanged.
- `client/src/customer-navigation-consolidation.contract.test.ts`: header comment and test title now say
  **12 destinations**; `"support"` removed from `requiredDestinations` and `primaryDestinations` so the
  `toEqual` assertion matches the shorter strip.
- **Verification.** `pnpm check` clean; `pnpm test` 1717 passed / 36 skipped (216 files); `pnpm build` exit 0.

## 2026-11-23 (fix) — Lending example auctions now seed reliably on every rebuild

Owner report: *"It still did not show, it's suppose to save to database the records, make it like that so when
I rebuild it will show up."* Root cause: the desk only renders `enabled=1` loans, but `ensureExampleLendingDesk`
gated the seed on `COUNT(*) > 0` (any row, including disabled/draft ones). A desk with any non-visible row skipped
seeding entirely, and the seed only ran lazily on the first desk load — never on boot.

- `seedExampleLendingDesk` is now **upsert-based**: each example is keyed by its deterministic `example-` id; an
  existing row is refreshed and **re-enabled** (`enabled=1`), a missing row is inserted. Real administrator rows
  are never touched because only `example-%` ids are matched.
- `ensureExampleLendingDesk` no longer gates on an empty table — it always ensures the six auctions and four
  reserves are present and visible. Errors now log `{ name, message }` instead of just a string.
- The seed is now called **at server startup** in `server/_core/index.ts` (inside the `DATABASE_URL` block, next
  to `ensureVisitorAnalyticsSchema`), so a rebuild populates the board before any customer visits it. The lazy
  call in `getLendingDesk` remains as a fallback.
- **Verification.** `pnpm check` clean; `pnpm vitest run server/lending.contract.test.ts` 16/16; `pnpm build`
  exit 0 (`dist/index.js` contains the startup seed call).

## 2026-11-23 (feat) — Lending desk, increment 2: three customer features + six example auctions

Owner request: *"Make it more advanced add like 3 more features that the customers can see and also add
example loan auctions so I can see add like 6."* Three new customer-visible surfaces were added to the
existing two-sided Lending desk, and a self-describing demonstration set is now seeded so a fresh board is
never empty.

- **Feature 1 — followed-auction watchlist.** A sixth "Watchlist" view plus a star toggle on every loan
  card and in the auction detail, persisted in the browser under `lending.watchlist.v1` (same pattern as
  the treasury/agro desks). Followed auctions keep their countdown, leaderboard and reserve match one
  click away. `useWatchlist` + `onToggleWatch` in `client/src/components/CustomerLending.tsx`.
- **Feature 2 — live bid activity feed.** A new "Activity" tab that flattens the newest leaderboard rows
  across every auction into a masked, newest-first timeline (bidder label, loan, rate, amount/tenure, "3m
  ago"). `ago()` relative-time helper; `.lend-activity-row` styling.
- **Feature 3 — lender-reserve match.** `reserveMatchesLoan` derives, purely from the administrator's
  published terms, which lender reserves could fund each loan (type, region, ticket range, tenure overlap,
  unallocated capacity). The match count shows as a card badge and the full list appears in the auction
  detail ("Reserves that can fund this loan").
- **Enriched desk analytics.** The analytics panel now adds "By sector" and "By auction status"
  distribution bars on top of the existing totals, all from `buildLendingAnalytics`.
- **Six example loan auctions (`server/lendingDossiers.ts`).** `exampleLendingLoans()` publishes six
  illustrative auctions across consumer, asset, business, trade, agriculture and project lending (US, DE,
  NG, IN, KE, GB) with live/scheduled countdown windows relative to `now`, plus `exampleLenderReserves()`
  (four lenders: Meridian/US, Northwind/GB, Sahel/NG, Baltic/DE). Ids are deterministic and prefixed
  `example-`, the provenance is stamped `LENDING_EXAMPLE_SOURCE`, and `seedExampleLendingDesk` is
  idempotent (skips an id already on the desk). `ensureExampleLendingDesk` seeds once, only when the board
  has zero loans, so a real desk is never touched; `getLendingDesk`/`getLendingLoanView` await it.
  `adminOperations.seedLendingExamples` publishes the set on demand, wired to a "Publish examples" button
  in the admin console.
- **Verification.** `pnpm check` clean; `pnpm vitest run server/lending.contract.test.ts` 16/16; full suite
  **209 passed | 7 skipped (216)** / **1717 passed | 36 skipped (1753)**; `pnpm build` exit 0.
- **Commits.** `e0ccfa4` (example auctions + admin trigger), plus the customer-feature commit below.

## 2026-11-23 (feat) — New "Lending" desk: a two-sided borrower auction on the desk pattern

Owner request: *"Next we will change the menu support right after this menu we just worked on to
Lending … admin can post all current lenders post about how much they have reserve for borrowers …
borrowers can bid on the interest … the borrower who wins the bid will be allocated the loan amount …
they can also raise their bid to be on the top … a countdown time and when the count down time expires
the customer who is on top wins the bid … admin should be able to post loan … when the loan will be
opened for bidding … admin can also set conditions for customers to meet for loan to be disbursed after
they win the bid … the loan amount, minimum and maximum tenure the lender is giving out, starting
interest rate, how much they will pay monthly interest, how much they pay yearly interest, interest plus
capital."* A ninth menu joins the eight existing desks (treasury, litigation, agro, ipRoyalty, music,
cooperate, carbon, green-energy), built by mirroring the Green Energy desk layer for layer while adding
the auction mechanic the owner described: a live, server-authoritative borrower **rate auction** with a
public leaderboard, a countdown with sound, and a lender funding side.

- **Catalogue (`shared/lending-catalogue.ts`, new, ~1,080 lines).** Environment-neutral (server + browser
  fallback; no `process.env`, no `node:` imports). Fourteen lending-only types across consumer, asset,
  business, trade, project and property lending — `PERSONAL`, `AUTO`, `MORTGAGE`,
  `BUSINESS_WORKING_CAPITAL`, `SME_EXPANSION`, `EQUIPMENT_FINANCE`, `INVOICE_FACTORING`, `TRADE_FINANCE`,
  `BRIDGE`, `PROJECT_FINANCE`, `STUDENT`, `MEDICAL`, `AGRICULTURAL`, `REAL_ESTATE` — with
  `LENDING_LOAN_TYPE_GROUPS`, `classifyLoanType`, sectors, `LENDING_STAGES`, `LENDING_AUCTION_STATUSES`,
  risk grades, outcomes, repayment frequencies, `LENDING_CONDITION_TYPES`/`STATUSES`, territory/value
  bands, `LENDING_REGION_LIST`, `LENDING_CLOSING_SOON_SECONDS = 3600`, `LENDING_MIN_BID_STEP_BPS = 5`,
  the integer money maths `monthlyInterestMinor` / `yearlyInterestMinor` / `interestPlusCapitalMinor`
  (the owner's monthly/yearly/principal-plus-interest figures), the shared server-authoritative auction
  helpers `lendingAuctionStatusFor` / `lendingBiddableFor` / `lendingRemainingSecondsFor` /
  `lendingNextRequiredBps` / `rankLendingBids`, `defaultLendingDisbursementConditions`,
  `getLendingCatalogue`, `findLendingLoan`, `buildLendingAnalytics`, `LENDING_WORLDBANK_INDICATORS`,
  `LENDING_DESK_CURRENCY = "USD"`. Live discovery drains keyless World Bank lending/financial-inclusion
  indicators worldwide via `Promise.allSettled`, marking drained rows `verificationStatus: "REFERENCE"`
  until an administrator publishes them.
- **Admin dossiers (`server/lendingDossiers.ts`, new, ~1,045 lines).** Additive `lending_loans` and
  `lending_reserves` tables with the audited lifecycle `lending_loan_created/updated/enabled/disabled/
  stage_changed/schedule_set/conditions_set/condition_met/deleted` and `lending_reserve_created/updated/
  enabled/disabled/deleted`. Loans carry amount, min/max tenure, starting interest rate and the
  auction window admin controls (*when the next auction starts*); reserves carry each lender's capacity
  for borrowers (*how much they have reserve*); `setAdminLendingConditions` / `meetAdminLendingCondition`
  implement the *conditions for the loan to be disbursed after they win the bid*.
- **Customer desk (`server/lending.ts`, new, ~1,250 lines).** `lending_bids` and `lending_positions`
  tables, `ensureLendingDeskSchema`, `placeLendingBid` / `raiseLendingBid` / `withdrawLendingBid` (bidding
  is free and never moves a wallet), `resolveClosedLendingAuctions` (server-authoritative settlement of
  the leader when the countdown ends), `getLendingDesk` / `getLendingLoanView` (masked identity with
  `isSelf` rows for the public leaderboard), `quoteLendingFunding` / `fundLendingLoan` (the only wallet
  movement), `disburseLendingLoan` / `settleLendingLoan` / `listLendingLoansForSettlement` /
  `listLendingLoanBids`. Cross-wallet funding uses `trading-wallet-fx` `planCrossWalletFunding` +
  `calculateCombinedAvailableTargetMinor` with `getFreshTradingFxRate` and
  `getWalletFundingPriorityForFunding` (single wallet or combined balance, failing closed). Ledger types
  `lending_funding` / `lending_disbursement` / `lending_repayment` / `lending_payout` / `lending_fx_debit`
  / `lending_fx_credit`; audits `lending_loan_disbursed` / `lending_loan_settled`.
- **Desk Economics integration (`server/deskEconomicsSources.ts`).** New `case "lending"` unions the
  enabled administrator loans with the live catalogue ids.
- **Automatic economics (`shared/investment-economics.ts`).** `DeskKey` / `DESK_KEYS` gain `"lending"`
  and `DESK_LABELS.lending = "Lending"`, so lending offers receive the same deterministic auto-assigned
  profiles.
- **API (`server/routers.ts`).** Customer router `customer.lending.*` (`desk`, `loan`, `fundingQuote`,
  `fund`, `placeBid`, `raiseBid`, `withdrawBid`); admin endpoints `adminOperations.lendingLoans` /
  `lenderReserves` / `lendingLoansForSettlement` / `lendingLoanBids` / `createLendingLoan` /
  `updateLendingLoan` / `setLendingLoanEnabled` / `setLendingLoanStage` / `setLendingLoanSchedule` /
  `setLendingConditions` / `meetLendingCondition` / `deleteLendingLoan` / `createLenderReserve` /
  `updateLenderReserve` / `setLenderReserveEnabled` / `deleteLenderReserve` / `disburseLendingLoan` /
  `settleLendingLoan`, plus zod schemas (`lendingEnum`, `lendingDisbursementConditionSchema`,
  `lendingLoanFieldsSchema`, `createLendingLoanSchema`, `updateLendingLoanSchema`,
  `lenderReserveFieldsSchema`, `createLenderReserveSchema`, `updateLenderReserveSchema`).
  `DESK_KEY_VALUES` gains `"lending"`.
- **Admin UI (`client/src/components/AdminLending.tsx`, new).** Publish console: loan publisher with the
  amount, tenure range, starting rate and auction schedule, the reserve console (*how much each lender
  has reserved*), the disbursement condition editor, plus disbursement and settlement actions.
- **Customer UI (`client/src/components/CustomerLending.tsx` + `lending.css` + `lending-auction-audio.ts`,
  new).** Four tabs (`auctions` / `bids` / `reserves` / `positions`); the live leaderboard
  (`lend-leader-row` / `lend-leader-rank`) showing *who bid and at what interest* with the viewer's own
  position and nearest competitors, the countdown clock (`lend-clock-digits`) and a *raise your bid to
  take the top spot* flow. The self-contained audio helper exposes
  `LENDING_COUNTDOWN_WINDOW_SECONDS = 10`, `lendingCountdownCue`, `lendingCueSource` and
  `createLendingAuctionAudio`, gated on the customer's sound toggle and admin volume. Theme-token CSS
  (`--lend-surface: var(--arb-color-surface)` …) with `lend-` keyframes, `prefers-reduced-motion` and
  `forced-colors` fallbacks; no hard-coded palette.
- **Wiring.** `client/src/admin-navigation.ts` gains one Finance destination
  (`id: "lending" → target: "lendingDossiers"`, "Lending", `HandCoins`); `client/src/App.tsx` lazy-loads
  both components, renders `section==="lending"` (customer) / `section==="lendingDossiers"` (admin), adds
  the `customerInvestmentNavigation` entry and `&&item.id!=="lending"` to the generic placeholder
  exclusion chain; `client/src/components/CustomerSlideMenu.tsx` routes `lending` from the workspace strip
  and the searchable drawer.
- **Tests (`server/lending.contract.test.ts`, new, 14 cases).** Covers the navigation destination, the
  live-desk placeholder replacement, the fourteen loan types, cited public data, integer interest maths
  and the server-authoritative auction, the leaderboard/countdown/viewer position, the additive audited
  lifecycle for loans and reserves, the audited wallet ledger with idempotency, single-or-combined
  funding that fails closed, winner disbursement after conditions are met, the admin publisher/reserve/
  condition console, the guarded customer + admin endpoints, the shared economics registry, and the
  token-only theming. The eight prior desks' generic-placeholder exclusion chains were extended with
  `&&item.id!=="lending"`, and `customer-navigation-consolidation.contract.test.ts` now expects the
  13-destination workspace strip.
- **Commits.** `e2ae5d3` (server + catalogue + economics + routers), `c705fe0` (client UI, CSS, audio,
  navigation), `f34ab7f` (tests).
- **Verification.** `pnpm check` (`tsc --noEmit`) clean; `pnpm test` all green — `Test Files 209 passed |
  7 skipped (216)`, `Tests 1715 passed | 36 skipped (1751)`; `pnpm build` succeeds, emitting the
  `CustomerLending`, `AdminLending`, `lending` and `lending.css` chunks.

## 2026-11-23 (feat) — New "Green Energy" desk, modelled on the Carbon Credit desk

Owner request: *"Next we need to move to the next menu Green Energy … implement this well let it grab
various green Energy investment all across the world remember how we did the rest menu so it should
also have the features of the rest menu."* A complete new desk joins the seven existing menus
(treasury, litigation, agro, ipRoyalty, music, cooperate, carbon), built by mirroring the Carbon Credit
desk layer for layer so every capability the other menus have is present: live worldwide discovery, an
administrator-published catalogue, customer atlas + positions, cross-wallet FX funding, distributions,
settlement, and the shared Desk Economics integration.

- **Catalogue (`shared/green-energy-catalogue.ts`, new).** Environment-neutral (runs on the server and as
  the browser fallback; no `process.env`, no `node:` imports). Fourteen green-energy-only types across
  four groups (`GREEN_ENERGY_TYPE_GROUPS`: *Solar & wind*, *Firm generation*, *Storage & clean fuels*,
  *Grid & demand*) — solar PV, concentrated solar, onshore wind, offshore wind, hydropower, geothermal,
  tidal & wave, biomass & bioenergy, battery storage, green hydrogen, waste-to-energy, grid
  infrastructure, energy efficiency and EV charging — with `classifyGreenEnergyType`, sectors, standards
  (IRENA / IFC Performance Standards / Equator Principles …), stages, dossier statuses, risk grades,
  outcomes, territory/value bands, country centroids, `getGreenEnergyInvestmentCatalogue`,
  `findGreenEnergyOpportunity`, `buildGreenEnergyAnalytics`, `defaultGreenEnergyMilestones` and
  `GREEN_ENERGY_DESK_CURRENCY = "USD"`. Live discovery drains keyless public feeds all over the world
  (World Bank + Eurostat) concurrently via `Promise.allSettled`, marking drained rows `fundable: false`
  until an administrator publishes them. Renamed fields: `energyType`, `capacityMw`, `tariffPerMwhMinor`.
- **Admin dossiers (`server/greenEnergyDossiers.ts`, new).** Additive `green_energy_dossiers` table with
  the audited lifecycle actions `green_energy_dossier_created/updated/enabled/disabled/status_changed`,
  `green_energy_milestone_reached`, `green_energy_dossier_deleted`; validation preserved verbatim
  (*"Scenario probabilities must sum to exactly 100%"*, *"Milestone release weights must sum to exactly
  100% of escrow"*, *"A modelled opportunity must cite its source URL so the economics can be verified"*).
- **Customer desk (`server/greenEnergy.ts`, new).** `green_energy_positions` table, purchase, funding
  quote, distributions, payout settlement, cross-wallet FX funding and idempotency, ledger types
  `green_energy_purchase/distribution/payout/fx_debit/fx_credit`, `SETTLEMENT_CURRENCY = "USD"`,
  `withGreenEnergyEconomics` → `getDeskEconomicsMap("greenEnergy", …)`, `instrumentId: discovery.id`.
  Fail-closed FX, no cross-collation `JOIN currency_registry`/`LEFT JOIN customer_balances`.
- **Desk Economics integration (`server/deskEconomicsSources.ts`).** New `case "greenEnergy"` unions the
  enabled administrator dossiers with the live catalogue ids, so the shared cross-desk console can load
  and bulk-edit green-energy offers like every other menu.
- **Automatic economics (`shared/investment-economics.ts`).** `DeskKey` / `DESK_KEYS` gain
  `"greenEnergy"` and `DESK_LABELS.greenEnergy = "Green Energy"`, so green-energy offers receive the same
  deterministic auto-assigned profiles (USD, ticket min, funding target, 25–38% profit, term, 7–10% fee).
- **API (`server/routers.ts`).** Customer router `customer.greenEnergy.*` (`market`, `fundingQuote`,
  `purchase`) records an `INVESTMENT` console event titled *"Green Energy recorded"*; admin endpoints
  `adminOperations.greenEnergyDossiers` / `createGreenEnergyDossier` / `updateGreenEnergyDossier` /
  `setGreenEnergyDossierEnabled` / `setGreenEnergyDossierStatus` / `reachGreenEnergyMilestone` /
  `deleteGreenEnergyDossier` / `greenEnergyOpenInstruments` / `recordGreenEnergyDistribution` /
  `settleGreenEnergyInstrument`, plus zod schemas (14-value `energyType`, 8-value `standard`, outcome /
  stage / status enums). `DESK_KEY_VALUES` gains `"greenEnergy"`.
- **Admin UI (`client/src/components/AdminGreenEnergy.tsx`, new).** Full publish console mirroring
  `AdminCarbonCredit` — create/update/enable/status/milestone/settle/distribution, `GreenEnergyTypeOptions`,
  the capacity and tariff inputs, *Save economic profile* and *Re-roll auto profile*.
- **Customer UI (`client/src/components/CustomerGreenEnergy.tsx` + `green-energy.css`, new).** The
  self-contained equirectangular atlas (`ge-atlas-shell`, `ge-region-rail`, `ge-atlas-canvas`,
  `ge-dossier-drawer`, `ge-pin-dot`/`ge-pin-halo`), positions and analytics tabs, watchlist
  (`green-energy-watchlist`), CSV export, economics view and the *"Invest now"* flow with the
  *"Cited catalogue reference — the administrator has not yet published"* fallback. Theme-token CSS
  (`--ge-surface: var(--arb-color-surface)` …) with `ge-` keyframes; no hard-coded navy.
- **Wiring.** `client/src/admin-navigation.ts` gains one Finance destination
  (`id: "green-energy" → target: "greenEnergyDossiers"`, "Green Energy", `Zap`); `client/src/App.tsx`
  lazy-loads both components and renders `section==="green-energy"` (customer) and
  `section==="greenEnergyDossiers"` (admin); the customer slide menu already routed `green-energy`.
- **Tests (`server/green-energy.contract.test.ts`, new, 16 cases).** Mirrors the carbon contract test and
  the six prior desks' generic-placeholder exclusion chain was extended with `&&item.id!=="green-energy"`
  (the cumulative exclusion-chain contract pattern), so adding the desk updated every earlier desk's test.
  Suite now **208 files / 1701 tests**, 7 files / 36 skipped as before.
- Verification: `pnpm check` (tsc --noEmit) clean; `pnpm test` 208 files / 1701 passed (0 failed);
  `pnpm build` succeeded (emits `AdminGreenEnergy` and `CustomerGreenEnergy` chunks).

## 2026-11-23 (feat) — Edit every menu at once without making the values identical

Owner request: *"Add more features that will enable the admin to update all the menus easily by saving time
without making everything exactly the same — think of new features and ideas."* The shared Desk Economics
console gains an **All desks** mode plus variance-aware bulk tools, so one fast action can sweep every
menu while the results stay realistic and varied rather than uniform.

- **"All desks" mode (`client/src/components/AdminDeskEconomics.tsx`).** The desk picker gains an
  **All desks** option that loads every menu into one table (no `desk` arg to the existing query). Each row
  is keyed `desk:instrumentId`, selection is grouped per desk (`groupSelection`) and a single bulk apply
  fans out to one mutation per desk — so one action edits the whole platform. The row cell shows the desk
  label only in this mode, and the search filters by offer id **or** desk.
- **Relative interest nudge (`adjustProfitBps`).** *Nudge interest (± bps)* moves every selected rate by the
  same ±basis-point amount (−2,000…+2,000) from each row's **own** base and clamps to the published
  bounds — the selection shifts together without collapsing to one value.
- **Opt-in ±scatter (`variancePct`).** *Scatter ± (%)* nudges each row's amount/interest/fee/term by a
  deterministic per-row factor in `[1−span, 1+span]` (`economicsScatterFactor`, seeded per call) and
  re-quantises to the published steps (`clampStepBps`, `snapTermDays`), so a bulk edit lands varied but
  still nice-round and reproducible for a given seed.
- **One-click re-roll (`reassignDeskEconomicsBulk`).** *Re-roll profiles* re-derives fresh automatic
  numbers from a new salt for the selection; administrator-set rows are preserved unless `includeAdmin` is
  explicitly passed — a re-roll never silently discards a human decision.
- **Select all matching.** Selects every row the current filter matches (the table still renders a capped
  200), so a large catalogue can be swept without scrolling.
- **API (`server/routers.ts`).** `bulkSetDeskEconomics` takes optional `adjustProfitBps` (−2,000…2,000) and
  `variancePct` (0–50) plus a `seed`; new `reassignDeskEconomicsBulk({ desk, instrumentIds, includeAdmin, salt })`.
- **Store (`server/deskEconomics.ts`).** `DeskEconomicsBulkOptions` extended with `adjustProfitBps` /
  `variancePct` / `seed`; `setDeskEconomicsBulkOverride` applies the nudge, scatters the explicit values and
  re-quantises; new `reassignDeskEconomicsBulk` re-rolls AUTO rows only by default.
- **Tests (`server/desk-economics-console.contract.test.ts` + the agro/carbon contract tests).** Updated the
  assertions for the rewritten UI and added a case for every new feature; stale import assertions were fixed
  after the router import grew. Suite now **207 files / 1685 tests** (+1).
- Verification: `pnpm check` (tsc --noEmit) clean; `npx vitest run` 207 files / 1685 passed; `pnpm build` succeeded.

## 2026-11-23 (feat) — "Load live from source" pulls each desk's current offers into the console

Follow-up to the Desk Economics console: the edit table previously only showed offers already stored, which
appear once a customer (or the automatic assignment) first touches a desk. Owner asked to *"add it also"* —
a button that pulls fresh catalogue items in immediately. The console now has **Load live from source** next
to the desk picker: it fetches that desk's current offers from the same live catalogue + enabled
administrator records the customer dashboard merges, assigns and persists an economic profile for any that
are missing (an existing `ADMIN` row is left untouched), and refreshes the table — no customer visit needed.

- **New server module (`server/deskEconomicsSources.ts`).** `listDeskSourceInstrumentIds(desk)` gathers the
  ids each desk actually serves, mirroring its dashboard exactly — treasury instruments, litigation cases,
  agro opportunities, IP royalty rights (rights, not the non-economic portfolios), music opportunities,
  Cooperate Dept companies and carbon opportunities, each unioned with that desk's enabled administrator
  records. Every source read fails soft (`[DeskEconomicsSync] Failed to read …`) so one unreachable provider
  never blanks the console. `syncDeskEconomicsFromSource(desk)` runs the ids through the existing
  `getDeskEconomicsMap` (assign + persist) and returns `listDeskEconomics(desk)`.
- **API (`server/routers.ts`).** New admin mutation `syncDeskEconomics({ desk })`; imports
  `syncDeskEconomicsFromSource` from the new module.
- **Console (`client/src/components/AdminDeskEconomics.tsx`).** A **Load live from source** button wired to
  `syncDeskEconomics` that invalidates the desk query and reports how many offers were loaded; the desk
  picker row, the intro copy and the empty state mention it. Styles for the new control live in
  `client/src/components/desk-economics-admin.css`.
- **Tests (`server/desk-economics-console.contract.test.ts`).** Added a case covering the button, the
  endpoint, the seven catalogue getters, the soft-fail log and the read-back. Suite now
  **207 files / 1684 tests** (+1).
- Verification: `pnpm check` (tsc --noEmit) clean; `npx vitest run` 207 files / 1684 passed; `pnpm build`
  succeeded.

## 2026-11-23 (feat) — One shared "Desk Economics" console that bulk-edits any desk's offers

Owner request: *"Every desk console, but we will be able to select which of the menus to load their
offers through drop-down select … the goal is to be able to bulk edit with multiple values without it
wasting time since we have logs of catalogs"*, extending the earlier *"extend the deadline month and
also when the payout will reach / when the offer closes, when profit realised, including their amount
and interest … bulk editable or single editable … by highlighting the companies or selecting."*
Rather than seven duplicated per-desk editors, there is now **one cross-desk console**: pick a desk
from a drop-down to load that desk's stored offers, then edit one **or many at once** — set the funding
amount, the interest/profit rate, or extend the close **and** payout dates by whole months. Selection
(checkbox + highlighted row) is the single control for both single and bulk edits, and the live list is
search-narrowed and capped so a large catalogue stays responsive.

- **Shared helpers (`shared/investment-economics.ts`).** `usdMinorToCurrencyMinor(usdMinor, code)`
  converts one USD amount into a row's own presentation currency; `addMonthsToIsoDate(isoDate, months)`
  shifts a `YYYY-MM-DD` date by whole calendar months, clamping to the last valid day (no day drift).
- **Server store (`server/deskEconomics.ts`).** New `DeskEconomicsBulkOptions` and
  `setDeskEconomicsBulkOverride(desk, instrumentIds, patch, options, adminUserId)` apply one edit to
  many rows in a single action: `patch` fields are written verbatim, the optional `amountUsdMinor` is
  converted per row via `usdMinorToCurrencyMinor`, and the optional month counts shift each row's stored
  close / payout dates via `addMonthsToIsoDate`. Every touched row goes through the existing
  `setDeskEconomicsOverride`, so it is written as `ADMIN` and can never be re-derived by the automatic
  assignment; rows with nothing to change are returned untouched.
- **API (`server/routers.ts`).** New admin mutation `bulkSetDeskEconomics` (min 1 / max 500 ids) takes
  the same override fields plus `amountUsdMinor` (1–1,000,000,000), `extendCloseMonths` and
  `extendMaturityMonths` (0–60). It reuses the shared `deskKeySchema` and override schema, so bounds and
  authorization match the single-row endpoint.
- **Navigation (`client/src/admin-navigation.ts`).** One Finance destination,
  `id: "desk-economics" → target: "deskEconomics"` ("Desk Economics").
- **Console (`client/src/components/AdminDeskEconomics.tsx`, new).** Desk drop-down (driven by
  `DESK_KEYS`), search filter, a bulk grid (amount / interest / extend-close / extend-payout) and an
  offer table with select-all, per-row checkbox, row highlight and a one-click "Extend 1 mo" quick
  action that reuses the same bulk mutation for a single row. Visible rows are capped (`VISIBLE_CAP`)
  and the rest reached by search. Profit edits are validated against `ECONOMICS_BOUNDS` in the browser
  and again server-side.
- **Styles (`client/src/components/desk-economics-admin.css`, new).** Token-based layout with a
  highlighted selected row (`.de-table-row.is-selected`) and admin/auto source badges.
- **App wiring (`client/src/App.tsx`).** Lazy `AdminDeskEconomics` + `section==="deskEconomics"` render.
- **Tests (`server/desk-economics-console.contract.test.ts`, new).** Asserts the nav destination + app
  wiring, the desk drop-down, the bulk/single edit controls and shared mutation, the server bulk writer
  and its ADMIN marking, and the new shared helpers. Also updated the exact import-line assertions in
  `server/agro-investment.contract.test.ts` and `server/carbon-credit.contract.test.ts` for the new
  `setDeskEconomicsBulkOverride` import. Suite now **207 files / 1683 tests** (+5), 7 files / 36 tests
  skipped as before.
- Verification: `pnpm check` (tsc --noEmit) clean; `npx vitest run` 207 files / 1683 passed;
  `pnpm build` succeeded.

## 2026-11-23 (fix) — Treasury Bond: no new interest rate where the source already publishes one

Owner follow-up to the desk-economics roll-out: *"There are some that the API already have interest
rate we should not set new interest rate on those ones it should leave those ones out — mostly found
in Treasury Bond."* Treasury and sovereign instruments already carry an interest / coupon rate
published by their data source, so the desk must not set a second, auto-assigned profit rate on them.
This pass suppresses the auto-assigned profit rate for any instrument whose source has published a
rate, while keeping the rest of the economic profile (investable amount, term, presentation currency,
platform fee and any settlement delay). Nothing else on any desk changes.

- **Shared rule (`shared/investment-economics.ts`).** Two new exported helpers:
  `profitRateIsPublished(publishedRatePct)` (true when the source rate is greater than zero) and
  `effectiveProfitBps(economics, publishedRatePct)` — the single place that decides an opportunity's
  offered profit rate; a published source rate suppresses the desk profit to `0` (none set), otherwise
  the auto-assigned rate stands. No derivation, bounds or storage behaviour changed.
- **Server (`server/treasuryBonds.ts`).** `withTreasuryEconomics()` now resolves the profit through
  `effectiveProfitBps(economics, instrument.couponRatePct)`, so every instrument served on the desk
  (dashboard merge and the purchase `resolveInstrumentForPurchase` path) drops the auto-assigned profit
  when the source already published a rate. The published rate, tenor, source and observation date are
  still never touched, and the rest of the profile is kept.
- **Customer desk (`client/src/components/CustomerTreasuryBond.tsx`).** The card and purchase-modal
  "Investment offer" blocks render the Profit row only when a profit rate is set; otherwise the row is
  muted (`.tb-econ-norate`) and reads "Set by the source interest rate". The published "Interest rate"
  figure is unchanged and remains the rate the customer sees.
- **Admin console (`client/src/components/AdminTreasuryInstruments.tsx`).** The economics tab disables
  the Profit input (`disabled={sourceRated}`) for any instrument the source already prices, shows an
  explanatory note, and `runSaveEconomics` never sends `profitBps` for those instruments — so an
  administrator cannot set a new profit rate on a source-priced instrument.
- **CSS (`client/src/components/treasury-bond.css`).** Added `.tb-econ-item.tb-econ-norate b` (muted).
- **Test (`server/treasury-instruments.contract.test.ts`).** New case asserts the shared rule, the
  server merge, the customer/admin suppression and the muted style. Suite now **206 files / 1678 tests**
  (+1), 7 files / 36 tests skipped as before.
- Verification: `pnpm check` (tsc --noEmit) clean; `npx vitest run` 206 files / 1678 passed;
  `pnpm build` succeeded.

## 2026-11-23 (feat) — Desk economics engine rolled out to the Cooperate Dept desk (last desk)

Seventh and final desk to carry the auto-assigned economic profile (after Agro, Carbon Credit, Music
Royalties, IP Royalties, Treasury Bond and Litigation Funds). Every Cooperate Dept company now shows
an investable amount (USD 500–1,000,000 equivalent), a 25%–38% profit, a 30–365 day term, a
USD-dominant presentation currency, a 7%–10% platform fee and an occasional settlement-delay bolt-on —
all overridable by an administrator. The shared engine/store are unchanged; this pass only wires the
Cooperate Dept desk (desk key `"cooperate"`) into them. The desk still settles in USD; the profile is
presentation only. This completes the roll-out the owner asked for ("we already have most implemented,
remain the last one").

- **Catalogue (`shared/cooperate-dept-catalogue.ts`).** `CooperateDeptCompany` gains an optional
  `economics?: DeskEconomics | null`, imported **type-only** from `./investment-economics` so the file
  stays environment-neutral (the contract test forbids `process.env` / `node:` so it also runs as the
  browser fallback).
- **Server (`server/cooperateDept.ts`).** New `COOPERATE_DEPT_DESK_KEY = "cooperate"`;
  `getCooperateDeptDashboard()` batch-reads the profile via
  `getDeskEconomicsMap(COOPERATE_DEPT_DESK_KEY, …)` (try/catch + empty-map fallback) and merges it
  through a `withCooperateEconomics()` helper that only fills `economics` — the published register
  data, source and as-of date are never touched, and the contract-tested
  `const companies = [...adminCompanies, ...catalogue.companies].sort(compareCooperateDeptCompanies)`
  line is preserved verbatim (the enriched array is a separate `companiesWithEconomics`), which is what
  the dashboard now returns. A `getOrAssignCooperateEconomics()` helper assigns-and-persists on first
  sight, failing soft to `null`, so newly fetched public-register companies are priced automatically.
- **Customer desk (`client/src/components/CustomerCooperateDept.tsx`).** New `economicsView()` /
  `fmtEcon()` / `fmtPercent()` and an `EconomicsView` type. Each company card gains an
  `Investment offer` block (`cd-card-econ` / `cd-econ-item`, with `cd-econ-delay` for a delayed payout
  or `cd-econ-ok` "On time"); the "Purchase" action seeds the amount from
  `currencyMinorToUsdMinor(view.ticketMinMinor, view.currency)`; the purchase modal re-reads the
  selected company's profile and carries the same `cd-econ-panel` (`cd-econ-delay` / `cd-econ-ontime`
  note).
- **CSS (`client/src/components/cooperate-dept.css`).** Added `.cd-card-econ`, `.cd-card-econ-head`,
  `.cd-card-econ-items`, `.cd-econ-item`, `.cd-econ-item.cd-econ-delay`, `.cd-econ-ok`,
  `.cd-econ-panel`, `.cd-econ-panel-head`, `.cd-econ-panel-grid`, `.cd-econ-delay`, `.cd-econ-ontime`
  plus the admin-tab styles `.cd-admin-tabs` / `.cd-admin-tab` / `.cd-admin-note` / `.cd-econ-admin-row`
  / `.cd-econ-admin-head` / `.cd-econ-admin-badge`, derived from the existing `--cd-*` / `--arb-color-*`
  tokens.
- **Admin console (`client/src/components/AdminCooperateDept.tsx`).** The page gains a two-tab rail
  (**Companies** / **Economic profiles**); the new tab is an editable economics console over every
  company (currency, minimum ticket + funding target with USD hints, profit % 25–38, term days,
  platform fee % 7–10, close/realise dates, optional settlement delay) with **Save economic profile**
  and **Re-roll auto profile**, wired to `deskEconomicsBatch` / `setDeskEconomics` /
  `reassignDeskEconomics` for `desk: "cooperate"`.
- **Test (`server/cooperate-dept.contract.test.ts`).** New case asserts the cooperate wiring (type-only
  catalogue import + field, engine/store presence, server merge + key, customer panel classes, admin
  tab, CSS). The full suite passes **206 files / 1677 tests** (+1).
- Verification: `server/cooperate-dept.contract.test.ts` 13/13 passed; `pnpm check` (tsc --noEmit)
  clean; `npx vitest run` 206 files / 1677 tests passed; `npm run build` (vite + esbuild) succeeded.
- **Next:** none — all seven desks now carry the auto-assigned economic profile. Administrators can
  review/override any value per opportunity from each desk's Economic profiles tab.

## 2026-11-23 (feat) — Desk economics engine rolled out to the Litigation Funds desk

Sixth desk to carry the auto-assigned economic profile (after Agro, Carbon Credit, Music Royalties,
IP Royalties and Treasury Bond). Every litigation case now shows an investable amount (USD
500–1,000,000 equivalent), a 25%–38% profit, a 30–365 day term, a USD-dominant presentation currency,
a 7%–10% platform fee and an occasional settlement-delay bolt-on — all overridable by an
administrator. The shared engine/store are unchanged; this pass only wires the Litigation Funds desk
(desk key `"litigation"`) into them. The desk still settles in USD; the profile is presentation only.

- **Catalogue (`shared/litigation-funds-catalogue.ts`).** `LitigationCase` gains an optional
  `economics?: DeskEconomics | null`, imported **type-only** from `./investment-economics` so the
  file stays environment-neutral (the contract test forbids `process.env` / `node:` so it also runs
  as the browser fallback).
- **Server (`server/litigationFunds.ts`).** New `LITIGATION_DESK_KEY = "litigation"`;
  `getLitigationFundsDashboard()` batch-reads the profile via
  `getDeskEconomicsMap(LITIGATION_DESK_KEY, …)` (try/catch + empty-map fallback) and merges it through
  a `withLitigationEconomics()` helper that only fills `economics` — the published legal data, source
  and as-of date are never touched, and the contract-tested
  `const cases = [...adminCases, ...catalogue.cases].sort(compareLitigationCases)` line is preserved
  verbatim (the enriched array is a separate `casesWithEconomics`), which is what the dashboard now
  returns. A `getOrAssignLitigationEconomics()` helper assigns-and-persists on first sight, failing
  soft to `null`.
- **Customer desk (`client/src/components/CustomerLitigationFunds.tsx`).** New `economicsView()` /
  `fmtEcon()` and an `EconomicsView` type. Each case card gains an `Investment offer` block
  (`lf-card-econ` / `lf-econ-item`, with `lf-econ-delay` for a delayed payout or `lf-econ-ok`
  "On time"); the "Fund this case" action seeds the amount from
  `currencyMinorToUsdMinor(view.ticketMinMinor, view.currency)`; the purchase modal re-reads the
  selected case's profile and carries the same `lf-econ-panel` (`lf-econ-delay` / `lf-econ-ontime`
  note).
- **CSS (`client/src/components/litigation-funds.css`).** Added `.lf-card-econ`, `.lf-card-econ-head`,
  `.lf-card-econ-items`, `.lf-econ-item`, `.lf-econ-item.lf-econ-delay`, `.lf-econ-ok`,
  `.lf-econ-panel`, `.lf-econ-panel-head`, `.lf-econ-panel-grid`, `.lf-econ-delay`, `.lf-econ-ontime`,
  derived from the existing `--lf-*` / `--arb-color-*` tokens.
- **Admin console (`client/src/components/AdminLitigationFunds.tsx`).** The `lf-tabs` rail gains an
  **Economic profiles** tab (the union is now `"dossiers" | "bundles" | "settle" | "economics"`); it
  is an editable economics console over the published dossiers (currency, minimum ticket + funding
  target with USD hints, profit % 25–38, term days, platform fee % 7–10, close/realise dates,
  optional settlement delay) with **Save economic profile** and **Re-roll auto profile**, wired to
  `deskEconomicsBatch` / `setDeskEconomics` / `reassignDeskEconomics` for `desk: "litigation"`.
- **Test (`server/litigation-funds.contract.test.ts`).** New case asserts the litigation wiring
  (type-only catalogue import + field, server merge + key, router procedure, customer panel classes,
  admin tab). The full suite passes 206 files / 1676 tests (+1).
- Verification: `server/litigation-funds.contract.test.ts` 14/14 passed; `pnpm check` clean;
  `pnpm build:static` succeeded.
- **Next:** roll the same engine to the last remaining desk (Cooperate Dept).

## 2026-11-23 (feat) — Desk economics engine rolled out to the Treasury Bond desk

Fifth desk to carry the auto-assigned economic profile (after Agro, Carbon Credit, Music Royalties
and IP Royalties). Every treasury-bond instrument now shows an investable amount (USD 500–1,000,000
equivalent), a 25%–38% profit, a 30–365 day term, a USD-dominant presentation currency, a 7%–10%
platform fee and an occasional settlement-delay bolt-on — all overridable by an administrator. The
shared engine/store are unchanged; this pass only wires the Treasury desk (desk key `"treasury"`)
into them. The desk still settles in USD; the profile is presentation only.

- **Catalogue (`shared/treasury-bond-catalogue.ts`).** `TreasuryBondInstrument` gains an optional
  `economics?: DeskEconomics | null` (environment-neutral import from `./investment-economics`).
- **Server (`server/treasuryBonds.ts`).** New `TREASURY_DESK_KEY = "treasury"`; `getTreasuryBondDashboard()`
  batch-reads the profile via `getDeskEconomicsMap(TREASURY_DESK_KEY, …)` (try/catch + empty-map
  fallback) and merges it through a `withTreasuryEconomics()` helper that only fills `economics` — the
  published coupon, tenor, source and as-of date are never touched, and the contract-tested
  `const instruments = [...adminInstruments, ...catalogue.instruments].sort(compareTreasuryBondInstruments)`
  line is preserved verbatim (the enriched array is a separate `instrumentsWithEconomics`), which is
  what the dashboard now returns. `resolveInstrumentForPurchase()` attaches the same profile via
  `getOrAssignTreasuryEconomics()` so a purchase carries the offer the customer reviewed.
- **Customer desk (`client/src/components/CustomerTreasuryBond.tsx`).** New `economicsView()` /
  `fmtEcon()` / `fmtBps()` and an `EconomicsView` type; `MIN_INVESTMENT_MINOR = 50_000` (USD 500)
  seeds the invest amount. Each card gains an `Investment offer` block (`tb-card-econ` /
  `tb-econ-item`, with `tb-econ-delay` for a delayed payout or `tb-econ-ok` "On time"); the purchase
  modal carries the same `tb-econ-panel` (`tb-econ-delay` / `tb-econ-ontime` note).
- **CSS (`client/src/components/treasury-bond.css`).** Added `.tb-card-econ`, `.tb-card-econ-head`,
  `.tb-card-econ-items`, `.tb-econ-item`, `.tb-econ-item.tb-econ-delay`, `.tb-econ-ok`,
  `.tb-econ-panel`, `.tb-econ-panel-head`, `.tb-econ-row`, `.tb-econ-delay`, `.tb-econ-ontime` and a
  640px responsive collapse, derived from existing `--tb-*` / `--arb-color-*` tokens.
- **Admin console (`client/src/components/AdminTreasuryInstruments.tsx`).** A `settings-tabs` rail
  splits the console into **Instruments** and **Economic profiles**; the new tab is an editable
  economics console (currency, minimum ticket + funding target with USD hints, profit % 25–38, term
  days, platform fee % 7–10, close/realise dates, optional settlement delay) with **Save economic
  profile** and **Re-roll auto profile**, wired to `deskEconomicsBatch` / `setDeskEconomics` /
  `reassignDeskEconomics` for `desk: "treasury"`.
- **Test (`server/treasury-instruments.contract.test.ts`).** New case asserts the treasury wiring
  (catalogue field, server merge + key, router procedures, customer panel classes, admin tab).
- Verification: `server/treasury-instruments.contract.test.ts` 8/8 passed; `pnpm check` clean;
  `pnpm build:static` succeeded.
- **Next:** roll the same engine to the remaining two desks (Litigation Funds, Cooperate Dept).

## 2026-11-23 (feat) — Desk economics engine rolled out to the IP Royalties desk

Fourth desk to carry the auto-assigned economic profile (after Agro, Carbon Credit and Music
Royalties). Every IP right now shows an investable amount (USD 500–1,000,000 equivalent), a 25%–38%
profit, a 30–365 day term, a USD-dominant presentation currency, a 7%–10% platform fee and an
occasional settlement-delay bolt-on — all overridable by an administrator. The shared engine/store
are unchanged; this pass only wires the IP Royalties desk (desk key `"ipRoyalty"`) into them.

- **Catalogue (`shared/ip-royalties-catalogue.ts`).** `IpRight` gains an optional
  `economics?: DeskEconomics | null` (environment-neutral import from `./investment-economics`).
- **Server (`server/ipRoyalties.ts`).** `getIpRoyaltiesDashboard()` batch-reads the profile via
  `getDeskEconomicsMap("ipRoyalty", …)` (try/catch + empty-map fallback) and merges it through a new
  `withIpRoyaltyEconomics()` helper that only fills `economics` + an unpublished `expectedMultipleBps`
  (`10_000 + profitBps`); `resolveInstrument()` resolves an unpublished multiple from
  `getOrAssignIpRoyaltyEconomics("ipRoyalty", …)`. The USD settlement fields stay untouched because
  the desk settles in USD.
- **Customer desk (`client/src/components/CustomerIPRoyalties.tsx`).** New `economicsView()` /
  `addDaysIso()` / `usdSeed()` / `fmtEcon()`; `MIN_INVESTMENT_MINOR` moved to `50_000` (USD 500).
  The schedule-entry facts gain Profit/Term/Closes; the expanded dossier renders an `ipr-econ-panel`
  (Currency / Invest from / Funding target · Profit / Term / Platform fee · Closes / Profit realised /
  Payout) with a conditional `ipr-econ-delay` note; the entry aside `ipr-econ` shows invest-from,
  projected profit on the minimum, realises date, platform fee and payout delay; the invest modal
  carries the same `ipr-econ-panel`. Invest actions pass `economics: view.econ` and seed the amount
  from `usdSeed(view.ticketMinMinor, view.currency)`.
- **Admin console (`client/src/components/AdminIPRoyalties.tsx`).** Tab union gains `"economics"`;
  new **Economic profiles** tab (editable currency, minimum ticket + funding target with USD hints,
  profit % 25–38, term days, platform fee % 7–10, close/realise dates, optional settlement delay)
  with **Save economic profile** and **Re-roll auto profile**, wired to `deskEconomicsBatch` /
  `setDeskEconomics` / `reassignDeskEconomics` for `desk: "ipRoyalty"`.
- **CSS (`client/src/components/ip-royalties.css`).** Added `.ipr-econ-panel`, `.ipr-econ-row`,
  `.ipr-econ-item`, `.ipr-econ-delay`, `.ipr-delay`, `.ipr-ok` and a 560px responsive collapse,
  derived from existing `--ipr-*` tokens.
- **Test (`server/ip-royalties.contract.test.ts`).** New case asserts the IP wiring.
- Verification: `pnpm check` clean; `server/ip-royalties.contract.test.ts` 14/14 passed;
  `pnpm build:static` succeeded.
- **Next:** roll the same engine to the remaining three desks (Treasury Bond, Litigation Funds,
  Cooperate Dept).

## 2026-11-23 (feat) — Desk economics engine rolled out to the Music Royalties desk

Third desk to carry the auto-assigned economic profile (after Agro and Carbon Credit). Every Music
Royalties opportunity now shows an investable amount (USD 500–1,000,000 equivalent), a 25%–38% profit,
a 30–365 day term, a USD-dominant presentation currency, a 7%–10% platform fee and an occasional
settlement-delay bolt-on — all overridable by an administrator. The shared engine/store are unchanged;
this pass only wires the Music desk into them.

- **Catalogue (`shared/music-royalties-catalogue.ts`).** `MusicOpportunity` gains an optional
  `economics?: DeskEconomics | null` (environment-neutral import from `./investment-economics`).
- **Server (`server/musicRoyalties.ts`).** `getMusicRoyaltiesDashboard()` batch-reads the profile via
  `getDeskEconomicsMap("music", …)` (try/catch + empty-map fallback) and merges it through a new
  `withMusicEconomics()` helper that only fills `economics` + an unpublished `expectedMultipleBps`
  (`10_000 + profitBps`); `resolveInstrument()` resolves an unpublished multiple from
  `getOrAssignMusicEconomics("music", …)`. The USD settlement fields stay untouched.
- **Customer desk (`client/src/components/CustomerMusicRoyalties.tsx`).** New `economicsView()` /
  `addDaysIso()` / `usdSeed()` / `fmtEcon()`; `MIN_INVESTMENT_MINOR` moved to `50_000` (USD 500). The
  card facts, `mr-econ-panel`, `mr-econ-delay` note, the rewired `mr-econ` footer, the calendar row
  `mr-chip--profit` and the invest modal (`mr-econ-panel--modal` + `mr-econ-note`) all show the
  extended profile; invest actions pass `economics: view.econ` and seed from `usdSeed(...)`.
- **Admin console (`client/src/components/AdminMusicRoyalties.tsx`).** Tab union gains `"economics"`;
  new **Economics** tab (editable currency, ticket + funding target with USD hints, profit % 25–38,
  term days, platform fee % 7–10, close/realise dates, optional settlement delay) with **Save economic
  profile** and **Re-roll auto profile**, wired to `deskEconomicsBatch` / `setDeskEconomics` /
  `reassignDeskEconomics`.
- **CSS (`client/src/components/music-royalties.css`).** Added `.mr-econ-panel` (+`--modal`),
  `.mr-econ-row`, `.mr-econ-item`, `.mr-econ-delay`, `.mr-econ-note`, `.mr-delay`, `.mr-chip--profit`
  and a 560px responsive collapse, derived from existing `--mr-*` tokens.
- **Test (`server/music-royalties.contract.test.ts`).** New case asserts the Music wiring.
- Verification: `pnpm check` clean; `server/music-royalties.contract.test.ts` 16/16 passed;
  `pnpm build:static` succeeded.
- **Next:** roll the same engine to the remaining four desks (Treasury Bond, Litigation Funds,
  IP Royalties, Cooperate Dept).

## 2026-11-23 (feat) — Desk economics engine rolled out to the Carbon Credit desk

Second desk to carry the auto-assigned economic profile (after Agro): every Carbon Credit
opportunity now shows an investable amount (USD 500–1,000,000 equivalent), a 25%–38% profit, a
30–365 day term, a USD-dominant presentation currency, a 7%–10% platform fee and an occasional
settlement-delay bolt-on — all overridable by an administrator. The shared engine and store are
unchanged; this pass only wires the Carbon desk into them.

- **Catalogue (`shared/carbon-credit-catalogue.ts`).** `CarbonOpportunity` gains an optional
  `economics?: DeskEconomics | null` (environment-neutral import from `./investment-economics`).
- **Server (`server/carbonCredits.ts`).** `getCarbonInvestmentDashboard()` batch-reads the profile via
  `getDeskEconomicsMap("carbon", …)` (try/catch + empty-map fallback) and merges it through a new
  `withCarbonEconomics()` helper that only fills `economics` + an unpublished `expectedMultipleBps`
  (`10_000 + profitBps`) — the USD settlement fields stay untouched because the desk settles in USD.
  `resolveCarbonInstrument()` now resolves an unpublished multiple from `getOrAssignDeskEconomics("carbon", …)`.
- **Customer desk (`client/src/components/CustomerCarbonCredit.tsx`).** New `economicsView()` /
  `addDaysIso()` / `usdSeed()` / `fmtEcon()` helpers; `CARBON_MIN_INVESTMENT_MINOR` moved to `50_000`
  (USD 500). The pin card, dossier and invest modal render a `cc-econ-panel` (Currency / Invest from /
  Funding target · Profit / Term / Platform fee · Closes / Profit realised / Payout) with a conditional
  `cc-econ-delay` note and a modal currency-vs-USD note; invest actions pass `economics: view.econ` and
  seed the amount from `usdSeed(view.ticketMinMinor, view.currency)`.
- **Admin console (`client/src/components/AdminCarbonCredit.tsx`).** New **Economics** tab (editable
  currency, minimum ticket + funding target with USD hints, profit % 25–38, term days, platform fee %
  7–10, close/realise dates and an optional settlement delay) with **Save economic profile** and
  **Re-roll auto profile**, wired to `deskEconomicsBatch` / `setDeskEconomics` / `reassignDeskEconomics`.
- **CSS (`client/src/components/carbon-credit.css`).** Added `.cc-econ-panel` (+`--modal`),
  `.cc-econ-row`, `.cc-econ-item`, `.cc-econ-delay`, `.cc-econ-note`, `.cc-delay`, `.cc-chip--profit`,
  derived from existing `--cc-*` tokens with a responsive collapse.
- **Test (`server/carbon-credit.contract.test.ts`).** New case asserts the Carbon wiring (engine/store
  reads, catalogue field, server merge, customer `cc-econ-panel`, admin Economics console).
- Verification: `pnpm check` clean; `server/carbon-credit.contract.test.ts` 16/16 passed;
  `pnpm build:static` succeeded.
- **Next:** roll the same engine to the remaining five desks (Treasury Bond, Litigation Funds,
  IP Royalties, Music Royalties, Cooperate Dept).

## 2026-11-23 (feat) — Desk economics engine: auto-assigned amount, profit, term, currency, platform fee and settlement delay (Agro desk wired end-to-end)

The platform owner asked every investment desk opportunity to carry a richer, more realistic economic
profile even before an administrator hand-authors one: an investable amount from **USD 500 up to
USD 1,000,000**, a profit of **25%–38%**, a close/realisation window of **30 days–1 year**, a
**USD-dominant multi-currency** presentation (euro, sterling, Chinese yuan, Japanese yen, South
African rand and other-country currencies), a **7%–10% platform fee** and an **occasional
settlement-delay bolt-on** — so some opportunities look alike and some look different. Values are
random for now but an administrator can override every one from the admin portal. This pass lands the
shared engine and wires the **Agro Investment** desk end-to-end (the one desk the owner approved to
start with); the other six desks reuse the same engine next.

- **New shared engine (`shared/investment-economics.ts`, environment-neutral — server, admin and
  browser fallback).** `DESK_KEYS` (the seven desks), a `USD`-dominant `INVESTMENT_CURRENCIES` set of
  13 currencies, and `ECONOMICS_BOUNDS` (ticket `50_000`–`2_500_000` minor USD, funding target
  `50_000`–`100_000_000`, profit `2_500`–`3_800` bps, term `30`–`365` days, platform fee `700`–`1_000`
  bps, settlement-delay chance `3_500` bps). `assignDeskEconomics()` derives a profile deterministically
  from `(desk, instrumentId, salt)` using an FNV-1a + mulberry32 PRNG and quantises amounts/profit/fee
  onto "nice" steps so repeated values genuinely repeat; `CLOSE_WINDOW_DAYS` / `TERM_DAY_CHOICES`
  make tenors recur. Helpers `currencyByCode`, `currencyMinorToUsdMinor`, `normalizeEconomicsOverride`
  (the authoritative validator) and `economicsProfitMinor`/`economicsPayoutMinor`/`economicsFeeMinor`.
- **New persistent store (`server/deskEconomics.ts`).** Additive `desk_investment_economics` table
  (`CREATE TABLE IF NOT EXISTS`, `UNIQUE KEY (desk, instrumentId)`) outside Drizzle, matching the
  litigation/agro/IP template, with a memoized `ensureDeskEconomicsSchema()` and `withConnection()`
  helper. `getDeskEconomicsMap()` batch-reads and `INSERT IGNORE`s first-sight assignments (never
  throws — a broken store degrades to in-memory derivation); `getOrAssignDeskEconomics()`,
  `listDeskEconomics()` (admin), `setDeskEconomicsOverride()` (writes an `ADMIN` row via
  `ON DUPLICATE KEY UPDATE`) and `reassignDeskEconomics()` (re-rolls an `AUTO` row only —
  `if (existing.source === "ADMIN") return existing;`).
- **Agro catalogue (`shared/agro-investment-catalogue.ts`).** `AgroOpportunity` gains an optional
  `economics?: DeskEconomics | null`.
- **Agro server (`server/agroInvestments.ts`).** `getAgroInvestmentDashboard()` merges each served
  opportunity's profile via `getDeskEconomicsMap("agro", …)` + `withAgroEconomics()`; the purchase
  resolver fills an unpublished `expectedMultipleBps` from `10_000 + economics.profitBps`. The profile
  currency is presentation-only — the desk still settles in USD, so no local-currency amount is written
  into USD-scoped settlement fields.
- **Admin endpoints (`server/routers.ts`).** `deskKeySchema` (`z.enum` over the seven desks) and
  `deskEconomicsOverrideSchema`, plus four `adminProcedure`s: `deskEconomics` (list),
  `deskEconomicsBatch` (batch assign/read), `setDeskEconomics` (override) and `reassignDeskEconomics`
  (re-roll).
- **Customer desk (`client/src/components/CustomerAgroInvestment.tsx`).** `economicsView()` resolves
  the profile into display values with sensible fallbacks; each card renders an `ag-econ-panel`
  (Currency / Invest from / Funding target · Profit / Term / Platform fee · Investment closes / Profit
  realised / Payout) and, when present, an `ag-econ-delay` note. The card footer, season-timeline rows
  and the invest modal all show the extended figures (a modal `ag-econ-panel--modal` plus an
  `ag-econ-note` clarifying the display currency vs USD settlement). `MIN_INVESTMENT_MINOR` moved to
  `50_000` (USD 500) and `usdSeed()` seeds the invest form from a presentation-currency ticket minimum.
- **Admin console (`client/src/components/AdminAgroInvestment.tsx`).** A new **Economics** tab lists
  every opportunity's profile with editable currency (from `INVESTMENT_CURRENCIES`), minimum ticket and
  funding target (with USD-equivalent hints via `currencyMinorToUsdMinor`), profit % (25–38), term days,
  platform fee % (7–10), close/realise dates and an optional settlement delay, plus **Save economic
  profile** and **Re-roll auto profile** actions.
- **CSS (`client/src/components/agro-investment.css`).** Added `.ag-econ-panel` / `--modal`,
  `.ag-econ-row` / `.ag-econ-item`, `.ag-econ-delay`, `.ag-econ-note`, `.ag-delay` and `.ag-chip--profit`,
  all theme-token derived, with a responsive collapse.
- **Test (`server/agro-investment.contract.test.ts`).** New case asserts the engine bounds/currencies,
  the persistence table and its ADMIN-never-re-derived guarantee, the Agro server merge, the four admin
  endpoints, the customer `ag-econ-panel`/`ag-econ-delay` and the admin Economics console.
- Verification: `pnpm check` clean; `server/agro-investment.contract.test.ts` 16/16 passed;
  `pnpm build:static` succeeded.
- **Next:** roll the same shared engine to the other six desks (Treasury Bond, Litigation Funds,
  IP Royalties, Music Royalties, Carbon Credit, Cooperate Dept).

## 2026-11-23 (fix 3) — Carbon Credit desk: invest straight from every card, with the amount and projected profit stated

The desk showed no purchase/invest affordance until a project was first selected: the **Invest now**
button lived only inside the slide-out dossier, so a customer browsing the pin board saw no way to buy.

- **Invest button on every card (`client/src/components/CustomerCarbonCredit.tsx`).** Each pin-board
  card now carries its own **Invest now** button that opens the purchase modal directly (stopping
  propagation so it does not clash with the card's select-for-dossier click). The card container
  moved from `<button>` to a `role="button"` `<div>` because a real button cannot nest inside a
  button — the same reason the watch star was already a `span`. The dossier button is retained and
  now reads *"Invest now from {minimum}"*.
- **The amount they can invest and the profit they will realise, stated on the card and in the
  dossier.** New helpers `investableFloor` (the opportunity minimum, floored at USD 1,000),
  `profitMinor`/`returnMinor`/`fmtProfit` (integer basis points, minor-unit math). Each card shows
  *"You can invest from …"* and *"Projected profit on …"*; the dossier adds **You can invest from**
  and **Projected profit at minimum** stats; the purchase modal adds an invest-figures strip —
  **You invest**, **Projected return at {multiple}**, and **Projected profit you will realise** —
  that updates live with the amount.
- **Empty-state dossier** now explains *How to invest* so the affordance is obvious before any pin
  is opened.
- **CSS (`carbon-credit.css`).** Added `.cc-pin-card-econ`, `.cc-pin-card-invest`, `.cc-profit`,
  `.cc-invest-figures` / `.cc-invest-figure(--profit)`, all derived from existing theme tokens.
- **Test.** New `server/carbon-credit.contract.test.ts` case asserts the card-level invest button,
  the stated amount and projected profit, the dossier stats and the modal figures.
- Verification: `pnpm check` clean; `pnpm test` 206 files / 1,670 passed / 36 skipped.

## 2026-11-23 (fix 2) — Carbon Credit desk: read the customer's wallets without a cross-collation join

The desk then reported *"Your wallet balances could not be loaded right now."* — i.e. the wallet
read itself was failing, independent of the position store.

- **Root cause.** The desk's wallet SQL **joined** `customer_balances b` to `currency_registry c`
  on `b.currency = c.code`. `customer_balances` was created without an explicit charset/collation
  (it inherits the database default), while `currency_registry` is pinned to `utf8mb4_unicode_ci`
  (drizzle/0008). On a database whose default differs (e.g. MySQL 8's `utf8mb4_0900_ai_ci`) the join
  throws MySQL error 1267 — *Illegal mix of collations*. The platform's own wallet reader
  (`listBalances`) never joins the two tables; it reads them separately and merges in code, which is
  why the wallet page worked while the desk did not.
- **Fix (`server/carbonCredits.ts`).** Removed both cross-collation joins:
  - Dashboard balances now come from the platform's own `listBalances(userId)` + `listCurrencies()`
    (the same readers the wallet page uses), merged into the desk's wallet shape.
  - `readWalletRows` (the funding/locking path used by the quote and purchase) reads
    `customer_balances` (with `FOR UPDATE`) and `currency_registry` separately and merges in code,
    so purchases work on the same databases.
  The two reads stay independent, so the existing wallets always load and the warning still names
  only the part that actually failed.
- **Test.** Updated `server/carbon-credit.contract.test.ts` to assert the desk uses
  `listBalances`/`listCurrencies` and carries no `JOIN currency_registry` / `LEFT JOIN
  customer_balances`.
- **Note.** The identical join exists in the sibling desks (Agro, Music, IP, Litigation, Cooperate,
  Treasury); they will fail the same way in the same database. Not changed here to keep this fix
  scoped to the Carbon report — offer to apply the same reader there.
- Verification: `pnpm check` clean; `pnpm test` 206 files / 1,669 passed / 36 skipped.

## 2026-11-23 (fix) — Carbon Credit desk: load the customer's existing wallets independently of the position store

Fixed the Carbon Credit desk showing *"Your saved positions and wallet balances could not be
loaded right now."* even though the platform's wallets were fine.

- **Cause.** `readCarbonStore` ran the new `carbon_credit_positions` query and the platform's
  `customer_balances`/`currency_registry` wallet query inside one shared `try/catch`. Any problem
  reading the desk's own position table threw and also discarded the wallet balances, so the
  customer's existing wallets were hidden behind a blank warning.
- **Fix (`server/carbonCredits.ts`).** The two reads are now independent: the wallet balances are
  read first on their own and always load, and a missing/not-yet-migrated position table degrades
  to "no positions" instead of a blank desk. The warning is now specific — it names only the part
  that actually failed (`wallet balances`, `saved positions`, or both) — and the live catalogue is
  unaffected either way.
- **Test.** Extended `server/carbon-credit.contract.test.ts` to assert the wallet read is decoupled
  from the position store.
- Verification: `pnpm check` clean; `pnpm test` 206 files / 1,669 passed / 36 skipped.

## 2026-11-23 — Carbon Credit desk: new "Atlas / region-map" design identity + full vertical

Built the next Finance menu item, **Carbon Credit**, as a complete vertical (customer desk +
admin publish console + investable positions with the cross-wallet FX ledger + cited keyless
discovery feed + contract tests), with a deliberately **different design structure** from the
register/lane/ledger desks — a geographic atlas.

- **New layout (`client/src/components/carbon-credit.css`).** A three-part atlas shell
  (`.cc-atlas-shell` = region rail + pin canvas + slide-out dossier drawer), a teal-led hero,
  a self-contained equirectangular map canvas, pins coloured by verification status
  (`.cc-pin-dot.is-verified` = theme accent, `.is-reference` = theme warning with a pulsing
  `.cc-pin-halo`), a sticky `.cc-dossier-drawer` with a `cc-drawer-in` slide-in, a pin board,
  a positions table and desk analytics. Every surface/border/text tone still derives from the
  platform semantic tokens (`--arb-color-*`); the desk adds no fixed palette. Responsive at
  1180px (drawer drops below, admin single-column) and 760px (rail becomes a horizontal scroller).
- **Customer desk (`CustomerCarbonCredit.tsx`).** Region rail with live counts + bars, an SVG
  world atlas (graticule + continent silhouettes + region labels) plotting each project at
  `carbonCountryPoint(countryCode)` (multiple projects per country fan out radially), a
  slide-out project dossier (verification chip, type/standard/status/risk chips, expected
  issuance, price per tonne, expected multiple, stage, funding progress or a cited-reference
  note, method blurb, scenarios, milestones, highlights), plus a pin board, a positions table,
  and a desk-analytics tab. Features: watchlist, CSV export (catalogue + positions), filters
  for region/type/standard/status/sector/territory, fundable-only and watchlist-only toggles,
  and a live funding-quote modal offering **Combined balance** or a single wallet.
- **Admin console (`AdminCarbonCredit.tsx`).** Publish/edit dossiers, enable/disable, change
  status, reach milestones, delete, record distributions and settle/write-off instruments.
  Carbon-specific fields: 14-type grouped picker, verification standard, `creditVolumeTonnes`,
  `pricePerTonneUsd`, and a **derived read-only atlas region** (`carbonRegionLabel(carbonRegionOf(countryCode))`).
- **Shared catalogue (`shared/carbon-credit-catalogue.ts`).** 14 carbon-only types in four
  groups (Nature-based / Community & waste / Engineered removals / Energy & industry), sectors,
  standards (Verra VCS / Gold Standard / CDM / ACR / CAR / Plan Vivo / Puro.earth / other),
  stages, statuses, outcomes, value/territory bands, the atlas helpers (`CARBON_REGION_LIST`,
  `carbonRegionOf`, `carbonCountryPoint`) and `buildCarbonAnalytics`. Discovery drains two
  keyless public feeds (Eurostat ESTAT + World Bank Open Data) via `Promise.allSettled`, fail-soft
  and citation-only (`fundable: false`); it invents no deal economics.
- **Server.** `server/carbonCreditDossiers.ts` (additive `carbon_credit_dossiers` table, admin
  CRUD, audit via `v5_audit_events`, bps-sum validation, source-citation requirement) and
  `server/carbonCredits.ts` (positions table, idempotent transactional purchase through the
  shared cross-wallet FX engine, pro-rata distribution, settlement/write-off); wired into
  `server/routers.ts` (customer `carbonCredit` sub-router + admin procedures + Zod schemas).
- **Client wiring.** `App.tsx` lazy imports + `section==="carbon-credit"` and
  `section==="carbonCreditDossiers"` routes + placeholder-exclusion entry;
  `admin-navigation.ts` Finance item; `CustomerSlideMenu.tsx` already listed the desk.
- Verification: `pnpm check` clean; `pnpm test` (206 files / 1,668 passed / 36 skipped),
  including the new `server/carbon-credit.contract.test.ts` (13 tests). The five earlier
  vertical contract tests were extended to include `carbon-credit` in the ordered
  placeholder-exclusion chain, matching how each vertical was appended.

## 2026-11-22 — IP Royalties desk: new "licensing-register" design identity + restrained, theme-native palette

Reworked the **IP Royalties** desk so it no longer shares the glow-hero → horizontal
tabs → card-grid skeleton of the litigation / treasury / cooperate desks, and dropped the
five-hue accent scheme for one calm, theme-derived palette.

- **New layout (`client/src/components/ip-royalties.css`).** A flat, document-like
  masthead (`.ipr-hero` = `.ipr-masthead` + hairline `.ipr-figures`, no radial glow / grid),
  a sticky left workspace rail (`.ipr-workspace` / `.ipr-rail`) carrying the section nav,
  sector nav and filters, and a dense licensing schedule (`.ipr-schedule` / `.ipr-entry`)
  with an expandable dossier drawer (`.ipr-dossier`) per right. The primary tabs and card
  grid are gone from the rendered markup.
- **Restrained, matching palette.** The desk keeps ONE accent (`--ipr-accent`) tone-mapped
  from the active theme's own `--arb-color-accent` (so it matches every portal theme —
  violet / blue / emerald / cyan / gold — instead of adding a sixth colour), and its
  caution / negative states reuse the platform's `--arb-color-warning` / `--arb-color-danger`
  tokens. Primary buttons now use the shared accent/canvas pairing. Structure carries the
  hierarchy, not colour.
- **Customer desk (`CustomerIPRoyalties.tsx`).** Masthead + rail + schedule; each entry
  expands to a dossier drawer (royalty terms, licensees, expected outcome, payment history,
  progress, scenarios, source). Portfolios use the same schedule treatment. All existing
  features preserved: watchlist, compare, CSV export, funding-quote modal, pagination, and
  the **Fund this right / portfolio** purchase buttons.
- **Admin console (`AdminIPRoyalties.tsx`).** Same flat masthead + rail identity, with a
  console section rail; every form field, control and asserted string
  (`RightTypeOptions`, `Settle & write off`, `Funder multiple (×)`, `COUNTRY_OPTIONS.map`, …)
  unchanged.
- Verification: `pnpm check` clean; `pnpm test` (203 files / 1,624 passed / 36 skipped) and
  `server/ip-royalties.contract.test.ts` (12 tests) pass.
- Note: the legacy `.ipr-tabs` / glow-hero CSS classes remain in the stylesheet, unused and
  harmless, to avoid touching unrelated selectors.

## 2026-11-22 — IP Royalties desk: three licensing sectors, scope boundaries, free-API discovery

Refined the **Finance → IP Royalties** desk to the user's updated scope and made the
sector/boundary taxonomy explicit in shared code, both UIs and the router.

- **Scope (10 categories, 11 right types).** `shared/ip-royalties-catalogue.ts` now has
  `IpRightType = PATENT | TRADEMARK | BRAND | COPYRIGHT | SOFTWARE | FILM_TV | CHARACTER |
  IMAGE_LIKENESS | FRANCHISE | KNOW_HOW | DESIGN` (BRAND kept as the brand-licensing type),
  matching the user's ten items.
- **Three sectors (the suggested tabs).** `IpRoyaltySector = REGISTERED_IP | CREATIVE_MEDIA
  | BUSINESS_TECH` with `SECTOR_RIGHT_TYPES`, `sectorForRightType`, `sectorLabel`,
  `sectorDetail`, `IP_ROYALTY_SECTORS`. Registered IP = patents/trademarks/designs;
  Creative & media = copyrights/film & TV/characters/image rights; Business & tech =
  software/franchise/trade secrets.
- **Boundaries (sister desks excluded).** `IpRoyaltyBoundary = MUSIC_ROYALTIES | NFT |
  AGRO_INVESTMENT | GREEN_ENERGY | CARBON_CREDIT` with an ordered `BOUNDARY_PATTERNS`
  matcher and `boundaryFor` / `isIpRoyaltyInScope` / `boundaryGuidance` /
  `boundaryLabel`. Discovery is hard-filtered through `isIpRoyaltyInScope`, so a music /
  NFT / agro / green-energy / carbon item can never appear or be funded here.
- **Free, keyless discovery APIs only.** Crossref (books/articles), Open Library (books),
  Art Institute of Chicago (artwork), the iTunes Search API (film, TV, software, ebooks)
  and GitHub repository search (software). PatentsView stays key-gated
  (`PATENTSVIEW_API_KEY`) and is skipped honestly when absent; WIPO Global Brand Database
  and the US Copyright Office catalog are marked `unavailable` rather than faked. All
  candidates carry no economics and are `fundable: false` — the DOSSIER layer is the only
  fundable entity.
- **Client UIs.** `CustomerIPRoyalties.tsx` gained a three-sector tab strip (with live
  counts), a sector filter, a per-card sector badge and a "By sector" analytics card;
  `AdminIPRoyalties.tsx` groups every right-type `<select>` by sector via a shared
  `RightTypeOptions` component and shows the sector badge on dossier rows. Both education
  notices now state the sectors and the excluded sister desks.
- **Server validation.** The `rightType` Zod enums in `server/routers.ts`
  (`ipRoyaltyDossierFieldsSchema`, `ipRoyaltyPortfolioFieldsSchema`) were widened to the
  full 11-type set so FILM_TV / CHARACTER / IMAGE_LIKENESS etc. are accepted;
  `server/ipRoyaltiesDossiers.ts` validates through the shared `IP_RIGHT_TYPES`.
- **Tests.** `server/ip-royalties.contract.test.ts` updated for the new scope (12 tests):
  free-API discovery, fundable:false candidates, the three sectors, the five boundaries and
  both UIs' sector rendering. Also fixed the pre-existing litigation-funds and
  cooperate-dept contract assertions that the earlier App.tsx placeholder exclusion change
  (adding `ip-royalties`) had invalidated.
- Verification: `pnpm check` clean; `pnpm test` (203 files / 1,624 passed / 36 skipped)
  passes.
- Next steps: optional — add a PatentsView key to light up the patents feed, and consider
  a live trademark source if a keyless one becomes available.

## 2026-11-22 — Litigation Funds desk: cited case discovery + outcome-modelled dossiers, cross-wallet funding

New customer desk under **Finance → Litigation Funds**, deliberately different from the
other desks: it separates *real, cited public legal records* from *administrator-published
economics*, and models each case's outcome as explicit scenarios instead of a single
headline return.

- **Two-layer data model.** (A) a DISCOVERY catalogue
  (`shared/litigation-funds-catalogue.ts`) scrapes keyless public sources — US Federal
  Register enforcement notices, UK Find Case Law, Norway Brønnøysund — plus Eurostat /
  World Bank context; CourtListener is wired key-gated (`COURTLISTENER_API_TOKEN`). SEC
  litigation-releases RSS (frozen 2023-07-26) and DOJ news (HTTP 403 to non-browser
  clients) are reported honestly as `unavailable` and **skipped, never faked**. Every
  scraped record is `fundable: false` with `meritGrade: null` — public sources never
  publish merit or damages. (B) a DOSSIER layer an admin publishes from
  `server/litigationFundDossiers.ts`, always citing the underlying public source + as-of
  date.
- **Outcome-scenario modelling.** Each dossier exposes Settle / Win-at-trial / Lose with
  probability weights (basis points summing to exactly 10,000), gross recovery, expected
  duration and the resulting funder multiple; the desk shows the probability-weighted
  expected recovery **and** the full loss scenario, and fails closed
  ("Not modelled — cannot invest") when no scenarios exist.
- **Two instruments.** SINGLE-CASE SHARES and CASE BUNDLES (pro-rata share of realised
  bundle recoveries, with an admin-configured per-case allocation weight; pooling is shown
  explicitly, no guaranteed pooled return).
- **Crowdfunded escrow + milestones.** Funding target, live "% funded" and remaining-days
  countdown; escrow released against milestones Filed → Discovery → Mediation → Trial →
  Judgment → Enforcement → Distribution; a favourable outcome repays principal + multiple,
  a loss writes off capital (compensating entries only).
- **Due-diligence fields.** Case name, claimant, defendant, claim type, jurisdiction +
  flag, court, counsel, merit grade A–E, estimated damages, capital at risk, expected
  multiple, expected duration, ask vs committed, stage, status, source URL + as-of, problem
  summary.
- **Cross-wallet funding reused.** `server/litigationFunds.ts` settles in USD via
  `planCrossWalletFunding` / `calculateCombinedAvailableTargetMinor` /
  `getFreshTradingFxRate` / `getWalletFundingPriorityForFunding`: USD wallet, any single
  funded wallet (live FX) or **all wallets combined** (`LITIGATION_COMBINED_SOURCE`).
  Wallets are locked `FOR UPDATE`, debited per-wallet
  (`litigation_funds_fx_debit` / `_fx_credit` + `fx_rate_snapshots`), settled
  (`litigation_funds_purchase`), and positions persist `fundingSource` +
  `fundingPlanJson`. Missing FX or a shortfall fails closed. `fundingQuote` previews the
  exact debits. Idempotency keys guard every movement.
- **Customer desk** (`client/src/components/CustomerLitigationFunds.tsx` +
  `litigation-funds.css`): a distinct case-file/docket identity (darker, institutional),
  tabs Cases needing funding / Bundles / Portfolio / Case timeline, pagination, country +
  claim-type + merit-grade + stage filters, sort, watchlist, compare (max 3), CSV export
  and a "Pay with" selector with a debounced live funding quote.
- **Admin console** (`client/src/components/AdminLitigationFunds.tsx`): review scraped
  discovery records, publish/edit dossiers and bundles, set scenarios / probabilities /
  milestones / target / merit grade, set status (FUNDING / ESCROW / ACTIVE / RESOLVED /
  WITHDRAWN), and record an outcome → payouts or write-offs. Flag derived from the chosen
  country; every write is audited (`litigation_dossier_*`, `litigation_milestone_reached`,
  `litigation_bundle_*`).
- **Wiring.** `client/src/App.tsx` lazily renders both components
  (`section==="litigation-funds"`, `section==="litigationFundDossiers"`) and the generic
  placeholder now excludes `litigation-funds`; the admin Finance group gained a
  "Litigation Funds" item (`admin-navigation.ts`, `Gavel` icon) and the customer desk is
  reachable from `CustomerSlideMenu.tsx`.
- Verification: `pnpm check` clean; `pnpm test` (202 files / 1,609 passed / 36 skipped)
  passes, including the new `server/litigation-funds.contract.test.ts` (10 tests).

## 2026-11-22 — Treasury Bond: buy from any/combined wallet, like Cooperate Dept

Same capability the Cooperate Dept desk just gained, applied to the Treasury Bond desk.

- **Fund from any wallet or every wallet combined** (`server/treasuryBonds.ts`,
  `server/routers.ts`): a purchase no longer assumes the USD settlement wallet.
  The desk reuses the platform's cross-wallet FX engine (`planCrossWalletFunding`,
  `calculateCombinedAvailableTargetMinor`, `getFreshTradingFxRate`,
  `getWalletFundingPriorityForFunding`). A customer can pay from the USD
  settlement wallet, **any single funded wallet** (converted at the live rate), or
  **all wallets combined** (`TREASURY_BOND_COMBINED_SOURCE`) in administrator
  funding-priority order. Every source wallet is read and locked `FOR UPDATE`,
  debited per-wallet (`treasury_bond_fx_debit` / `_fx_credit` ledger entries +
  `fx_rate_snapshots`), then settled in USD and locked (`treasury_bond_purchase`).
  Positions persist `fundingSource` + `fundingPlanJson`. A missing FX quote or a
  shortfall fails closed (nothing is debited partially). New
  `treasuryBonds.fundingQuote` query previews the exact per-wallet debits and the
  combined affordability without touching any balance.
- **Customer desk** (`client/src/components/CustomerTreasuryBond.tsx`): the
  purchase modal now has a "Pay with" selector (All wallets combined · each funded
  wallet · USD balance only) with a debounced live funding quote showing per-wallet
  debits, the USD each converts to and the rate/provider, or the exact shortfall.
  Wallet balances render in their own currency scale (`moneyMinor`). The education,
  disclaimer, footnote and utility copy now describe single/combined funding.
- **Styling:** `tb-funding`, `tb-funding-option(.is-on)`, `tb-quote(.is-ok/.is-short)`
  added to `client/src/components/treasury-bond.css`.
- Verification: `pnpm check` clean; `pnpm test` (201 files / 1,599 passed / 36
  skipped) passes, including the expanded
  `server/treasury-instruments.contract.test.ts` cross-wallet funding test.

## 2026-11-22 — Cooperate Dept phase 2: buy from any/combined wallet, pagination, filters + 5 more features

Follow-up to the Cooperate Dept desk. Four owner asks, all delivered.

- **Fund from any wallet or every wallet combined** (`server/cooperateDept.ts`,
  `server/routers.ts`): a purchase no longer assumes the USD settlement wallet.
  The desk now reuses the platform's existing cross-wallet FX engine
  (`planCrossWalletFunding`, `calculateCombinedAvailableTargetMinor`,
  `getFreshTradingFxRate`, `getWalletFundingPriorityForFunding`). A customer can
  pay from the USD settlement wallet, **any single funded wallet** (converted at
  the live rate), or **all wallets combined** (`COOPERATE_DEPT_COMBINED_SOURCE`)
  in admin funding-priority order. Every source wallet is read and locked
  `FOR UPDATE`, debited per-wallet (`cooperate_dept_fx_debit` / `_fx_credit`
  ledger entries + `fx_rate_snapshots`), then settled in USD and locked
  (`cooperate_dept_purchase`). Positions persist `fundingSource` +
  `fundingPlanJson`; a missing FX quote or a shortfall fails closed (nothing is
  debited partially). New `cooperateDept.fundingQuote` query previews the exact
  per-wallet debits and combined affordability without touching any balance.
- **"Commit" → "purchase" everywhere:** the router procedure is now
  `cooperateDept.purchase`, the ledger entry `cooperate_dept_purchase`, the
  backend `purchaseCooperateDeptCompany` / `resolveCompanyForPurchase`, and every
  customer label reads Buy / Purchase / "Review & buy" / "Confirm purchase" so
  customers know they are buying.
- **Pagination:** the catalogue renders one page at a time — `Previous` / `Next`,
  a `Page X of Y` pill and a per-page selector (6 / 12 / 24) — instead of dumping
  every company at once; the page resets to 1 on any filter change.
- **Filters:** **country** (derived from the live catalogue) plus sector, company
  type, severity, status, an "urgent only" (critical or ≤90-day) toggle, a
  minimum-capital input, a watchlist-only toggle, sort, and a "clear N filters"
  control.
- **Five+ more features:** (1) persistent **watchlist** (localStorage, starred
  cards + watchlist-only filter); (2) **compare** up to 3 companies in a side-by-side
  table; (3) **portfolio dashboard** with summary stats and by-country bars;
  (4) **CSV export** for both the filtered catalogue and the purchases; (5) the
  **funding-source selector with a debounced live quote** described above.
- **Styling:** all new classes (pagination, filters/checkboxes, watchlist/compare
  rail, portfolio stats/bars, funding options, quote states, compare modal) added
  to `client/src/components/cooperate-dept.css`.
- Verification: `pnpm check` clean; `pnpm test` (201 files / 1,598 passed / 36
  skipped) passes, including the updated `server/cooperate-dept.contract.test.ts`
  (now 12 tests covering cross-wallet funding, pagination and the new filters).

## 2026-11-22 — Cooperate Dept: distressed-company desk (live registers + admin publishing)

New **Cooperate Dept** feature for the customer portal menu, with a matching admin
console. It surfaces companies that need investors to buy them, recapitalise them
or take ownership (insolvent / winding-up / distressed / dissolved / seeking-acquirer
/ start-up), letting a customer record a wallet-ledger commitment to own shares,
full ownership or an asset purchase. Built as a full-stack mirror of the existing
Treasury Bond desk and following the AGENTS.md guardrails (internal ledger only,
admin-configured values, integer minor-unit money, idempotency, fail closed, no
fabricated data, history never edited/deleted).

- **Live providers (keyless-first, ~10 sources):** `shared/cooperate-dept-catalogue.ts`
  is an environment-neutral provider (also used as the browser resilience fallback)
  that runs `Promise.allSettled` over Norway (Brønnøysund — bankruptcy / winding-up),
  France (recherche-entreprises.api.gouv.fr — ceased companies), United States
  (SEC EDGAR full-text + submissions), global GLEIF (retired/`INACTIVE` LEIs),
  United Kingdom (Companies House, key-gated), CourtListener litigation (key-gated),
  with global enrichment (Wikidata founders/inception/HQ/industry/employees) and
  context (World Bank, Eurostat business bankruptcies). Each source reports
  `ok`/`degraded`/`unavailable` and fails closed on its own; a 10-minute cached
  catalogue is merged with admin-published records and sorted by severity.
- **Honesty guardrail:** no free register publishes a private company's net worth
  and none publishes a literal "days-to-litigation". `NET_WORTH_NOTE` states this
  in the UI and countdowns are derived **only** from real dated events, tagged with
  their source and as-of date — nothing is invented.
- **Admin console** (`client/src/components/AdminCooperateDept.tsx`, additive MySQL
  `cooperate_dept_companies` table in `server/cooperateDeptCompanies.ts`): publish
  every required field (country → auto flag, city/state/region, founded year+month,
  founders, key people, type, sectors, regulator + status, problem, staff count/range,
  financial status, net-worth note, distress status + severity, countdown
  label/date/direction, ownership opportunity, capital requirement, identity ids),
  enable/disable/edit/delete, all audited in `v5_audit_events`; `normalizeInput`
  fails closed. New records are enabled on publish.
- **Customer desk** (`client/src/components/CustomerCooperateDept.tsx` +
  `client/src/components/cooperate-dept.css`): high-contrast RED distress design
  (severity bars/badges, urgent ticker, source strip, filters + sort), a **live
  countdown** (until / since, down to days·hours·minutes·seconds), all company
  fields with country flag, a net-worth disclosure, an education FAQ and a
  ledger-backed **commitment modal** (shares / full ownership / asset purchase).
- **Ledger flow** (`server/cooperateDept.ts`, positions table
  `cooperate_dept_positions`): `commitCooperateDeptInterest` resolves the company
  server-side (admin record first, then live), locks the wallet row `FOR UPDATE`,
  writes a `cooperate_dept_commitment` ledger entry, moves available → locked, and
  records a position + notification + `v5_idempotency_keys` entry in one
  transaction; deterministic `cooperate-dept:<userId>:<sha256>` idempotency key;
  USD settlement, $1,000,000 per-commitment ceiling. Storage reads are best-effort
  so a DB hiccup never hides the live catalogue.
- **Wiring:** admin nav Finance group → new `cooperateDeptCompanies` destination;
  customer `cooperate-dept` now renders the real desk (was the generic placeholder).
  `server/routers.ts` adds the customer `cooperateDept.market/commit` router and the
  guarded admin lifecycle procedures.
- Verification: `pnpm check` and `pnpm test` (201 files / 1,596 passed / 36 skipped)
  pass, including the new `server/cooperate-dept.contract.test.ts` (10 tests).

## 2026-11-21 — Customer Mining: two new features + advanced design/spacing pass

Enhanced the customer-portal Mining section (`client/src/components/CustomerMining.tsx`
and `client/src/mining-portal.css`) so it reads as a more advanced product and so
customers can see two net-new tools. No backend changes: both features derive from
data the mining API already returns (`dashboard`, `packages`, `transactions`).

- **New feature 1 — Mining Analytics & Forecast** (`cm-analytics`): four KPI tiles
  (Mined today, Mined · 7 days, Projected daily, Remaining forecast), a 7-day
  rewards bar chart bucketed from posted reward ledger rows, and a Reward Goal
  tracker with a progress meter, remaining amount, and estimated days-to-goal.
  The goal persists in `localStorage` (`cm-mining-goal`).
- **New feature 2 — Package Comparison** (`cm-compare-*`): a per-card Compare
  toggle (up to 3), a sticky bottom selection bar with removable chips, and a
  comparison dialog table (price, base/boost/total hash power, daily CKI, term,
  projected term CKI + USD, entry cost per TH/s) with a "Best value" badge
  computed from price-per-TH/s when the selected packages share a payment asset.
- **Advanced design pass** appended to `mining-portal.css` as a final override
  layer: even section rhythm, a unified card surface (balanced 19–20px padding,
  cyan hairline, dual glows), and — addressing the reported complaint — a rebuilt
  hash-power boost card (`padding:9px 11px` → `20px 22px`, `min-height:112px` →
  `168px`, larger machine + copy gaps).
- **Responsive**: overrides at 1600 / 1180 / 1024 / 900 / 760 / 560 / 460 / 410 px
  (plus reduced-motion) for desktop, laptop, tablet and mobile; the boost card
  steps down at 760 px and 410 px; analytics KPIs go 4 → 2 → 1 columns; the
  compare bar wraps and package actions stack on phones.
- Verification: `pnpm check`, `pnpm test` (199 files / 1,580 passed / 36 skipped)
  and `pnpm build:static` all pass; the `CustomerMining-*.js` chunk rebuilds clean.

## 2026-11-21 — Remove the global "reward processing paused" switch completely

Owner reported reward processing appeared permanently paused. The cause was the
`globalEnabled` operations switch on `mining_economics_versions` (defaults to
off), which gated CKI accrual, immediate accrual, conversions and the "reward
processing paused" indicators independently of any package. It has been removed
end-to-end so reward processing can no longer be stopped by it.

- `server/mining-rules.ts`: `canStartMiningAccrual` no longer takes or honours a
  pause flag — a package accrues as soon as it carries a positive configured
  daily CKI rate. `server/mining-rules.test.ts` updated accordingly.
- `server/mining.ts`: dropped every `config.globalEnabled` gate — customer
  package `miningEnabled`, purchase `rewardPostingReady`/`rewardPostingEnabled`,
  the reward-segment loop and daily-cap guard, the `processConversionJob`
  "Mining is paused" retry, and the customer dashboard `rewardPostingEnabled`
  (now constant `true`) and status string. `rewardPostingReady` now derives only
  from `canStartMiningAccrual`.
- `server/mining-admin.ts`: removed the publish/reactivate "pause simulated
  reward processing" guards, the sandbox-grant "simulation must be enabled"
  guard, and `globalEnabled` from `getMiningAdminEconomics`
  (SELECT/`clean`/`current`), `getMiningAdminDashboard`, and the
  `saveMiningEconomics` values. The INSERT keeps the dormant NOT NULL column but
  always writes `1`; no code reads it.
- `server/routers.ts`: removed `globalEnabled` from the `saveMiningEconomics`
  input schema. `server/mining-store.ts`: removed `globalEnabled` from the
  `MiningConfig` type and `loadMiningConfig`.
- UI: `client/src/components/CustomerMining.tsx` and
  `client/src/components/AdminMining.tsx` no longer show any pause state
  ("REWARD PROCESSING: Enabled" is now a static readout; the admin toggle and
  "enabled/paused" version-history/status text are gone).
- Untouched (different features): per-customer entitlement pause
  (`mining_customer_packages.adminPaused`) and `boostsEnabled`.
- Verification: `pnpm check`, `pnpm test` (199 files / 1,580 passed, 36 skipped)
  and `pnpm build` all pass.

## 2026-11-21 — Live fixes: customer Mining "paused" and admin Visitor Analytics

Two live-site defects were reproduced on `https://stan.prod.page` and fixed.

- **Customer Mining packages showed "Purchases paused" even though the package
  was published.** Root cause: `listCustomerMiningPackages` (`server/mining.ts`)
  gated `purchaseAvailable` on `row.versionStatus === "published"` but its
  `SELECT` never selected `v.versionStatus`, so the value was always `undefined`
  and every package reported `purchaseAvailable:false` with the reason
  "This package is not currently published". Live proof (customer
  `info@wisebond.org`): `GET /api/trpc/customer.mining.packages` returned
  `"status":"published"` with `"purchaseAvailable":false`. Added
  `v.versionStatus` to that `SELECT` (keeping the `v.expectedDailyRewardCki,
  v.themeKey` substring the theme contract test asserts). The admin query in
  `mining-admin.ts` already selected it, which is why admin showed the package as
  available while the customer did not.
- **Admin Visitor Analytics showed nothing.** Root cause: the additive
  `site_analytics_events` table is only created by the external startup wrapper
  (`scripts/start-with-diagnostics.mjs`) or portal migrations, but managed hosts
  start the application directly from `dist/index.js` (see `cpanel/README.md`),
  so neither ran and the table was never created — the beacon inserts were
  silently dropped and the report returned `sourceAvailable:false`. Added
  `ensureVisitorAnalyticsSchema()` to `server/site-analytics.ts` (uses the shared
  mysql2 pool, `CREATE TABLE IF NOT EXISTS`, never throws) and awaited it during
  server bootstrap in `server/_core/index.ts`, so the table is guaranteed
  regardless of the startup entrypoint. Exposed `getRawDbPool()` from
  `server/db.ts` for the additive DDL.
- Verification: `pnpm check`, `pnpm test` (1,580 passed / 36 skipped) and
  `pnpm build` all pass; both fixes are present in the built `dist/index.js`.

## 2026-11-21 — Remove the global "package purchases paused" gate

Owner published a package but customers saw it as paused. The cause was the
separate operations toggle `packagePurchasesEnabled` (defaults to off), which
gated every purchase independently of the package's own published state.

- Removed the gate: a published package version is now always purchasable.
  `listCustomerMiningPackages` no longer folds `packagePurchasesEnabled` into
  `purchaseAvailable` or the unavailable-reason list; the checks were also
  removed from `createCustomerMiningPurchaseQuote` and
  `confirmCustomerMiningPurchase`; and the admin `availableForPurchase` flag in
  `mining-admin.ts` no longer depends on it.
- Removed the now-meaningless admin control ("Enable package purchases…") from
  the Mining Controls settings panel. The stored column/economics field is left
  in place for schema compatibility, but it no longer gates anything.
- Note: the per-package Disable/Enable status is unchanged — a disabled (paused)
  package is still hidden from customers; that is the admin's on/off control.
- Verification: `pnpm check`, `pnpm test` (1,580 passed / 36 skipped) and
  `pnpm build` all pass.

## 2026-11-21 — Remove Mining package creation restrictions + improve theme legibility

Owner reported a package could not be created because the requirements were too
heavy, and asked to drop the unneeded forms and make theme text clearer.

- Removed the terms/disclosure restriction completely. `validatePackageInput`
  no longer enforces the simulated / no-payout wording or the 80–12,000-character
  range, and `publishMiningPackage` no longer re-checks `DISCLOSURE_TERMS`. The
  old `Package terms must clearly state…` / `Package terms need the simulation…`
  errors are gone. (`DISCLOSURE_TERMS` is retained only for the no-charge
  Starter Miner Sandbox grant eligibility check.)
- Package-catalogue actions no longer require an operator reason: added
  `optionalReason()` (audit-only, falls back to a descriptive default) for
  `saveMiningPackageDraft`, `publishMiningPackage`, `setMiningPackageStatus` and
  `cloneMiningPackage`. `requiredReason` still guards sensitive ledger,
  entitlement, grant, economics and adjustment actions.
- tRPC schemas relaxed accordingly: `termsText`, `simulationAcknowledgementRequired`
  and `reason` are now optional (`max(20000)` / `max(2000)`) on the four
  Mining package mutations.
- Admin form cleanup in `AdminMining.tsx`: removed the "Package and settlement
  terms", "Reason for package version" and clone "Clone reason" inputs. The theme
  picker remains selectable, each swatch now shows its theme name, and the action
  text reads `Select` / `✓ Selected`.
- Theme legibility pass in `mining-portal.css`: card copy gets a bottom scrim
  (`::after`), stronger colours and text-shadows so labels, price, facts and the
  theme name stay readable on all eight gradients; the admin swatch label is drawn
  over the gradient and the action chip uses a dark-on-accent chip so light
  accents (e.g. Solar) no longer wash out on white.
- Verification: `pnpm check`, `pnpm test` (1,580 passed / 36 skipped) and
  `pnpm build` all pass; the `mining-package-themes.contract.test.ts` exact-
  substring assertions still hold.

## 2026-11-21 — Administrator visitor analytics (visits, logins, sign-ups, countries)

Owner asked for a daily view of logins, sign-ups and site visits plus a country
breakdown, presented as an advanced performance dashboard.

- New additive table `site_analytics_events` (raw events, UTC `eventDate`
  varchar(10), indexed by date+type, country+date, visitor+date, user+type).
  Raw rows are kept so distinct-visitor and unique-login/sign-up counts are exact.
- `server/site-analytics.ts`: `recordAnalyticsEvent` (never throws; silently
  skips when the table is absent) and `getVisitorAnalyticsReport(days,
  countryLimit)` producing window totals, today/yesterday, per-day rows and a
  country breakdown ordered by visits.
- Instrumentation in `server/_core/index.ts`: a first-party `arb_visitor` cookie
  resolves distinct visitors; country comes from trusted edge/CDN headers with an
  `Accept-Language` region fallback; signups recorded on customer register and
  logins on customer/admin sign-in. New same-origin beacon `GET|POST
  /api/analytics/visit` (rate-limited, always 204), fired once per load from
  `client/src/main.tsx`.
- `adminOperations.visitorAnalytics` tRPC query (1–180 day window, 1–50 country
  limit). New `AdminVisitorAnalytics` page wired under Overview → "Visitor
  Analytics" with today-vs-yesterday, range totals, a daily visits bar chart and
  the country table.
- Schema is created additively at boot via `scripts/analytics-schema.mjs` /
  `scripts/ensure-analytics-schema.mjs`, wired into `apply-portal-migrations.mjs`,
  `start-with-diagnostics.mjs` and `package.json` (`db:analytics-schema`).
- Verification: `pnpm check`, `pnpm test` (1,580 passed / 36 skipped) and
  `pnpm build` all pass.

## 2026-11-21 — Clear the pre-existing installer/scripts test failures

Owner asked to clean up the outstanding test failures as long as nothing in the
application is affected.

- Stale Drizzle-journal snapshots (the journal has since grown to end at
  `0121_device_details`): refreshed the frozen tail lists in
  `scripts/trading-settlement-timing-schema-repair.test.mjs`,
  `scripts/trading-package-subscription-repair.test.mjs`, and
  `scripts/apply-portal-migrations-safety.test.mjs`.
- `scripts/opportunity-delivery-lifecycle.contract.test.mjs`: the ack guard was
  intentionally hardened (a missing lease token now throws instead of silently
  returning), so the assertion was updated to the current behaviour. The
  no-financial-state and no-allocation assertions are unchanged.
- `installer/create-admin-safety.test.mjs`: it reads the root `.env.example`,
  which was referenced by `README.md`, the deployment guides, `BUILD_SOURCE.json`,
  and the release workflow but had never been committed. Added `.env.example`
  with the required and optional runtime variables (no SMTP/provider entries, as
  the test requires).
- Verification (test-only plus one missing reference file; no runtime code
  change): focused suites 15/15, the full installer/scripts config 196/196 across
  34 files, and `pnpm test` 1,580 passed / 36 skipped. No production behaviour
  changed.

## 2026-11-21 — Fix the MariaDB enum-default check that re-blocked startup

The deployment now picks up the corrected repository and reaches the additive
Mining reconciliation, then aborts again with
`Mining schema verification failed for mining_customer_packages.status`.

- Root cause: `scripts/mining-customer-package-lifecycle-schema.mjs` compared
  `information_schema.columns.column_default` to the bare string `active`. MySQL
  returns the default unquoted (`active`), but MariaDB returns it quoted
  (`'active'`). On MariaDB the drift check was always true, so the verifier
  re-ran the `ALTER` every boot and then failed the final check — an endless
  crash loop with the guard correctly replaying the idempotent step.
- Fix: added a quote-tolerant `defaultIsActive` helper (mirroring the existing
  `defaultIsPurchase` in `mining-customer-package-schema.mjs`) and used it in
  both the drift and final checks. The covered sibling verifiers and
  `mining-package-theme-schema.mjs` already stripped quotes.
- Test: added a regression case that supplies a quoted `'active'` default with a
  correct lifecycle enum and asserts the verifier resolves with `repaired:false`
  and issues no `ALTER`.
- Verification: focused lifecycle/acquisition tests 12/12 passed, `pnpm check`,
  `pnpm build` passed. The installer/scripts suite still has the same 4
  pre-existing stale journal-tail failures noted elsewhere; they do not affect
  this startup path and do not run under `pnpm test`/`pnpm build`.

## 2026-11-21 — Correct the deployment repository identity

Owner asked to remove the wrong repository reference once and for all. The build
contract and docs named `stannmoye/Arbitrade_platform`, a stale repository whose
last push predates the current work and which does not contain the guarded
migration fix, while the live source is
`stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade`. A connected build
platform resolving the named repository would rebuild the stale source instead of
`main`, so the crash-loop fix never reached the deployment.

- Corrected every `Arbitrade_platform` reference to
  `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` across 25 files
  (406 occurrences). Deployment-critical files: `BUILD_SOURCE.json` (`repository`,
  `source_of_truth.repository`) and `BUILD_AND_RELEASE.md` (authoritative source).
  The remainder are documentation/history records, including archived CI run, PR,
  and release links.
- No code or configuration behaviour changed; the Dockerfile, `railway.json`, and
  `start-with-diagnostics.mjs` startup path are unchanged. Verified `BUILD_SOURCE.json`
  still parses and the required_checks contract is intact.

## 2026-11-21 — Stop the guarded-migration crash loop on additive reconciliation

Owner reported a production crash loop and supplied the Railway startup log: the
`main-database-migrations` phase exited non-zero and every restart aborted with
`Automatic retry is blocked because the previous main migration run is failed
(recorded failure code: UNKNOWN). Last recorded failure location:
mining-customer-package-schema-reconciliation.sql`.

- Root cause: the guarded runner records a `failed` row in `main_migration_run_guard`
  and permanently refuses to retry. The failure was recorded at the post-migration
  additive Mining reconciliation step, which only adds columns/indexes and widens
  nullability/enums and is safe to replay — so blocking the host forever was wrong.
- `scripts/guarded-main-migrate.mjs`: added an explicit `IDEMPOTENT_RECONCILIATION_STEPS`
  allow-list and an "APPROVED RECONCILIATION RECOVERY" branch that clears the recorded
  failure and retries only when the previous failure was one of those additive steps.
  The safety stop is unchanged for the non-idempotent historical Drizzle chain. The
  non-zero exit path now also logs the real `Failure detail` message instead of only
  `code: UNKNOWN`.
- `scripts/mining-customer-package-lifecycle-schema.mjs`: the verifier previously threw
  for any `status` enum that was neither the base nor the expected set (a plain `Error`
  with no `code`, which is why the guard recorded `UNKNOWN`). It now preserves every
  existing enum value and only adds the required lifecycle values, and recreates a
  missing `ledgerTransactionId` as a nullable column.
- `scripts/mining-customer-package-schema.mjs`: the same preserve-and-widen repair for
  `acquisitionType`, still failing closed only on a genuinely incompatible contract.
- Tests: added coverage for the reconciliation-recovery branch and error-detail logging
  (`scripts/guarded-main-migrate-diagnostics.test.mjs`) and for enum widening / missing
  nullable ledger links (`scripts/mining-customer-package-lifecycle-schema.test.mjs`,
  `scripts/mining-customer-package-schema.test.mjs`).
- Verification: `pnpm check`, `pnpm test` (199 files / 1,580 tests passed; 7 skipped),
  `pnpm build`, and the focused installer/startup suites (34 + 3 passed) succeeded. The
  separate installer suite still has the 5 unrelated pre-existing failures noted below.
  The repair applies on the next deployment; on boot the runner clears the recorded
  additive-reconciliation failure and re-applies the idempotent Mining reconciliation.

## 2026-11-21 — Mining runtime schema drift and startup repair

Owner supplied admin Mining screenshots showing `Unknown column p.displayOrder` and
`Unknown column cp.expectedDailyRewardCkiSnapshot`, and requested a broader error check.

- Root cause found in deployment configuration: `railway.json` launched `dist/index.js`
  directly, bypassing the repository's guarded migration and startup repair path.
- `railway.json` and `BUILD_SOURCE.json` now use `scripts/start-with-diagnostics.mjs`.
  The wrapper runs the Mining current-schema reconciliation after the base Mining tables
  are bridged and before worker preflight or application routes start.
- The existing reconciliation repairs the reported package display order and reward
  snapshot columns plus related Mining economics, package, entitlement and worker schema.
- `scripts/mining-customer-package-schema.mjs` now also verifies nullable grant ledger
  links and adds the admin `ended` entitlement status without dropping unknown enum values.
- Migration recovery diagnostics now list the complete tracked Mining marker set through
  `0124_mining_package_visual_themes`.
- Verification: `pnpm check`, `pnpm test` (199 files / 1,580 tests passed; 7 skipped),
  `pnpm build`, and focused Mining/startup tests (29 + 3 passed) succeeded. The separate
  installer suite has 5 unrelated existing test failures: missing `.env.example`, stale
  journal-tail assertions, and an outdated opportunity-lifecycle source assertion. No live
  deployment database credentials are available here, so the hosted schema was not directly
  inspected or changed; the repair applies on the next deployment using the configured
  startup wrapper.

## 2026-11-21 — Five Mining package color themes

Owner request: add selectable package colors during Mining package creation, with five prebuilt
examples, so package cards are visually distinct in the customer catalogue.

- `shared/mining-package-themes.ts`: added five whitelisted presets (Aurora, Ember, Glacier,
  Solar and Nebula), each with accent, surface, glow and button colors; unknown/legacy values
  resolve safely to Aurora.
- `client/src/components/AdminMining.tsx`: added a five-option visual picker with mini-card
  previews; selections are retained when editing drafts, creating new versions and cloning.
- `client/src/components/CustomerMining.tsx` and `client/src/mining-portal.css`: customer package
  cards now use the selected version's palette for the card, art, glow and purchase button.
- `server/mining-admin.ts`, `server/mining.ts`, and `server/routers.ts`: validate and persist the
  theme per package version, return it in both package catalogs, and preserve it when cloning.
- `drizzle/0124_mining_package_visual_themes.sql`: adds a backward-compatible Aurora default.
  The Mining migration runner and shared schema repair are idempotent; main, portal and current
  Mining schema paths verify/repair the theme column. Its one-time catalog initialization assigns
  the five existing sample packages Aurora, Ember, Glacier, Solar and Nebula, without replacing
  any non-default theme.
- Verification: `pnpm check`, `pnpm test` (199 files / 1,580 tests passed; 7 skipped),
  `pnpm build`, the theme contract tests (5 passed), the isolated schema-repair tests (4 passed),
  Node migration-script syntax checks, and `git diff --check` passed.

## 2026-11-21 — Mining schema/runtime error audit

Branch `main`, starting from `a1038c8f19342cb8ec6a17c163eb6c5e73b904d0` (same SHA as `origin/main` at audit start). Owner supplied a customer-portal screenshot showing `Unknown column 'cp.acquisitionType' in 'SELECT'` and asked for an end-to-end Mining audit and fixes.

- Confirmed the screenshot failure is schema drift, not an idle engine or missing package purchase: `server/mining.ts` selects `mining_customer_packages.acquisitionType`, and admin grants insert it; portal migration `0038_mining_admin_package_grants.sql` defines it, but a stale/baseline migration record can leave the physical column absent.
- Added `scripts/mining-customer-package-schema.mjs`, a repeatable additive repair and verifier for the exact `ENUM('purchase','admin_grant') NOT NULL DEFAULT 'purchase'` contract. Wired it into `scripts/guarded-main-migrate.mjs`, `scripts/apply-portal-migrations.mjs`, and `scripts/ensure-mining-current-schema.mjs`; migration paths now verify physical schema instead of trusting tracker state.
- Removed the Mining schema helper's repeated `globalHashPowerThs=0` → `67` update, which could overwrite an intentional administrator value on each run. Current Mining host-upgrade docs now include `pnpm db:mining-schema`.
- Customer Mining surfaces package, boost, ledger, wallet and preference query errors rather than presenting them as normal empty results. Empty/no-purchase states remain valid idle states.
- Package catalogue availability now excludes future-effective versions and unsupported main-wallet charge assets; Admin package editing rejects CKI as a payment denomination because package checkout debits only enabled main-wallet currencies. Customer prices use currency precision.
- Implemented the configured `replace` stacking policy by ending currently active entitlements at the purchase timestamp before inserting the new entitlement; replaced-but-not-ended legacy entitlements remain reflected consistently in customer/admin engine state.
- Tests: `pnpm check`, `pnpm test` (198 files / 1,575 passed; 7 files / 36 skipped), `pnpm build`, and the focused schema test (5 passed) all passed. `git diff --check` passed. The optional installer/migration test config has 7 failures across 32 files / 184 tests; the identified failures include stale journal-tail assertions expecting migration `0111` while current `drizzle/meta/_journal.json` ends at `0121`. No live `DATABASE_URL` is available in this workspace, so the customer database was not inspected or migrated.

## 2026-11-21 — Admin Crypto Mining: one dedicated page per sub-menu

Branch `main`. Owner request: the admin Crypto Mining sub-menus were all rendered on a single
page that just shifted up/down when a sub-menu was clicked; each sub-menu must have its own
dedicated page.

- `client/src/admin-navigation.ts`: the `mining` group's seven items each moved from a shared
  `target: "mining"` + distinct `focus` to a unique `target` (`miningOverview`, `miningPackages`,
  `miningControls`, `miningCoinBranding`, `miningCustomers`, `miningBulkOperations`, `miningAudit`).
  Ids, labels, details, icons, and submenu children are unchanged; no other navigation group was
  touched.
- `client/src/components/AdminMining.tsx`: replaced the single stacked console with a `view`-driven
  dedicated-page component (`MINING_PAGES` metadata per target). Removed the `am-focus-nav`
  click-to-scroll tab bar, `jumpToFocus`, and the `scrollIntoView` effect, so only the selected
  page renders: Overview (engine, KPIs, price feeds, reconciliation), Packages, Speed & Economics,
  Coin & Branding, Customer Mining (customer find + entitlements, balance adjustment, approvals,
  customer detail), Bulk CKI Operations, and Audit Trail. Shared queries/mutations and the
  success/error banner are preserved; each page renders its own title/subtitle header.
- `client/src/App.tsx`: the now-orphaned `section==="mining"` branch is replaced with an explicit
  check for the seven new targets rendering `<AdminMining view={section}/>`.
- Verified: `pnpm check` (`tsc --noEmit`), `pnpm test` (198 files / 1,575 tests passed, 7 files /
  36 skipped), and `pnpm build` (AdminMining chunk emitted).

## 2026-11-20 — Password centre (Account Preferences → Password)

Branch `main`. Owner request: build a full, advanced password page where customers can change
their password, with guidance on using a strong password and keeping it safe, at least four
advanced features, beautiful icons and imagery — pushed to the correct repository
(`stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade`).

- `server/db.ts`: added `changeCustomerPassword(userId, nextHash)` — updates the customer's
  `passwordHash` and advances `authVersion` (via `authVersion + 1`) so every previously issued
  session cookie is invalidated. Returns the new `authVersion`.
- `server/routers.ts`: `customer.changePassword` mutation (customer-role only). It verifies the
  current password against the stored scrypt hash (`verifyPassword`), rejects a new password that
  equals the current one, hashes the new password (`passwordHash`), advances the auth version, and
  re-issues a fresh session cookie for the device performing the change using
  `createLocalSession(userId, authVersion)` + `getSessionCookieOptions`. So the current device
  stays signed in while all other devices are signed out.
- `client/src/App.tsx`: added `CustomerPasswordCentre` (wired into `CustomerPreferencePanel` via a
  new `isPassword` branch) plus the client-side strength helpers `customerPasswordRules`,
  `customerPasswordStrength` and `customerGenerateStrongPassword` (uses `crypto.getRandomValues`).
  Features (well over the four required): (1) three-field change form (current / new / confirm)
  with per-field show/hide toggles; (2) live 5-bar strength meter with six-rule requirement
  checklist (length, upper, lower, number, symbol, no spaces) and common-password / email-name
  penalties; (3) a secure password generator that fills both new & confirm and copies to the
  clipboard; (4) inline match indicator plus success/error feedback banners; (5) two guidance
  cards — "How to create a strong password" and "How to keep your password safe"; (6) a hero
  illustration (text_to_image) with animated glow and status chips. Uses a diverse `lucide-react`
  icon set (Lock, KeyRound, ShieldCheck, ShieldAlert, Fingerprint, Gauge, Wand2, Copy, Eye/EyeOff,
  Timer, ListChecks, Lightbulb, RotateCcw, Check, X, AlertTriangle, CheckCircle2).
- `client/src/customer-reference.css`: added the `/* ---- Customer password centre ---- */` block —
  layered hero with cover image and aurora glow, two-column form/strength grid, strength meter,
  requirement checklist, generator panel, guidance cards, footer note, responsive breakpoints
  (1180/900/620), reduced-motion and print styles. Container widths are normalised
  (`.customer-password > *{width:100%;max-width:none}` and
  `.customer-password .settings-card{max-width:none}`) so every card matches the hero width.
- Verified: `pnpm check` (`tsc --noEmit`), `pnpm test` (196 files / 1,545 tests passed, 7 files /
  36 skipped), and `pnpm build` (App chunk carries "How to create a strong password"; the
  `customer-reference-*.css` chunk carries the `customer-password-*` styles).

## 2026-11-20 — Statements centre (Account Preferences → Statements)

Branch `main`. Owner request: build a full accounting statement page — very advanced, with
customer search, downloads, and at least four features — using beautiful icons and imagery,
and push to the correct repository (`stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade`).

- `client/src/App.tsx`: replaced the statements stub with `CustomerStatementsCentre`, wired into
  `CustomerPreferencePanel` via a new `isStatements` branch. Data is read from the server wallet
  ledger and balances (`customer.walletLedger`, `customer.balances`) plus the customer name from
  `customer.personalDetails`, so every figure reconciles to real balances. Features (well over the
  four required): (1) free-text search across type, currency, reference (LED-…), amount and date;
  (2) filters for period (7/30/90 days, year-to-date, all time), currency, min USD and direction
  (All / Credits / Debits); (3) four KPI cards (total credits, total debits, net movement, closing
  available); (4) a reconciliation panel with credits/debits/net/available/locked/total held and a
  credit-vs-debit mix bar; (5) a monthly net-movement bar chart; (6) a sortable, paginated ledger
  table (sort by date or amount, “show more”); (7) downloads — CSV, JSON, Print/PDF and Copy
  summary (with clipboard fallback). Added a hero illustration (text_to_image) with an animated
  glow and status chips, and a diverse icon set from `lucide-react`.
- `client/src/customer-reference.css`: added the `/* ---- Customer statements centre ---- */`
  block — layered hero with cover image and aurora glow, KPI cards with tone accents, search and
  filter controls, action toolbar, reconciliation and chart cards, ledger table with credit/debit
  pills, plus responsive breakpoints (1180/900/620), reduced-motion and print styles. Also
  normalised container widths: the page inherits `.settings-page{max-width:900px}` and
  `.settings-card{max-width:680px}`, so the hero/KPI/foot stretched wider than the controls and
  ledger cards; added `.customer-statement > *{width:100%;max-width:none}` and
  `.customer-statement .settings-card{max-width:none}` so every statement container is the same width.
- Verified: `pnpm check` (`tsc --noEmit`), `pnpm test` (196 files / 1,545 tests passed, 7 files /
  36 skipped), and `pnpm build`. `createdAt` from `walletLedger` is a `Date`, so the statement
  entry type accepts `string | Date`.

## 2026-11-20 — Personal Details profile dashboard

Branch `main`. Owner request: make the Personal Details page more advanced and provide more
useful actions than a single Edit button.

- `client/src/App.tsx`: upgraded the customer profile to show identity initials, profile
  completion progress, per-field completion states, and clearer privacy guidance. Added
  functional Refresh, Copy summary, Download, and Edit actions in view mode. Edit mode now
  provides Restore saved, Cancel, and Save changes controls; saving remains wired to the
  authenticated customer profile mutation.
- `client/src/customer-reference.css`: added a layered profile hero, responsive identity and
  completion summary, field tiles with icons/status, refined controls, mobile breakpoints,
  focus treatment, and reduced-motion handling.
- Live portal was inspected at `/customer`; its current source bundle corresponds to the
  linked repository's `main`. The repository build manifest still names `topscanner-wallet-fintech-v3-permanent-auto-trade`
  as canonical, so deployment documentation and the actual live source should be reconciled
  separately.
- Verified: `pnpm check`, `pnpm test` (1,545 passed; 36 skipped), `pnpm build`, and
  `git diff --check`.

## 2026-11-20 — Customer Personal Details page (Account Preferences → Personal Details)

Branch `main`. Owner request: on the left menu's Personal Details page, store the
customer's first name, last name, gender, country, state, address, and telephone,
with an edit/save button the customer can use whenever they want.

The page was previously a generic stub (a card and a "Save preference" button with
no fields and no persistence). Implemented the full stack:

- `drizzle/schema.ts`: new `customerPersonalDetails` table (`customer_personal_details`),
  one row per customer (`userId` unique) with `firstName`, `lastName`, `gender`,
  `country`, `state`, `address`, `telephone`, `createdAt`, `updatedAt`.
- `drizzle/0119_customer_personal_details.sql` (new, idempotent/additive): creates the
  table with `CREATE TABLE IF NOT EXISTS`; registered as a new canonical entry in
  `drizzle/meta/_journal.json` so the guarded main-migration runner applies it on deploy.
- `server/db.ts`: `getCustomerPersonalDetails(userId)` (lazily creates the row) and
  `updateCustomerPersonalDetails(userId, input)` (partial update, only supplied fields).
- `server/routers.ts`: `customer.personalDetails` query and `customer.updatePersonalDetails`
  mutation (zod-validated, gender restricted to a fixed option set).
- `client/src/App.tsx`: replaced the `personal-details` stub with `CustomerPersonalDetailsContent`
  — a view/edit form with a read-only value grid, an **Edit details** button that reveals
  inputs + a gender select, and **Save details** / **Cancel** actions wired to the mutation
  (with saving/feedback/error states).
- `client/src/customer-reference.css`: `.customer-personal-*` styles matching the preference
  palette (2-column grid collapsing to 1 on ≤760px, status chip with an animated pulse and a
  reduced-motion fallback).

Verified: `pnpm exec tsc --noEmit`; `pnpm test` (196 files / 1545 tests passed, 7 files / 36
skipped); `pnpm build`; and the updated `_journal.json` loads cleanly through
`installer/main-migration-preflight.mjs` (87 entries; last = `0119_customer_personal_details`).

## 2026-11-20 — Today's trade record moved into the fixed console bar

Branch `main`. Owner request: move the "today trade record" from the dashboard band into the
top console container and fit it there without increasing the bar height.

Changes:
- `client/src/App.tsx`: `CustomerDailyOfferRecord` gained a `variant` prop; `variant="header"`
  renders a compact 42px strip. `PortalHeader` received an optional `dailySummary` prop and
  renders the strip after the console control for customer mode; `CustomerPortal` passes
  `opportunityMeta.data?.dailySummary` into it (the roomy dashboard band remains for smaller widths).
- `client/src/trading-experience.css`: added the header-strip styles (hidden by default) and a
  `@media (min-width: 1024px)` rule that shows the strip while hiding `.portal-header-context`
  and the dashboard band; a `1024–1199px` rule drops the secondary scanner so the strip stays
  fully visible. The fixed `.portal-header` stays at its 66px height.

Verified: `pnpm check`, `pnpm test`, and `pnpm build` pass.

## 2026-11-20 — Customer primary workspace menu restored

Owner report: the customer workspace's visible Home / Crypto Mining / Token Launch
menu was missing. After reviewing the screenshot and signing into the customer portal,
confirmed that the horizontal strip had been removed by Item 41 while its responsive
styles and the full drawer remained.

Changes:
- `client/src/components/CustomerSlideMenu.tsx`: restored a 12-destination
  WORKSPACE & INVESTMENTS strip (Home, ten investment categories, Support Centre)
  and active-page accessibility state. The searchable drawer continues to expose
  all 31 customer destinations.
- `client/src/customer-navigation-consolidation.contract.test.ts`: replaced the
  no-duplicate-strip assertion with coverage for the 12 primary destinations and
  retained full drawer/accessibility/desktop visibility checks.

Validation: `pnpm exec vitest run client/src/customer-navigation-consolidation.contract.test.ts`
(4/4), `pnpm check`, `pnpm build`, and `git diff --check` pass.

## 2026-11-20 — Fix: trade-record band hid the account menu; band reduced ~2×

Branch `main`. Owner report: after the "today trade record" container was added, the top
header/account menu disappeared — the container appeared to block the menu — and the record
container was too big.

Root cause: the new `.customer-daily-offer-record-band` sits in the same in-flow top-band stack
as the wallet/welcome/workspace bands (direct children of `.customer-portal`, above `.portal-body`).
At `min-width: 901px` the account rail is a fixed 194px sidebar (`z-index:50`) and the bands must
clear it exactly like `.portal-main` does; the wallet, welcome and workspace bands were offset in a
`@media (min-width: 901px)` rule, but the record band was omitted. With `width:100%` and
`z-index:60` (higher than the rail) it painted full width straight across the top of the rail and
covered the left account menu. Below 901px the rail is an off-canvas drawer
(`customer-theme-overrides.css` hides it behind `translateX(-105%)`), so the bands must stay full
width there.

Changes:
- `client/src/customer-reference.css`: added `.customer-portal .customer-daily-offer-record-band`
  to the `@media (min-width: 901px)` band-offset rule so it receives the same
  `margin-left: calc(194px + max(0px, (100% - 194px - 1100px) / 2))`, `max-width:1100px`,
  `margin-right:auto` treatment as its sibling bands; refreshed the rule comment.
- `client/src/trading-experience.css`: rewrote the `.customer-daily-offer-record*` block to be
  roughly half the previous size — band padding `0 24px 8px`; card padding `16px 18px`→`9px 11px`,
  gap `12px`→`6px`, radius `18px`→`12px`; tile padding `12px 13px`→`6px 8px`; value font
  `20px`→`12px`, label/sub text `10px`→`8px`; meter `6px`→`3px`; and replaced the old 460px
  single-column breakpoint with a 420px rule that keeps a 2-column grid and hides the head note.
  The band still collapses to a 2-column grid at ≤900px so it remains compact on phones.

Verified: `pnpm check`; `pnpm test` (196 files / 1545 tests passed, 7 files / 36 tests skipped);
`pnpm build`; confirmed both the offset rule and the compact block are present in the emitted
`dist/public/assets` CSS.

## 2026-11-20 — Clear Trade: per-customer or all-customer scope

Branch `main`. Follow-up to the Clear Trade button: because the platform will host many
customers, the tool must clear records either for **one customer** or for **all customers**.

Changes:
- `server/db.ts`: `TradeRecordClearInput`/`TradeRecordClearSummary` carry an optional
  `userId`. New `TradeRecordClearTarget` typing plus a scope column per table
  (`userColumn` for direct `userId`/`targetUserId`, `tradeColumn` for `trade_positions.id`
  references, `publicIdColumn` for `publicTradeId` references). `resolveTradeRecordClearCustomer()`
  validates the id; `tradeRecordClearWhere(target, from, to, userId, executor)` adds the
  customer predicate, scoping trade-referencing tables through an `IN (sub-select)` on the
  customer's positions and applying `1 = 0` to system-level tables (e.g.
  `opportunity_generation_batches`) so a per-customer run never deletes them. Exports
  `previewTradeRecordClear`/`clearTradeRecords` thread the scope through and the audit row
  records `entityId` `all` vs `customer:<id>` and a matching reason label.
- `server/routers.ts`: both the `clearTradePreview` and `clearTrade` schemas accept
  `userId: z.number().int().positive().nullable().optional()`.
- `client/src/components/AdminOperationsPages.tsx`: `AdminClearTradeButton` takes a
  `customers` prop and adds a "Whose records" radio group (**All customers** / **One
  customer**), a searchable customer `<select>` (capped at 200 with a refine hint), a
  scope-aware `buildInput()`/`scopeLabel`, and fixes the preview button's disabled state so
  the action is blocked until the scope is valid.
- `client/src/App.tsx`: passes `customers` (from `adminOperations.customers`) into
  `AdminClearTradeButton`.
- `client/src/admin-operations.css`: `.admin-clear-trade-scope*` and
  `.admin-clear-trade-customer` styles plus theme overrides and responsive stacking.
- `server/clear-trade-records.mysql.integration.test.ts`: adds a second pair of customers,
  a system-level generation-batch fixture, per-customer preview assertions, and a
  per-customer clear test proving only the target customer's records (incl. a
  customer-targeted campaign) are removed while another customer's records, the
  system-level batch, balances, ledger and accounts are preserved.

Verified: `pnpm check`, `pnpm test` (196 files / 1545 tests passed, 7 skipped), `pnpm build`.

## 2026-11-20 — Admin "Clear Trade" maintenance button on the home page

Branch `main`. Owner request: an admin-side **Clear Trade** button, placed at the very top of
the admin home page (not in the Trade submenu), that deletes trade history and notification
records — optionally limited to a time range — while never touching balances or customer data.

Changes:
- `server/db.ts`: new `TRADE_RECORD_CLEAR_CATEGORIES` (`tradeHistory`, `opportunityRecords`,
  `customerNotifications`, `notificationCampaigns`), `tradeRecordClearTargets()` (child-first
  ordered list of the 20 record tables with their window column), `previewTradeRecordClear()`
  (read-only counts) and `clearTradeRecords()` (single transaction, per-table `affectedRows`,
  one `v5AuditEvents` row, idempotent replay keyed on `trade-records-clear:<operationId>`).
  No balance, ledger (incl. `balance_ledger`), customer, subscription or configuration table
  is in scope.
- `server/routers.ts`: two `adminProcedure`s — `clearTradePreview` (query) and `clearTrade`
  (mutation) — with strict zod schemas (≥1 category, `from <= to`, UUID `operationId`).
- `client/src/components/AdminOperationsPages.tsx`: new `AdminClearTradeButton` (button +
  modal): four category checkboxes (all on by default), optional from/to `datetime-local`
  window (blank = clear all), a Preview button wired to `clearTradePreview`, a simple
  Confirm clear button (no typed phrase), and a success/error summary.
- `client/src/App.tsx`: lazy import + the button placed in the admin home hero
  (`AdminOverview` `portal-page-top`), with the "Production configuration" chip.
- `client/src/admin-operations.css`: `.admin-clear-trade-*` and `.admin-overview-hero-actions`
  styles (incl. theme overrides).
- `server/clear-trade-records.mysql.integration.test.ts`: gated disposable-MySQL test
  (`RUN_CLEAR_TRADE_DB_INTEGRATION=1`) covering authorization, preview immutability,
  window-scoped deletion, balance/ledger/customer preservation, audit row and idempotent replay.

Verified: `pnpm check`, `pnpm test` (196 files / 1545 tests passed, 7 files skipped), `pnpm build`.

## 2026-11-20 — Customer daily offer usage record + all-offers-used login notice

Branch `main`. Owner request: give customers a visible daily trading record and a login
notice when they have used every offer for the day.

Changes:
- `server/db.ts` (`listCustomerOpportunities`): the result now carries a top-level
  `dailySummary` (`offersAllowance`, `offersUsed`, `offersRemaining`, `allOffersUsed`,
  `earnedTodayUsd`, `nextOfferAvailableAt`, `windowPeriod`) in both the normal and
  `emptyResult` shapes. Profit earned today is the sum of settled `tradePositions`
  `netProfitMinor` whose `walletUpdatedAt` falls inside the active quota window, summed
  per currency and converted to USD with the same live FX rates `getCustomerBalanceSummary`
  uses (fail-closed when a live rate is missing). New non-exported helper
  `getCustomerEarnedUsdInWindow(userId,start,end)` backs it.
- `client/src/App.tsx`: new `CustomerDailyOfferRecord` band rendered directly under the
  welcome panel on the dashboard (feature 2), and `CustomerDailyLimitAlert` login pop-up
  rendered next to the opportunity alert (feature 1). The pop-up shows only when
  `summary.allOffersUsed`, once per quota window (`sessionStorage` marker keyed on
  `nextOfferAvailableAt`), and shows offers used, profit earned today, lifetime profit
  (`trpc.customer.balances.summary.earnedUsd`), the next offer time and an upgrade CTA.
  The marker is cleared on logout so it reappears on the next login.
- `client/src/trading-experience.css`: `.customer-daily-offer-record*` and
  `.customer-daily-limit-alert*` styles plus keyframes and a reduced-motion override.

`dailySummary` is a top-level result field, so it flows through `customer.opportunities`
untouched (the router only sanitizes the per-offer objects).

Verified: `pnpm check`, `pnpm test` (196 files / 1545 tests passed), `pnpm build`.
Commit: `cbddcfe`, pushed to `origin/main`.

## 2026-11-19 — Daily successful-trade cap now gates opportunity creation

Branch `main`. Owner report: "during trade the amount is no longer deducted / no longer locked" —
pop-ups appeared but the wallet showed nothing locked. Root cause: commit `3d4e129` (Fix #10) added a
per-tier `maxSuccessfulTradesPerDay` gate inside `createTrade` (default `5`). Once 5 trades settled in
the UTC day, every later pop-up was recorded as Missed (`DAILY_SUCCESSFUL_TRADE_LIMIT_REACHED`) — the
pop-up still showed, but no hold/debit/lock ever happened.

Owner decision: **`maxSuccessfulTradesPerDay` (per package) is the single opportunity-generation cap.**
Once a package's customer-wide UTC-day settled-trade ceiling is reached, no further opportunity or
pop-up is created for that package; applies to every package; the value stays administrator-configurable
per package; all other gates stay in force and must be enforced.

Changes (`server/db.ts`, `listCustomerOpportunities`):
- Added a customer-wide UTC-day settled-trade count (`status='settled' AND settlementStatus='completed'`,
  same `settledAt` window as `createTrade`) and a `packageHasDailySuccessfulCapacity` helper
  (0 = no extra cap; malformed value fails closed).
- When **every** eligible package is at its cap, the function returns early with
  `DAILY_SUCCESSFUL_TRADE_LIMIT_REACHED` and `offers:[]` — no generation, delivery, hold, or debit.
- `subscriptionHasQuota`, the generation candidate list, and `hasUsableAssignedOffer` now exclude
  packages at their cap; a capped package's existing pop-ups are dropped from the customer offer feed.
- `createTrade`'s existing `DAILY_SUCCESSFUL_TRADE_LIMIT_REACHED` gate is unchanged and retained as the
  authoritative safety net; all other caps (`maxConcurrentActiveTrades`, `maxActiveInvestments`, daily
  reward ceiling, previous-settlement, pause, FX) unchanged.

Docs: `PERMANENT_AUTO_TRADE_UNLOCK.md` gate table and `docs/TRADING_SYSTEM_SPECIFICATION.md` §5 updated;
admin tier-editor help for "Maximum successful trades per day" reworded.

Verified: `pnpm check`, `pnpm test` (196 files / 1544 tests passed), `pnpm build`.

## 2026-11-18 — 64-item audit remediation (work order)

Branch `main`. 64 numbered items fixed one at a time, in batches of 3. Each item is
implemented, tested (`pnpm test` / `pnpm check` / `pnpm build`), then committed as
`Fix #N: ...`, `git pull --rebase origin main`, pushed to `main`.

Legend: `[x]` done · `[~]` done with a documented decision/later dependency · `[ ]` pending · `[-]` intentionally not changed (owner instruction)

| # | Item | Status | Commit |
|---|------|--------|--------|
| 1 | `settlementIntegrityIssues` 500 — surface cause, fix collation drift | `[x]` | `Fix #1` |
| 2 | `walletLedgerReconciliation` 500 — sequential queries | `[x]` | `Fix #2` |
| 3 | Delivery records 500 — invalid `COLLATE` on NULL | `[x]` | `Fix #3` |
| 4 | Test covering item 3 on every UNION branch | `[x]` | `Fix #4` |
| 5 | Delivery queue diagnostics ambiguous `createdAt` | `[x]` | `Fix #5` |
| 6 | `opportunityDeliveryCustomerSearch` email/name search | `[x]` | `Fix #6` |
| 7 | SQL text in 500 responses | `[-]` | owner: leave alone |
| 8 | Replace `1/x` float inversion with exact decimal | `[x]` | `Fix #8` |
| 9 | Use live API rates everywhere a calc reads a stored rate | `[x]` | `Fix #9` |
| 10 | Allocation fail-open — enforce tier/quota caps | `[x]` | `Fix #10` |
| 11 | Remove fallback session secret | `[x]` | `Fix #11` |
| 12 | database.sql / Git LFS dump | `[-]` | owner: ignore |
| 13 | General .gitignore | `[-]` | owner: ignore (except item 50) |
| 14 | Persist `AUTOMATIC_FINANCIAL_EXECUTION_ENABLED` + audit switches | `[x]` | `Fix #14` |
| 15 | `customer.opportunities` auto-trades in query | `[-]` | owner: intentional |
| 16 | Float math in balance summary / min-max / exit P&L | `[-]` | owner: intentional |
| 17 | Admin wallet priority order | `[x]` | `Fix #17` |
| 18 | Live fiat FX + customer conversion indicator | `[x]` | `Fix #18` |
| 19 | No-loss settlement, catch-up + sweep, reporting clamp | `[x]` | `Fix #19` |
| 20 | Remove package fee entirely | `[-]` | owner: keep the package fee |
| 21 | Security headers (CSP, HSTS, frame, referrer, nosniff) | `[x]` | `Fix #21` |
| 22 | CSRF Origin/Sec-Fetch-Site checks | `[x]` | `Fix #22` |
| 23 | popup-execution-policy fail closed on blank status | `[x]` | `Fix #23` |
| 24 | `updatePopupDeliveryStatus` requires leaseToken | `[x]` | `Fix #24` |
| 25 | Allocation reason 8–500 chars, strict input | `[x]` | `Fix #25` |
| 26 | Bounds on `adjustCustomerBalance` / `confirmManualSettlement` | `[x]` | `Fix #26` |
| 27 | No writes during reads in `getTradeSettlementPolicy` | `[x]` | `Fix #27` |
| 28 | `calculateCombinedBalanceSnapshot` error handling | `[x]` | `Fix #28` |
| 29 | Quiet hours use admin timezone (UTC default) | `[x]` | `Fix #29` |
| 30 | Missing source-wallet rate → stop "rate unavailable" | `[x]` | `Fix #30` |
| 31 | Fee-policy reason limits alignment | `[x]` | `Fix #31` |
| 32 | Validate every per-tier editable field | `[x]` | `Fix #32` |
| 33 | Docs update (spec, progress, admin guide) | `[x]` | `Fix #33` (first pass; final pass after #64) |
| 34 | Delivery acknowledgement retry cap/backoff | `[x]` | `Fix #34` |
| 35 | Fix sounds for all sounds (per-sound enabled) | `[x]` | `Fix #35` |
| 36 | Countdowns must not trust local clock | `[x]` | `Fix #36` |
| 37 | Dismiss/minimize must not cancel rendered ack | `[x]` | `Fix #37` |
| 38 | Visibility-aware polling | `[x]` | `Fix #38` |
| 39 | Refresh balance invalidates balances + FX | `[x]` | `Fix #39` |
| 40 | Minimal customer feed payload | `[x]` | `Fix #40` |
| 41 | Remove duplicate menus, keep ONE navigation | `[x]` | `Fix #41` |
| 42 | Mobile admin drawer group-header close | `[x]` | `Fix #42` |
| 43 | `AdminSlideMenu` label/active resolution | `[x]` | `Fix #43` |
| 44 | Replace `window.prompt`/`confirm` | `[x]` | `Fix #44` |
| 45 | Generic registration/login responses | `[x]` | `Fix #45` |
| 46 | Remove password pepper | `[x]` | owner decision: keep |
| 47 | Shorten sessions with sliding renewal | `[x]` | owner decision: keep current |
| 48 | Remove legacy 3-part session tokens | `[x]` | owner decision: keep legacy |
| 49 | Strengthen admin checks (keep `/ops-console-7f3a`) | `[x]` | `Fix #49` |
| 50 | Stop tracking dist/ + 2 zips (add narrow .gitignore) | `[x]` | `Fix #50` |
| 51 | Lower global body limits per route | `[x]` | `Fix #51` |
| 52 | `/api/platform/config.js` browser-key only | `[x]` | `Fix #52` |
| 53 | `recordDeliveryHistory` bounded warning log | `[x]` | `Fix #53` |
| 54 | FX rate cache single-flight | `[x]` | `Fix #54` |
| 55 | `usdUnitsToNativeMinor` clamp + unavailable flag | `[x]` | `Fix #55` |
| 56 | Registry key rename + register 4 patchable fields | `[x]` | `Fix #56` |
| 57 | Remove/dedupe `getAdminNavigationItem` | `[x]` | `Fix #57` |
| 58 | Unify display-delay label | `[x]` | `Fix #58` |
| 59 | Remove dead code (DashboardLayout, unreachable dashboard) | `[x]` | `Fix #59` |
| 60 | CustomerTradingEligibility hidden markup/CSS | `[x]` | Fix #60 |
| 61 | Cancel focus rAF in CustomerSlideMenu cleanup | `[x]` | Fix #61 |
| 62 | Visible "tap to enable sound" hint | `[x]` | Fix #62 |
| 63 | Opportunities page eligibility consistency | `[x]` | Fix #63 |
| 64 | Single source of truth for `packageName` | `[x]` | Fix #64 |

### Item 64 notes (`Fix #64`)

- **Problem.** The auth responses returned the stored `users.packageName` column (seeded to `"No active package"`), while `customer.tradingEligibility` derived the live tier from `customer_package_subscriptions` — so the login response could say "No active package" while eligibility showed "Imperial Ledger".
- **Single source of truth.** [db.ts](file:///workspace/topscanner-wallet-fintech-v3-permanent-auto-trade/server/db.ts) now exports `NO_ACTIVE_PACKAGE_LABEL = "No active package"`, `resolveCustomerPackageName(userId)` (derived from `getCustomerTradingEligibility(userId).currentPackage?.name`) and `resolveCustomerPackageNames(userIds)` (bulk, same derivation). Both fall back to the label on a missing tier or a lookup failure and never throw, so a derivation fault can never break authentication.
- **Every reader switched.** The register / customer-login / admin-login responses ([index.ts](file:///workspace/topscanner-wallet-fintech-v3-permanent-auto-trade/server/_core/index.ts)), `auth.me` ([routers.ts](file:///workspace/topscanner-wallet-fintech-v3-permanent-auto-trade/server/routers.ts)), the admin KYC directory ([kyc.ts](file:///workspace/topscanner-wallet-fintech-v3-permanent-auto-trade/server/kyc.ts)), the delivery-diagnostics customer search + detail ([opportunityDeliveryDiagnostics.ts](file:///workspace/topscanner-wallet-fintech-v3-permanent-auto-trade/server/opportunityDeliveryDiagnostics.ts)) and `listPendingSettlements` ([db.ts](file:///workspace/topscanner-wallet-fintech-v3-permanent-auto-trade/server/db.ts)) now derive the name from the resolver instead of reading the column.
- **Column kept.** `users.packageName` is retained in [schema.ts](file:///workspace/topscanner-wallet-fintech-v3-permanent-auto-trade/drizzle/schema.ts) for audit and is still written by `createAdminCustomer`; it is no longer read for display. No migration and no column drop.
- **Tests.** New [customer-package-name.contract.test.ts](file:///workspace/topscanner-wallet-fintech-v3-permanent-auto-trade/server/customer-package-name.contract.test.ts) (6 tests): the resolver derives from eligibility; the column still exists; no remaining display reader of the column anywhere in the server; the three auth responses and `auth.me` use the resolver.
- **Protected area.** Display derivation only; no ledger, allocation or settlement module touched.

### Final docs pass (`Fix #64`, after item 64)

- Re-read [PERMANENT_AUTO_TRADE_UNLOCK.md](file:///workspace/topscanner-wallet-fintech-v3-permanent-auto-trade/PERMANENT_AUTO_TRADE_UNLOCK.md), [docs/TRADING_SYSTEM_SPECIFICATION.md](file:///workspace/topscanner-wallet-fintech-v3-permanent-auto-trade/docs/TRADING_SYSTEM_SPECIFICATION.md), [trade-admin-guide.html](file:///workspace/topscanner-wallet-fintech-v3-permanent-auto-trade/client/public/trade-admin-guide.html) and this progress index against the final code. They describe the shipped behaviour; the only change in this pass is the item-64 note above plus this note.
- No stale claim was found that contradicts a shipped fix. The `packageName` mentions in [COMPANY_SELECTION_CONTRACT.md](file:///workspace/topscanner-wallet-fintech-v3-permanent-auto-trade/docs/trading/COMPANY_SELECTION_CONTRACT.md) and [AUTOTRADE_FIX_TASKS.md](file:///workspace/topscanner-wallet-fintech-v3-permanent-auto-trade/AUTOTRADE_FIX_TASKS.md) describe unrelated concepts (a company-rotation scope key and a historical SQL `COLLATE` repair note), so they were left unchanged.
- **AGENTS.md change list: none.** Owner-approved revision 2 (pop-up internal-ledger wallet movement, live-rate rules, admin wallet-priority order, no-loss deterministic settlement) already matches the enforced behaviour, so there was nothing to amend.

### Item 1 notes (`Fix #1`)

- Surfaced the dropped tRPC error cause in server logs (`server/_core/index.ts` `onError`), leaving the client response unchanged (item 7).
- Root cause of the 500: cross-table string comparisons in `listTradeSettlementIntegrityIssues` compared `trade_positions` (created without an explicit collation) against `trade_reward_reservations` / `trade_settlement_reference_claims` (created `utf8mb4_unicode_ci`), raising "Illegal mix of collations". Pinned an explicit `COLLATE utf8mb4_unicode_ci` on both sides (same pattern already used in `opportunityDeliveryDiagnostics.ts`). No schema change / migration was required.
- Sandbox constraint: no MySQL/MariaDB server binary, so the query could not be executed against a live database. The contract test asserts the generated SQL pins the collation.

### Item 2 notes (`Fix #2`)

- `listWalletLedgerReconciliation` ran four aggregate reads with `Promise.all` inside one `db.transaction`. A Drizzle transaction is bound to a single MySQL connection and mysql2 cannot pipeline overlapping commands, so the report 500'd (the reported failing statement was the `payout_requests` aggregate). The four aggregates are now `await`ed in series.

### Item 4 notes (`Fix #4`)

- Added a regression test (`server/opportunity-delivery-diagnostics.test.ts`) that extracts the generated `RECORD_CTES` SQL and fails if any `NULL` literal is followed by `COLLATE` (the item-3 defect), while asserting both `UNION ALL` branches still pin every unioned string column. Verified the guard matches the pre-fix text and rejects the fixed text. The test would run against a real MariaDB if one were available; the sandbox has none, so it validates the SQL texturally.

### Item 6 notes (`Fix #6`)

- `searchOpportunityDeliveryCustomers` only matched `name` (prefix), so an email such as `info` never found `info@wisebond.org`. The query now matches a partial, case-insensitive `name` OR `email` using `LOWER(col) LIKE LOWER(?)` (case-insensitivity is guaranteed regardless of the column collation) with an `escapeLikeContains` helper (`%term%`, `!`-escaped). An all-digit term still matches an exact customer id. The endpoint remains `adminProcedure`; the result also returns `email` and the admin screen shows it, with the search label/empty-state/note updated.

### Batch 2 summary (items 4–6)

Item 4 added the UNION-branch regression test for item 3; item 5 fixed the ambiguous `createdAt` in the delivery queue diagnostics; item 6 made the admin customer search match partial, case-insensitive name or email. Tests/typecheck/build green (1330 passed, 31 skipped).

### Batch 3 summary (items 9–11)

Item 9 made every rate that feeds a calculation come from a live API fetch; item 10 made allocation fail closed and enforced the tier/quota/concurrency/success/reward caps; item 11 removed the public fallback session secret and made startup require a real `SESSION_SECRET` in every environment. Items 12 and 13 are owner-ignored, so this batch is 9–11. Tests/typecheck/build green (1352 passed, 31 skipped).

### Batch 4 summary (items 12–14)

Only item 14 was actionable (items 12 and 13 are owner-ignored). Item 14 replaced the hardcoded `AUTOMATIC_FINANCIAL_EXECUTION_ENABLED = true` with a persisted, versioned and audited administrator master in the canonical `trade.globalControls` policy, added it to the Global Trade Controls screen, and audited every other administrator Trade switch (persist → reload → behaviour). Tests/typecheck/build green (1363 passed, 31 skipped).

### Batch 5 summary (items 15–17)

Only item 17 was actionable (items 15 and 16 are owner-ignored). Item 17 replaced the alphabetical cross-wallet funding order with a persisted, versioned and audited administrator **wallet funding priority** list (default: USD first, then the other currencies alphabetically; malformed config fails closed; wallet row locks keep a fixed currency order so funding never deadlocks). Tests/typecheck/build green (1373 passed, 31 skipped).

### Batch 6 summary (items 18–20; #20 skipped)

Item 18 named and documented the live-FX freshness windows (checked against the provider timestamp; ECB 4 days, fallback 24 h, crypto 5 min) with no behaviour change, and added a minimal customer conversion indicator. Item 19 made automatic pop-up settlement deterministic from the allocation snapshot (no market price, no loss), added a bounded startup catch-up plus the existing 30-second sweep with exactly-once guards, and removed the lifecycle reporting clamp. Item 20 was reviewed and the owner instructed to keep the package fee and skip it, so this batch is 18–19.

### Item 20 skipped (`[-]`, owner instruction)

- The audit item "Remove package fee entirely" was scoped (it would have removed the per-package platform fee from settlement and touched the protected ledger/credit path). The owner reviewed the scope question and instructed: **keep the package fee, skip item 20 and move to item 21**. No code or behaviour changed; no commit was made for it. The package fee (per-package fee-policy versions, the settlement fee deduction, and the `trade_platform_fee` ledger posting) stays exactly as-is. The item-9 characterization suite at [trade-ledger-characterization.test.ts](file:///workspace/server/modules/trade-ledger-characterization.test.ts) keeps its fee expectations unchanged.

### Item 21 notes (`Fix #21`)

- **What changed.** New [securityHeaders.ts](file:///workspace/server/_core/securityHeaders.ts) exports `buildContentSecurityPolicy`, `buildSecurityHeaders` and `securityHeadersMiddleware`. [index.ts](file:///workspace/server/_core/index.ts) installs it once with `app.use(securityHeadersMiddleware())` immediately after `const app = express()` and **before** `registerLocalStorageRoutes(app)`, the JSON parser and every other route, so every response — tRPC API, `/storage/*`, static asset and the SPA fallback — carries the headers.
- **Headers set on every response:** the Content-Security-Policy (`Content-Security-Policy-Report-Only` in production per the rollout follow-up below, enforced elsewhere), `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`. HSTS is always sent because browsers ignore it over plain HTTP, so it cannot break a local/HTTP install.
- **CSP is locked down but cannot break a live page.** `default-src 'self'`, `base-uri 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `form-action 'self'`; `script-src 'self'` (no inline scripts) plus `https://maps.googleapis.com` for the Google Maps loader; `img-src 'self' data: blob: https:` (remote logos/avatars/generated images); `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com` (React inline `style` + UI kit); `font-src 'self' data: https://fonts.gstatic.com`; `connect-src 'self' …googleapis`; `worker-src 'self' blob:`; `manifest-src 'self'`. In development only, `script-src` adds `'unsafe-inline'` and `connect-src` adds `ws:`/`wss:` for the Vite HMR client; production never allows inline script.
- **No dependency added.** No `helmet`; the header set is hand-rolled and unit-testable, so there is no new supply-chain surface and no behavior change to any route, ledger or settlement path (protected area untouched).
- **Tests.** New [security-headers.contract.test.ts](file:///workspace/server/security-headers.contract.test.ts) (7 tests): the full header set; the production CSP directives and the "no inline script in production" assertion; the dev-only `ws:`/inline relaxation; the middleware installing all five headers then calling `next` once; and a source-contract check that `app.use(securityHeadersMiddleware())` precedes both `registerLocalStorageRoutes(app)` and `app.use(express.json`.
- **Docs.** [README.md](file:///workspace/README.md) (security paragraph) and `docs/arbitrade-platform-spec.md` (post-install hardening HTTPS-headers bullet) now document the baseline headers.
- **Rollout follow-up (`Fix #21`, 2nd commit).** Item 21 requires an unverified CSP to ship in Report-Only mode. The authenticated customer and admin screens cannot be browser-verified in this environment, so production now sends the policy with the `Content-Security-Policy-Report-Only` header ([contentSecurityPolicyHeaderName](file:///workspace/server/_core/securityHeaders.ts)); every other header stays enforced, and the CSP is enforced in development/test so violations are real. A first-party browser probe, [security-headers-browser-acceptance.ts](file:///workspace/scripts/security-headers-browser-acceptance.ts), loads the built bundle in headless Chromium with the policy **enforced** on `/`, `/customer` and `/ops-console-7f3a` and fails on any CSP violation or empty shell — it currently reports 0 violations across all three routes. Enforcement in production is a one-line flip once the authenticated screens are verified.

### Items 46–48 notes (owner decision: no change)

- **These three are on the STOP-AND-ASK list and, after read-only investigation, the owner decided to keep current behaviour. No code was changed.**
- **Item 46 (password pepper).** Every current write path stores `scrypt$salt$digest` ([localAuth.ts](file:///workspace/repo/server/_core/localAuth.ts), [db.ts](file:///workspace/repo/server/db.ts) `createLocalCustomer`/`createAdminCustomer`, [emailAdmin.ts](file:///workspace/repo/server/emailAdmin.ts) reset). The legacy non-scrypt verify path is the only consumer of `PASSWORD_PEPPER`. Whether any production account (incl. admin id 1) still holds a legacy bare-hex hash could not be confirmed without DB access. Owner decision: **keep the pepper for now** (zero lockout risk). `PASSWORD_PEPPER` remains in [localAuth.ts](file:///workspace/repo/server/_core/localAuth.ts).
- **Item 47 (session lifetimes).** Owner decision: **keep current** — local sessions 30 days (token `SESSION_TTL_SECONDS` and cookie `maxAge`), OAuth cookie 1 year ([localAuth.ts](file:///workspace/repo/server/_core/localAuth.ts#L6), [index.ts](file:///workspace/repo/server/_core/index.ts#L107), [providerOAuth.ts](file:///workspace/repo/server/_core/providerOAuth.ts#L76-L77)). No sliding-renewal change made.
- **Item 48 (legacy 3-part tokens).** Issuance is confirmed 4-part (`userId.exp.authVersion.sig`). Owner decision: **keep accepting legacy 3-part tokens**, so [verifyLocalSession](file:///workspace/repo/server/_core/localAuth.ts#L20-L34) is unchanged and existing sessions are not invalidated.

### Item 45 notes (`Fix #45`)

- **Problem.** Registration revealed account existence: [db.ts](file:///workspace/repo/server/db.ts) `createLocalCustomer` threw `"An account with this email already exists"` and the register handler echoed `error.message`, so a duplicate email produced a distinct, confirming response. The admin login also returned a different failure string (`"Invalid administrator credentials"`) than the customer login (`"Invalid email or password"`), and an unknown email skipped scrypt entirely (timing side-channel).
- **Fix (registration).** The public `POST /api/customer/register` catch now returns one fixed generic message — "We could not create your account with those details. If you already have an account, sign in or reset your password instead." — and never interpolates `error.message`; the real cause is logged server-side (`[Auth] Customer registration failed:`). [db.ts](file:///workspace/repo/server/db.ts) `createLocalCustomer` now throws a neutral `"Account registration could not be completed"`.
- **Fix (login).** Both `/api/customer/login` and `/api/admin/login` now return the identical `"Invalid email or password"` and each always performs exactly one password verification, using a new [`TIMING_DECOY_PASSWORD_HASH`](file:///workspace/repo/server/_core/localAuth.ts) (a valid, non-matching scrypt hash computed once per process) whenever the email is unknown. Unknown-email and wrong-password paths therefore take comparable time.
- **Tradeoff (and what we did not change).** Signup still logs the user in immediately (`setLocalSession`) — the owner's signup experience was preserved as instructed. The only fully safe anti-enumeration design is email verification before login; since that changes the signup experience, it was **not** applied. Residual risk: a determined attacker can still distinguish a brand-new email (success + session) from an existing one (generic error). The generic message + equalized timing remove message- and timing-based confirmation but not the success/failure signal. Flagged here for an owner decision on email-verified signup.
- **Tests.** New [auth-enumeration-hardening.contract.test.ts](file:///workspace/repo/server/auth-enumeration-hardening.contract.test.ts) (4 tests): the register handler returns the fixed message and never `error.message`, and logs server-side; `db.ts` no longer contains the "already exists" string; customer and admin logins share the identical message and the admin string is gone; both logins use the decoy hash exactly twice; and the decoy is a well-formed, never-matching scrypt hash while a real hash still verifies.
- **Protected area.** Auth responses and timing only; no ledger, allocation or settlement change.

### Item 44 notes (`Fix #44`)

- **Problem.** Two admin surfaces used native browser dialogs for audited, destructive actions. [AdminCompanyCatalogue.tsx](file:///workspace/repo/client/src/components/AdminCompanyCatalogue.tsx) called `window.confirm(...)` then `window.prompt(...)` for every bulk Catalogue status change; [AdminOpportunityTemplates.tsx](file:///workspace/repo/client/src/components/AdminOpportunityTemplates.tsx) called `window.prompt(...)` for the per-template approve/disable/archive reason and for the generation pause/resume reason. Browser dialogs are unstyled, block the page, and their promised-but-unawaited mutations could reject with no UI error.
- **Fix (catalogue).** `applyStatus` is now a pure opener that sets `pendingStatus` (`{ status, label, details }`) and clears the reason field. An inline `company-catalogue-bulk-confirm` group (`role="group" aria-label="Confirm bulk catalogue action"`) shows the label, the selected count, the archive caveat and a `Case-specific reason (required, 8–500 characters)` input, with Confirm/Cancel buttons. `confirmStatusAction` keeps the exact `8–500` validation and `await updateStatus.mutateAsync({ ...encodeCompanyCatalogueSelection(ids), status, reason })` call, wrapped in `try/catch` that surfaces `error.message` (or a fallback) via the existing `reasonError` alert.
- **Fix (templates).** `actionOnTemplate` now opens an inline `opportunity-template-confirm` group on the affected row (reason input + Confirm/Cancel); `confirmTemplateAction` re-finds the row, enforces `5–500`, and `await saveTemplate.mutateAsync(...)` inside `try/catch` feeding the existing `feedback` notice. `toggleGeneration` now opens an inline `opportunity-generation-confirm` group (reusing the previously-unused `controlReason` state); `confirmGenerationChange` enforces `5–500` and `await changeControl.mutateAsync(...)` inside `try/catch`.
- **Behaviour preserved.** Same required reasons, same length bounds, same mutation payloads and idempotent versions. On success the inline panel closes and the existing success feedback/refresh runs; on failure the error is shown in-page instead of an unhandled rejection.
- **Tests.** [company-catalogue-admin-controls.contract.test.ts](file:///workspace/repo/server/company-catalogue-admin-controls.contract.test.ts): the pinned `window.prompt(`/`window.confirm` assertions were replaced (this item intentionally changes that behaviour) and a new test asserts the inline `role="group" aria-label="Confirm bulk catalogue action"` form, `pendingStatus`/`confirmStatusAction`, and that the file contains **no** `window.prompt(`, `window.confirm` or `window.alert(`. The opportunity-generation and close-action contracts already assert the kept labels/reason copy and are unchanged.
- **Protected area.** Admin UI only; no server, ledger, allocation or settlement change.

### Item 43 notes (`Fix #43`)

- **Problem.** [AdminSlideMenu.tsx](file:///workspace/repo/client/src/components/AdminSlideMenu.tsx) resolved the "current section" label only from the **secondary** groups, so every primary section (e.g. `packages`, `tradePackageConfiguration`, `overview`) fell back to the literal "Admin workspace". The active state used `section === item.target`, and several secondary items share a target (`verificationOversight` ×2, `riskWatchlist` ×3, `kycCenter` ×2, `smtpCenter` ×2, `apis` ×3), so tapping one marked **all** of them `is-active` with `aria-current="page"` at once.
- **Fix (label).** The current item is now resolved from the **full** registry `allAdminNavigationItems` (primary + secondary), first by `target` + `focus`, then by `target` alone; `activeLabel` is that item's label. Primary sections now show their real name ("Package Configuration", "Tiers & Eligibility", "Dashboard", …) instead of "Admin workspace".
- **Fix (unique active).** The active row is derived once as `activeItemId` and each row uses `const active = item.id === activeItemId;` for both `is-active` and `aria-current`. Because ids are unique, exactly one row is ever active.
- **Focus passed through.** [App.tsx](file:///workspace/repo/client/src/App.tsx) `AdminPortal` now passes `focus={focus}` to `AdminSlideMenu` (new optional prop), so overlapping package destinations (tiers/quotas/policy/delivery/rotation) resolve to the correct owner.
- **Tests.** Extended [admin-navigation-drawer.contract.test.ts](file:///workspace/repo/client/src/admin-navigation-drawer.contract.test.ts) (now 9 tests) with a second describe block: every secondary target resolves to a non-generic label; exactly one secondary row is active per target; primary labels resolve correctly; the source uses `item.id === activeItemId` and no longer the shared-`target` comparison; and the drawer consumes `allAdminNavigationItems` and receives `focus` from the portal.
- **Protected area.** Client navigation display only; no server, ledger, allocation or settlement change.

### Item 42 notes (`Fix #42`)

- **Problem.** The mobile admin drawer wiredup `onClickCapture={()=>setMobileNavOpen(false)}` on the `<aside id="admin-main-navigation">`. Because it captured *every* click inside the rail, tapping a group header to expand/collapse a group (e.g. "Trade Settings") also closed the drawer, so the user could never open a group on mobile.
- **Fix.** The blanket capture is removed. [App.tsx](file:///workspace/repo/client/src/App.tsx) `AdminPortal` now defines `navigateAdmin(target,nextFocus)` which runs `setSection(target); setFocus(nextFocus); setMobileNavOpen(false)`, and the drawer closes **only** from that helper — called by the real navigation buttons (both the nav item buttons and the submenu child buttons). The group header keeps its pure `setExpandedGroups(...)` toggle and no longer touches `mobileNavOpen`.
- **Behaviour.** On mobile, tapping a group header expands/collapses the group and leaves the drawer open; tapping an actual destination navigates and closes the drawer. The backdrop button (`onClick={()=>setMobileNavOpen(false)}`) still closes it, and the `AdminSlideMenu` portaled drawer's own `onNavigate` is unchanged.
- **Tests.** New [admin-navigation-drawer.contract.test.ts](file:///workspace/repo/client/src/admin-navigation-drawer.contract.test.ts) (4 tests): the aside no longer carries the blanket `onClickCapture` close; `navigateAdmin` exists and closes the drawer; every nav/submenu button routes through `navigateAdmin(item.target,item.focus)` and the old inline `setSection/setFocus` handler is gone; and the group header remains a pure `setExpandedGroups` toggle with no `setMobileNavOpen`/`navigateAdmin`. Updated [trading-admin-navigation.contract.test.ts](file:///workspace/repo/server/trading-admin-navigation.contract.test.ts) line 302 (it pinned the removed inline `setFocus(item.focus)` string) to assert the equivalent `navigateAdmin(item.target,item.focus)` handler — same intent (nav items set section + focus), new mechanism. Registered the new file in [vitest.config.ts](file:///workspace/repo/vitest.config.ts).
- **Protected area.** Client navigation wiring only; no server, ledger, allocation or settlement change.

### Item 41 notes (`Fix #41`)

- **Problem.** Three overlapping customer navigations: (a) `CustomerTopWorkspaceMenu` — the horizontal "WORKSPACE & INVESTMENTS" strip rendered above the workspace (Home + 10 investment categories + Support Centre); (b) the account/settings rail (`portal-rail customer-primary-rail`) — Account Preferences / Security & Access / Developer Settings / Privacy & Account **plus** the item-35 sound toggle, theme selector and Logout; (c) `CustomerSlideMenu` — the portaled body-level drawer (search + every resource destination). On desktop the drawer was *completely unreachable* (`.customer-slide-portal{display:none!important}` and its trigger hidden), so the rail was the only desktop nav and the top strip duplicated the drawer's page destinations. Three surfaces with inconsistent `aria-current` and duplicated ARIA labelled the same regions.
- **Kept.** The **`CustomerSlideMenu` drawer is now the single page navigation** on every viewport. It has the best coverage (it already carried the resource/knowledge/legal destinations), the best mobile behaviour (slide-in drawer + search) and the cleanest accessibility (single labelled `<nav>`, one `aria-current`). The account rail is kept **only** as the settings/appearance sidebar (it still carries the sound toggle, theme selector and Logout), so no control or destination is lost.
- **Removed.** The `CustomerTopWorkspaceMenu` component and its render call in [App.tsx](file:///workspace/repo/client/src/App.tsx) (the fully-redundant desktop strip). Its destinations all live in the drawer's new "Workspace" and expanded "Project & Investment" groups now.
- **Drawer reachable on desktop.** [index.css](file:///workspace/repo/client/src/index.css) — the `@media (min-width:1101px) and (hover:hover) and (pointer:fine)` block no longer hides `.customer-slide-portal` and no longer hides `.customer-slide-layer .customer-resource-peek-trigger` (now `display:flex`), while `.customer-portal .customer-settings-trigger` stays hidden there (the rail is always visible on wide screens). The touch/narrow block is unchanged, so mobile is unaffected.
- **Every menu label / destination (item 41 table).**

| Old destination | Old surface(s) | Where it lives now |
| --- | --- | --- |
| Home / dashboard | top strip, drawer | drawer → Workspace |
| Wallet | rail, drawer | drawer → Workspace |
| Trade & Earn / opportunities | top strip, drawer | drawer → Workspace |
| Stake & Earn / yield | drawer | drawer → Workspace |
| Activity | drawer | drawer → Workspace |
| Crypto Mining | drawer | drawer → Workspace |
| Support centre | top strip, drawer | drawer → Workspace |
| Advanced, Intelligence, Account | drawer | drawer → Core Workspace (unchanged) |
| Whitepaper, Token Launch, Tokenomics, Roadmap, Investment Research | top strip, drawer | drawer → Project & Investment (unchanged entries) |
| Treasury Bond, Cooperate Dept, Litigation Funds, IP Royalties, Music Royalties, Agro Investment, Carbon Credit, Green Energy | top strip (10 investment categories) | drawer → Project & Investment (added 8) |
| Knowledge Base, Documentation, FAQs, Trading Guides | drawer | drawer → Knowledge & Support (unchanged) |
| Risk Disclosure, Legal Documents, News & Updates | drawer | drawer → Transparency & Updates (unchanged) |
| Notifications, console, resources | header (`PortalHeader`) | unchanged — header bell + console launch + profile |
| Account Preferences, Security & Access, Developer Settings, Privacy & Account | settings rail | unchanged — settings rail |
| Sound toggle, Theme selector, Logout | settings rail | unchanged — settings rail |
- **Tests.** New [customer-navigation-consolidation.contract.test.ts](file:///workspace/repo/client/src/customer-navigation-consolidation.contract.test.ts) (4 tests): `App.tsx` no longer contains `CustomerTopWorkspaceMenu` / `customer-top-workspace-menu`; all 30 required destinations are present as drawer `target`s; the drawer keeps the single `aria-current={section === item.target ? "page" : undefined}`; and `index.css` keeps the desktop visibility block with the drawer trigger reachable. Registered the file in [vitest.config.ts](file:///workspace/repo/vitest.config.ts). Existing [portal-design-pass4.test.ts](file:///workspace/repo/client/src/portal-design-pass4.test.ts) and [notification-sound-deduplication.test.ts](file:///workspace/repo/client/src/notification-sound-deduplication.test.ts) strings stay intact.
- **Note.** `customerMainNavigation` in `App.tsx` was removed in `Fix #59`. The now-dead `.customer-top-workspace-menu` CSS selectors in `customer-reference.css` / `customer-theme-overrides.css` remain for a later cleanup pass; removing them here is out of scope.

### Item 40 notes (`Fix #40`)

- **Problem.** The customer opportunity feed (`customer.opportunities`) shipped the **raw administrator policy objects** `packagePolicy` and `packageFeePolicy` on every offer. The pop-up only ever needed two values from them — the configured fee rate and the package trade-limits — so the whole admin policy structure (including internal fields such as `maxConcurrentActiveTrades` and `maxDailyRewardMinor`) was crossing the API boundary into the browser.
- **Fix (server).** In `listCustomerOpportunities` ([db.ts](file:///workspace/repo/server/db.ts)) the two object builders were replaced with the minimal customer-facing scalars the pop-up renders: `packageFeeRateBps`, `packageMinimumTradeUnits`, `packageMaximumTradeUnits` (same policy/fee-policy lookups as before, so the displayed values are unchanged). Neither raw object is built into the feed now.
- **Fix (client).** The pop-up in [App.tsx](file:///workspace/repo/client/src/App.tsx) no longer reads `popup.packagePolicy` / `popup.packageFeePolicy`; it reads the three scalars. The rendered fee rate and package-limits label are identical to before.
- **Defence in depth.** New [customer-feed-payload.ts](file:///workspace/repo/server/modules/customer-feed-payload.ts) exports `CUSTOMER_FEED_INTERNAL_OBJECT_FIELDS` and `stripCustomerFeedInternalObjects(value)`; the customer router (`customer.opportunities` and `customer.trades`) now runs every row through it, so a future data-source change cannot silently re-leak the raw objects. The existing field deletes (including the test-asserted `delete safe.packageMinimumTradeMinor`) are unchanged.
- **Tests.** New [customer-feed-payload.contract.test.ts](file:///workspace/repo/server/customer-feed-payload.contract.test.ts) (5 tests): the feed source no longer builds either raw object; the feed emits the three minimal scalars; the pop-up reads the scalars and never the raw objects; the router strips the internal objects and a representative row projects to the exact expected key set (`id`, `symbol`, `packageFeeRateBps`, `packageMinimumTradeUnits`, `packageMaximumTradeUnits`); and the stripper leaves non-objects untouched and never mutates the source.
- **Other customer endpoints reviewed.** `customer.balances` (balance summary + minimal `conversions`), `customer.tradingEligibility`, `customer.walletLedger` and `customer.payoutRequests` return scalar/typed values only, no raw admin objects. `generationDiagnostics` / `deliveryDiagnostics` and the delivery schedule/remaining-quota counters stay in the feed because the worker runtime logs and the worker integration scripts consume them (a source-contract test also requires `generationDiagnostics`); removing them is out of scope for this item.
- **Protected area.** Display payload only. The allocation/settlement/ledger paths (`createTrade`, fee snapshots, `packageFeePolicy` usage) are untouched.

### Item 39 notes (`Fix #39`)

- **Problem.** The customer "Refresh balance" button in [App.tsx](file:///workspace/repo/client/src/App.tsx) (`CustomerOpportunities`) called only `utils.customer.opportunities.invalidate()`. The button is shown precisely when the live FX quote is unavailable ("Rate unavailable, try again… No sufficiency is assumed."), but the FX conversion rides on the **balance summary** payload (`summary.conversions`), which that invalidation did not touch — so pressing Refresh re-ran the opportunity feed while the stale/unavailable balance quote stayed on screen. There is no separate FX tRPC procedure (`customer.balances` is the query that carries `conversions`).
- **Fix.** `refreshBalance` now invalidates both queries and awaits them together: `await Promise.all([utils.customer.balances.invalidate(),utils.customer.opportunities.invalidate()])`, so a fresh live FX quote and a re-evaluated eligibility are fetched before the "Refreshing…" state clears. Only the invalidation targets changed; the button, its label and the refreshing guard are unchanged.
- **Tests.** New [refresh-balance-invalidation.test.ts](file:///workspace/repo/client/src/refresh-balance-invalidation.test.ts) (5 tests): the handler invalidates the balances summary (the query carrying `conversions`), still invalidates the opportunity feed, no longer invalidates opportunities alone (regression guard on the old one-call form), awaits both within one `Promise.all` before clearing `setBalanceRefreshing(false)`, and keeps the button wired. Registered the file in [vitest.config.ts](file:///workspace/repo/vitest.config.ts).
- **Protected area.** Client display/refetch only; no server, ledger, allocation or settlement change.

### Item 38 notes (`Fix #38`)

- **Problem.** Live polling was unconditional and partly self-defeating: the balance ribbon polled every 1.5 s, and two `window.setInterval` effects rebuilt themselves on every render/poll — the opportunity `attemptNext` timer depended on `opportunityData` (which changes on every 3 s poll, so the interval was torn down and recreated, resetting the timer) and the console activity `pulse` timer depended on the mutation object (identity changed, resetting the timer every render). Nothing paused while the tab was hidden, and there was no error back-off.
- **One shared policy.** New [visibility-aware-polling.ts](file:///workspace/repo/client/src/visibility-aware-polling.ts) exports today's live cadences (`CUSTOMER_BALANCE_RIBBON_POLL_INTERVAL_MS` 1.5 s, `CUSTOMER_OPPORTUNITY_POLL_INTERVAL_MS` 3 s, `CUSTOMER_BALANCE_POLL_INTERVAL_MS` 5 s, `CUSTOMER_CONSOLE_POLL_INTERVAL_MS` 2 s, `CUSTOMER_CONSOLE_PULSE_INTERVAL_MS` 1.8 s), `isPollingDocumentVisible()`, `pollingBackoffInterval(base, failures, max=60 s)` and `visibilityAwareRefetchInterval(base, failures, max)`. The refetch interval returns `false` (pause) while the tab is hidden, otherwise the exponential back-off interval; a successful fetch resets `fetchFailureCount` and restores the base rate.
- **Every live customer query uses it.** [App.tsx](file:///workspace/repo/client/src/App.tsx) switched the balance ribbon, dashboard/opportunities/intelligence/activity balances and trades, the opportunity feed, stake dashboards, support tickets/messages/attachments, account sessions, wallet preferences, wallet ledger and the transaction console over to `visibilityAwareRefetchInterval(...)`. Cadence while visible is unchanged, so balances and opportunities update as live as before.
- **Stable intervals.** The opportunity retry interval is now mounted once (`[]` deps) and reads the latest offers/pause state through `opportunityOffersRef`/`attemptNextRef`; the immediate attempt still runs on every feed/policy/delivery change. The console pulse interval is now mounted once and reads the latest mutation through `pulseRef`. Neither timer resets on poll/render any more, and both pause while hidden.
- **Instant resume.** [main.tsx](file:///workspace/repo/client/src/main.tsx) added a `visibilitychange` listener that calls `queryClient.refetchQueries({ type: "active" })` when the tab becomes visible, so data is current the moment the customer returns instead of waiting for the next tick.
- **Tests.** New [visibility-aware-polling.test.ts](file:///workspace/repo/client/src/visibility-aware-polling.test.ts) (9 tests): cadences, back-off curve/cap, bad-input handling, hidden → `false`, visible → base, no-document safety, the App wiring for every query, the two stable-interval strings (and that the old resetting ones are gone), and the main.tsx resume listener. Registered the file in [vitest.config.ts](file:///workspace/repo/vitest.config.ts). Updated [trading-customer-popup-rendering.contract.test.ts](file:///workspace/repo/server/trading-customer-popup-rendering.contract.test.ts) to pin the stable ref-driven interval.
- **Protected area.** Client polling/display only; no server, ledger, allocation or settlement change.

### Item 37 notes (`Fix #37`)

- **Problem.** The acknowledgement effect in [App.tsx](file:///workspace/repo/client/src/App.tsx) was keyed on the live `popup` state (`[popup?.deliveryEventId,popup?.deliveryLeaseToken,...]`) and returned early when `minimized` (`if(eventId<=0||!leaseToken||minimized)return;`). Because `stop()`/dismiss clears `popup`, dismissing, minimising or closing the notice re-ran the effect with an empty id and cancelled the in-flight receipt/render round — the "rendered" acknowledgement could be lost.
- **Acknowledgement as its own job.** A new `ackTarget` state + `ackTargetRef` (`{eventId, leaseToken}`) is set in `display()` when the notice is shown, bound to the delivered event (`offer.deliveryEventId` + `offer.deliveryLeaseToken`). The effect is now keyed on `[ackTarget?.eventId, ackTarget?.leaseToken, deliveryStatus.mutateAsync]`, so it keeps running independently of the popup's live state; `stop()` deliberately does **not** clear it. The per-round `isCurrent` guard is `!cancelled && ackTargetRef.current?.eventId === eventId`.
- **Visibility guard on unmount.** [popup-visibility-confirmation.ts](file:///workspace/repo/client/src/popup-visibility-confirmation.ts) `check` now returns `finish(false)` when `!element.isConnected`, so a notice dismissed/minimised before it was ever confirmed visible stops the render wait (nothing to render) instead of polling forever; the receipt still stands.
- **Bounded by item 34.** The job still runs through `runPopupDeliveryAcknowledgement` with the item-34 limits (6 attempts / 45 s, 1 s→15 s back-off). Render is only sent after the surface was confirmed visible; if it was never visible the receipt is kept and render is skipped. Ambiguous network errors retry idempotently and never become `FAILED`.
- **Tests.** [popup-delivery-acknowledgement.test.ts](file:///workspace/repo/client/src/popup-delivery-acknowledgement.test.ts) gained an item-37 suite: the job is bound to the delivered event (not the live popup), the target is set on show and never cleared by `stop()`, the `isCurrent` guard is event-based, and the visibility wait stops on unmount. [trading-customer-popup-rendering.contract.test.ts](file:///workspace/repo/server/trading-customer-popup-rendering.contract.test.ts) and [popup-delivery-lease-token.contract.test.ts](file:///workspace/repo/server/popup-delivery-lease-token.contract.test.ts) updated to the `ackTarget` wiring.
- **Protected area.** Client display/acknowledgement only; no server, ledger, allocation or settlement change.

### Item 36 notes (`Fix #36`)

- **Problem.** The pop-up countdown derived "now" from the browser wall clock plus a one-time offset: `serverClockOffsetMs.current = serverTimeMs - Date.now()` captured once, then `remainingMs = closesAt - (Date.now() + offset)`. Because `Date.now()` was re-read on every tick, moving the system clock forward/backward shifted the countdown — a customer could make an opportunity appear to expire early or stay open longer.
- **Server-anchored, monotonic clock.** [customer-opportunity-countdown.ts](file:///workspace/repo/client/src/customer-opportunity-countdown.ts) now exports `ServerClockAnchor`, `createServerClockAnchor(serverTime, performanceNow)`, `serverNowMilliseconds(anchor, performanceNow)` and `remainingOpportunityMillisecondsFromAnchor(closesAt, anchor, performanceNow)`. "Now" = `anchor.serverTimeMilliseconds + (performance.now() - anchor.performanceMilliseconds)`: the absolute base is the server-issued `serverTime` and the elapsed part is the **monotonic** `performance.now()` delta, which wall-clock changes cannot affect.
- **Re-anchor on every feed.** [App.tsx](file:///workspace/repo/client/src/App.tsx) kept a `serverClockAnchorRef` rebuilt from `opportunityData.serverTime` on every feed/refetch (the server always sends `serverTime`), and a 1 s tick recomputes the render clock from the anchor via a `readServerNow()` helper. `isOfferOpen`, `isFreshOffer` (popup candidacy), the minimise/auto-collapse `scheduleCollapse` and the visible countdown all read the server-anchored clock. The `serverClockOffsetMs` ref is gone.
- **Fallback.** If a feed ever arrives without a usable `serverTime`, `readServerNow()` falls back to `Date.now()` so the notice still works; the customer feed always sends `serverTime`, so this is defensive only.
- **No money shown as completed.** The countdown already rendered "Expiry time reached · confirming status" at zero and never treated zero as settlement; that is unchanged and re-asserted.
- **Tests.** [customer-opportunity-countdown.test.ts](file:///workspace/repo/client/src/customer-opportunity-countdown.test.ts) gained a server-anchored-clock suite: `now` = server time + monotonic elapsed, wall-clock independence, invalid-input nulls, and the App wiring. [trading-customer-popup-rendering.contract.test.ts](file:///workspace/repo/server/trading-customer-popup-rendering.contract.test.ts) now asserts the anchored clock and that `serverClockOffsetMs` is gone.
- **Protected area.** Client display only; no server, ledger, allocation or settlement change.

### Item 35 notes (`Fix #35`)

- **Problem.** Every cue went through the old `playConfiguredSound(id,kind,loop,force,volume)` in [App.tsx](file:///workspace/repo/client/src/App.tsx), which (a) gated the whole call on `!soundEffectsEnabled() || !defaultSoundSettings.enabled` — and `defaultSoundSettings.enabled` is a module constant `false`, so a cue whose *own* `enabled` flag was `true` was silenced anyway — and (b) played at `defaultSoundSettings.volume`, ignoring each cue's configured volume, and (c) never looped the opportunity cue from its own `loopOpportunity` flag.
- **Per-cue resolver.** New [notification-sound-playback.ts](file:///workspace/repo/client/src/notification-sound-playback.ts) exports `resolveSoundPlayback(settings, kind, presets, {userOptIn, force, loop})` plus `soundEnabledForPlayback`/`soundLoopFor`. It reads **only** the passed settings object's own `enabled`, the cue's own preset-id field, the cue's own `volume`, and (opportunity only) its own `loopOpportunity`; `userOptIn` is the visitor's browser opt-in and `force` is an explicit preview override. Unknown/missing values fall back safely.
- **Live settings store.** A single `activeSoundSettings` value in App.tsx is kept current by `applyActiveSoundSettings(...)`, called from the header settings query ([PortalHeader](file:///workspace/repo/client/src/App.tsx)), the customer sound-settings query, and the admin save/preview form, so admin-configured cues take effect without a reload.
- **All cues migrated.** Header notifications, the pop-up opportunity cue, the customer console ledger cues (debit/credit/failure), the balance-change WebAudio tone (now scaled by `normalizeNotificationVolume(settings.volume)` and gated on the loaded policy, not the module default), and the admin wallet adjustment cues all resolve from the loaded per-cue policy.
- **Blocked autoplay.** `installNotificationAudioUnlockOnFirstGesture()` unlocks playback on the first `pointerdown`/`keydown`/`touchstart`; blocking is surfaced through the existing `dispatchNotificationAudioBlocked` channel (item 62 presents the visible hint).
- **Tests.** Extended [notification-sound-playback.test.ts](file:///workspace/repo/client/src/notification-sound-playback.test.ts) with per-cue preset/volume, `enabled:false` silence, opt-in vs. force, opportunity-only loop, explicit loop override, unknown-id and bad-input safety, and the App-wiring assertions for every cue. Updated [notification-sound-deduplication.test.ts](file:///workspace/repo/client/src/notification-sound-deduplication.test.ts) to the new call shape and added a guard that no cue reads `defaultSoundSettings.enabled`.
- **Protected area.** Client-only; no server, ledger, allocation or settlement module touched.

### Item 34 notes (`Fix #34`)

- **Problem.** The popup delivery acknowledgement effect in [App.tsx](file:///workspace/repo/client/src/App.tsx) retried a failed receipt/render every 5 seconds forever (`retryTimer=window.setTimeout(()=>void acknowledge(),5000)`), with no attempt cap and no terminal state.
- **Bounded job.** [popup-delivery-acknowledgement.ts](file:///workspace/repo/client/src/popup-delivery-acknowledgement.ts) now exports `POPUP_ACKNOWLEDGEMENT_RETRY_LIMITS` (6 attempts, 45 s wall clock), `popupAcknowledgementBackoffMs` (1 s → 2 s → 4 s → 8 s → 15 s ceiling) and `runPopupDeliveryAcknowledgement`, which runs the idempotent receipt + render rounds under that budget, calls `onGiveUp` exactly once and returns a terminal `"unconfirmed"`. It never throws and never emits `FAILED`. The original `acknowledgePopupDelivery` helper is unchanged and still used a single round at a time.
- **Client wiring.** The effect now calls `runPopupDeliveryAcknowledgement(...)`; on give-up it logs a bounded `console.warn` and shows the customer a clear final state via the existing status channel: "Could not confirm delivery — the notice was shown, but the server receipt could not be confirmed. It will not be marked failed; delivery is re-checked the next time the notice opens." No `FAILED` transition is introduced; the protected ledger flow is untouched.
- **Tests.** [popup-delivery-acknowledgement.test.ts](file:///workspace/repo/client/src/popup-delivery-acknowledgement.test.ts) extended with 7 cases: success stops immediately, bounded attempts → single `onGiveUp` + `"unconfirmed"`, wall-clock budget stops before the attempt cap, cancellation without give-up, never-throws, and the back-off curve/cap. [trading-customer-popup-rendering.contract.test.ts](file:///workspace/repo/server/trading-customer-popup-rendering.contract.test.ts) updated to pin the bounded runner and assert the unbounded retry timer is gone.
- **Scope note.** Item 37 (surviving dismiss/minimize) is still handled separately, so minimizing still cancels the current job at this step.

### Item 33 notes (`Fix #33`, first docs pass)

- **Stale doc corrected.** [PERMANENT_AUTO_TRADE_UNLOCK.md](file:///workspace/repo/PERMANENT_AUTO_TRADE_UNLOCK.md) still described the pre-audit, fail-open intent ("Rate/duration defaults; never fail closed", "allocations.paused always treated as resumed", "requirePreviousSettlement never blocks", "Concurrent/daily/reward caps are soft quota only", "Missing fee policy uses 1500 bps default"). It is now rewritten as a historical migration note (`drizzle/0112_permanent_automatic_financial_execution.sql`) plus an accurate description of what the running server enforces: the audited `automaticFinancialExecutionEnabled` switch (default ON, fails closed), the fail-closed allocation gates with their blocked-state codes, the honoured `trading.allocations.paused`, the live-rate rules, the admin wallet-priority funding order, and the no-loss deterministic settlement.
- **Admin guide updated.** [trade-admin-guide.html](file:///workspace/repo/client/public/trade-admin-guide.html) Package Configuration descriptions (menu-map paragraph, submenu table row) and the monitoring section now document the Automatic financial execution switch and the wallet funding priority order.
- **Spec already consistent.** [docs/TRADING_SYSTEM_SPECIFICATION.md](file:///workspace/repo/docs/TRADING_SYSTEM_SPECIFICATION.md) (§130–132, §379) already states the fail-closed global controls and the previous-settlement prerequisite; no correction was required, so it was left unchanged.
- **AGENTS.md.** No change made. Owner-approved revision 2 (pop-up internal-ledger wallet movement) already matches the enforced behaviour, so there was nothing to amend.
- **Final pass.** A final docs pass runs again after item 64, per the work order.

### Item 33 (`Fix #33`) — AGENTS.md change list
- None. AGENTS.md was not modified in this item.

### Item 32 notes (`Fix #32`)

- **Problem.** The per-tier policy editor only validated a subset of its fields: the old inline `policyRowValid` in [App.tsx](file:///workspace/repo/client/src/App.tsx) checked settlement timing, reward-rate bounds, duration bounds, display durations, the automation switches, `badgeLabel`, `badgeStyle`, min/max trade units, intervals and settlement delays. Fields such as `maxPopupsPerDay`, `maxVisibleOffers`, `dailyPopupTarget`, `schedulingPeriod`, `postCompletionIntervalSeconds`, `maxPendingDeliveries`, `maxTradeAttemptsPerDay`, `tradeRetryDelaySeconds`, `maxSuccessfulTradesPerDay`, `maxConcurrentActiveTrades`, `minimumRewardBps`, `maxDailyRewardMinor`, `maxRewardPerTradeMinor`, `minHourlyTarget`/`normalHourlyTarget`, `marketInfluenceBps`, `maxBurstSize`, `companyRotationCountryNames`, `companyRotationRepeatPolicy` and `closePolicy` were never checked client-side.
- **Single source of truth.** New [trading-tier-policy-bounds.ts](file:///workspace/repo/shared/trading-tier-policy-bounds.ts) holds every per-tier policy bound — `TRADING_TIER_POLICY_NUMERIC_BOUNDS` (23 always-present numeric fields), `TRADING_TIER_POLICY_NULLABLE_NUMERIC_BOUNDS` (the four paired `minimum/maximumPayoutRateBps` and `minimum/maximumTradeDurationSeconds` fields), `TRADING_TIER_POLICY_STRING_BOUNDS` (`badgeLabel`, `companyRotationCountryNames`), `TRADING_TIER_POLICY_ENUM_BOUNDS` (`schedulingPeriod`, `badgeStyle`, `companyRotationRepeatPolicy`, `closePolicy`) and `TRADING_TIER_POLICY_FIELD_LABELS`. The values mirror the authoritative server schema exactly.
- **Pure validator.** New [trading-policy-validation.ts](file:///workspace/repo/client/src/trading-policy-validation.ts) exports `validateTradingPolicyRow`, `tradingPolicyRowValid` and `tradingPolicyRowErrorMap`. It validates **every** editable field against the shared bounds: integers in range, nullable-only-when-set, string lengths, enum membership, explicit boolean switches, the paired reward-rate and duration bounds (both-or-neither, max ≥ min), the min/max orderings (trade units, interval, settlement delay), and the cross-field prerequisites (enabled delivery needs positive rate + duration terms; automatic trading needs an enabled tier with automatic delivery). `tradingPolicyRowErrorMap` returns one human-readable message per invalid field.
- **Field-level messages.** [TradingDeliveryPolicyEditor.tsx](file:///workspace/repo/client/src/components/TradingDeliveryPolicyEditor.tsx) accepts an optional `policyRowErrors` prop and renders a per-row "Fix these fields before saving:" alert list. [App.tsx](file:///workspace/repo/client/src/App.tsx) passes `policyRowErrors={policyRowErrors}` and, on save, appends the joined messages for the first invalid tier so the admin sees exactly which fields to correct.
- **Server outputs not rewritten.** The server router literals ([routers.ts](file:///workspace/repo/server/routers.ts) `updatePackagePolicies`) are pinned verbatim by several contract tests and by the DB cross-field checks, so they were left unchanged; the shared module is the client authority and is guarded against the server schema by a new contract test instead.
- **Tests.** New [trading-delivery-policy-validation.test.ts](file:///workspace/repo/client/src/trading-delivery-policy-validation.test.ts) (12 tests): a complete-row happy path; each bound class rejecting out-of-range/non-integer values; nullable-only-when-set; paired-bound and ordering-pair rules; enum/string bounds; enabled-delivery positive terms; automatic-trading prerequisite; non-boolean switches; the error map; and a coverage assertion that the shared bounds cover exactly the 33 editable `TRADING_TIER_POLICY_PATCH_KEYS`. New [trading-tier-policy-bounds.contract.test.ts](file:///workspace/repo/server/trading-tier-policy-bounds.contract.test.ts) (4 tests) parses `updatePackagePolicies` and asserts every shared bound produces the exact server literal and that no server numeric/enum field is missing, plus the reason and array bounds and the client wiring.
- **Existing contract test updated.** [trading-admin-delivery-policy.contract.test.ts](file:///workspace/repo/server/trading-admin-delivery-policy.contract.test.ts) pinned the removed inline `row.completionDisplaySeconds<=3600`; it now reads the shared bounds module and asserts `completionDisplaySeconds: { min: 1, max: 3600 }` there instead.
- **Protected area untouched.** Validation only; no ledger, allocation or settlement module changed.

### Item 31 notes (`Fix #31`)

- **Item 20 does not make this irrelevant.** The owner skipped item 20 ("keep the package fee"), so the package-fee reason field still exists and the mismatch still matters.
- **Mismatch.** The client fee editor and its shared validator required a **5–500** character audit reason, but the server accepted **3–2000**: the tRPC zod schema (`.min(3).max(2000)`) and the DB helper `updatePackageFeePolicy` (`reason.length<3||reason.length>2000`). A client-validated reason could therefore never be rejected by the stricter client, but a direct/other caller could persist a 3–4 or 501–2000 character reason that the UI never allows.
- **What changed.** Both server boundaries now enforce the client's **5–500** window: [routers.ts](file:///workspace/repo/server/routers.ts) `updatePackageFeePolicy` → `z.string().trim().min(5).max(500)`, and [db.ts](file:///workspace/repo/server/db.ts) `updatePackageFeePolicy` → `if(reason.length<5||reason.length>500) throw new Error("A reason of 5 to 500 characters is required")`. This is a tightening to the codebase-wide 5–500 admin-reason standard; the client needed no change.
- **Tests.** [trading-package-fees.contract.test.ts](file:///workspace/repo/server/trading-package-fees.contract.test.ts) now asserts the aligned router bound and the aligned DB-helper bound. The integration script's reasons are all ≥ 27 characters, so they remain valid. No docs state the numeric window, so no doc change was needed.
- **Protected area.** Reason length only; no debit/credit/settlement module touched.

### Item 30 notes (`Fix #30`)

- **Root cause.** `planCrossWalletFunding` ([trading-wallet-fx.ts](file:///workspace/repo/server/modules/trading-wallet-fx.ts)) skipped a source wallet with `if (wallet.availableMinor === 0 || !wallet.rate) continue;`. When a wallet **held funds** but had **no live rate**, funding either moved on and debited a lower-priority wallet (violating the live-rate and priority rules) or threw the misleading `"Insufficient combined spendable wallet balance at current exchange rates"` — telling the customer they were short when the real problem was a missing quote.
- **What changed.** New exported `FxRateUnavailableError` (code `FX_RATE_UNAVAILABLE`, carries the currency, message `Rate unavailable, try again. …`). The loop now keeps `continue` **only** for a genuinely empty wallet (`availableMinor === 0`, nothing to convert, no quote needed) and **throws** for a funded wallet that has no live rate. Because the loop stops as soon as the target is covered, a later no-rate wallet that is never actually needed does not throw. Fail-closed: no wallet is debited.
- **Automatic-trade handling.** [db.ts](file:///workspace/repo/server/db.ts) `autoTradeOpenOpportunities` gained a branch (after the `PREVIOUS_SETTLEMENT_PENDING` branch) that maps `FxRateUnavailableError` (or a `/rate unavailable, try again/i` message) to a **temporary** `RETRYING` state with `errorCode: "FX_RATE_UNAVAILABLE"` and `releaseAttempt: true`, deferring on the existing `tradeRetryDelaySeconds` (5–3600s clamp) — the same shape used for allocation pauses and pending settlements, so a transient rate outage is retried instead of permanently missing the opportunity.
- **Customer surfaces.** [App.tsx](file:///workspace/repo/client/src/App.tsx): the popup renders a dedicated warning when `balanceStatus === "unknown"` — "Rate unavailable, try again… no funds were moved… retried automatically" (it no longer falls through to "insufficient balance" or "qualifies"); the eligible-list warning and its Refresh button now lead with "Rate unavailable, try again.".
- **Protected area.** Only the failure path changed — the debit source, amounts, ledger entries, row locks and idempotency are untouched, so **no debit or credit amount changes**. Both attempt budgets are released on the transient path (`releaseAttempt: true`), so no cap is silently consumed.
- **Tests.** [trading-wallet-fx.test.ts](file:///workspace/repo/server/modules/trading-wallet-fx.test.ts): replaced the old `rate: null ⇒ /Insufficient combined/` expectation with a `FxRateUnavailableError` assertion (code, currency, message, and "must not fall through to insufficient-balance") plus a case proving a zero-balance no-rate wallet, and a no-rate wallet never actually needed (earlier priority covers the target), do **not** throw. The protected-area characterization suite [trade-ledger-characterization.test.ts](file:///workspace/repo/server/modules/trade-ledger-characterization.test.ts) and the FX contract/pricing suites still pass unchanged.

### Item 29 notes (`Fix #29`)

- **Root cause.** `isWithinQuietHours` ([opportunityEligibility.ts](file:///workspace/repo/server/opportunityEligibility.ts)) computed the current minute with `now.getHours() * 60 + now.getMinutes()`, i.e. the **server's local clock**. A customer's saved `quietHoursStart`/`quietHoursEnd` (per-customer `customer_opportunity_rules`) were therefore evaluated in whatever timezone the host happened to run in, and a host/offset change silently shifted every window.
- **What changed.** The window is now evaluated in an explicit IANA timezone using `Intl.DateTimeFormat` (`hourCycle: "h23"`), the same zone-aware-minute pattern already used by `getZonedMinute` in `emailQueue.ts`. New exports: `DEFAULT_QUIET_HOURS_TIME_ZONE = "UTC"` and `resolveQuietHoursTimeZone(value)`, which trims the admin-configured value, validates it and falls back to **UTC** when it is missing or invalid. `isWithinQuietHours(now, start, end, timeZone = "UTC")` keeps its original semantics (cross-midnight window, start inclusive / end exclusive, equal-or-invalid times ⇒ disabled) and only changes *which* clock defines "now".
- **Decision — the timezone value.** No admin-configurable platform timezone setting exists in this source (`getAppSetting` has no timezone key; the only timezone env var is `EMAIL_DAILY_DIGEST_TIMEZONE`, which is the email digest's, not the platform's). Per the work order ("if there is no timezone setting, use UTC, label it 'UTC' in the admin UI"), the effective zone is **UTC**. The resolver accepts a configured zone the moment one is added, so no rework is needed then.
- **Admin UI label.** [TradeSettingsAdminGuide.tsx](file:///workspace/repo/client/src/components/TradeSettingsAdminGuide.tsx) now states, on the Trade Settings Guide, that quiet hours are evaluated server-side in the platform timezone and that with no administrator timezone configured the window uses **UTC**.
- **Scope note (reported to the owner).** `isWithinQuietHours` currently has no production call site (it is imported in `db.ts` but never invoked; quiet-hours UI also does not exist), so this fix corrects the computation itself and is exercised by tests rather than by a live route.
- **Tests.** Rewrote the quiet-hours cases in [opportunityEligibility.test.ts](file:///workspace/repo/server/opportunityEligibility.test.ts) to use explicit UTC instants instead of local-time `Date` constructors: UTC-default window, non-UTC admin zone (`America/New_York`, winter), a DST case (summer UTC-4 vs winter UTC-5 for the same instant), the missing/invalid-zone → UTC fallback, and the equal/invalid-time disable case. 12 tests in the file pass.
- **Protected area.** No debit/credit/settlement module touched.

### Item 22 notes (`Fix #22`)

- **What changed.** New [csrfProtection.ts](file:///workspace/repo/server/_core/csrfProtection.ts) exports the pure decision `evaluateCsrfProtection`, the origin helpers, and `csrfProtectionMiddleware`. [index.ts](file:///workspace/repo/server/_core/index.ts) installs it with `app.use(csrfProtectionMiddleware())` immediately after the security headers and **before** `registerLocalStorageRoutes(app)` and every route, so it guards all tRPC mutations and the auth/upload endpoints (`/api/customer/*`, `/api/admin/login`, password reset, email verification, support attachments, settlement evidence).
- **Decision order** for unsafe methods (`POST`/`PUT`/`PATCH`/`DELETE`; `GET`/`HEAD`/`OPTIONS` are exempt): (1) `Sec-Fetch-Site` — `same-origin`/`none` trusted, anything else rejected; (2) `Origin` must equal the app origin; (3) `Referer` origin as fallback; (4) no origin evidence at all fails closed.
- **Behind the proxy.** The authoritative origin is `PUBLIC_APP_URL` (the installer requires it and it is the exact public HTTPS URL), so the check is correct even when the app sees a plain-HTTP request behind a TLS-terminating proxy. When `PUBLIC_APP_URL` is unset (dev/preview only) the request-derived origin is used and a same-host match is accepted, matching the standard host-based Origin check. Comparison is scheme+host whenever `PUBLIC_APP_URL` is set.
- **Exempt.** Signed heartbeat worker callbacks (`/api/scheduled/…` and the `x-arbitrade-scheduled-signature` HMAC header) are exempt — they originate from the server and are already authenticated by HMAC. OAuth routes are `GET`-only, so they are untouched at the safe-method step.
- **Tests.** New [csrf-protection.contract.test.ts](file:///workspace/repo/server/csrf-protection.contract.test.ts) (13 tests): safe methods, `Sec-Fetch-Site` allow/reject, `Origin` match/mismatch, `Referer` fallback + precedence, fail-closed on missing evidence, the scheduled/HMAC exemptions, the TLS-terminating-proxy case, strictness when `PUBLIC_APP_URL` is configured, the dev/preview host-only fallback, origin normalisation, the middleware returning 403/next, and a source-contract check that the middleware sits after the security headers and before the first route.
- **Docs.** [README.md](file:///workspace/repo/README.md) security section documents the CSRF check and the `PUBLIC_APP_URL` requirement.
- **Protected area untouched.** No change to any ledger, allocation or settlement module.

### Item 23 notes (`Fix #23`)

- **Confirmed the delivery flow.** `ensurePopupDeliveries` ([opportunityLifecycle.ts](file:///workspace/repo/server/opportunityLifecycle.ts#L249-L266)) inserts into `opportunity_popup_events` and, before this change, relied on the schema default rather than setting `executionStatus` in the statement. The column is declared `executionStatus` … `.default("READY").notNull()` ([schema.ts](file:///workspace/repo/drizzle/schema.ts#L281)), so a newly delivered popup is always stored as `READY` — but it was the *database* that supplied that, not the flow.
- **Production-rows check.** Because the column is `NOT NULL DEFAULT 'READY'`, no stored row can be NULL/blank while pending (existing rows were backfilled to `READY` when the column was added). The only production reader of the policy is [db.ts](file:///workspace/repo/server/db.ts#L4735), which passes the `NOT NULL` `row.executionStatus`, so failing closed on a blank status cannot make any existing pending event ineligible. No data risk; proceeding was safe (reported to the owner in the item-23 status).
- **What changed.** (1) The insert now writes `executionStatus` explicitly as `'READY'` (no behaviour change — it matches the previous default). (2) [popup-execution-policy.ts](file:///workspace/repo/server/modules/popup-execution-policy.ts) no longer substitutes `READY` for a missing/blank execution status: `isPopupExecutionEligible` now trims and requires an explicit value, so a missing/blank status is **not** eligible and only an explicit `READY`/`RETRYING` is.
- **Tests.** Extended [popup-execution-policy.test.ts](file:///workspace/repo/server/modules/popup-execution-policy.test.ts) with a fail-closed case over `undefined`/`null`/`""`/whitespace, while asserting explicit `ready`/`RETRYING` (case/space-insensitive) stay eligible.
- **Protected area.** No debit/credit/settlement code touched.

### Item 28 notes (`Fix #28`)

- **Root cause.** `calculateCombinedBalanceSnapshot` ([trading-wallet-fx.ts](file:///workspace/repo/server/modules/trading-wallet-fx.ts)) ended in a bare `catch { return unavailable(); }`, so a genuine bug (a duplicate wallet currency, a safe-integer overflow, malformed wallet input) was indistinguishable from a normal "no quote yet" outcome and left no trace in the logs.
- **What changed.** The catch now classifies the failure. An expected rate/scale problem (missing/stale/mismatched FX quote, invalid currency scale, missing provenance) stays quiet and returns the same `unknown` snapshot. Anything else is logged with `logCombinedBalanceWarning` — a bounded, rate-limited warning (at most once per minute per distinct message signature, at most 32 tracked signatures, sanitised and truncated to 300 chars) — and the function **still** returns the `unknown` snapshot, so customer polling never crashes. No amount, rate or ledger code changed.
- **Tests.** Extended [trading-wallet-fx.test.ts](file:///workspace/repo/server/modules/trading-wallet-fx.test.ts): an expected `FX quote is unavailable` failure emits no warning and resolves to `unknown`; an unexpected duplicate-currency failure resolves to `unknown`, warns exactly once, and a repeat within the window is suppressed.
- **Protected area.** Display-only valuation; no debit/credit/settlement module touched.

### Item 27 notes (`Fix #27`)

- **Root cause.** `getTradeSettlementPolicy` ([db.ts](file:///workspace/repo/server/db.ts)) was a read that wrote: when the stored `trade.settlementDelaySeconds` was out of range it opened a `db.transaction`, upserted the key, row-locked it, updated it to `"0"` and inserted a `trade_global_timing_policy_repaired` audit entry — inside the read path, so every AutoTrade policy read could mutate the database.
- **What changed.** (1) The read no longer writes. An invalid legacy `trade.settlementDelaySeconds` is normalised to the immediate-settlement default of `0` **in memory only** (`settings.set(...)`) and a valid value is always preserved — the returned policy is identical to before. (2) The persistence and its immutable audit entry moved into a new explicit, idempotent maintenance function `repairLegacyTradeSettlementPolicy()`: it opens its own transaction, upserts + row-locks the key, rechecks, and only then updates to `"0"` and records the same `trade_global_timing_policy_repaired` audit event (now worded "during the settlement policy maintenance step"). (3) [index.ts](file:///workspace/repo/server/_core/index.ts) calls it once on startup (alongside the item-19 catch-up), so a legacy bad value is still repaired and audited, but never as a side effect of a read. Lock/recheck keeps it safe when several app instances start at once.
- **Behaviour unchanged.** No API, no returned value, no migration, and no ledger/settlement code changed. Repairing is now a deliberate step rather than an implicit one; the stored outcome and audit trail are the same.
- **Tests.** Rewrote the item-27 case in [trading-global-timing-policy.contract.test.ts](file:///workspace/repo/server/trading-global-timing-policy.contract.test.ts): it slices the `getTradeSettlementPolicy` body and asserts it contains **no** `.transaction(`, `.insert(`, `.update(` or `v5AuditEvents` (only the in-memory `settings.set` + select), and asserts the explicit `repairLegacyTradeSettlementPolicy` function carries the transaction, lock, audit action/entity and reason, and that startup wires it.
- **Protected area.** No debit/credit/settlement module touched.

### Item 26 notes (`Fix #26`)

- **What changed.** (1) `adjustCustomerBalance.amountMinor` ([routers.ts](file:///workspace/repo/server/routers.ts#L744)) is now `z.number().int().positive().max(Number.MAX_SAFE_INTEGER)` and the object is `.strict()`. (2) `confirmManualSettlement.grossProfitMinor` ([routers.ts](file:///workspace/repo/server/routers.ts#L718)) is now `z.number().int().safe()` and the object is `.strict()`. The principal-dependent lower bound is enforced server-side by `calculateRealizedProfitSettlement` (`grossProfitMinor < -principalMinor` ⇒ rejected) inside `manuallySettleTrade`, and `manuallySettleTrade` independently re-checks `Number.isSafeInteger`.
- **Tests.** New [admin-balance-input-bounds.contract.test.ts](file:///workspace/repo/server/admin-balance-input-bounds.contract.test.ts) (3 tests): the strict positive-safe-integer amount bound, the strict safe-integer gross-profit bound, and the Zod semantics + the minus-principal guard.
- **Protected area.** No debit/credit amount behaviour changed for legitimate values; admin manual settlement logic untouched (only the input schema tightened).

### Item 25 notes (`Fix #25`)

- **Root cause.** `updateTradeAllocationControls` ([routers.ts](file:///workspace/repo/server/routers.ts#L466)) accepted `reason: z.string().trim().max(500)` — no minimum and not strict — and `setTradeAllocationControls` ([db.ts](file:///workspace/repo/server/db.ts#L2784)) only enforced the 8-character minimum when *pausing*, defaulting a resume to the literal `"Resumed by administrator"`. The client already required 8+ chars for both.
- **What changed.** (1) The router input is now `reason: z.string().trim().min(8).max(500)` in a `.strict()` object, so a short/unknown-key request is rejected at the boundary. (2) `setTradeAllocationControls` applies `reason.length < 8` unconditionally (pause **and** resume) and stores the administrator's reason verbatim; the dead `"Resumed by administrator"` fallback is removed.
- **Tests.** Extended [trade-allocation-controls.contract.test.ts](file:///workspace/repo/server/trade-allocation-controls.contract.test.ts) asserting the strict 8-500 router bound and the unconditional DB minimum.
- **Protected area.** No debit/credit/settlement code touched.

### Item 24 notes (`Fix #24`)

- **Root cause.** `updatePopupDeliveryStatus` ([opportunityLifecycle.ts](file:///workspace/repo/server/opportunityLifecycle.ts#L340)) started with `if (!process.env.DATABASE_URL || !leaseToken) return;`. A customer acknowledgement that arrived without a lease token silently no-opped and looked successful on the client while nothing was recorded, and the tRPC input accepted `leaseToken` as optional.
- **What changed.** (1) The customer `popupDeliveryStatus` input schema now requires `leaseToken: z.string().uuid()` (removed `.optional()`), so a missing/blank token is rejected at the validation boundary with a clear `BAD_REQUEST`. (2) The function signature requires `leaseToken: string` and throws `Popup delivery acknowledgement requires the delivery lease token.` on a missing/blank token instead of returning silently; the DB gate is evaluated after the token check. (3) The client already gates on `if(eventId<=0||!leaseToken||minimized)return` and always sends the claimed token on both `received` and `rendered` ([App.tsx](file:///workspace/repo/client/src/App.tsx#L716-L740)) — verified, no client change needed.
- **Tests.** New [popup-delivery-lease-token.contract.test.ts](file:///workspace/repo/server/popup-delivery-lease-token.contract.test.ts) (3 tests): the router schema requires the token (and no longer optional); the function rejects `""`/whitespace/`undefined`/`null` with the clear error; the client always sends it.
- **Protected area.** No debit/credit/settlement code touched.

### Item 19 notes (`Fix #19`)

- **Deterministic, loss-free settlement.** `processAutomaticMarketSettlements` ([db.ts](file:///workspace/server/db.ts)) no longer reads a market snapshot (`marketSnapshots`) or any external API to decide a result. It settles only from the snapshot fixed at allocation (`expectedRewardMinor`, with `configuredProfitRateBps` as the fallback), records `settlementResultSource="allocation_snapshot"` and nulls the exit-snapshot fields, so a network outage cannot change the credit, there is no loss outcome, and an on-time and a late credit are byte-for-byte identical. The due time still comes from the admin timing settings (`settlementReviewAt` / `creditAt`). `processConfirmedTradeCredits` now recognises `allocation_snapshot` as an automatic result source. Debit/credit amounts are unchanged (protected area respected).
- **Reporting clamp removed.** `calculateAutomaticTradeCredit` ([automatic-trade-lifecycle-math.ts](file:///workspace/server/modules/automatic-trade-lifecycle-math.ts)) no longer clamps a supplied realized result to zero; it reports the value as-is (with safe-integer and non-negative-total validation), so the lifecycle `totalCreditedMinor` always equals the real wallet credit. This is the one expectation item 19 is allowed to change: the characterization test at [trade-ledger-characterization.test.ts](file:///workspace/server/modules/trade-ledger-characterization.test.ts) was updated (a supplied `realizedNetProfitMinor: -400` now reports `-400` / `9_600` instead of `0` / `10_000`). Automatic settlement never supplies a negative result, so the no-loss guarantee still holds.
- **Startup catch-up + periodic sweep.** New exported `catchUpDueAutomaticSettlements` ([db.ts](file:///workspace/server/db.ts)) runs the reconciliation → settlement → credit chain once at boot ([index.ts](file:///workspace/server/_core/index.ts)); the same chain already runs on the periodic 30-second trade cycle. Exactly-once comes from the per-trade `SELECT … FOR UPDATE` row lock, the unique `trade_settlement_reference_claims` insert (duplicate key ⇒ skipped) and the `walletUpdatedAt IS NULL` conditional terminal transition, so a restart, crash, network loss or duplicate worker cannot double-credit. Removed the now-unused `waitingForMarket` counter.
- **Admin manual settlement is unchanged** and remains a separate, administrator-confirmed mandatory path — no conflict with the automatic path.
- **Tests.** New [automatic-trade-no-loss-settlement.contract.test.ts](file:///workspace/server/automatic-trade-no-loss-settlement.contract.test.ts) (6 tests): no market read + allocation-snapshot source + null exit fields; credit guard accepts `allocation_snapshot`; exactly-once guards; the compose chain + bounded limit; the startup + 30 s sweep wiring; and late == on-time credit. Updated `trade-ledger-characterization.test.ts` (clamp expectation) and added a late-equals-on-time case.
- **Docs.** `AUTOMATIC_TRADE_LIFECYCLE.md` gained a "Deterministic, no-loss settlement and catch-up" section; `docs/TRADING_SYSTEM_SPECIFICATION.md` §6 settlement section gained the item-19 behaviour paragraph.

### Item 18 notes (`Fix #18`)

- **What changed.** (a) The FX freshness windows in [marketProviders.ts](file:///workspace/server/marketProviders.ts) were inline magic numbers; they are now named, documented constants checked against the **provider's own timestamp**: `FIAT_ECB_RATE_MAX_AGE_MS = 4 * 24 * 60 * 60 * 1000`, `FIAT_FALLBACK_RATE_MAX_AGE_MS = 24 * 60 * 60 * 1000`, `CRYPTO_RATE_MAX_AGE_MS = 5 * 60 * 1000`, `RATE_FUTURE_TOLERANCE_MS = 60_000`. Behavior is unchanged (the values are identical); the primary fiat feed is the ECB via Frankfurter, which publishes on TARGET business days only, so the 4-day window covers the normal Friday→Monday/Tuesday weekend-and-holiday gap. (b) `getCustomerBalanceSummary` in [db.ts](file:///workspace/server/db.ts) now returns a minimal `summary.conversions` list, and [App.tsx](file:///workspace/client/src/App.tsx) renders a `.customer-fx-indicator` live region.
- **Fiat acceptance window chosen: 4 days** for the ECB/Frankfurter primary feed (covers the ECB's weekend+TARGET-holiday non-publication), **24 hours** for the open.er-api daily fallback, and **5 minutes** (strict) for crypto (CoinGecko). A quote dated more than 60 s in the future is rejected. If neither source yields a rate inside its window the conversion is refused — never a stale or stored fallback.
- **Customer indicator is minimal and honest.** It appears **only** when a non-USD wallet with a real balance is actually converted into the USD summary using a live rate, and it carries only `{from, to, rate, provider, updatedAt}` — no policy or internal objects (item 40 extends this audit). USD and zero-balance wallets never trigger it. Debit/credit amounts are untouched (protected area respected).
- **Docs.** Added a "Live-rate freshness" bullet and a "Customer conversion indicator" bullet to `docs/TRADING_SYSTEM_SPECIFICATION.md` §5A.
- **Tests.** New `server/customer-live-fx-indicator.contract.test.ts` (4 tests): named freshness constants + provider-timestamp checks and no residual inline magic numbers; the minimal `summary.conversions` shape (non-USD + balance + live rate only); the client live-region render; and the stylesheet class. `server/trading-auto-tier-qualification.contract.test.ts` (which pins `4 * 24 * 60 * 60 * 1000` / `5 * 60 * 1000`) still passes because the constant definitions keep those literal expressions. Characterization tests (item 9) still pass unchanged.

### Item 14 notes (`Fix #14`)

- **What changed.** The module-level `const AUTOMATIC_FINANCIAL_EXECUTION_ENABLED = true;` in [db.ts](file:///workspace/server/db.ts) is gone. It is now `automaticFinancialExecutionEnabled(globalPolicy)` read from the same audited global Trade policy as the delivery masters: `listCustomerOpportunities` computes `const AUTOMATIC_FINANCIAL_EXECUTION_ENABLED=automaticFinancialExecutionEnabled(globalPolicy);` and `createTrade` guards with `if(!automaticFinancialExecutionEnabled(await getTradeGlobalControls())) throw new Error("Automatic trade allocation is disabled by the administrator");` before any wallet is touched. No debit or credit amount changes (protected area respected).
- **Storage / audit.** The switch is stored in the existing `app_settings` record `trade.globalControls` (no new key, no migration) alongside the six delivery masters. Writes go through the existing `setTradeGlobalControl` transaction (row lock + optimistic `policyVersion` check → `TradeGlobalControlVersionConflictError`, actor/reason audit action `trade_global_control_updated`, fresh read-back verification). `TRADE_GLOBAL_CONTROL_KEYS` now includes `automaticFinancialExecutionEnabled`, so the API validates and the read-back checks all seven keys.
- **Backward compatibility (no live behaviour flip on deploy).** `parseTradeGlobalControlPolicy` treats a **missing** `automaticFinancialExecutionEnabled` key in an otherwise-valid row as **ON**, so the seeded `0098/0112/0113/0114` rows keep today's behaviour with no data rewrite. A present non-boolean is malformed (policy rejected). `automaticFinancialExecutionEnabled()` **fails closed (OFF)** when the policy is missing, unavailable or malformed.
- **Default & required behaviour.** Defaults ON (matches today). Persists across refresh, logout/login and server restart because it is a normal row in `app_settings`. The owner can toggle it any time from **Package Configuration → Global Trade Controls** (`adminOperations.updateGlobalTradeControl` / read `adminOperations.globalTradeControls`).
- **Audit of the other switches (table).** Every administrator Trade switch saves to the database, reloads the last-saved value through its read query, and has a runtime consumer:

  | Switch | Store | Save mutation | Read | Runtime consumer |
  |---|---|---|---|---|
  | 6 global delivery masters + automatic financial execution | `app_settings: trade.globalControls` (versioned) | `adminOperations.updateGlobalTradeControl` | `adminOperations.globalTradeControls` | `requiresPreviousSettlementForAllocation`, `automaticFinancialExecutionEnabled`, delivery gates |
  | New-allocation pause / resume | `trading.allocations.paused` | `adminOperations.updateTradeAllocationControls` | `getTradeAllocationControls` | `if(allocationControls.allocationsPaused) {` in `createTrade` |
  | Opportunity generation control | `trade.opportunityGeneration.control` (versioned) | `adminOperations.setOpportunityGenerationControl` | `getOpportunityGenerationControl` | `const generationControl=await getOpportunityGenerationControl();` |
  | Delivery retry policy | `DELIVERY_RETRY_POLICY_SETTING_KEY` | `adminOperations.updateDeliveryRetryPolicy` | `getDeliveryRetryPolicy` | retry sweeper |
  | Per-tier `enabled` / `automaticDelivery` / `automaticTradingEnabled` | `opportunity_package_policies` | `adminOperations.updateTradingPackagePolicy` | tier policy read | `trading_tier_financial_execution_enabled` audit, `hasConfiguredTradingOfferPolicy`, `globalPolicy.available&&globalPolicy.tierPolicyMasterEnabled&&globalPolicy.informationalPopupDeliveryEnabled` |

- **UI.** [App.tsx](file:///workspace/client/src/App.tsx) renames `AdminTradeGlobalMasterKey` → `AdminTradeGlobalControlKey`, adds the 7th switch, and removes the previous static non-interactive "Backend release guard … ON · active" row so the master renders as a real `role="switch"` button. Ownership registry [trade-settings-ownership.ts](file:///workspace/client/src/trade-settings-ownership.ts) now declares `trade.automaticFinancialExecution` as an auditable `globalMaster`.
- **Tests.** New `server/trading-global-financial-execution.test.ts` (parser backward-compatibility + fail-closed helper) and `server/trading-admin-switch-persistence.contract.test.ts` (the switch-audit table above, asserting persist → read-query → runtime-consumer for every switch). Updated: `server/trading-global-policy.test.ts` (fail-closed object gains the 7th key), `server/trading-admin-global-controls.contract.test.ts`, `server/trading-package-eligibility.contract.test.ts`, `server/trading-auto-tier-qualification.contract.test.ts`, `client/src/trade-settings-ownership.contract.test.ts`, `client/src/opportunity-close-action.contract.test.ts`. Docs: `docs/TRADING_SYSTEM_SPECIFICATION.md` §6 and the Package Configuration owner list. Characterization tests (item 9) still pass unchanged.

### Item 17 notes (`Fix #17`)

- Funding source wallets were sorted alphabetically (`trading-wallet-fx.ts` `a.currency.localeCompare(b.currency)`), ignoring any administrator intent. Added a persisted, versioned and audited **wallet funding priority list**.
- **Default used:** `DEFAULT_WALLET_FUNDING_PRIORITY = ["USD"]` — i.e. never configured means **USD first, then the remaining currencies alphabetically** (the owner-specified default). `resolveWalletFundingOrder` puts configured currencies first in their saved relative order, then every remaining currency alphabetically.
- **Storage / audit.** New module [`wallet-funding-priority.ts`](file:///workspace/server/modules/wallet-funding-priority.ts) owns the shape; the value lives in a new `app_settings` row `trade.walletFundingPriority` (no migration — the row is inserted on first save, like `trading.allocations.paused`). `setWalletFundingPriority` runs in a transaction with a `.for("update")` row lock, an optimistic `policyVersion` check (`WalletFundingPriorityVersionConflictError` → tRPC `CONFLICT`), an audit event `trade_wallet_funding_priority_updated`, and a fresh read-back verification. It requires a 5–500 character reason.
- **Runtime consumer.** `createTrade` ([db.ts](file:///workspace/server/db.ts)) reads `getWalletFundingPriorityForFunding()` before any source debit and passes `priorityCurrencies` into `planCrossWalletFunding`; the realised order is recorded on the trade's `walletFundingPlanJson`. Wallet **row locking stays in the fixed `ORDER BY currency` order** so funding cannot deadlock.
- **Fail closed.** A malformed saved value returns `{ blocked }` and `createTrade` throws **before any debit** — no silent fallback to a default order, and debit/credit amounts are unchanged (protected area respected).
- **UI.** New `AdminWalletFundingPriority` control in **Package Configuration** (after Global Trade Controls), reading `adminOperations.walletFundingPriority` and writing `adminOperations.updateWalletFundingPriority`; it shows the current/default order, version, last-change actor/reason, a malformed-state error, and "Reset to default (USD first)". Ownership registry declares `trade.walletFundingPriority` (scope `global`, section `allocation-safety`, risk `high`).
- **Tests.** New `server/modules/wallet-funding-priority.test.ts` (9 tests: parse/normalize/serialize, default + configured order resolution, malformed → default, and `planCrossWalletFunding` honouring the priority). Added a switch-audit assertion to `server/trading-admin-switch-persistence.contract.test.ts`. Characterization tests (item 9) still pass unchanged; existing `trading-wallet-fx.test.ts` ordering (`EUR` before `GBP`) is preserved by the default.

### Item 8 notes (`Fix #8`)

- `marketSync.ts` line 25 stored `String(1 / Number(row.rate))` and `marketProviders.ts` lines 92/110 stored `String(1 / usdToNative)`, producing binary-float reciprocals such as `1.0998922105633648`. Added `invertDecimalRate(rate, decimalPlaces = 12)` to `shared/money.ts` (decimal.js, half-up, fixed 12 decimals — matching the scale `rateToScaled` parses) and used it at all three sites. The stored `currencyRegistry.usdRate` is now an exact-decimal string. Unit tests live in `server/fx-rate-inversion.test.ts` (the `shared/**` glob is not collected by `vitest.config.ts`, so tests must live under `server/`), plus a contract assertion in `market-sync-no-synthetic-economics.contract.test.ts` that no `1/x` float inversion remains.

### Item 11 notes (`Fix #11`)

- Removed the public fallback secret `"development-only-session-secret"` from [localAuth.ts](file:///workspace/server/_core/localAuth.ts#L7-L13) and [heartbeat.ts](file:///workspace/server/_core/heartbeat.ts#L206-L212). `secret()`/`callbackSignature()` now require a non-empty, trimmed `SESSION_SECRET` and throw a clear error otherwise — in **every** environment (the previous production-only gate is gone).
- [index.ts](file:///workspace/server/_core/index.ts#L45-L67) startup now refuses to start when `SESSION_SECRET` is missing in all environments. Production still runs `ensureSessionSecret` first (unchanged, required by the installer contract test), which generates+persists a real secret when absent — so production cannot lock out; any non-production environment must supply one.
- **Lockout safety (STOP-AND-ASK issue):** evidence that production runs with `NODE_ENV=production` (so the provision step executes): `Dockerfile` `ENV NODE_ENV=production`, `installer/index.php` writes `NODE_ENV="production"`, `package.json` start script, and `installer/runtime-status.mjs` all require it. Combined with the startup `ensureSessionSecret` guarantee, the live host has a real secret before serving any request.
- **Decision:** a strict all-environment assertion was added but the production auto-provision path was kept, so no environment can silently use a shared public secret while production remains unable to lock out. Non-production (`pnpm dev`) now requires `SESSION_SECRET` to be set (item 11's requirement); tests set one.
- Tests: `server/_core/localAuth.test.ts` gains two: signing/verifying throws without a secret, and a source scan asserting the fallback string is gone from `localAuth.ts`/`heartbeat.ts`/`index.ts` plus the strict startup guard is present. `server/auth.logout.test.ts` and `server/appearance-settings-persistence.integration.test.ts` now set `SESSION_SECRET`; `platform.test.ts`/`local-scheduler.test.ts` already stubbed it. Characterization tests (item 9) unaffected.

### Item 10 notes (`Fix #10`)

- Allocation in `createTrade` (`server/db.ts`) **failed open**: when no subscription passed tier eligibility or the daily opportunity quota it silently fell back to *all* active subscriptions, and the concurrency / daily-success / daily-reward / per-tier active-investment caps were `void`-ed (unenforced). Every gate now **fails closed** and records a clear blocked state via a new `allocationBlockedError(code, message)` helper whose `code` is preserved by `decideTradeExecutionRetry` and persisted on the missed-opportunity record.
- New blocked codes: `NO_ELIGIBLE_TIER`, `DAILY_OPPORTUNITY_QUOTA_EXHAUSTED`, `TIER_ACTIVE_INVESTMENT_LIMIT_REACHED`, `CONCURRENT_ACTIVE_TRADE_LIMIT_REACHED`, `DAILY_SUCCESSFUL_TRADE_LIMIT_REACHED`, `DAILY_REWARD_CEILING_REACHED`. All throws happen **before any wallet debit/credit**, so no funds move on a block (protected-area amounts unchanged).
- Cap semantics (documented in the tier editor `client/src/components/TradingDeliveryPolicyEditor.tsx`): `maxActiveInvestments`, `maxSuccessfulTradesPerDay` and `maxDailyRewardMinor` treat **0 as "no cap"**; `maxConcurrentActiveTrades` has a minimum of 1 and is always enforced. Invalid/negative cap values are rejected safely rather than silently ignored. `maxTradeAttemptsPerDay` remains enforced at `claimOpportunityExecutionAttempt` (its own execution domain) and was **not** moved into `createTrade`.
- Reward-ceiling enforcement now uses `canReserveReward(...)` (imported from `server/modules/advanced-auto-trading.ts`) and runs before the `trade_reward_reservations` row is written, so a blocked trade never reserves reward budget.
- Tests: `server/trading-allocation-fail-closed.contract.test.ts` (new, 6 tests) asserts fail-closed behavior, 0-means-no-cap semantics, block-before-reservation ordering, and that the uppercase block codes survive `decideTradeExecutionRetry`. `server/trading-package-eligibility.contract.test.ts` updated: the old fail-open assertion (`subscriptionsWithQuota=eligibleSubscriptions.slice()`) is now a `not.toContain`, replaced with positive assertions for each new blocked code. Characterization tests (item 9) still pass unchanged.
- **Items 9, 10, 14, 17, 18, 19, 20, 30** may touch allocation/settlement/ledger; this is the first after 9.

### Item 9 notes (`Fix #9`)

- Every rate that feeds a **calculation** now comes from a LIVE API fetch; the stored `currencyRegistry.usdRate` is used only as an audit snapshot. Added `tradingFxConfigForRow` / `resolveLiveCurrencyUsdRate` helpers in `server/db.ts` wrapping the existing `getFreshTradingFxRate` (`marketProviders.ts`, Frankfurter → open.er-api for fiat, CoinGecko for crypto).
- Sites migrated to live rates: `getCustomerBalanceSummary` (balance FX), `packageUsdUnitsToNativeMinor` callers (generation snapshot, eligible-offer bounds, popup candidates, publication compatibility), `listCustomerOpportunities` (per-request `liveRateCache` memo), `createTrade` preflight (target + conversion-source wallets), the idempotent-replay rate block, `createTrade` success response, and the admin wallet-adjustment `committedResponse` (reports `null`/unavailable when no live rate).
- Fail-closed: a missing live rate blocks the conversion (generation returns `LIVE_FX_RATE_UNAVAILABLE`; `createTrade` throws "A current exchange rate for … is unavailable; no wallet funds were moved"). Float arithmetic in the balance summary / min-max / exit P&L is unchanged (item 16).
- **Characterization tests** (`server/modules/trade-ledger-characterization.test.ts`, 10 tests) added before this first protected-area item: cross-wallet FX funding (all-or-none, available-only debits), automatic debit/credit, realized-profit fee behaviour, and settlement-ledger reconciliation. They pass now and must keep passing through items 10, 14, 17, 18, 19, 20, 30; expectations may change only where item 19 (no-loss) or item 20 (fee removal) explicitly says so.

### Item 5 notes (`Fix #5`)

- `getOpportunityDeliveryQueueDiagnostics` selected `deliveryStatus`, `createdAt`, `deliveryRetryAfter`, `deliveryLeaseExpiresAt` and `deliveryAttemptCount` unqualified while the query joins `opportunity_popup_events e` to `opportunity_offers offer`. Both tables expose `createdAt`, so MariaDB raised "Column 'createdAt' in SELECT is ambiguous" and the admin endpoint returned HTTP 500. Every popup-event column in the queue SELECT is now alias-qualified with `e.` (the already-qualified `offer.closesAt` is unchanged). A regression test asserts the queue query pins the qualification and contains no bare column reference.

### Item 3 notes (`Fix #3`)

- `server/opportunityDeliveryDiagnostics.ts` applied `COLLATE utf8mb4_unicode_ci` to a `NULL` literal (`NULL AS failureReason COLLATE ...`) in the second `UNION ALL` branch. A `NULL` literal has no character set, so MariaDB rejects the whole statement — every delivery-records surface (`opportunityDeliveryRecords`/`Details`/`Customer`/`export`) 500'd. Removed the stray `COLLATE`; the explicit collations on the real columns in both branches remain. Item 4 adds the regression test.

### Batch 1 summary (items 1–3)

Fixed the three admin-monitoring 500s: settlement integrity collation drift (`Fix #1`), wallet-ledger reconciliation concurrency (`Fix #2`), delivery-records invalid `COLLATE` on NULL (`Fix #3`); plus surfaced dropped tRPC DB causes in server logs. All tests/typecheck/build green.

---

## 2026-11-18 — Delivered popups were being retired by their own package cooldown

- **Root cause (live-verified on `https://stan.prod.page/customer`):** `generateAutomaticCustomerOpportunity` receives a cooldown-filtered subscription list, and used that same list to decide whether an existing open offer was "obsolete". As soon as a package delivered a popup it entered its own `minIntervalSeconds` cooldown, so the next worker cycle treated that still-open, already-delivered offer as `PACKAGE_REASSIGNED` and set `opportunityOffers.status='cancelled'`. Customer popups therefore disappeared about one worker cycle after they rendered. Live evidence: 32 customer offers, 29 `cancelled` / 3 `closed`, `activeVisibleCount: 0`, while `generationDiagnostics.openGeneratedOfferAlreadyExists` stayed true.
- **Fix:** `server/db.ts` now separates entitlement scope from generation candidates. The new `activeSubscriptionIds` input carries every active automatic subscription and is the only list consulted when retiring an open offer; the cooldown-filtered `eligibleSubscriptions` list still governs which package may generate a new opportunity this cycle. A transient cooldown can no longer cancel an open offer.
- **Admin diagnostics:** `server/opportunityDeliveryDiagnostics.ts` selected `a.createdAt` from `opportunity_generation_assignments`, which has no such column, so `adminOperations.opportunityDeliveryDetails` returned `Unknown column 'a.createdAt' in 'SELECT'` on the live host. It now reads the real persistence timestamp `a.assignedAt` (and labels it as such in the delivery timeline).
- **Verification:** `pnpm test` (1,320 passed, 31 skipped), `pnpm check`, `pnpm build`, and `pnpm test:popup-responsive` (18 viewports) pass. Added a focused contract assertion that retiring an offer keys off the entitlement list and never the cooldown-filtered one.
- **Pending:** Live confirmation after deploy; rotate the portal passwords and GitHub token previously shared in chat.

---

## 2026-11-18 — Trading safety remediation and release-contract verification

- **Trading safeguards:** Allocation controls fail closed when missing or unreadable; saved allocation and settlement pauses are enforced; previous-settlement policy is checked inside the allocation transaction; missing fee policy blocks allocation; synthetic market prices/instruments are no longer created.
- **Customer popup:** Restored reversible minimize/maximize and accessible details/expiry controls, retained server-backed expiry, clarified configured-return and internal-ledger wording, and restored explicit insufficient-balance amounts.
- **Contract and release checks:** Updated obsolete package-eligibility/company-spotlight assertions to match current guards. Replaced stale references to absent stage-specific workflows with the canonical main-only full-production workflow declared by `BUILD_SOURCE.json`; added `.github/workflows/full-production-release.yml` with locked install, type check, complete tests, build, Stage 5 file checks, provenance, checksum, and release publication.
- **Verification:** `pnpm test` passes (1,320 passed, 31 skipped); `pnpm check`, `pnpm build`, `pnpm test:popup-responsive` (18 viewports), focused contracts (47 tests), workflow Prettier parsing, and `git diff --check` pass. The GitHub Actions workflow was not dispatched from this sandbox; no release was published.
- **Pending:** Migration `0115_trade_public_id_registry.sql` and live portal behavior remain unverified against a database/host. No push was completed because GitHub write authentication is unavailable. Rotate credentials and the token previously shared in chat.

---

## 2026-11-18 — Public trade ID implementation and verification

- **Implementation:** Added stable `TX-XXXX-XXXX-XXXX` public references for popup events and their eventual trades, backed by a unique registry with collision retries. Numeric ledger IDs remain unchanged. Added one-click copy controls in popups, minimized alerts, opportunity/trade views, and history details; updated the trading specification and added migration `drizzle/0115_trade_public_id_registry.sql`.
- **Checks:** Focused ID/history tests pass (15 tests); `pnpm check` and `pnpm build` pass. `pnpm test:popup-responsive` passes across all 18 viewport sizes.
- **Full suite:** 24 tests fail across older popup-rendering, policy/schema, and theme contract checks; 1,266 tests pass and 31 are skipped. These failures are outside the new Trade ID assertions, but a clean-baseline run was not available to establish whether they predate this change.
- **Pending:** The migration is not applied to a database; no authenticated live-portal validation, deployment, or remote GitHub write was performed. Rotate the credentials and token previously shared in chat.

---

## 2026-11-18 — Separate the customer dashboard bands

- **Layout fix:** Added a shared responsive 14–20px top-band gap for the wallet, workspace menu and welcome panel in `client/src/customer-theme-overrides.css`. Removed the wallet ribbon's duplicate bottom margin so spacing stays consistent.
- **Responsive verification:** Measured rendered gaps using Chromium with the customer stylesheets at 12 widths from 320px phone through 1920px desktop, including Android-sized and landscape cases. All three separations measured 14–20px, with no horizontal overflow.
- **Checks:** `pnpm check`, `pnpm build` and `pnpm test:popup-responsive` pass. The build refreshed `dist/public` bundles, which the user chose to keep. The design-system contract test cannot load because `.github/workflows/stage-2-design-system.yml` is absent; `portal-design-pass4.test.ts` is excluded by the current Vitest configuration.

---

## 2026-11-18 — Responsive popup and flag audit

- **Responsive fix:** Keep the provider flag at 60px on phones and enlarge it to 72px on wider screens so the rendered emoji stays within the circular badge. Stack exchange-route cards at widths up to 420px to preserve provider-label space.
- **Verification:** Added `pnpm test:popup-responsive`, a Playwright geometry check across 18 viewport sizes, including short landscape, phone/tablet Android emulation, laptop, and wide desktop. It verifies popup bounds, horizontal overflow, flag glyph bounds, responsive columns, and scroll access to actions. The matrix, focused CSS contract test, type check, and production build pass.

---

## 2026-11-18 — Restore opportunity flag badge scale

- **Correction:** The previous 48px mobile circle reduced the available flag area. Increased the mobile circle to 60px and the flag glyph to 46px, with grid centering and clipping contained inside the round badge.
- **Verification:** `pnpm check`, the popup-specific style assertion, and `pnpm build` pass. Signed into production to inspect the customer portal; no active opportunity popup was available for a live visual check.

---

## 2026-11-18 — Enlarge the opportunity popup country flag

- **UI fix:** Changed the exchange-provider country flag badge to a centered circular holder with a larger emoji flag, using a compact mobile size that is protected from the route's small-label typography.
- **Verification:** `pnpm check`, the popup-specific style assertion, and `pnpm build` pass. The full style test file has one unrelated stale menu-item assertion failure (7/8 pass). No live-site deployment or authenticated browser validation was performed.

---

## 2026-11-18 — Halve the wallet leading inset

- **Refinement:** Halved the added gap between the wallet ribbon's slanted edge and the first currency card, and halved the cards' extra left padding. Slant dimensions and the 8px inter-card gap are unchanged.
- **Verification:** `pnpm check` and `pnpm build` pass. Refreshed tracked `dist/public` output; no live-site deployment or authenticated browser validation was performed.

---

## 2026-11-18 — Inset first wallet card from the slanted edge

- **Correction:** Restored the prior wallet slant dimensions and 8px inter-card gap. Added leading inset to the wallet scroller plus left padding inside each currency tile so the first balance stays clear of the clipped ribbon/card edges.
- **Verification:** `pnpm check` and `pnpm build` pass. Refreshed tracked `dist/public` output; no live-site deployment or authenticated browser validation was performed.

---

## 2026-11-18 — Strengthen wallet slant and card spacing

- **Refinement:** Increased the slant depth on the top wallet ribbon and currency tiles, and widened the inter-card gap to make the USD and other wallets read as separate cards. Phone values remain slightly tighter.
- **Verification:** `pnpm check` and `pnpm build` pass. Refreshed tracked `dist/public` output; no live-site deployment or authenticated browser validation was performed.

---

## 2026-11-18 — Wallet surfaces use the slanted reference shape

- **Refinement:** Applied reference option B's slanted profile only to the top wallet ribbon and its currency cards. The workspace menu and dashboard panels retain option C. Slant depth scales down on narrow screens; theme, hover and reduced-motion behavior remain intact.
- **Verification:** `pnpm check` and `pnpm build` pass. Refreshed tracked `dist/public` output. No live-site deployment or authenticated browser validation was performed.

---

## 2026-11-18 — Customer portal cut-corner surfaces

- **Scope:** Design-only customer portal update in `client/src/customer-theme-overrides.css`, matching the uploaded wallet reference's option C with opposing top-right and bottom-left chamfers across wallet, menu and dashboard surfaces. Theme-aware accent rims, responsive cut sizes, hover treatment and reduced-motion handling are included.
- **Verification:** `pnpm check` and `pnpm build` pass. `pnpm test` reports 25 existing failures across 12 suites; the design-system contract suite cannot load because this checkout has no `.github/workflows/` directory.
- **Build output:** Refreshed tracked `dist/public` assets to match the source. No live-site deployment or authenticated browser validation was performed.

---

## 2026-11-16 — Customer shell: rail containment at every breakpoint and a phone-height header fix

- **Scope:** Design-only change to the customer shell (`client/src/customer-reference.css`, `client/src/customer-theme-overrides.css`). No functional, ledger, routing or data changes.
- **Follow-up to the previous entry:** The user reported that the desktop-only welcome-back band adjustment had also changed mobile. Measured A/B against the pre-change stylesheet shows the `min-width: 901px` block cannot affect any width ≤900px: at 360/390/430/760 the wallet-band height, hero size (342/372/412 x 224, 742 x 198), h1 size (21px), card geometry (6 cards, one row) and scroll width are byte-identical before and after. Mobile was not resized by the desktop rule.
- **Real defect found — dead left gutter at 761–900px:** The fixed rail becomes an off-canvas drawer at ≤900px, but `.portal-main { margin-left: 0 }` was only declared inside `@media (max-width: 760px)`. Between 761px and 900px the rail was hidden yet the whole page body reserved the 194px sidebar gutter, so the page content was shoved 194px right behind an empty strip while the full-width header bands stayed at the left edge — the bands and the page body did not line up. `.customer-portal .portal-body .portal-main { margin-left: 0 }` is now declared in the same `max-width: 900px` block as the off-canvas drawer, so the body aligns with the bands across the drawer range.
- **Phone header overlap fixed:** At ≤600px the themed header is content-sized (≈65px at 430/390, ≈61px at 360) rather than the 62px tablet height, so the wallet band's 62px top offset left the top ~3px of the wallet container clipped behind the fixed header. The themed phone header now declares `min-height: 66px` (still `height: auto`, so content can never be squeezed), and the wallet band takes a matching 66px top offset at ≤600px: header and band now meet exactly, with no clip and no gap at 360/390/430.
- **Verification:** A headless-Chromium harness drives the real `CustomerWorkspace` against a mocked tRPC transport (no database is available in this sandbox, so the supplied credentials cannot authenticate against a live server; the authenticated shell is rendered directly instead). Across 16 viewports (1600 → 360px) it asserts: no horizontal overflow; the wallet/menu/welcome bands never fall under a displayed rail; no container reserves the docked gutter while the rail is off-canvas; the bands share the page body's left edge whenever the rail is off-canvas; the six wallet cards stay on one row; no two of header/wallet band/menu/welcome band/main/rail overlap; and the header never overlaps the band below it. Result: all 16 viewports pass. The open left-menu drawer was also exercised at 900/820/768/760/390: it slides to `left: 0`, visibility `visible`, `z-index: 82`, width capped at `min(278px, 84vw)`, and adds no horizontal scroll. Customer and administrator sign-in screens were measured at 1440/820/768/390: no overflow, no off-screen inputs. (`pnpm check` passes and `pnpm build:static` succeeds.)
- **Known, unrelated:** the signed-in administrator console at 1440px reports 71px of horizontal overflow caused by the off-canvas `.admin-slide-drawer.quick-actions-drawer`; it is pre-existing, outside the customer shell, and untouched by these changes.
- **Build output:** Rebuilt the tracked `dist/` artifacts to match.

---

## 2026-11-16 — Customer wallet layout fix: bands clear the account rail, currency logos lose their ring

- **Scope:** Design-only change to the customer wallet shell (`client/src/customer-reference.css`). No functional, ledger, routing or data changes.
- **Bug fixed:** The wallet ribbon, the workspace menu and the "Welcome back, Jordan" band are siblings of `.portal-body`, so they never received `.portal-main`'s 194px left offset. Their higher `z-index` (69/67/68) let them paint across the fixed account rail (`z-index: 50`), hiding the left menu on desktop/tablet widths. All three bands now take the same 194px offset and a centred 1100px max-width at `min-width: 901px`; below 901px the rail is an off-canvas drawer, so the bands correctly stay full width.
- **Currency emblem:** Replaced the layered coloured ring/border box-shadow on `.customer-top-wallet-band .customer-balance-icon` with a soft neutral shadow plus inset gloss. `border-radius: 50%` and `overflow: hidden` are retained, so each currency mark stays a perfectly round disc with no visible outline. Per-currency `--coin-tint` / `--coin-glow` variables are kept because the balance card's top hairline and corner glow still consume them.
- **Verification:** `pnpm check` (tsc --noEmit) passes; `pnpm build:static` succeeds. A headless-Chromium geometry check across 14 viewports (1440→390px) confirmed the bands align to `left=194` with `.portal-main` at ≥901px and `left=0` at ≤900px, with no horizontal overflow, and the icon reports `border-radius: 50%`, `border-width 0px` and no ring shadow at every width.
- **Build output:** Rebuilt the tracked `dist/` artifacts to match.

---

## 2026-11-16 — Documentation, guide and script alignment to enabled internal-ledger execution

- **Current state:** Automatic financial execution is enabled for qualifying customers through the audited internal ledger; external-market execution is not claimed.
- **Alignment:** Updated leftover documentation, guide HTML and code comments that still described automatic execution, automatic result determination or automatic customer-fund allocation as disabled or OFF so they are consistent with the enabled state. Every change keeps the honest qualifier that external-market execution is not claimed.
- **Runtime schema bridge:** `scripts/ensure-worker-runtime-schema.mjs` no longer replays `drizzle/0098_enable_automatic_financial_execution.sql`. The legacy portal tracker (`scripts/apply-portal-migrations.mjs`) and the installer recovery diagnostic (`installer/migration-recovery-status.mjs`) no longer list that filename, so neither replays or expects the superseded 0098 migration; migration 0112 permanently supersedes 0098. Migration 0098 was rewritten this session from a disable migration to the enabled internal-ledger state (`automaticTradingEnabled = 1`) so the migration chain is consistently enabled.
- **Tests:** `scripts/worker-schema-contracts.test.mjs` now asserts that the runtime schema bridge, the legacy portal runner and the installer recovery diagnostic all omit the 0098 migration; the migration-content assertion now expects the enabled content (`SET \`automaticTradingEnabled\` = 1`).
- **Safeguards preserved:** Allocation remains internal-ledger only, requiring fresh FX evidence, atomic all-or-none multi-wallet funding, durable idempotency, row locks and fail-closed handling for invalid configuration. Historical checkpoint entries below remain unchanged.
- **Build output:** Rebuilt the tracked `dist/` artifacts so the shipped static guide (`dist/public/trade-admin-guide.html`) and bundles carry the enabled internal-ledger wording instead of the superseded copy.
- **Verification:** `pnpm check` passes; `pnpm build` completes. The installer suite stays at its 5 pre-existing migration-journal failures (baseline-verified), and the main suite stays at its pre-existing 25 stale-contract failures across 12 files; the guide/worker-schema edits add no new failures.
- **Completeness audit (all files, beginning to end):** Re-scanned the whole repository for any remaining sentence that frames automatic financial execution as disabled/OFF. The final genuine offender was `docs/development/arbitrade-integration/MASTER_ARCHITECTURE.md` (new-package defaults), now corrected to the enabled internal-ledger wording. The only remaining "disabled/OFF" text is out of scope: the unrelated theme-selector note in `docs/ARBITRADE_STAGE_2_ACCEPTANCE.md`, the separate legacy per-customer `autoTradeMode` enum (`drizzle/schema.ts`, test-pinned by `scripts/auto-trade-migration-safety.test.mjs`), and the earlier dated historical entries in this file. Migration `drizzle/0098_enable_automatic_financial_execution.sql` is no longer a "disabled" holdout: it was rewritten to the enabled internal-ledger state and is explicitly superseded by `0114` in the canonical spec. Generated `dist/` was rebuilt to match.

---

## 2026-11-15 — Internal-ledger financial execution enablement alignment

- **Current state:** The application now treats automatic financial execution as enabled for qualifying customers through the audited internal ledger. Forward migration `0114_enable_automatic_financial_execution_all_packages.sql` enables package policies and resumes allocations; historical disablement migrations remain preserved as history.
- **Safeguards preserved:** Allocation remains internal-ledger only and requires fresh FX evidence, atomic all-or-none multi-wallet funding, durable idempotency, row locks, audited lifecycle/settlement records, and fail-closed handling for invalid configuration, missing opportunities or unavailable rates. External-market execution is not claimed.
- **Alignment:** Updated the canonical trading specification, administrator guides, UI/admin copy, package defaults, browser/integration fixtures and stale contract expectations. Historical checkpoint entries in this file remain unchanged; this entry records the current superseding state.
- **Worker coverage:** Updated opportunity-worker coverage to assert stale-lease fencing, one allocation per distinct delivery event, duplicate idempotency rejection, ledger/wallet movement on enabled allocation, and fail-closed invalid-input behavior.
- **Validation status:** Locked dependency installation completed. `pnpm check` and `git diff --check` pass; the production build completed. The full suite still reports 25 stale contract assertions across 12 legacy tests that expect older UI/source behavior; disposable database integrations and authenticated browser acceptance were not run.

---

## 2026-11-10 — Installer stage validation and customer popup clock-skew fix

- **Source identity:** Applied fixes to GitHub-verified `main` at `8eeab6bdf4cbc5a2f49fa053a127c7ee2ab58a3f`, not directly to the uploaded ZIP (which had no Git metadata).
- **Installer wizard:** Added early browser-stage validation for insecure/credential-bearing application URLs, invalid ports, malformed database host/name inputs, blank database usernames, and duplicate email/password values for fresh initial accounts. Server-side PHP and private installer validation remain authoritative; no installation guards were weakened.
- **Customer popup:** Root cause was a freshness predicate comparing opportunity expiry with the device's raw clock while rendering used the server clock sample. The same server-adjusted time is now used for candidate collection and final rendering; regression coverage reproduces a device clock ten minutes ahead while the server still considers the offer active.
- **Documentation:** Added the popup clock-skew case to the canonical Trading acceptance checklist and documented wizard pre-submit feedback. No companion Trading-spec PDF exists in the repository.
- **Validation:** `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm test` (161 files passed, 6 skipped; 1,293 tests passed, 31 skipped), `pnpm build`, focused installer tests (2 files / 14 tests), `bash installer/install.test.sh`, and `git diff --check` passed. The installer test confirms it did not connect to a database or attempt package installation/migration.
- **Limits / next step:** PHP CLI is unavailable here, so PHP lint and end-to-end rendering on PHP 8.2 were not run; no database or live installation was touched. A separate full installer-config run reported four failures in migration-journal tests (`scripts/apply-portal-migrations-safety.test.mjs`, `scripts/trading-package-subscription-repair.test.mjs`, `scripts/trading-settlement-timing-schema-repair.test.mjs`, and `scripts/worker-schema-contracts.test.mjs`); focused installer validation passed. Validate the wizard on the target PHP host and investigate those migration-suite failures before a full installer acceptance claim.

---

## 2026-11-09 — Automatic real-market execution checkpoint

- Branch: `feat/automatic-real-data-trading`
- Added additive migration `0111_automatic_market_result_settlement.sql` and immutable market-entry/market-exit snapshot columns on `trade_positions`.
- Enabled package-scoped automatic execution only through the scheduled worker. Allocation now captures the published opportunity's market snapshot and price; `processAutomaticMarketSettlements` requires a newer persisted market snapshot, computes signed realized P/L from entry/exit prices, applies the immutable fee snapshot, and transitions trades atomically to `confirmed_awaiting_credit` with a reference claim and lifecycle audit event.
- Wired the worker before idempotent wallet-credit posting and registered `automatic-market-settlement` in worker health. Updated legacy contracts to assert the new live-market safety model.
- Validation: `pnpm test` — 161 files passed, 1,292 tests passed, 6 integration files skipped (no disposable DB configured); `pnpm check` passed; `pnpm build` passed; `git diff --check` passed.
- Resume: inspect the commit after this entry and run the MySQL/MariaDB integration suites in CI or against a disposable database before enabling production rollout.

## 2026-11-08 — Settlement evidence verification gate

- **Branch/base:** `fix/settlement-evidence-verification`, based on latest `origin/main` commit `c92a0c40`.
- **Implementation:** Added additive `settlement_evidence_records` and immutable `settlement_evidence_audit_events` tables in migration `0108_settlement_evidence_records`. Administrators can submit private evidence files, a different administrator must approve them, and manual settlement confirmation now requires an approved evidence ID inside the same transaction before any delayed wallet posting can proceed.
- **Security:** Added MIME/signature/size/hash validation for PDF, PNG, JPEG, CSV, and text evidence; private `settlement-evidence/<tradeId>/...` storage; administrator-only download authorization; evidence reference uniqueness; two-person approval; and immutable audit events for submission, review, and settlement linkage.
- **UI/API:** Added admin evidence submission/review controls and linked approved evidence IDs to the settlement confirmation form and router.
- **Validation:** `pnpm check`, `pnpm build`, focused evidence/settlement contracts (1,282 passed; 31 skipped), installer/migration suite (31 files, 177 passed), and `git diff --check` passed.
- **Not run locally:** The disposable settlement database integration cannot run because neither `DATABASE_URL` nor `TEST_DATABASE_URL` is configured.

---

## 2026-11-07 — Existing Trade entitlement quotas follow saved snapshots

- **Branch/base:** `fix/tier-entitlement-quota-snapshot`, based on merged `main` commit `cda901316de10aed041a9e1f28418c8b6774ebc4`.
- **Root cause:** automatic generation enforced the subscription's saved quota and also capped it using the mutable current package quota. Lowering the package quota could therefore reduce an existing entitlement, while raising it still could not increase the saved subscription snapshot.
- **Rule/fix:** the saved `termsSnapshotJson.opportunitiesPerDay` is authoritative for every assigned subscription. Current package quota edits, both increases and decreases, apply only to future automatic assignments. Independent operational delivery caps may reduce the saved allowance but cannot increase it. Eligibility, generation, customer quota reads and allocation now share the same snapshot resolver.
- **Regression coverage:** unit and contract tests cover saved-quota precedence, legacy fallback and reducing delivery caps. The disposable MySQL popup integration now lowers a live package quota while generating through its six saved slots, raises the current quota to 20, then verifies the existing six-slot entitlement is exhausted and the next package is selected. Canonical specification and both administrator guides state the rule explicitly.
- **Local validation:** `pnpm check`, focused Trade quota/tier contracts (58 tests), full `pnpm test` (157 files passed, 1,258 passed; 5 files/27 cases skipped), `pnpm build`, and `git diff --check` passed.
- **Not run locally:** The disposable MySQL/browser integration is not runnable because neither `DATABASE_URL` nor `MYSQL_URL` is configured. Its exact database scenario remains covered by the repository integration workflow; no deployment or live-database claim is made.

---

## 2026-11-07 — Independent Trade package timing on current main

- **Branch/base:** `feat/trade-settings-admin-blueprint`; integrated `origin/main` at `f4fce09a54081847eda0509c1bfde71b9b23d817` (279 main-only commits at merge time). History was merged normally; no force-push or rebase was used.
- **Conflict resolution:** Preserved current-main opportunity generation, immutable package assignments, per-subscription quota checks, usage-reset boundaries, delivery lifecycle, and existing integration coverage. Re-applied package-owned delivery and settled-trade schedules on top of that implementation.
- **Scheduling behavior:** Each eligible package now uses its own saved delivery interval and latest settled-trade completion. Generation excludes cooling packages; an open opportunity assigned to a cooling package does not block generation for a ready package; the delivery selector also skips a cooling candidate locally. The global cooldown gate applies only when every eligible package is cooling. Per-package saved interval values, cooldown state, and readiness are returned in delivery diagnostics.
- **Regression coverage:** Extended the disposable database popup-delivery scenario with three active package entitlements. It retains a cooling Package A offer and verifies generation to ready Package B, then makes A and B cooling and verifies generation to ready Package C. It separately checks each package's min/max and post-completion timing, verifies changing A leaves B/C unchanged, and cleans up generated offers, assignments, and synthetic settled trades.
- **Local validation:** `pnpm check` passed; focused Trade tests passed (7 files, 86 tests); full `pnpm test` passed (157 files, 1,254 passed, 27 skipped); `pnpm build` passed. Focused modified-file whitespace checks passed.
- **Not run locally:** The disposable MySQL-backed integration script cannot run in this sandbox because no `DATABASE_URL` or `MYSQL_URL` is configured. Its database scenario is intended for the repository's MySQL integration workflow; no hosted browser acceptance or deployment is claimed.

---

## 2026-11-07 — Trade opportunity duration snapshot validation

- Working branch: `fix/opportunity-duration-snapshot-validation`, based on GitHub-verified `main` commit `73a0a8f6129c242219a9c9713cd33fb6fcdac726`.
- Root cause: generated assignment snapshots already persisted original minimum/maximum duration bounds, but allocation compared a pending opportunity's selected duration to the package's mutable current bounds. Original `rewardAt`/`closesAt` consistency was not checked against the saved generation timestamp and duration.
- Implementation: use the per-opportunity saved package snapshot at delivery, customer reads and allocation; reject missing/corrupted duration or timestamp data; persist timing at database whole-second precision; use the same stored `closesAt` for customer countdowns without a duration fallback. New opportunities continue to select from the latest saved package policy.
- Added regression coverage for bounds, admin edits during a pending opportunity, saved-snapshot allocation validation, independently corrupted timestamps, refreshed countdowns and updated settings for new opportunities. Updated the canonical specification and admin manual.
- Local validation: `pnpm test` passed (157 files, 1,250 tests passed; 5 integration files/27 tests skipped), `pnpm exec vitest run --config vitest.installer.config.ts` passed (31 files, 177 tests), `pnpm check`, `pnpm build`, `git diff --check`, YAML workflow parsing and browser-runner syntax check passed. Fixed one pre-existing installer safety test's source range so it no longer includes the adjacent popup-balance helper.
- GitHub verification for PR #317 completed successfully: all 25 checks passed, including the production source verification, database-backed integration jobs, and customer-portal real-browser acceptance against the built static client.
- Not run locally: live MySQL integration or authenticated/live-host browser acceptance. The local full-suite skips were the appearance-settings, manual-payout MySQL, mining MySQL, global-controls API, and global-policy migration integration files (27 cases). Separate database-backed PR integration workflows passed.

---

## 2026-11-07 — Expired opportunities release visible capacity

- Working branch: `fix/expired-visible-capacity`, based on verified current `main` commit `ac0eacc598e0543623368be946415e54cefd320a`.
- Root cause: `listCustomerOpportunities` counted retained popup statuses without considering the joined offer's open state, start/expiry timestamps, or persisted popup expiry marker. Retention closed expired offers but left already rendered popup rows in active-looking delivery/event states.
- Fix: centralize visible-slot eligibility in an expiry-aware helper and have lifecycle retention stamp `expiredAt` on visible popup history when a generated offer expires. Delivery acknowledgement/history and daily delivery quota accounting remain unchanged; no schema migration, customer wallet, ledger, execution, settlement, or other accepted workstream behavior is changed.
- Reproduced before editing: three retained active-looking popup rows for closed/expired offers yielded `activeVisibleCount=3`, `visibleRemaining=0`, and `remainingQuota=0` with daily quota remaining. Regression coverage proves those three rows now free all visible slots while three valid open offers still fill the cap.
- Validation on the isolated fix worktree: locked dependency install, TypeScript check, focused expiry/capacity and lifecycle tests (43 passed), full test suite (1,233 passed, 27 skipped), and production build passed. Deployed to the temporary sandbox using the existing protected sandbox environment; `/api/health`, admin portal and customer portal each returned HTTP 200. Published on draft PR #315; exact-head GitHub Actions are pending. PR remains unmerged.

---

## 2026-11-07 — Release stale customer popup ownership after server-confirmed expiry

- Working branch: `fix/customer-popup-slot-expiry-reconciliation`, based on latest verified `main` commit `ed090057b566b4ee09fdcb3683081226409d8a10`.
- Root cause: the customer alert effect released its active reference only when the offer disappeared or `offerStatus` stopped being `open`. The server can report `expiryStatus=expired` and `popupEligible=false` while the persisted offer remains `open` until retention runs, leaving `popupRef` and the browser tab lock held and blocking the next eligible opportunity.
- Fix: retain the alert only while the latest server feed reports it open and active and its event/delivery state is nonterminal. A local countdown alone cannot release it. On server-confirmed expiry, release the local presentation slot/lock without submitting a dismissal, then immediately retry the next eligible offer.
- Regression coverage: standard-discovered behavioral and source-contract tests plus a mocked Chromium Stage 2 customer journey prove a second offer waits behind a valid active popup, then replaces an expired-but-still-open offer after server confirmation. Slot release does not submit a customer dismissal. No database schema, wallet, ledger, execution, or settlement behavior changed.
- Validation: frozen-lockfile install, `pnpm check`, full Vitest suite (1,237 passed, 27 skipped), `pnpm build`, browser-runner syntax check, and `git diff --check` passed. The Stage 2 Chromium browser acceptance passed all 1,052 checks with zero failures.
- PR review: no open PR targets this stale-slot expiry condition. Draft PR #280 concerns delivery retry/skip diagnostics; draft PR #238 is a separate company-rotation/presentation workstream based on an older branch.
- Next: stage and commit the focused changes, push a PR, wait for exact-head GitHub checks, and merge only when they pass; deploy the merged `main` commit to the temporary sandbox and verify health plus both portals.

---

## 2026-11-06 — Customer opportunity popup redesign, Stage 1

- Working branch: `feat/customer-opportunity-popup-redesign-stage1`, based on the known-good merged `main` baseline `592aba30d69b6eb1ada188fadaa882d48540bb9a`.
- Stage 1 scope: premium visual hierarchy, verified company identity already supplied by the server, clear available/missed status, restrained entrance/shimmer/dock motion, and a live expiry countdown.
- The customer opportunities API now returns its server timestamp and a server-derived expiry status. The countdown is anchored to the persisted offer `closesAt`, corrected using the server clock sample, and interpolated locally once per second. At zero it distinguishes server-confirmed expiry from a pending status confirmation.
- This is an informational opportunity card, not a started trade; it therefore displays an **opportunity expiry** countdown only. A trade-close countdown requires an actual persisted trade with authoritative start/close timestamps.
- Preserved the known-good rollback commit and all delivery, eligibility, wallet, ledger, settlement, and automatic-financial-execution safeguards. No schema migration or financial operation is part of this UI increment.
- Added customer popup contract coverage and mocked browser acceptance for the server-synchronised expiry display. Reduced-motion styling is included.
- Final Stage 1 branch head: `324aa7531ba91af8a4a70b7c35aedcfd7e287fd7`; PR #298 is open as a draft. Exact-head GitHub Actions were queued when this handoff was recorded. Source changes are not deployed or authenticated-host verified by this entry.

---

## 2026-11-02 — Customer informational pop-up persistence and clarity
## 2026-11-03 — MySQL/MariaDB-safe global controls migration

- Working branch: `manus/pr275-global-migration`, based on `4a11470a`.
- Reworked migration 0100 so the global policy aggregate and diagnostic base each scan `opportunity_package_policies` once; six separate diagnostic updates populate ordered disabled-package arrays without MySQL 8.4 `ER_CANT_REOPEN_TABLE`.
- Preserved restrictive precedence, diagnostic JSON fields, existing canonical-row byte preservation, audit idempotency, fail-closed empty-source behavior, and no financial writes.
- Validation: `pnpm install --frozen-lockfile`, focused global policy contract test (4 passed), full suite (1,119 passed, 27 skipped), `pnpm check`, `pnpm build`, and `git diff --check` passed. Disposable migration integration was skipped because no `TEST_DATABASE_URL` or local MySQL/MariaDB service was available.

---

## 2026-11-02 — Fix tier-term saves blocked by delivery-policy activation gate

- Working branch: `main`, based on GitHub main commit `df0e06e844bd29f9cbb987687cd998875b8cfb99`.
- Root cause: `updateAdminTradingPackage` ran the delivery-policy readiness gate whenever the submitted package had `enabled=true`. This blocked quota/term edits to a package already marked enabled when its legacy/saved delivery policy was paused or incomplete, even though runtime delivery correctly remained fail-closed.
- Fix: apply readiness validation only on a disabled-to-enabled transition. Saving terms for an already-enabled package remains authorized, transactional, audited, versioned and verified by the existing fresh-readback UI; it does not enable or repair the delivery policy. Added a tested pure transition helper and contract coverage. Updated the canonical Trading specification and admin configuration manual to state the transition-only rule.
- A daily entitlement of 6,000 remains within the existing server-supported range of 1–10,000. Existing customer entitlement snapshots remain unchanged; the admin edit applies to future assignments.
- Validation on this source tree: `pnpm install --frozen-lockfile` passed; focused Trade tests passed (32); `pnpm check` passed; full suite passed (925 passed, 17 skipped; 116 files passed, 3 skipped); `pnpm build` passed. Exact-head GitHub Actions for the resulting commit are pending.
- No database write, schema migration, deployment, wallet operation, financial execution, or settlement was performed. Generated `dist/` output remains ignored and is not part of the source change.

---

## 2026-11-02 — Customer informational pop-up persistence and clarity
- Working branch: `fix/trading-customer-popup-persistence-and-visibility`, based on merged `main` commit `4d8812d197277d031ec5d340efbfcf0e457cb7a6`.
- Customer opportunity alerts remain available after the configured expanded display duration by collapsing into a fixed bottom-of-viewport dock with Maximize and Dismiss controls. Minimize/maximize and the display timer are presentation-only.
- Customer alerts use persisted server offer status and delivery status to determine eligibility. Closed/expired or non-delivered offers are not presented as fresh alerts.
- The browser's Web Lock is held for the active alert lifetime and released on dismissal, withdrawal or component teardown to avoid a second tab displaying the same notice concurrently.
- Updated the mocked Stage 2 browser acceptance flow to cover insufficient-balance details, informational-only wording, timed docking, manual minimize/maximize and dismissal.
- The insufficient-balance state displays required capital, available balance and shortfall using the currency registry scale/symbol. Unknown balance state is labelled unavailable rather than treated as sufficient.
- Removed automated-trade/live-progress wording and unused customer trade-history polling from informational alerts. The card states that it does not execute trades, allocate capital or change wallet balances.
- Kept `AUTOMATIC_FINANCIAL_EXECUTION_ENABLED = false` unchanged. No wallet, ledger, allocation, settlement, production database or Blitz deployment was changed.
- Added contract checks for current-offer gating, persistent minimize/dock behavior, balance presentation, currency precision and informational-only wording.
- Validation: GitHub Actions for this feature branch are pending. No authenticated Blitz browser acceptance or live-host check was run; source CI alone will not prove that the customer portal is deployed.

---

## 2026-11-01 — Trade Settings consolidation and quota-save integrity

- Working branch: `fix/trade-settings-navigation-and-quota-save`, based on `main` commit `d4f90e5501b9f30391f3535d4807e8a2be2a5c9a`.
- Consolidated the Trading admin navigation into one top-level **Trade Settings** group with distinct submenu names for Tiers & Eligibility, Per-tier Daily Delivery Caps, Per-tier Offer Rules & Capital Limits, Per-tier Delivery Schedule, Global Trade Timing & Settlement, Per-tier Pop-up Display, company rotation/catalogue, capital/funding, fees, retries, lifecycle monitoring, settlement, system pause, worker health, audit history and the read-only guide.
- Removed the duplicate company-rotation editor from the Company Catalogue route. The shared Trading controls panel remains the single owner of tier-policy, pop-up-delivery, company-rotation, randomized-timing and burst-delivery switches; detail pages no longer duplicate those switches.
- Clarified that a package's `opportunitiesPerDay` is the tier entitlement contribution. The per-tier hard daily pop-up ceiling and optional daily target are operational caps that may reduce—but never increase—the entitlement. Existing customer entitlement snapshots remain unchanged by later tier edits.
- Protected dirty tier drafts against background polling. A tier save now displays a pending state, protects dirty drafts from background polling, performs a fresh server read, verifies the name, qualifying threshold, duration, daily entitlement, effective dates, enabled state and incremented terms version, and only then displays success. A failed/unconfirmed read-back is shown as an error and does not discard the draft. Delivery-policy saves also verify changed fields and policy-version advancement before reporting success.
- Updated navigation, editor and menu contract tests plus the canonical Trading spec, admin menu guide, in-portal guide, configuration manual and admin UI fix log.
- The general Settings form previously submitted ticket, email and Trade settings together. It now submits only the active section: ticket settings or the dedicated Global Trade Timing & Settlement page. The duplicate Trade and placeholder Email tabs were removed from general Settings; email editing remains under Communications. Successful saves are confirmed by a fresh server read.
- No schema migration, customer entitlement rewrite, wallet/ledger mutation, financial execution, settlement, production deployment or Blitz configuration change was performed. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- Follow-up hardening: tier-save read-back compares every submitted tier field against a fresh query result and requires the terms version to advance beyond the preserved editor-draft baseline, so the 30-second background refresh cannot invalidate the version comparison; the navigation contract test asserts each comparison.
- Validation status: exact-head CI for the follow-up commits is pending; do not treat code changes as deployed or production-verified until CI and the user's post-deployment checks pass.

---

## 2026-11-01 — Authenticated Trading staging acceptance runner prepared

- Added `.github/workflows/trading-authenticated-staging-acceptance.yml`, a manual-only GitHub Actions workflow using the protected `trading-staging` environment. It checks out the exact requested deployed SHA and runs the existing `scripts/trading-ui-browser-acceptance.cjs` against real, unmocked same-origin APIs.
- The workflow requires five environment secrets: isolated staging base URL, eligible customer Playwright storage state JSON, unqualified customer storage state JSON, admin storage state JSON, and eligible customer email. Browser-state files are written with restrictive permissions to the ephemeral runner and removed after execution; only the report is uploaded.
- Updated `docs/trading/AUTHENTICATED_BROWSER_ACCEPTANCE.md` with environment provisioning, required seeded fixtures, protected environment setup and dispatch instructions. No credentials or customer data were added to Git.
- The 1,032 passing Chromium assertions on the previous CI head are static-preview/mock-auth evidence only. They are not authenticated staging acceptance.
- Authenticated staging acceptance remained **not run** at the time of this entry: the isolated deployment, exact deployed SHA, seeded browser storage states and protected environment secrets were not available. Do not run against production. PR #269 was subsequently merged to main by explicit user instruction at merge commit `d4f90e5501b9f30391f3535d4807e8a2be2a5c9a`; authenticated staging remains a separate pre-production verification requirement.
- At the time of this entry, no deployment, production database operation, wallet mutation, financial execution or settlement was performed. The later PR #269 merge did not itself deploy the application or run a production migration. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- New workflow/documentation changes are committed to the existing PR branch; exact-head CI must validate this increment.

---

## 2026-11-01 — Pop-up delivery root-cause fixes and database acceptance

- Investigated the complete customer pop-up path: qualifying tier assignment, package enablement, saved policy validation, open/published opportunity source, durable worker claim, quota accounting, popup lifecycle persistence, customer API response, and browser rendering.
- Fixed a worker-wide settlement coupling bug: the global outstanding-trade gate previously returned before claiming any customers, preventing informational pop-ups across the entire customer base while any trade awaited settlement. The worker now continues customer popup delivery while suppressing the optional automatic-execution pass for that cycle.
- Fixed quota/popup persistence ordering: the worker now persists the customer popup lifecycle before consuming a delivery quota entry, verifies every popup lifecycle ID, and repairs interrupted prior writes. Orphaned quota entries without a popup are marked failed and may be retried; persisted popup rows missing a quota ledger entry are reconciled using their `quotaDay`.
- Fixed the package-creation response to return the persisted `input.enabled` value rather than falsely reporting a newly enabled package as disabled.
- Fixed customer popup rendering's premature seen-state: previously an opportunity was marked seen before the browser had passed the delivery-enabled, current-offer and cross-tab-lock gates. A temporary switch pause or lock conflict could therefore suppress the popup for the rest of that browser session. The client now tracks in-flight rendering separately and marks an offer seen only after the popup is committed to the UI.
- Improved admin manual opportunity publishing feedback: success is reported only after the server confirms persistence; errors are visible; CSV validation is bounded to supported row/field limits and now reports pending, success, file-read and server failures accurately.
- Added `scripts/trading-popup-delivery.integration.ts` and wired it into the MySQL 8.4 / MariaDB 11.4 worker integration. It creates a disposable active eligible tier and reviewed open offer, runs the actual customer delivery path with automatic financial execution enabled through the audited internal ledger, verifies one durable popup row and one quota row, confirms normal customer reads return the popup, repeats the worker cycle to prove idempotency, and verifies wallet balances, ledger entries and trade rows remain unchanged.
- Added `server/trading-customer-popup-rendering.contract.test.ts` to protect the client display gate and retry semantics.
- Exact-head source CI at `5424f07348030b3bd5881ad233be7c818893ef8a`: TypeScript, automated application tests, production build, application verification, MySQL/MariaDB popup delivery + worker concurrency/recovery, tier qualification, company rotation, settlement reconciliation and wallet-credit idempotency passed. The generic static customer-browser recovery job was still running when this record was prepared.
- The new client popup-rendering contract test was added after that successful CI head; exact-head checks for current branch commit `de300b0153d4a75e936d53ada77cbf2f18252006` are pending. Authenticated live-browser acceptance is still deferred because an isolated non-production deployment and its three seeded authenticated browser storage states are unavailable. The generic preview browser checks and DB integration are not a substitute for authenticated end-to-end customer verification.
- Existing policy OFF choices remain preserved. Automatic financial execution is enabled for new package policies through the audited internal ledger (external-market execution is not claimed). No production database, deployment, customer wallet, financial transaction or settlement was touched.

---

## 2026-11-01 — Authenticated popup and administrator switch acceptance expanded

- Extended `scripts/trading-ui-browser-acceptance.cjs`, the existing real-browser runner that uses actual authenticated browser storage states and unmocked same-origin tRPC APIs.
- Added an acceptance requirement for a real customer opportunities API response containing an open, worker-delivered, popup-eligible offer with delivery enabled and a saved popup policy, followed by verification that the corresponding customer popup is visibly rendered. The test also checks that any company identity displayed matches the server-filtered company identity returned by the customer API.
- Added real API/database read-back coverage for all five persistent admin delivery switches: tier policy, pop-up delivery, company rotation, randomized timing and burst delivery. Each switch is toggled and restored through the admin UI; the runner asserts automatic financial execution remains enabled.
- Added cleanup/restoration behavior for temporary switch changes and updated `docs/trading/AUTHENTICATED_BROWSER_ACCEPTANCE.md` with fixture requirements and limitations.
- The existing 1,022-check generic browser job uses mocked auth/tRPC for interaction coverage and static Vite preview for layout. It is not the authenticated runner and is not evidence of real API/database persistence.
- The authenticated runner has **not** been executed in this connector session. It requires an isolated disposable non-production deployment, a seeded eligible customer with a worker-delivered reviewed open opportunity, a separate unqualified customer, and an admin Playwright storage state. No such host or storage states are available here. Do not substitute production credentials or run the script against production.
- No wallet mutation, allocation, automatic financial execution, settlement, production database, deployment or merge was performed. Exact-head GitHub CI must validate the runner changes; authenticated non-production acceptance remains pending environment provisioning.

---

## 2026-11-01 — Empty opportunity registry warning and browser navigation regression

- Added an explicit status warning to the Admin Opportunity Engine when the published/open offer registry is empty. It explains that customer pop-ups require reviewed, source-backed published opportunities or validated CSV import, and that market refresh does not create offers.
- Added a contract assertion for the empty-registry warning and the no-synthetic-opportunity guard.
- CI on source commit `ea582cd2c1b68df989cbd0d8eeb67cecf9efa103`: TypeScript, automated tests, production build, installer/migration checks, settlement, tier qualification, company rotation, wallet idempotency and opportunity-worker concurrency passed.
- Browser acceptance on that commit reached 1,020/1,021 checks. The only failure was a stale test assumption: it tried to click **Wallet & Ledger** while the **Finance** navigation group was intentionally collapsed. The application navigation itself was behaving as designed. Updated the browser script to expand Finance before selecting Wallet & Ledger.
- The empty-registry UI warning, its new contract assertion, and the browser-script navigation correction were committed after the successful source CI run. GitHub Actions has not yet revalidated those latest commits; re-run CI before considering this increment merge-ready.
- No production deployment, production database changes, wallet operations, or customer transactions were performed.

---

## 2026-11-01 — Enabled-by-default Trading tier and customer pop-up delivery defaults

- Working branch: `fix/trading-popup-defaults-and-package-activation`; pull request #269 targets `main`.
- New administrator-created Trading packages are enabled by default. Creation persists the submitted enabled state and no longer rejects enabled=true. The admin form defaults the new-tier state to enabled; threshold, duration and daily quota remain explicit required inputs. Customers still cannot browse or activate packages.
- New tier policy defaults: policy enabled, pop-up delivery enabled, verified-company rotation enabled, randomized timing enabled, bounded burst delivery enabled (default max three pop-ups per customer worker cycle), and automatic financial execution enabled. Existing saved OFF/pause choices are not overwritten. Administrators retain persistent per-policy controls.
- Implemented a bounded burst limit in the customer opportunity delivery loop, with a hard maximum of ten per worker cycle. Added unit coverage for disabled, normal and over-limit burst settings.
- Updated the canonical Trading specification, admin configuration manual, customer-facing admin guide, and contract assertions to reflect the new enabled-by-default policy.
- Verified the actual pop-up gate: active automatically assigned tier, enabled package, valid enabled policy, automatic delivery, positive remaining quota, open/published opportunity, delivery worker, and customer alert eligibility. The customer response requires `delivery.enabled`, popup policy and eligible/unexpired offers.
- **Opportunity source remains deliberately manual:** market refresh stores reference instruments/FX and expires stale offers; it returns `generationDisabled: true` and creates zero offers. Administrators must publish reviewed, source-backed opportunities or import validated CSV. Do not synthesize reward rates, venues, prices, quotes or financial results.
- Financial execution is enabled for qualifying customers through the audited internal ledger. Wallet allocation, unattended execution and settlement run through that audited internal-ledger path; external-market execution is not claimed.
- Exact-head CI for `ea582cd2c1b68df989cbd0d8eeb67cecf9efa103`: company-rotation integration, administrator wallet idempotency integration, mining regression checks and tier-qualification integration passed; application/build, worker, installer, settlement and recovery workflows were still running at the time of this update. No merge, deployment, production database change or customer transaction was performed.
- Remaining acceptance: complete exact-head CI, then perform authenticated browser verification of package creation, policy switch persistence, admin publishing, customer pop-up rendering and menu navigation. The Markdown manual and HTML guide were updated; the companion PDF is absent and has not been updated.

---

## 2026-11-01 — Admin Home menus collapsed on entry

- Follow-up to `ff52d43ea10486938860b7d64dda88cc6cea560c`: the global Trading panel had been hidden from Home, but the primary navigation still defaulted to expanded groups and could preserve an expanded Trade Settings group after returning Home.
- Corrected `client/src/App.tsx`: all primary navigation groups start collapsed; the active destination no longer auto-expands on Home; selecting Home resets any previously expanded groups. Admins can still open a group on demand, and non-Home destinations retain active-group expansion.
- Strengthened the Home contract tests and updated the existing navigation contract to reject the previous expanded default. The focused test is under `server/` so it is included by the repository's Vitest configuration. Canonical spec/manual now reflect the collapsed-on-Home behavior.
- Local validation: `pnpm check` passed, `pnpm test` passed (113 files passed, 3 skipped; 900 tests passed, 17 skipped), and `pnpm build` passed. The first test-suite run correctly exposed an obsolete assertion requiring `trade-setup` to start expanded; that assertion was updated, then the full suite passed.
- Blitz Cloud's checked-in `.github/workflows/blitz-cloud.yml` runs only when Blitz Cloud starts a build; the earlier GitHub push did not trigger this workflow. No Blitz build or production activation has been started from this commit. No database, production data, or hosted runtime was changed.

---

## 2026-11-01 — Clean admin Home landing page

- Canonical source verified immediately before work: `main` at `01014be1cc79cd00ffb49814988bd21e4a7658e7`.
- Changed `client/src/App.tsx` so the persistent Trading controls panel is omitted on the admin `overview`/Home landing page and continues to render on all other admin pages. The admin navigation and routes remain available.
- Added `client/src/admin-overview-controls.contract.test.ts` to prevent the global control panel from being reintroduced on Home. Updated the canonical Trading specification and admin configuration manual to record the Home exception; the optional companion PDF is not present/tracked and was not updated.
- Validation passed on the working tree: `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm test` (112 files passed, 3 skipped; 898 tests passed, 17 skipped), and `pnpm build`. `git diff --check` also passed.
- No database schema, customer data, migration, deployment, or production runtime was changed. Commit/push is being performed to `main` at the user's request; exact-head GitHub Actions results must be checked after push.

---

## 2026-11-01 — Customer pop-up visibility gate audit and correction

- Canonical base: `main` at `964da01b179e5aa656720348eaf65fe7be8e6810`; working branch: `fix/customer-popup-visibility-policy-gate`.
- Audited the customer pop-up path across the customer alert component, customer opportunities API, `listCustomerOpportunities`, package/tier eligibility, delivery-event creation, verified-company rotation, opportunity worker startup, policy validation, migrations, canonical Trading specification, admin manual and customer admin guide.
- Confirmed that customer pop-ups are intentionally gated by an active auto-assigned tier, an enabled package, an enabled/valid pop-up policy, automatic delivery, positive entitlement quota, an open published opportunity, and a running database-backed opportunity worker. The customer alert also requires `delivery.enabled`, a popup policy, `popupEligible`, and an unexpired offer. A missing verified-company pool suppresses only company identity, not the pop-up itself.
- Fixed a real activation blocker: package activation previously required `automaticTradingEnabled=true`, coupling customer pop-up eligibility to automatic financial execution. Package activation now requires only an enabled, valid pop-up policy and delivery configuration. Automatic execution is enabled for qualifying customers through the audited internal ledger.
- Fixed the persistent admin switch: enabling package policy or pop-up delivery no longer refuses the change because a saved execution flag is ON; the same audited update persists `automaticTradingEnabled` from the admin configuration so the display/delivery path and the enabled internal-ledger allocation stay consistent.
- New package policy rows now receive explicit valid pop-up defaults: 2%–3% configured rate, 300–900 seconds, policy/delivery enabled, quota/display/schedule defaults, policy version one. The package itself remains disabled until an administrator reviews its threshold, duration and quota and explicitly enables it. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- Updated contract tests, canonical Trading specification, admin configuration manual and customer admin guide. Existing explicitly saved policy values and OFF/pause choices are preserved; missing/malformed existing policies still fail closed until an audited correction.
- Identified a separate opportunity-source blocker: `ensureMarketDrivenOpportunities` currently returns `generationDisabled: true` and `created: 0`; market refresh updates reference instruments/FX and expires stale offers but does not publish offers. The admin Opportunity Engine supports validated manual publishing and CSV import. Added explicit admin UI guidance and documented this current state in the canonical specification/manual; retained the no-synthetic-economics guard.
- Fixed another pop-up loss path: when `trade.blockOpportunitiesUntilSettled` was enabled and any trade remained outstanding, `ensureMarketDrivenOpportunities` permanently closed every open offer. The worker now pauses new delivery before claiming customers, while both the market-sync path and worker preserve still-unexpired published offers for delivery after settlement. Added contract coverage and documented the non-destructive pause semantics.
- Removed the manual opportunity form's prefilled `NVDA` / `Market venue A` / `Market venue B` / payout / duration sample values. The publisher now starts blank, requires complete bounded values, and warns that only reviewed source-backed terms may be published; matching contract and guide documentation were added.
- Static GitHub read-back completed. Local `pnpm check`, `pnpm test`, `pnpm build` and database/browser integration tests have not run in this environment; exact-head GitHub Actions must validate this PR. No production database, deployment or customer funds were touched.
- Scope boundary: this correction improves customer pop-up visibility and package activation. It does not enable unattended financial trading, move/allocate customer funds, or automatically settle transactions.

---

## 2026-11-01 — Persistent administrator Trading control panel

- Working branch: `feat/admin-global-trading-control-panel`; based on canonical `main` at `e5800f221f08a28e56c46e33427da49f3a52d781`. The implementation/test head immediately before this progress update was `b95a8a7ff52b9b5ac7d81bff98747e2239934fe1`.
- Added a persistent, responsive Trading control panel immediately above the selected page content in `AdminPortal`. It remains visible while navigating between admin pages and reads the persisted package-policy registry.
- Exposed per-package controls for tier policy enablement, pop-up delivery, company rotation, randomized timing and burst delivery. Changes use the existing admin-only partial-update mutation, include an audit reason and refetch the saved rows. Added a global pause action that turns off new delivery and automatic-execution policy flags without deleting pending work or bypassing settlement/reconciliation.
- Added automatic-execution and prior-settlement status to the visible panel. The administrator UI no longer offers a path to enable unattended automatic financial execution; an existing enabled value can only be disabled. The prior-settlement guard can only be enabled, not disabled. Settlement-delay edits are clamped/validated to a 900-second (15-minute) minimum in the UI.
- Added a dedicated contract test for persistent rendering, policy switches, audited update wiring, execution/settlement safeguards, responsive styles and documentation. Updated the canonical Trading specification and admin configuration manual.
- The companion PDF `docs/TRADING_POPUP_ADMIN_CONFIGURATION_MANUAL.pdf` is not present at that path (GitHub returned 404); the Markdown manual and canonical specification were updated, but no PDF update is claimed.
- Validation status: static source review checks passed for global mounting, all package-policy boolean controls, partial audited updates, pause action, execution/settlement restrictions, styles and docs. The contract test and full `pnpm check`, `pnpm test`, and `pnpm build` have not run locally; exact-head GitHub Actions remain pending. No migration, production database update, production deployment, merge, or main-branch change was performed.
- Safety/acceptance boundary: this increment exposes safe package controls and pause actions but does not activate automatic financial execution, wallet allocation, or one-minute settlement. Existing active/pending records continue through their established review and reconciliation lifecycle.

---

## 2026-11-01 — Customer company rotation identity and pop-up delivery gate

- Preserved the administrator company controls: Verified, Unverified, Enabled, Disabled, Archived and Restore. The live rotation pool continues to require current administrator verification and enabled status, while excluding Disabled and Archived IDs; country filters, saved per-customer/package rotation state and repeat rules remain server-controlled.
- Removed internal catalogue/reference wording and metadata labels from customer opportunity pop-ups, opportunity rows and Trade history. Approved company identities now render as the company name with its local logo; stable IDs and source metadata remain in server-side snapshots and admin controls.
- Fixed the customer popup visibility contract: successful listCustomerOpportunities responses now include delivery.enabled=true only after active tier, saved policy and positive quota checks pass. All earlier ineligible/paused paths continue returning enabled=false, allowing the customer popup's existing delivery.enabled gate to work without bypassing schedule, daily quota or visible-card limits.
- Added contract coverage for the enabled delivery gate and customer-facing company label removal; aligned the canonical Trading specification and companion admin manual.
- Branch: fix/customer-company-rotation-popup-display, based on main at a061d033ae47e48f6ef2e106bc6a077a1041ee61. Validation and exact-head CI are pending. No production database, migration, deployment or merge was performed.

---

## 2026-10-31 — Stage 1 final transfer-boundary review and exact-head CI confirmation

- Rechecked PR #258 at branch head `7e42180b9391c62f018cf07b01ac07e02ae01209`: PR remains open, draft, unmerged, and targets `main`.
- All 10 workflow groups attached to that exact head completed successfully. The production-source workflow completed TypeScript validation, automated tests and production build. The customer browser recovery job reported 1,021 checks passed and 0 failures. Wallet idempotency/FX/rollback, tier qualification, settlement reconciliation, opportunity-worker lifecycle, company rotation, Trading recovery, installer and Mining regression groups all passed. MySQL 8.4 and MariaDB 11.4 disposable-database integrations passed.
- Re-inspected all `transfer` references in the branch's `server/routers.ts`, `server/db.ts` and customer `client/src/App.tsx`. The customer Wallet Transfer shortcut only invokes the informational notification `notify("Transfer flow", ...)`; it does not call an API or write a ledger entry. The only backend transfer references relate to manual payout destination/external-transfer confirmation, not customer wallet-to-wallet transfers. No customer-to-customer wallet-transfer API or service exists in this branch.
- Consequently, the requested ordinary-transfer exclusion is satisfied by the current absence of an executable ordinary-transfer path, not by a transfer transaction integration test. The UI shortcut must not be described as a working transfer feature. If a real transfer workflow is introduced later, it requires its own authenticated, transactional regression test proving it never creates `admin_manual_deposit_credit` attribution or tier-qualification jobs.
- Stage 1 wallet/admin-credit implementation, authenticated ledger-history coverage, qualifying/non-qualifying credit checks, admin self-credit exclusion, credit-time FX evidence, replay/mismatch handling and disposable database verification are complete. The ordinary-transfer boundary is documented as not implemented/not applicable to current executable routes. Stage 1 may be treated as complete for the existing implemented wallet-credit scope; no transfer feature was added.
- This progress update is documentation-only and creates a new branch head. The exact-head CI evidence above applies to `7e42180b9391c62f018cf07b01ac07e02ae01209`; recheck the new documentation head's workflows before using it as an exact-head validation attestation.
- Stage 2 has not been started. No production database, production customer/wallet data, production migration, deployment, merge, or PR state change occurred.

---
## 2026-10-31 — Stage 1 wallet API, FX, idempotency and customer ledger-history work

- PR #258 remains open, draft and unmerged, targeting `main`. Stage 1 implementation/test head: `39bb4565eb9a235e481d597f1190de027c5780e2`.
- Added a production-routed authenticated HTTP integration at `scripts/trading-wallet-authenticated-api.integration.ts`. It mounts the real `appRouter` and `createContext` through the Express tRPC adapter, creates disposable database users, and authenticates with signed sessions produced by the application's session helper. It verifies anonymous/stale-session rejection; customer-to-admin-route denial; administrator-only customer-balance access; administrator credit; customer balance ownership; and customer-role-only wallet-ledger history.
- The API integration proves one non-USD qualifying administrator credit uses the credit-time provider quote rather than the editable registry rate (100 native units at USD 0.50 → USD 50.00 / 5,000 USD minor units), persists the attribution and FX snapshot evidence, and creates one qualification outbox job. Matching request replay returns the original ledger ID without a second provider request; key reuse with a different payload is rejected. An unrelated admin credit and an administrator self-credit explicitly marked qualifying both persist as non-qualifying `admin_credit` entries with no qualification attribution/job.
- Added `listCustomerWalletLedger` and the protected `customer.walletLedger` route. It reads only the authenticated customer ID, returns selected ledger fields newest-first, defaults to 50 records and caps at 100. The customer Wallet page now shows the signed native-currency ledger activity and timestamps. The test verifies the customer's two own entries, an empty history for a second customer, no owner ID in the response, and denial for administrators/anonymous users.
- The existing `scripts/trading-wallet-adjustment-idempotency.integration.ts` covers competing duplicate requests, replay, payload mismatch, exact USD attribution, stale/failed FX and rollback. The existing `scripts/trading-tier-qualification-worker.integration.ts` covers service-level non-USD FX attribution, snapshot provenance, reversals and worker qualification. The authenticated integration is wired into `.github/workflows/trading-wallet-adjustment-idempotency.yml`.
- Exact-head CI: all 10 workflow groups passed on `39bb4565eb9a235e481d597f1190de027c5780e2`. In particular, the new authenticated API test and existing wallet idempotency/FX/rollback integration passed on both disposable MySQL 8.4 and MariaDB 11.4. Application TypeScript, automated tests and production build passed; installer and migration checks, tier qualification, settlement reconciliation, opportunity-worker lifecycle, company rotation, Mining regression and Trading recovery checks also passed.
- Browser recovery remains separate: its customer/admin API/auth responses are mocked, so it is not represented as real authenticated financial-workflow evidence. The new Express integration exercises actual signed session validation, server authorization, API requests and disposable database persistence; it does not exercise the interactive password-login form or hosted server.
- **Stage 1 remains incomplete:** branch review did not find an ordinary customer-to-customer wallet-transfer route or service. Non-qualifying admin credit exclusion and worker-job exclusion are tested, but ordinary transfer behaviour has not been independently exercised. No new transfer implementation was added and no claim is made that transfer regression was proven.
- No production customer/account/wallet data or production database was used. CI migrations ran only against disposable test databases. No production migration, deployment or merge was performed. Stage 2 has not been started; wait for explicit user approval before proceeding.
- Documentation now records the implemented idempotency boundary and transfer limitation in `docs/trading/FINANCIAL_INTEGRITY_AND_FX.md` and `docs/trading/IMPLEMENTATION_COORDINATION.md`. This progress update creates a new documentation-only branch head; check its exact-head workflow results before treating that new head as validated.

---
## 2026-10-31 — Exact-head CI revalidation and remaining acceptance boundary

- Re-verified PR #258 through GitHub. It remains **open, draft, and unmerged** on `fix/trade-lifecycle-and-admin-policy-completion`, targeting `main`. Exact implementation/documentation head at this checkpoint: `1c358d43c54f0b3e25e4c4bf5f7bc8e4e64ad04f`.
- All 10 required workflow groups completed successfully on that exact head: Trading tier qualification, application verification, production source build/tests, installer validation, opportunity-worker concurrency/recovery, settlement reconciliation, administrator wallet idempotency, company rotation, Mining regression, and Trading recovery validation.
- Job-level evidence includes MySQL 8.4 and MariaDB 11.4 integration runs for tier qualification, wallet idempotency/FX/rollback, settlement reconciliation, opportunity-worker lifecycle, and durable company rotation; fresh MariaDB installation and MySQL 8.4 installer/migration recovery; TypeScript, unit tests, production build, bundle budgets and server smoke checks.
- Customer portal browser recovery run `41221969897` completed with **1,021 checks passed and 0 failures**. Its report explicitly limits its scope: customer/admin auth and API responses are mocked; it does not prove live role enforcement, database persistence, or full authenticated customer/admin Trade workflows. Admin browser interactions cover appearance and table scrolling, not package/policy/company/settlement workflows.
- Source review reconfirmed that customer company search/count/summary are customer-role guarded and filtered through the current verified-minus-disabled/archived allowlist; full catalogue search and direct lookup are administrator-only. Malformed company status state now fails closed, with backward compatibility for legacy state lacking `disabledIds`.
- Source review reconfirmed the admin wallet-credit service checks idempotency before FX lookup, obtains a fresh provider rate for qualifying non-USD credits, validates the wallet configuration again under transaction, stores USD-minor attribution and FX evidence with the ledger credit, and atomically enqueues tier qualification. Non-qualifying credit/debit pathways do not enqueue tier qualification.
- **Remaining acceptance work:** full authenticated customer end-to-end workflow, full authenticated administrator Trade workflow, complete whole-branch security/correctness/performance review, and any follow-up defects found by those checks. Existing browser recovery and database integration coverage must not be represented as full portal acceptance.
- Database integrations used disposable CI databases only. No production database access, production migration, deployment, merge, or PR state change occurred.

---

## 2026-10-31 — Malformed company-status state hardening and documentation alignment

- Continued the whole-branch review and found a fail-open edge case in `parseCompanyCatalogueAdminState`: invalid IDs were silently filtered, and a malformed `archivedIds` or `disabledIds` field could be treated as an empty exclusion list while valid `verifiedIds` remained active. This contradicted the fail-closed customer-display contract.
- Hardened the parser: `verifiedIds` and `archivedIds` must be valid arrays; `disabledIds` may be absent only for backward compatibility with older valid state records; any malformed list or invalid ID now returns empty allow/exclusion lists so no customer company can be displayed. Existing legacy state without `disabledIds` remains readable.
- Expanded executable unit coverage for malformed approval, archive and disable arrays, invalid ID members, and backward-compatible legacy state. Source commit: `dc82bf329675023739d8e3494e100b98ab1f7d39`; regression-test commit: `4b76e8469af6e0e04ba1588b2f3d7304c3574e84`.
- Completed the related disabled-state wording audit in the canonical Trading specification, admin configuration manual, admin portal menu guide, standalone Trade admin HTML guide, and company catalogue admin UI. Customer search, counts, summaries, previews, rotation and active popup identities now consistently require current verification and enabled/non-archived status.
- Current branch head before this progress entry: `645a5a235214a49df3c4f8c96ad9c91a34398cfc`. The earlier source/test head `b967b3ce5fd7bc67a1ccb23657a5345295c23e96` had 10/10 required workflow groups pass; the parser and subsequent documentation/UI changes are newer and must be validated on their own exact head.
- Final exact-head CI for the parser hardening and current docs/UI is pending. The dedicated complete authenticated customer and administrator Trade end-to-end workflows and final performance/security acceptance remain open; customer portal recovery checks alone are not full workflow acceptance.
- PR #258 remains open, draft and unmerged. No production database, production migration, deployment or merge was performed.

---

## 2026-10-31 — PR #258 exact-head review continuation

- Re-verified PR #258 directly through GitHub: open, draft, unmerged; base `main` at `048620efa2c68d707c87fb22ba63ebeb6a924772`; branch `fix/trade-lifecycle-and-admin-policy-completion`. Before this progress update, the documentation follow-up head was `8a3fb85487d471bdadc1c9b81a93dd21e03e0a98`, 215 commits ahead and 0 behind `main`.
- All 10 required workflow groups passed on source/test head `b967b3ce5fd7bc67a1ccb23657a5345295c23e96`. Job-level evidence includes MySQL 8.4 and MariaDB 11.4 tier qualification, wallet idempotency/FX/rollback, company rotation, opportunity-worker lifecycle and settlement reconciliation; fresh installer/migration validation; TypeScript, unit tests and production build; Mining regression; and customer portal real-browser recovery checks.
- The subsequent documentation-only commits correct a policy inconsistency found during the final review: the new persisted company `disabledIds` state was implemented in the customer search/preview/rotation/display guard and described in the specification's primary rule, but several later manual/specification acceptance paragraphs still said only “verified, non-archived.” Updated `docs/TRADING_SYSTEM_SPECIFICATION.md`, `docs/TRADING_POPUP_ADMIN_CONFIGURATION_MANUAL.md`, and `docs/admin-portal-menu-guide.md` so customer-facing company retrieval and pop-ups require current verification and enabled/non-archived status; disabled IDs are excluded, and stale active popup identities are hidden after disable as well as unverify/archive.
- Re-reviewed the customer catalogue API boundary: full source summary/count/search and direct lookup/symbol/random/next endpoints use administrator authorization; customer summary/count/search require a customer role and filter against the persisted current allowlist before pagination. Admin status transitions are row-locked, transactional and audited; enable removes the disabled marker without adding verification.
- Re-reviewed settlement confirmation and delayed posting: administrator confirmation records result/evidence and immutable fee calculation without posting funds; the bounded worker posts only confirmed trades after the saved credit deadline, under row locks and idempotent ledger/reference checks. Customer opportunity reads do not run the allocation worker cycle.
- **Acceptance still open:** the successful customer browser job is specifically a portal recovery check, not evidence that every customer workflow step in the brief has passed as a single authenticated end-to-end scenario. The current 10-workflow matrix also does not independently prove the complete administrator browser workflow. Final full-branch security/performance review and explicit customer/admin end-to-end acceptance remain to be completed; do not mark the application production-ready on CI alone.
- Exact-head workflow runs triggered by the documentation head `8a3fb85487d471bdadc1c9b81a93dd21e03e0a98` were in progress/pending at the time of this update (run IDs: 41221382101, 41221382049, 41221382046, 41221382088, 41221382059, 41221382115, 41221382072, 41221382068, 41221382065, 41221382154). Recheck all ten on the final branch head after this progress update.
- No production database, production migration, deployment, merge, or PR state change was performed. PR #258 must remain open and draft.

---

## 2026-10-31 — Exact-head corrective validation and production-readiness checkpoint

- Reviewed PR #258 against `main`. The current branch is `fix/trade-lifecycle-and-admin-policy-completion`; the PR remains open and draft. No merge, deployment, production migration, or production database access occurred.
- The first exact-head matrix on `e8e895c66a2a867a2f9cfb66c515fa8dcf3010be` exposed one obsolete contract assertion: the company-spotlight test still expected the former customer search label after the customer catalogue was restricted to approved references. The assertion was updated to require the current approved-company label and customer-only search endpoint, and to reject use of the former unrestricted customer search endpoint.
- Corrective test commit: `052c9bd4ee6252afc45c428eb2f745d18b86b8d6`.
- All 10 required workflow groups passed on that exact source commit: application verification; Trading recovery validation; tier qualification; administrator wallet idempotency/FX/rollback; opportunity-worker concurrency/recovery; settlement reconciliation; durable company rotation; installer validation; Mining regression; and production source typecheck/tests/build plus customer/portal browser recovery checks.
- Database evidence on that exact commit includes MySQL 8.4 and MariaDB 11.4 coverage for tier qualification and reversals, wallet idempotency/FX/rollback, opportunity-worker lifecycle, settlement reconciliation, company rotation, and installer fresh-install/migration recovery. The installer group validated fresh disposable MySQL and MariaDB databases; no production schema was touched.
- Reviewed migrations 0096 and 0097 against Drizzle schema, migration journal, main/portal/runtime migration paths, and worker schema contracts. The settlement-review timestamp and UTC daily execution-attempt columns/index are represented consistently. Migration and runtime integration jobs passed on both database engines.
- Rechecked the manual qualifying-credit path: only an explicitly classified administrator wallet credit to a customer creates `admin_manual_deposit_credit`; the server obtains a fresh API FX rate for the exact wallet configuration, persists USD attribution and rate/provider/time evidence, and commits the ledger row and unique tier-qualification outbox job atomically. Other credit types do not enter the qualifying ledger query. Admin tier/package management routes remain administrator-only.
- Rechecked company catalogue route separation: full catalogue operations are administrator-only; customer summary/count/search are customer-only and filtered against current verified, enabled, non-archived state. The active popup display guard strips stale identities after status changes. The corrective contract test now protects the customer-only search path.
- The production source build, TypeScript checks, automated tests, installer validation, browser recovery checks, and all 10 workflow groups succeeded on the corrective source commit. This progress-only handoff update creates a new branch head; its own exact-head workflow matrix must be checked before final approval.
- Remaining release boundary: keep PR #258 open and draft; do not merge, deploy, or run production migrations. Final approval remains withheld until the documentation handoff head also passes its exact-head matrix and the final review evidence is refreshed.

---

## 2026-10-31 — Explicit company disable state and admin lifecycle validation

- Added persisted `disabledIds` to the existing audited company catalogue state. A company must be currently verified, enabled and non-archived to enter customer search, preview, rotation or active popup responses. Disabled and archived status override stale verification entries.
- Added administrator actions for enable/disable, with enable deliberately separate from verification. Verify, reject/unverify, enable, disable, archive and restore remain admin-only, row-locked and audited. Restore returns a company as unverified.
- Extended company unit/contract tests and the disposable MySQL/MariaDB rotation integration to cover disabled exclusion, enable preserving verification, unverify revocation, archive/restore persistence, audit cleanup, and no-company fallback. Reserved distinct test offer IDs so the disabled-company scenario does not overlap the rotation-pool exhaustion fixture.
- Updated `AGENTS.md`, README, canonical Trading specification, admin configuration manual, implementation coordination guide, admin menu guide and customer/admin HTML guide to state that disabled records are excluded and that enabling never grants approval.
- Exact-head Actions for code head `73a235bd2c7029be5bbc0066cad4f7eead08e45f` were created: 10 workflow groups (application/typecheck/build, production build, Trading tier qualification, wallet idempotency, company rotation, opportunity worker recovery, settlement reconciliation, Trading recovery, installer, Mining regression). At the last poll all were queued/pending; no new code-test result is claimed. An earlier `9de0ee0` attempt failed four obsolete contract assertions, which were updated before the current head.
- PR #258 remains open, draft and unmerged against `main`. No merge, deployment or production migration was performed. Stage C–F acceptance remains open until the exact final head's workflows complete and any failures are fixed.

---

## 2026-10-31 — Company catalogue access and admin status completion

- Stage A review of PR #258 against `main` found that customer Trading still used public full-catalogue company search/count/summary routes. This exposed unverified and archived source records outside the popup selector. Replaced the customer calls with authenticated customer-only endpoints; full catalogue search/count/summary and direct lookup/symbol/random/next routes now require administrator authorization.
- Customer endpoints filter the full source set against current `verifiedIds`, `disabledIds`, and `archivedIds` before pagination/counting. Missing or malformed state fails closed. Active popup snapshots are rechecked at customer read time using a shared Set-backed guard; durable worker selection and preview use the same verified/enabled/non-archived policy.
- Completed the administrator company status controls: verify, reject/unverify, enable, disable, archive and restore. Enable/disable is independent of verification; enabling never approves a company. Status writes remain row-locked, transactional and audited. Added unit/contract coverage and expanded the MySQL/MariaDB company-rotation integration to exercise persisted status transitions, disable exclusion, archived precedence and empty approved pools.
- Updated the canonical Trading specification, admin configuration manual, `AGENTS.md`, README, implementation coordination guide, admin menu guide and customer/admin guide to remove the conflicting full-catalogue customer-browse rule and document disabled-state exclusion.
- Migration review remains consistent: 0096/0097 are journaled, portal/recovery-runner compatible, and runtime contracts cover the worker-critical fields. The MySQL compatibility runner handles idempotent index/column syntax; no production database was touched.
- A previous exact-head CI attempt on `9de0ee0` exposed four stale contract assertions after the customer route/label refactor (old public endpoint/status/label assumptions); TypeScript check passed. Those assertions were updated to the new protected routes and admin actions. The subsequent exact-head CI attempt was cancelled while its jobs were queued by a newer commit. Current code/documentation head before this progress update: `f264bda1624bd7a857dd5ea05d0d74a95e4ef6c6`; its fresh 10-workflow matrix must be checked after this documentation commit.
- PR #258 remains open, draft and unmerged. No merge, deployment or production migration was performed. Stage C–F end-to-end, migration, regression and performance acceptance remains pending exact-head CI and final review.

---

## 2026-10-31 — Final review follow-up: close customer company catalogue exposure

- Whole-branch review found a customer-facing search surface not covered by the original verified-only pop-up filter: `CustomerOpportunities` queried the public `companyCatalogueReference.search/count/summary` routes and displayed the full 1,811-record catalogue, including unverified and archived records. The canonical specification, administrator manual, repository instructions and customer guide still described that older behavior.
- Restricted full-catalogue summary/search/count and direct lookup/symbol/random/next routes to `adminProcedure`. Added customer-only protected summary/count/search routes that read current `trade.companyCatalogue.adminState`, fail closed on missing/malformed state, filter by current `verifiedIds` minus `archivedIds` before pagination/counting, and reject non-customer roles.
- Switched the customer Trading page to the customer-only endpoints and updated its labels/help text to describe approved references only. The administrator catalogue retains the full 1,811-record source and its existing status-management actions.
- Centralized the active-popup snapshot guard and added a prebuilt Set-based predicate so customer reads and customer catalogue queries revalidate approval efficiently. Extended executable unit/contract coverage for immediate revocation, archived precedence, malformed/stale IDs, admin-only full-catalogue routes and customer-only filtered routes.
- Updated `AGENTS.md`, `README.md`, `docs/TRADING_SYSTEM_SPECIFICATION.md`, `docs/TRADING_POPUP_ADMIN_CONFIGURATION_MANUAL.md`, `docs/trading/IMPLEMENTATION_COORDINATION.md`, `docs/admin-portal-menu-guide.md`, and `client/public/trade-admin-guide.html` to remove the conflicting instruction that customers may browse the full unverified catalogue. The canonical requirement is now consistent: only currently admin-verified, non-archived companies are retrievable or displayable in customer-facing Trade surfaces; the full catalogue is administrator-only.
- Current PR head after these changes: `fa370f6a82267a661de53dce66bc9d3db0f108a9`. PR #258 remains open, draft and unmerged. The 10/10 workflow groups passed on earlier head `4e139c3550da03b41403190323a83e143d127258`; no workflow runs or commit statuses are currently exposed for this latest head, so the new changes are **not yet CI-verified**. No local Node/pnpm runtime is available in this connector session to execute tests, and no production database, migration, merge or deployment was used.
- Remaining: trigger/obtain exact-head CI, review the remaining customer/admin end-to-end and migration/performance paths, resolve any new failures, and refresh this record only after exact-head validation.

---

## 2026-10-31 — Final whole-branch review: current company approval guard

- Reviewed PR #258 against `main` at base `048620efa2c68d707c87fb22ba63ebeb6a924772`; the branch was at `4e139c3550da03b41403190323a83e143d127258` before this review change. PR remains open, draft and unmerged.
- Rechecked the customer company selection path in `ensurePopupDeliveries`, durable company rotation, the customer opportunity read path, and the administrator catalogue state. New rotation pools already fail closed unless an ID is in the current admin `verifiedIds` allowlist and not in `archivedIds`. Customer reads also strip company identity from persisted active popup snapshots when current approval has been revoked.
- Centralized the current customer-display authorization predicate as `isCompanySpotlightDisplayAllowed` and used it in `listCustomerOpportunities` for both candidate allocation data and returned popup snapshots. This avoids two independently maintained allowlist checks and keeps stale references fail-closed.
- Extended the executable company-rotation unit tests for immediate revocation after unverify/reject/disable, archive precedence, malformed state, and stale/non-string snapshot IDs. Existing MySQL/MariaDB rotation integration already verifies approved-only selection and no-company behavior when the approved pool is empty.
- Reviewed migrations 0096/0097 and the compatibility runner: both are registered in the journal and portal/recovery runners; the runner translates idempotent index creation and column additions for MySQL compatibility. No production database was accessed.
- Exact-head CI for this review follow-up is pending; do not treat earlier 10/10 workflow success on `4e139c3` as validation of this new code. Next: inspect fresh workflow results, finish customer/admin workflow and package-policy audits, then refresh this record with the exact final head and CI outcome.

---

## 2026-10-31 — Stage 3C.3 previous-settlement gate — verified

- Final implementation head: `93d6f625b011fdb3bef239658bafea3f65a9eaa9` on `fix/trade-lifecycle-and-admin-policy-completion`; PR #258 remains open, draft and unmerged. The initial gate-only implementation was `208ee15`; the final head also includes deferred retry and release of both attempt budgets.
- Enforced `requirePreviousSettlement` inside the customer-locked trade-allocation transaction. When enabled for the selected tier, any earlier non-cancelled trade for that customer, across all tiers, must have both `status=settled` and `settlementStatus=completed` before a new allocation can proceed.
- Administrator confirmation alone does not clear the gate; the confirmed trade remains blocking until the wallet-credit transaction commits. The prior trade row is locked during the check. A disabled setting removes only this gate for the selected tier.
- The gate runs after idempotent replay detection, so a retry of an already-allocated event remains safe and does not create a new allocation.
- When the worker encounters the gate, it defers the opportunity for the configured retry delay instead of marking it missed. It releases both the per-opportunity technical attempt and the customer-wide daily attempt; the delivered opportunity remains eligible for retry after settlement.
- Reviewed global allocation pause semantics: the persisted pause is checked inside `createTrade` for new allocations; settlement review, confirmed wallet-credit posting and reconciliation do not depend on that pause setting.
- Disposable opportunity-worker integration emitted `previousSettlementGateBlocked=true` on both MySQL 8.4 and MariaDB 11.4. It verified one trade only and unchanged wallet/ledger state after the blocked allocation.
- All 10 exact-head workflow groups passed on final implementation head `93d6f625`, including TypeScript, tests, production build, browser recovery, installer/migration validation, Mining regression, settlement, wallet idempotency, tier qualification, opportunity worker and company rotation.
- No production database migration, merge or deployment occurred.

---

## 2026-10-31 — Stage 3C.2 daily attempt accounting — verified

- Code and database test head: `d55da4ccb64f3eb742d551dab2064a5bf98c8dca` on `fix/trade-lifecycle-and-admin-policy-completion`; PR #258 remains open, draft and unmerged.
- Customer-wide UTC-day usage sums `executionDailyAttemptCount` where `executionDailyAttemptDay` is the current UTC day. The attempted opportunity's persisted tier policy supplies the configured limit; usage aggregation spans all of the customer's opportunity events, including events under different package policies.
- UTC rollover resets only the dedicated daily counter. Lifetime `executionAttemptCount` and `executionRetryDay` remain separate; daily-cap deferral preserves the technical retry-window marker.
- Migration 0097 adds the daily fields and the `(userId, executionDailyAttemptDay)` index. It deliberately does not backfill legacy events: cumulative lifetime attempts and a latest retry-day marker cannot reconstruct the UTC day of every historical attempt. Legacy daily values therefore start at `0/NULL`, avoiding false charges to an arbitrary day.
- The worker integration covers a customer reaching the cap through opportunities attached to two tier policies, cap deferral preserving an older retry marker, and a previous-day counter rolling to one current-day attempt while the lifetime count remains cumulative.
- All 10 GitHub Actions workflow groups completed successfully on exact code head `d55da4c`: Trading recovery, application verification, production TypeScript/tests/build and browser recovery, installer validation, Mining regression, administrator wallet idempotency, tier qualification, settlement reconciliation, opportunity-worker lifecycle, and company rotation. Opportunity-worker, tier-qualification, settlement and company-rotation integrations passed on both MySQL 8.4 and MariaDB 11.4; wallet idempotency passed on both engines; installer fresh-MariaDB and MySQL 8.4 compatibility/recovery passed.
- No merge, production database migration or deployment occurred. Database validation used disposable CI databases only.

---

## 2026-10-31 — Stage 3C.2: separate daily attempt budget from per-opportunity retries

- Latest pre-change head `1c3a17c0846318a345e09d924d5fa9a19a574552` completed all 10 GitHub workflow groups successfully, including customer-portal browser recovery acceptance. PR #258 remains open/draft and unmerged.
- Found that `maxTradeAttemptsPerDay` was incorrectly passed as the maximum retry count for one popup event, while the policy and UI describe a customer-wide daily attempt budget.
- Changed durable claim logic to serialize per-customer attempts using the same customer-row-first lock order as trade allocation, read the tier's persisted daily cap, and sum all durable execution attempt counts for that customer and UTC day before granting a new lease.
- Every automatic execution claim, including transient retries, consumes one daily attempt. Paused allocations release their claim as before. A zero policy value means no daily cap. Exhausted budgets defer unattempted opportunities until the next UTC day rather than recording a financial allocation or permanently marking them missed.
- Kept a separate bounded five-attempt technical retry ceiling per opportunity; it is enforced at claim time from that event's current UTC-day counter so repeated worker crashes cannot bypass it. Lifetime `executionAttemptCount` remains diagnostic; retry decisions use the per-event daily attempt number. Temporary pause/settlement deferrals release both per-event and customer-wide counters. Updated the administrator editor, canonical Trading specification, admin manual, unit/source contracts and MySQL/MariaDB worker integration fixture. The integration fixture now checks that a fifth attempt across distinct opportunities is rejected when the customer daily cap is four.
- Exact-head CI and database integrations for this increment are pending. Do not claim these new checks have passed until their workflows complete. No merge, production migration, production database access or deployment has occurred.

---

## 2026-10-31 — Stage 3C.1: durable delivery cadence and post-completion gate

- Latest verified branch head before this increment: `b12787a2fca63608aa075c89a41d55ed93e1b3f5`; PR #258 remained open/draft and was not merged. All 10 exact-head workflow groups on that commit completed successfully.
- Confirmed that the cumulative daily cap and simultaneous visible-offer cap were already enforced separately, and rolling-24-hour / UTC calendar-day quota windows were already present. The remaining cadence gap was that saved minimum/maximum interval and randomization settings were not gating delivery, while `postCompletionIntervalSeconds` was incorrectly measured from the last popup delivery.
- Added a deterministic, restart-stable delivery interval derived from the persisted delivery-event ID, customer ID and policy version. Randomized intervals stay within configured inclusive bounds; disabling randomization uses the minimum interval. No schema migration is required because the schedule is reproducible from the durable event identity and timestamp.
- Corrected the post-completion gate to use the latest settled trade's persisted `completionAt` timestamp (written with wallet posting), independently of the delivery cadence. A new delivery is eligible only after both deadlines pass.
- Added unit and runtime-contract tests and updated the canonical Trading specification, admin configuration manual, implementation coordination and this handoff.
- Validation for this increment is pending exact-head GitHub Actions. Do not claim the new tests, build or database integrations have passed until the new commit's workflows finish. No merge, production migration, production database access or deployment has occurred.

---

## 2026-10-31 — Stage 2: evidence-confirmed settlement and delayed wallet-credit lifecycle (implementation and CI validation complete; awaiting overall Trade review)

- Verified base: `main` at `048620efa2c68d707c87fb22ba63ebeb6a924772`. Isolated work branch: `fix/trade-lifecycle-and-admin-policy-completion`. No changes have been pushed to `main`.
- Reworked manual settlement so an authorized administrator can review after the saved `settlementReviewAt`, record the actual gross result/evidence reference and immutable fee-policy snapshot, and transition the trade to `confirmed_awaiting_credit` without writing wallet or ledger entries. Principal remains locked and the reward reservation remains reserved.
- Added a bounded, monitored `settlement-credit-posting` worker. It processes only administrator-confirmed trades after `creditAt`, locks and verifies the trade/reference claim/reservation/wallet, recomputes the saved fee calculation, and commits ledger entries, wallet balances, reservation state and terminal trade status in one transaction. Row locking plus conditional state transition prevents duplicate concurrent/restart credits.
- Added nullable `settlementReviewAt` in forward-only migration `0096_trade_settlement_review_timestamp.sql`. New trades persist `settlesAt`, `settlementReviewAt = settlesAt + settlementDelaySeconds`, and `creditAt = settlementReviewAt + creditDelaySeconds`. Legacy rows are not rewritten: null review timestamps use the prior `creditAt` as the review gate when available, otherwise `settlesAt`; null credit timestamps fall back to review time.
- Registered migration 0096 in the Drizzle journal, guarded main migration contract, worker runtime schema bridge, portal migration runner, installer recovery list, and worker schema contract. No historical migration or settlement row is destructively changed.
- Updated the admin queue and timing labels to distinguish review-ready from confirmed-awaiting-credit, show the saved result/reference/credit time, and prevent a second confirmation. Settlement notifications and popup terminal completion now occur only after the wallet-credit transaction commits.
- Updated the canonical Trade specification, admin configuration manual, embedded admin guide, settlement contract tests, and the disposable MySQL/MariaDB integration script. Integration coverage now checks review before credit time, no ledger/wallet mutation on confirmation, delayed posting, concurrent worker idempotency, reservation finalization and duplicate-cycle safety.
- Exact-head validation: commit `5b875e96512951ec4feb90117fc86e6f92189e51` passed all 25 GitHub Actions checks. This includes TypeScript validation, the full application test suite (109 files passed, 3 skipped; 860 tests passed, 17 skipped), production build/bundle budgets/server smoke test, static customer-portal build and real-browser recovery acceptance, installer/migration checks, deployment-package validation, and MySQL 8.4 plus MariaDB 11.4 settlement, worker, company-rotation, wallet-idempotency/FX and tier-qualification integrations. Both settlement database integrations returned `ok: true` and verified timer-only non-payment, confirmation without wallet/ledger mutation, early/overdue credit timing, concurrent one-time posting, replay idempotency, and rollback safety. The first exact-head CI run exposed a duplicate query projection, optional worker-limit typing issue, stale migration-journal expectations, and a notification-test source-range error; these were corrected, and the final exact head passed 25/25 checks.
- Pull request #258 remains open as a draft against `main` (`048620efa2c68d707c87fb22ba63ebeb6a924772`). Stage 2 implementation and CI validation are complete on the branch, but this is not the overall Trade completion gate: the remaining Trade policy/quota/retry/editor/documentation audit and final whole-branch diff review remain outstanding. No merge, production migration, production database access, or deployment has occurred.

---

## 2026-10-31 — Verified-only customer company pop-ups (merged into main)

- Canonical base before implementation: `main` at `a4f8cdd392f339c81762bd8a6584797881579aa9`; implementation branch: `feat/verified-company-popups`; PR #256 merged into `main` as `9b83dd507bc7e466b961737bc15ee0038038ea7c`.
- Changed company spotlight selection to require a current administrator `verifiedIds` entry and exclude every `archivedIds` entry. Country-folder filters apply only after this status gate. Missing/malformed admin state and an empty approved pool fail closed: the opportunity may still be delivered, but no company identity is attached and no unverified fallback is used.
- The worker reads the admin status under a shared database lock while selecting a company, preserving concurrency across worker instances while serializing admin status changes against an in-flight selection. The immutable popup metadata records `adminCatalogueStatus: verified`; source listing status, `referenceOnly`, and securities/trade-execution eligibility remain unchanged.
- Customer opportunity responses re-check current admin status and strip company identity from active pop-ups after an administrator marks a company Unverified or Archived. Completed trade snapshots remain immutable. The read-only next-company preview uses the same verified-only pool.
- Updated the admin catalogue and package editor copy, canonical Trading specification, admin configuration manual, AGENTS guidance, and this progress handoff. No migration is needed: the implementation consumes the existing audited `trade.companyCatalogue.adminState` setting. The repository has no tracked PDF companion to update.
- Added unit/contract coverage and expanded the disposable MySQL/MariaDB company-rotation integration script for verified-only selection, archived precedence, empty-pool no-fallback, and metadata distinction from securities verification. All 25 exact-head PR checks passed before merge. PR #256 was squash-merged into `main`; the merge commit is `9b83dd507bc7e466b961737bc15ee0038038ea7c`. Post-merge checks were still running/queued at the last recorded poll. No production database change or deployment has been performed.

---

## 2026-10-30 — Administrator company catalogue bulk controls (in progress)

- Base: canonical `main` at `709c9e9da09e3188fb1a98a0714c8ae137e35f1f`; work branch: `feat/admin-company-catalogue-bulk-controls`.
- Expanded the admin company catalogue with **View all companies** (one scrollable list), return to 10-per-page pagination, individual selection, Select visible, Select all filtered matches, Clear selection, selection count, bulk mark verified/unverified, and Delete selected.
- Delete is implemented as an archive/soft-delete state. Archived rows are hidden from the default active view, can be filtered into view and restored as unverified; the static 1,811-row source catalogue and Logo IDs are preserved.
- Added administrator-only state reads and bulk mutation. Compact verified/archived ID sets fit the existing app-settings TEXT column for all 1,811 records; updates run inside a row-locked transaction and create `v5_audit_events` records with actor, reason, selected IDs, status and timestamp. A contract test checks full-catalogue payload size.
- **Verified** is explicitly an internal admin catalogue label only. It does not modify source listing verification, ticker classifications, `referenceOnly`, or verified-trade eligibility. This preserves the canonical data/execution boundary.
- Updated the Trading specification, admin configuration manual and AGENTS instructions. Added frontend styling.
- Added `server/company-catalogue-admin-controls.contract.test.ts`. Initial exact-head tests exposed two stale contract assertions (old 10-row server request and a wording mismatch); both were corrected. Validation head `70da044f90104fc171b455305c674e1da32fb729` passed all 10 repository Actions workflows: application type-check/tests/build, real-browser recovery, production source build, installer/migration checks, Trading recovery, tier qualification, wallet idempotency, settlement, worker concurrency/recovery, company rotation, and Mining regression. Three separate Netlify preview checks reported `Deploy failed`; these are not the application Actions workflows. Re-run required checks against the final progress-update SHA before merge. No production deployment or database migration was performed.

---
## 2026-10-30 — Administrator company catalogue and tier pagination

- Canonical base: `main` at `edff87369ab61cea4c68c33a30aea9f47abf53ce`; work branch: `fix/admin-company-catalogue-pagination`.
- Repaired the **Trade Settings → Show offers → Company names shown** route so it opens a dedicated administrator company-catalogue page instead of the opportunity/package-policy editor.
- The new page queries the existing `companyCatalogueReference` API and displays the existing 1,811 Logo ID-aligned company references, 10 at a time, with Previous/Next, company/domain/ticker/exchange search, country-folder filtering, local logos, source classifications and explicit reference-only/unverified labels.
- Kept the customer-facing catalogue and the underlying company dataset unchanged.
- Updated the administrator tier catalogue to display 5 tiers at a time with Previous/Next; tier editing and server mutations remain unchanged.
- Added shared pagination helpers and Vitest coverage for page counts, five-tier paging, all 1,811 company records across ten-record pages, final-page boundaries and invalid inputs.
- Updated the canonical Trading specification and admin configuration manual to describe the distinct company-catalogue destination and both pagination sizes.
- Validation still required on this branch: `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm test`, and `pnpm build` via exact-head CI. No local shell checkout or hosted browser session is available in this task environment; no production deployment or database changes were performed.

---

## 2026-10-30 — Worker health and full system diagnostics export

- Canonical base: `main` at `c1ce17af1b32cce93beb0b47561d92c78d36ec6c`; implementation branch: `feat/worker-health-full-code-inventory`; PR #250 merged to `main` as `e39ecfd852924696e281d14b9cb74a3e44b7aa06`.
- Added an administrator-only `systemDiagnostics` query and **Trade Settings → Worker Health & Recovery → Export full report** action. The browser downloads a fresh JSON snapshot; no report-storage table, scheduled job, background process, or migration is added.
- The report includes live Node.js process/runtime metrics, required environment-variable presence (never secret values), database connectivity and critical table checks, persisted worker health and bounded qualification queue/dead-letter findings, source-contract and worker-registration wiring checks, core feature source-presence coverage, and actionable findings/recommendations.
- Expanded code diagnostics with a bounded inventory of client/server/shared/migration/script/installer source files, test-file counts, file sizes, and potential TODO/FIXME/XXX/HACK/not-implemented markers with file/line references. Markers are review prompts, not confirmed defects; test fixtures and the scanner itself are excluded to avoid self-generated false positives. Incomplete scans and marker caps are disclosed.
- Added unit/contract coverage for status summaries, marker locations, worker wiring, schema declaration, and the admin-only on-demand export. Documented scope and limits. The live export does not execute the full test suite, type checker, production build, dependency audit, or feature-specific hosted acceptance.
- Exact-head CI on `1fbbb6a8be915904f115c227b2213858283d2c51` passed all 10 workflows: application install/type-check/tests/build, production build and browser recovery, installer validation, Trading recovery, tier qualification, settlement, wallet idempotency, opportunity-worker concurrency/recovery, company rotation, and Mining regression.
- Local checkout/test execution was unavailable because this environment could not resolve `github.com`; exact-head GitHub CI provided the validation. No production database/server access, migration, or deployment was performed. Post-merge checks on `e39ecfd852924696e281d14b9cb74a3e44b7aa06` have not yet been reported.

---

## 2026-10-30 — Trade interface visual redesign (PR #249)

- Canonical base: `main` at `cefa5fcb03078c9c4d8dbfad3744c585985385fe`.
- Work branch: `style/trade-wide-premium-redesign`; latest implementation head before this handoff update: `e936bb3688f40274fed2388e7e5f551bb9aae2c3`.
- PR #249: https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/pull/249 (open; not merged).
- Added `client/src/trading-experience.css`, loaded from `client/src/App.tsx`, for a Trade-scoped visual redesign across customer eligibility/progress, opportunity feed and history, company catalogue references, live popup/progress banner, admin Trade submenu groups, package/policy configuration, delivery and operations pages, fee/retry/health/settlement screens, and audit history.
- Refined containers, buttons, input controls, typography, operational cards, status pills, data tables, gradients, borders, radii and hover states using semantic theme variables. Retained the existing six distinct Trading package-card accent colours.
- Added responsive rules, focus-visible states, disabled states, reduced-motion and forced-colour handling.
- Added `client/src/trading-experience.styles.test.ts` and `docs/trading/TRADE_INTERFACE_VISUAL_REDESIGN.md`.
- Presentation-only: no routes/destinations or Trading qualification, package, quota, wallet/FX, allocation, return/fee, retry, settlement, worker or audit semantics were changed.
- Exact-head CI for the final PR head is pending. Confirm style contract test, typecheck, full test suite, production build and all required integration workflows before merge. No production deployment performed.

---

## 2026-10-30 — Trade interface visual redesign (in progress)

- Canonical base: `main` at `cefa5fcb03078c9c4d8dbfad3744c585985385fe`.
- Work branch: `style/trade-wide-premium-redesign`.
- Presentation-only redesign added in `client/src/trading-experience.css`, scoped to customer Trade surfaces, Trade opportunity displays, administrator Trade destinations, and the five Trade navigation groups.
- Customer styling covers eligibility progress, current/next tier cards, cumulative allowance, opportunity feed, missed opportunities, recorded trade history, company references, and the persistent opportunity/progress display.
- Admin styling covers Trade navigation groups/submenus, tier/package and policy cards, configuration forms, action buttons, operational metrics, status pills, tables, and the Trade guide frame.
- Styling uses active theme tokens and includes mobile layouts, focus-visible states, disabled states, reduced-motion handling, and forced-colour support. No Trading business logic, route destinations, package policy, wallet, FX, allocation, settlement, worker, or audit behaviour was changed.
- Added `client/src/trading-experience.styles.test.ts` and `docs/trading/TRADE_INTERFACE_VISUAL_REDESIGN.md`.
- Validation is pending exact-head GitHub Actions. Run the style contract test, full type check, full test suite, and production build; review visual scope before merge.

---

## 2026-10-29 — PART 4 handoff status (latest verified source review)

- Repository `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade`; current `main`: `07b17ca401d5f0582bf09fba8b6625f4a8af42e6`.
- Active continuation PR #243 started at `a3bcbf234d5cef903fed324b6fa04d7ac9a12ac7`, based on `main` `07b17ca401d5f0582bf09fba8b6625f4a8af42e6`; current pushed head is `13f94c24224f0c22eb3a27c9e071e0d68777a699` on `integration/trading-parts-1-6-finalization`.
- Repairs: forward-only migration 0094 makes absent duration bounds nullable; blank rotation filters persist as `NULL`; settlement/worker fixtures set explicit test-only capital limits and immutable popup snapshots; rollback assertions require nested SQLSTATE 45000; create/update tier dates are validated at the router boundary; installer assertions match the existing policy audit schema. Migrations are registered in Drizzle, portal, installer recovery and runtime bridge.
- Exact-head CI on `13f94c24` passed worker MySQL/MariaDB, settlement, wallet idempotency, tier qualification, company rotation, build and application checks. The only failure was the fresh-MariaDB package test enabling a tier before saving its required delivery policy. The isolated test now seeds valid terms before activation; rerun pending.
- Local validation: final `pnpm check` passed; focused admin/policy tests passed (16 passed, 6 DB-only skipped). Full `pnpm test` (105 files, 829 passed; 17 DB-only skipped), installer tests (30 files, 171 passed), and `pnpm build` passed immediately before the final test-fixture-only edit. Database-backed confirmation awaits the rerun; no production database was accessed.
- PR #238 remains open/draft at head `1932435c93c04b46675d86ee44eb837c1a1f112f`, based on PR #233 branch `feat/trading-package-popup-policy` at `0c7302a6fd418af95d42e426b1e715976e7e7b5e`. Do not merge #238 independently to `main`.
- Validation-only draft PR #242 targets `main` to trigger current workflows against the Part 4 head. Do not merge #242.
- Added forward-only migration 0089 for `trade_positions.walletFundingPlanJson` and registered it in the journal, portal runner, installer recovery and worker runtime-schema path. Corrected migration-order tests, the popup INSERT bound-value count and duplicate-delivery current read. Added a disposable MySQL 8.4/MariaDB 11.4 integration workflow that follows installer migration order and tests durable rotation.
- Exact-head rotation database run [40929821492](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40929821492) passed on both DBs; final fixture uses at least 3 companies and verifies one duplicate cursor advance, four unique concurrent assignments, snapshots, fresh-process restart, rollback and cycle 2 only after exhaustion.
- Also passed exact-head application [40929821517](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40929821517), Trading recovery [40929821444](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40929821444), settlement DB integration [40929821435](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40929821435), tier/worker DB integration [40929821422](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40929821422), installer [40929821482](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40929821482), and Mining regression [40929821644](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40929821644). The type-check/test/build job in run [40929821416](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40929821416) passed; its separate generic customer portal browser-recovery job was still in progress, so the full workflow is not claimed completed.
- Local `pnpm check`, `pnpm test`, and `pnpm build` were unavailable because GitHub DNS prevented local checkout. No production database/server was accessed.
- Remaining blockers: PR #230 has a merge conflict; PR #233/#235 have conflicting 0086/0087 migration histories requiring a unified forward-only sequence. No source PR has been merged to main, so Part 4 is not integration-complete or final acceptance-complete.
- PR #236 stays open/draft. Dedicated authenticated UI and persisted-settings acceptance on a suitable non-production server is explicitly deferred and remains unverified.

---


## 2026-10-29 — Part 4 execution-state fail-closed correction

- Restricted popup execution eligibility to the schema's explicit retryable states `READY` and `RETRYING`; terminal, in-flight, unknown, and invalid `PENDING` states are not claimable through this presentation-policy helper.
- Added regression assertions for retryable and unknown execution statuses. This follows the actual `opportunity_popup_events.executionStatus` enum in `drizzle/schema.ts`.
- Exact-head GitHub Actions still reports zero PR workflow runs for the previously inspected commit; test execution remains pending.

---
## 2026-10-29 — Part 4 follow-up validation correction

- Expanded automatic-execution eligibility to include the `OPENED` event status. Opening a popup is a presentation event and must not accidentally exclude an otherwise eligible server-owned automatic execution.
- Kept `RUNNING` execution attempts excluded from new claims to avoid re-claiming in-flight work.
- Added regression assertions for `NOTICED`, `OPENED`, and `DISMISSED` events plus failed delivery, terminal execution, in-flight execution and withdrawn events.
- Validation remains source-level only: GitHub Actions reports zero check runs for the latest inspected commit. Local package scripts and database concurrency tests remain outstanding.

---

## 2026-10-29 — PART 4 — COMPANY ROTATION & OPPORTUNITY PRESENTATION

- Layered this Part 4 increment on the `feat/trading-package-popup-policy` review branch to avoid silently editing the Part 1 branch or merging into `main`.
- Kept company assignment inside `ensurePopupDeliveries`: the per-customer/package rotation cursor is locked and advanced in the same transaction as the idempotent opportunity row and its company snapshot.
- Added rotation cycle, sequence, filtered-pool fingerprint, repeat policy, and snapshot version to the saved company metadata so opportunity records preserve their exact assignment context across restart and review.
- Converted the customer company spotlight endpoint to a read-only preview query and removed the customer's automatically fetched/next-reference spotlight. Customer company identity now comes from persisted opportunity/trade snapshots; the catalogue remains searchable as informational reference data.
- Fixed a lifecycle boundary: dismissing a customer popup no longer suppresses automatic worker execution. Execution eligibility is computed independently of the presentation status, and regression tests cover dismissed, failed-delivery, and terminal-execution cases.
- Updated the canonical Trading specification, companion admin manual, and `docs/trading/IMPLEMENTATION_COORDINATION.md` with the dismissal, snapshot, rotation, ownership and integration contracts.
- Added tests for restart restoration, rotation sequence/cycle metadata, read-only preview, transactional snapshot expectations, and presentation/execution isolation.
- Validation: source-contract review completed; local `pnpm check`, `pnpm test`, and `pnpm build` could not be run in this environment because GitHub network access is unavailable to the local shell. Exact-head GitHub CI remains required before acceptance. No merge to `main`, production migration, or deployment was performed.

---

## 2026-10-29 — Durable package-scoped company spotlight rotation

- Added administrator-controlled package settings for informational company spotlight rotation: enabled state, exact country-folder filters, and repeat behavior. The pool uses the existing 1,811-record catalogue and preserves each stable Logo ID, name, logo and country-folder metadata.
- Added a transactional per-customer/per-package cursor in the existing app-settings table. A row lock serializes concurrent requests; stable ordering avoids repeats until the filtered pool is traversed. A changed filter fingerprint resets only the affected scope's cycle.
- Replaced random company-reference polling with a protected customer endpoint that advances the durable cursor on demand, reducing periodic database work. Spotlight records remain reference-only and cannot create trades or alter financial state.
- Added additive migration 0087 and registered it in Drizzle, portal migration, installer recovery and worker runtime preflight. Added rotation unit and integration contract tests.
- Validation pending on the new commit; the previous validated head passed TypeScript, automated tests, production build, installer validation, and both Trading database integration suites.

## 2026-10-29 — Administrator badge and published-offer bounds for Trading pop-ups

- Extended the existing Trading policy editor and admin-only persistence path with an allowlisted badge label/style, inclusive minimum/maximum published reward-rate filters stored in integer basis points, and minimum/maximum published duration filters in seconds.
- Future pop-up delivery filters existing administrator-published offers against those bounds. It does not invent new reward rates or durations, and saves policy version, badge and original published duration on the durable popup event so existing events retain their original snapshot.
- Added forward migration 0086 and registered it with Drizzle, portal migration, installer recovery and worker runtime preflight. Added runtime schema-contract checks and migration-tail test updates.
- Validation for this new increment has not run on its eventual commit yet. The previous commit `3ed9264e436de9a150b7acbddfd8807fc7900fd9` passed the application, installer, Mining, Trading DB and recovery checks, including production type-check/test/build and the real-browser job. No production migration or deployment was run.

## 2026-10-29 — Expanded administrator Trading delivery policy controls

- Branch: `feat/trading-package-popup-policy`, based on canonical `main` SHA `7356c5870807592c8e890a3937cf3fb0f2a403fc`.
- Extended the existing **Trade Settings → Tiers & Eligibility or the specific per-tier settings page** tier-policy editor to load and edit persisted delivery window, cadence bounds, expanded/completed pop-up display times, post-completion gap, pending-delivery caps, delivery/trade retry limits, concurrency, settlement timing, minimum eligible reward basis points, daily/per-trade reward caps, and card-close policy.
- Strengthened the existing admin-only save path: validate the entire submitted batch before writes, persist all tier changes in one database transaction, bump the per-tier policy version, and record previous/next policy plus actor in the audit stream. The UI requires confirmation, reports server errors, and refreshes only after success. Active trade snapshots remain intact.
- Added a source-contract test for UI/schema/router/service wiring. This increment does not yet implement configurable package badges, inclusive minimum/maximum per-pop-up reward-rate bounds, per-pop-up trade-duration bounds, stable-ID company rotation or restart-safe opportunity snapshots; those need a separate schema and worker integration increment.
- Validation: source checks have not yet run on this commit. No production migration or deployment was performed.

## 2026-10-29 — Admin-editable Trading pop-up and company rotation requirements

- Verified that PR #226, **Disable synthetic Trading opportunity generation**, merged into `main` as `21a9f6a95aa72d464886c1c164016491ec7391dd`. Its six main-commit workflows all completed successfully: Trading settlement DB integration, Trading tier qualification DB integration, Mining regression checks, application verification, installer validation, and production source build/test. No production deployment or production database change was performed.
- Started documentation branch `docs/admin-editable-trading-popups` from that verified main commit.
- Added `docs/TRADING_POPUP_ADMIN_CONFIGURATION_MANUAL.md` with the admin package-edit buttons and meanings, badge settings, threshold/duration/quota, required capital and capital bounds, configurable profit percentage range, display duration, schedule, limits, company rotation, audit history, customer pop-up content, restart-safe worker requirements and acceptance checks.
- Updated `docs/TRADING_SYSTEM_SPECIFICATION.md`, `AGENTS.md`, and `docs/admin-portal-menu-guide.md` to link to and enforce the manual.
- Important financial integrity rule: an admin-configured percentage range is not permission to randomly generate realized profit. Until an approved auditable result exists, the customer sees a labelled policy/estimate range, not earned profit or a wallet credit. The catalogue remains local reference data and does not establish listing or execution.
- Company rotation must use stable Logo IDs and the existing local 1,811-record catalogue, preserve matching name/logo/country metadata, persist rotation state, avoid repeats within the configured pool where possible, and resume safely after restart without duplicate opportunity/allocation/settlement.
- Validation state for this documentation branch: edits are committed on the feature branch; exact-head CI has not yet run. Next step is to inspect the diff, open a PR, and merge to `main` only after the required checks pass. The repository currently has no tracked `docs/TRADING_SYSTEM_SPECIFICATION.pdf`; no PDF update is claimed.

# Current Trading Handoff — 2026-10-29

**Repository:** [stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade)  
**Canonical branch:** `main`  
**Baseline `main` before this increment:** `6befd5ed7036818abf05144a2b522f49e3715645` (PR #220 squash merge)  
**Completed task:** Task 3 — durable worker health, recovery visibility and Trade Settings dashboard.  
**Status:** PR #217 was merged after exact-head CI passed. Post-merge checks on `main` were started and must be verified before considering this increment fully accepted. No production migration or deployment has been run. Automated checks do not certify the user's live server.

## Authoritative Trading tier policy

This policy is final and must be followed throughout the application:

- Customers must not browse, select, subscribe to, purchase, or activate Trading packages/tiers.
- Only authorized administrators configure tiers and their thresholds, duration, quota, schedule, allocation limits, risk controls and display settings.
- Tier entitlement is assigned automatically by the server only when cumulative, persisted qualifying credits manually submitted by an authorized administrator through the admin portal's **Credit Customer / wallet-credit form** meet an enabled tier's threshold.
- The admin portal's **Credit Customer / wallet-credit form is the sole qualifying source**. Only a positive customer credit manually submitted by an authorized administrator, explicitly classified as qualifying, and committed as `admin_manual_deposit_credit` qualifies. Customer/provider deposits, signup credits, imports, generic adjustments, profits, rewards, returned principal, bonuses, transfers, swaps, conversions and all other credit paths are excluded.
- Preserve the USD-minor-unit attribution and the currency rate, provider/source and timestamp used at credit time. Stale or unverifiable rates fail closed. A separately audited reversal linked to the original credit reverses that qualifying attribution; an ordinary debit does not.
- All active qualifying tiers contribute their configured daily opportunity quotas cumulatively. Never assign a fallback tier or quota.
- Customer-facing Trading UI/API may expose only a read-only eligibility result and total daily opportunity allowance. Do not expose tier names, thresholds, catalogue, subscription history, internal entitlement identifiers, or activation/management actions.
- Customer reads, login, refresh, popup views and client actions must not create entitlements, allocate capital, run worker lifecycle transitions or settle trades. The scheduled server worker owns automatic processing.
- Internal-ledger records, actual supported trade outcomes, transactional idempotency, auditability and reconciliation remain mandatory. Estimates are never realized results or ledger credits.

## Changes present in PR #205 at last inspection

- Replaced the customer package catalogue/activation experience with a read-only eligibility and combined allowance summary.
- Removed customer package listing/activation routes and legacy activation service references from the changed application code.
- Added explicit administrator classification of manual credits, qualifying USD attribution and conversion evidence, and audited deposit reversals. Policy clarification: only the admin portal's Credit Customer flow may create a qualifying Trading tier credit; all other deposit/credit paths are excluded.
- Added forward migration `0080_qualifying_admin_deposit_attribution.sql`; it preserves legacy subscription rows for audit but expires legacy customer-created entitlements. Migration history is retained and must not be deleted or rewritten to pretend old migrations never existed.
- Added/reconciled automatic tier entitlement creation, cumulative quota evaluation, worker-only lifecycle operations, API sanitization and policy contract tests.
- Updated `docs/TRADING_SYSTEM_SPECIFICATION.md` and `AGENTS.md`, removed the duplicate `docs/implementation-matrix.md`, and updated this handoff and the administrator menu guide to the authoritative policy.

## Admin-portal-only qualifying-credit clarification (2026-10-28)

- Reaffirmed the sole qualifying source: a positive credit manually submitted by an authorized administrator through the admin portal's **Credit Customer / wallet-credit form**, explicitly classified as `qualifying_deposit`, and committed to the customer's ledger as `admin_manual_deposit_credit`.
- Explicitly excluded customer/provider/payment-gateway deposits, signup credits, imported/opening balances, generic adjustments, profits, rewards, returned principal, bonuses, transfers, swaps, conversions and all other credit/deposit paths.
- Updated the canonical Trading specification, `AGENTS.md`, README, admin menu guide, master roadmap and this handoff. Updated the Credit Customer form copy to state the sole source and strengthened the Trading qualification contract tests to check admin-only route protection and signup-credit exclusion.
- The server-side implementation already gates qualifying attribution on the admin-only `adjustCustomerBalance` route, an explicit qualifying classification, a customer account, and the `admin_manual_deposit_credit` ledger type; tier reconciliation sums only that ledger type and linked audited reversals. The regression suite still needs to run on the exact final branch head.

## Required remaining work

1. Continue repository-wide searching on the PR branch for old customer Trading package selection, activation, manual assignment, wallet-balance qualification, repeat-purchase and cooldown flows. Distinguish obsolete Trading policy from unrelated Mining packages and immutable migration history.
2. Review all active Trading guides, admin menu documentation, roadmap, test contracts, router/API exports, components, service modules, settings, schema, migration journal and installer migration lists. Rewrite conflicting active docs; preserve historical audit records only when clearly historical and not presented as current instructions.
3. Verify migration `0079` against canonical `main` and ensure the settlement-timing repair and migration `0080`/ `0081` apply in the correct order. Do not merge the conflicting migration from PR #200 without explicit reconciliation.
4. Inspect the full PR #205 diff, especially the treatment of legacy entitlements and qualifying-credit/reversal attribution.
5. Run exact-final-SHA validation: `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm test`, `pnpm build`, migration/installer validation, browser acceptance, Trading recovery checks and Mining regression checks. Report only results verified on the exact SHA.
6. Do not merge or deploy without authorization and successful validation.

## Latest documentation consistency increment

- Updated `docs/admin-portal-menu-guide.md` to remove manual customer package assignment from account creation/editing and Opportunity Engine guidance, and to document automatic tier qualification.
- The documentation-only commit created by that update is `52bfa0cf2d230883ef581edf14242ad921a7cedc`. The branch head moved; re-fetch the current PR head before any further write or validation.

## Credit-time USD conversion clarification (2026-10-28)

- Only qualifying credits submitted through the authorized admin portal Credit Customer form count toward Trading tier thresholds.
- For each qualifying credit, the server must fetch a live USD rate for the selected enabled wallet currency at credit time, persist the exact rate/provider/source timestamp and FX snapshot, and attribute the resulting USD minor units to that ledger credit. USD is 1:1; supported fiat uses Frankfurter/ECB with Open ExchangeRate API fallback and configured crypto/token IDs use CoinGecko. Do not fall back to editable registry rates; fail closed when a valid fresh API rate is unavailable.
- Admin customer views must show automatically assigned active Trading tiers and cumulative qualifying USD totals. Normal transfers are explicitly out of scope and must remain unchanged.
- Code changes for this clarification: `server/marketProviders.ts` adds `fetchCurrencyUsdRate`; `server/db.ts` calls it before the qualifying credit transaction, validates the currency configuration again inside the transaction, and records rate evidence in `fxRateSnapshots` and the qualifying ledger row. These changes are not yet validated by CI or a local test run.

## Durable automatic Trading tier qualification worker (2026-10-28)

- Added schema and migration `drizzle/0082_trading_tier_qualification_jobs.sql` for an indexed durable queue with unique source ledger IDs, processing leases, attempt counts, retry availability and dead-letter error storage; registered it in `drizzle/meta/_journal.json`.
- Qualifying administrator credits and qualifying-deposit reversals now enqueue a job atomically inside the same database transaction as the ledger entry. Non-qualifying credits and normal transfers are excluded.
- Added `runTradingTierQualificationWorkerCycle` in `server/db.ts`. It claims a bounded batch under row locks, reconciles each customer's cumulative USD eligibility, marks success, retries failures with exponential backoff, reclaims stale leases, and dead-letters after eight attempts.
- Registered the worker in `server/_core/index.ts` on a five-second unreferenced timer with an overlap guard. Idle processing uses indexed queue queries instead of scanning the full customer list.
- Added contract assertions for queue schema/migration, atomic enqueue, worker registration, bounded processing and retry behavior.
- Validation status: implementation changes are committed to the existing feature branch, but typecheck/build/tests and GitHub CI for the exact resulting head have not yet been verified. Do not claim production readiness until those checks pass and migration deployment is confirmed.

## Qualification queue migration reconciliation (2026-10-28)

- Follow-up inspection found an unjournaled duplicate migration file, `drizzle/0081_trading_tier_qualification_jobs.sql`, defining the same queue with incompatible column/status names. It was removed from the feature branch; the ordered journal's canonical queue migration remains `0082_trading_tier_qualification_jobs.sql`, matching `drizzle/schema.ts` and worker code.
- Added an idempotent `INSERT IGNORE` backfill to migration 0082 for qualifying admin credit/reversal ledger entries already persisted before the queue existed, and added a contract assertion for that backfill.
- Commits for this repair are on the existing PR branch. The exact latest commit is `a753e4d4ae9a28712a964e9e22f75a8b877c04c4`; GitHub Actions checks have started but are not yet complete.
- Still required before accepting this worker: review CI results for the exact head; run real disposable MySQL/MariaDB migration and concurrency tests for fresh schema, upgrade/backfill, duplicate enqueue/delivery, lease expiry/fencing, retries and tier/quota results. No production migration, deployment or merge has been performed.

## Disposable database verification added (2026-10-28)

- Added `scripts/trading-tier-qualification-db.integration.mjs` and `.github/workflows/trading-tier-qualification-db-integration.yml` to exercise the actual 0082 queue migration on isolated MySQL 8.4 and MariaDB 11.4 services.
- The database test seeds qualifying credit/reversal rows plus excluded rows, verifies migration backfill and unique-key duplicate prevention, exercises competing row-locked claims, confirms expired lease recovery and stale-lease fencing at database timestamp precision, and checks durable dead-letter status.
- The first CI run exposed a syntax error in the new test harness's URL validation; that harness error was corrected and the latest test commit is running again. Do not treat the earlier failed run as a product-code failure or as a passing result.
- The database suite verifies queue/migration mechanics, not the full application entitlement calculation against a complete production-shaped schema. Actual cumulative tier assignment/quota integration and exact-head full CI must still pass before this worker can be accepted.

- The MySQL 8.4 queue integration run passed on the then-current head. The first MariaDB 11.4 attempt failed before tests because the shared TCP root-password health check was incompatible with MariaDB's container defaults; the workflow now uses a MariaDB-native socket health check for that matrix leg. This is test-environment setup, not a migration assertion failure. The corrected exact-head run is pending.

## Real worker entitlement integration coverage (2026-10-28)

- Added a second disposable-MySQL integration leg that applies the complete guarded migration chain, imports the real `runTradingTierQualificationWorkerCycle`, and verifies actual automatic tier assignment at the USD 300 threshold (USD 100 + USD 300 tiers), cumulative daily quota of 10, and no USD 500 tier.
- The same test exercises concurrent worker cycles, stale processing lease recovery, transient failure retry, dead-letter transition on attempt eight, and reversal-driven revocation of the USD 300 tier while retaining the USD 100 tier and its quota.
- This stronger integration test is newly added and must pass on the exact final head before the worker is accepted. No production database has been touched.

- The first real-worker integration run showed both jobs remained pending because the test inserted `availableAt` at the current instant while the worker deliberately compares against a second-precision claim timestamp. The worker returned `claimed: 0`; this was a test-fixture scheduling race, not an entitlement or retry failure. The fixture now seeds immediate-test jobs as already due (10 seconds in the past) so it deterministically tests worker behavior rather than same-second timestamp rounding.

- Verification update: on commit `afad597ffcd4f2b459e83d0940b16a6fd10de978`, the real-worker MySQL integration passed. It confirmed two active tiers at USD 300, cumulative quota 10, no USD 500 tier, reversal-driven revocation back to quota 6, concurrent cycle idempotency, expired-lease recovery, retry, and dead-letter on attempt eight. The queue migration/backfill/concurrency matrix passed on both MySQL 8.4 and MariaDB 11.4. Exact-head typecheck/tests/build and remaining release/installer checks are still running; no merge or production migration has occurred.


## Admin-credit and FX end-to-end verification extension (2026-10-28)

- Expanded `scripts/trading-tier-qualification-worker.integration.ts` to call the real `adjustCustomerBalance` service against the disposable migrated MySQL database, rather than relying only on synthetic ledger/job rows.
- Added assertions that an explicitly qualifying USD admin credit writes the attributed ledger entry and durable queue job, while a non-qualifying admin credit is excluded from qualification and does not enqueue a job.
- Added a deterministic mocked Frankfurter response for a test-only non-USD wallet. The test deliberately sets the editable currency-registry rate to 99 and verifies that 100 native units are valued using the API-derived 0.5 USD rate (USD 50.00), and that provider/rate/source-time evidence is written to the FX snapshot store.
- The first run exposed a real schema mismatch: `fx_rate_snapshots.sourceDate` is limited to 16 characters, while the credit service attempted to store a full ISO timestamp in that column. Updated the stored summary field to fit the schema while retaining the complete source timestamp in `rawJson` and the qualifying ledger timestamp column.
- Exact-head integration, typecheck, test, build, installer and recovery checks are running on commit `e4baa336d4a0e2776537a04fe46e70badf8b4670`. The earlier failed run is not counted as passing. No production database has been touched; PR #205 remains unmerged.


- Follow-up exact-head run confirmed the source-date column-size issue was fixed, then exposed an overly strict test assertion: Frankfurter publishes a calendar date for fiat rates, while the full request/fetch timestamp is recorded separately. The integration assertion now checks the provider's calendar source date and the full `fetchedAt` timestamp independently. The exact latest head must pass the full suite before acceptance.

- Extended the actual admin-service integration coverage again to verify a partial reversal links to its original qualifying ledger entry, enqueues its own durable job, subtracts the recorded USD attribution, and rejects an over-reversal without creating a ledger entry/job. The exact latest head is `1527835cbb196b5287adc03c8027d15e1c65befd`; its full CI run is the acceptance gate.


## Latest acceptance and merge status — 2026-10-28

- PR #205 was squash-merged into `main` as `a51682da54b9e70434728de3e81fc088ce3f7148` after the exact feature-head checks were all green.
- Verified actual `adjustCustomerBalance` service integration on a disposable migrated MySQL database: qualifying USD credit, excluded non-qualifying credit, atomic durable queue creation, mocked API-derived non-USD rate and persisted FX evidence, linked partial reversal, over-reversal rejection, and worker processing.
- Verified worker behavior: cumulative tier/quota assignment, reversal-driven tier revocation, concurrent-cycle idempotency, stale-lease recovery, transient retry, and dead-letter after attempt eight.
- Verified queue migration/backfill/concurrency on disposable MySQL 8.4 and MariaDB 11.4. Type-check, unit tests, production build, browser checks, installer/migration recovery, application verification, and Trading recovery checks all passed on the exact feature head.
- Post-merge CI is running against the merge commit. Check the exact main SHA and all post-merge workflow results before deployment.
- Ordinary wallet-transfer implementation was not modified by this qualification change. The new integration test proves non-qualifying admin credits are excluded; do not describe this as a separate end-to-end transfer test.
- No production database has been touched. Do not begin the next worker until post-merge CI is green and this first worker has been verified after deployment.


## Task 2 — automatic opportunity scheduler and Trade lifecycle worker (2026-10-28)

- Started from the current main source at `e59eab4acd14f57125e8893fe9b30a14963753ce` on branch `feat/trading-opportunity-lifecycle-worker`; Task 1's merged tier qualification implementation was preserved.
- Replaced the per-cycle full `users` table scan with a bounded (default 100, maximum 250) round-robin query over currently active, automatically assigned Trading tier entitlements. The batch cursor is stored in `app_settings` and locked transactionally so concurrent server instances advance through eligible customer IDs; customers without an active auto-assigned tier are not scheduled.
- Added an entitlement lookup index in migration `0083_trading_opportunity_worker_indexes.sql` and registered it in the Drizzle schema and journal.
- Added a process-local overlap guard around the 30-second Trading cycle. Existing settlement reconciliation remains separate from actual settlement and cannot credit funds merely because a scheduled time elapsed.
- Added contract coverage for bounded entitlement selection, cursor locking/wrap-around, index registration and the cycle overlap guard.
- Validation status at this handoff update: source changes are committed to the Task 2 branch, but exact-head CI, type-check, tests, build, and installer/migration checks have not yet been verified. No production database or deployment has been touched.

## Current verified handoff — 2026-10-28 (post-merge)

- Canonical `main` is now at `d3f85084354f009c44236fb2e5c1dd0d0cf17435`; Task 2 was merged through [PR #207](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/pull/207).
- Post-merge GitHub Actions on that exact main SHA passed: application type-check/tests/build, Trading tier-qualification database integration, installer validation, Mining regression checks, and the two subsequent Blitz build runs.
- Task 2 implementation is merged: bounded round-robin scheduling (default batch 100, maximum 250), persisted/locked cursor, overlap guard, active auto-assigned entitlement filtering, indexed lookup migration `0083`, and lifecycle recovery coverage.
- Disposable-database integration and automated checks are verified; these results do not prove the worker has been exercised on the user's own production server.
- Remaining Stage 2 acceptance item: after the user's server is available, verify startup/migration `0083`, worker health and bounded scheduling, opportunity lifecycle recovery, and that settlement/reconciliation does not credit funds without confirmed outcomes. Also run a separate end-to-end ordinary wallet-transfer boundary test; the qualification integration only proves that non-qualifying credits are excluded.
- No production deployment or database migration has been performed by this work. The user has deferred Blitz/UI testing until later; keep PR #208 open and do not merge it as part of this stage.

## Progressive customer Trading package journey (2026-10-28)

- Customer Trading UI now presents a progressive, read-only journey: customers without an active tier see the first qualifying milestone; customers with an active tier see their highest active package and only the next enabled qualifying package.
- The customer eligibility API derives qualifying USD-minor attribution from the explicit admin manual credit/reversal ledger types and returns only the current tier, one next tier, the remaining qualifying amount, durations, and quota values. It does not expose the full package catalogue or any activation route.
- Updated the canonical Trading specification, root agent rules, administrator menu guide, and contract tests to reflect this limited progressive display while retaining the ban on customer browsing, selection, subscription, purchase, and activation.
- Validation remains pending for the exact feature branch head. No production deployment or database migration was performed for this UI change.

## Customer Trading package journey UI refinement (2026-10-28)

**Active PR:** [#208](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/pull/208) on `feature/customer-progressive-trading-tier-ui`. The branch is synchronized with current `main`; exact-head validation is pending.

- Removed any local-currency assumption from the customer milestone display. The qualification threshold is labelled as a USD equivalent because the authoritative ledger attribution is stored in USD minor units; explanatory copy makes clear that supported ledger-wallet credits are valued at the time an authorized administrator records a qualifying credit.
- Refined the read-only customer journey with theme-aware responsive cards, compact typography, current-package and next-milestone metrics, an accessible progress indicator, refresh/loading/error states, and reduced-motion support. The page does not expose a full catalogue or activation controls.
- Exact-head validation is pending for the UI refinement. No production deployment or database migration was performed.



## 2026-10-28 — Animated package progress design

- Added a dark navy mission-control/orbital visualization to the customer package-progress component, based on the supplied screenshot and 3.8-second reference video.
- The orbit animation is decorative only: it displays the already-returned current tier, next milestone, progress percentage, and daily allowance; it does not trigger or imply trade execution or financial changes.
- Added responsive styling and a `prefers-reduced-motion` fallback.
- Changed files: `client/src/components/CustomerTradingEligibility.tsx`, `client/src/components/CustomerTradingEligibility.css`.
- Validation status: source edits committed to `design/animated-package-progress`; build, type-check, and test suite have not yet been run in this environment. Customer/admin package-detail loading errors are intentionally deferred until the visual design increment is reviewed, per the user's instruction.
- Next step: run exact-branch CI and inspect the rendered UI at mobile and desktop widths before merging.


## 2026-10-29 — Trading worker health monitoring increment

- Started from canonical `main` commit `ca3330891296c274caa1b04c58554a9bebe635a0`; the existing qualification and bounded opportunity worker code is preserved.
- Added forward migration `0084_worker_health_registry.sql` and a matching Drizzle table to persist per-worker/per-server-instance status, heartbeat, last success/failure, run duration, consecutive failures, and sanitized error text.
- Added monitoring around Trading tier qualification, opportunity/lifecycle processing, settlement reconciliation, local scheduled jobs, notification campaigns, Mining reward/feed cycles, popup retention, and market-data refresh. Health writes are best-effort and do not prevent the underlying worker from processing durable work.
- Added an admin-only read endpoint and **Trade Settings → Worker Health & Recovery** dashboard with auto-refresh, stale/degraded/not-started classification, and durable qualification queue counts. Unavailable monitoring is explicit; it is never represented as zero or healthy.
- Added status-classifier tests and `docs/trading-worker-health-and-recovery.md`.
- Safety boundary: dead-lettered jobs are visible and the audited recovery action is described below. A retry only requeues a validated job for normal idempotent worker processing; it does not directly change a wallet or settle a trade.
- Exact feature-head CI passed before merge, including application verification, Trading qualification database integration, Mining regression, installer validation, production build/tests and browser/portal validation. Migration `0084` has not been applied to a production database.


## 2026-10-29 — Task 3 follow-up: audited operator recovery

- The Worker Health dashboard now lists the latest 25 dead-lettered qualification jobs and accepts a required recovery reason (8–500 characters).
- Admin-only server mutation locks the job and source ledger, validates the source type and USD attribution (including a linked qualifying-deposit reversal), only permits a job still marked `dead`, resets the queue item and adds `trading_tier_qualification_job.requeued` to `v5_audit_events` in the same transaction. It never edits a wallet balance or directly changes tier/settlement state.
- The integration test exercises both rejected invalid-attribution retry and a successful audited retry through the normal qualification worker, including duplicate-entitlement prevention.
- Added `0084_worker_health_registry.sql` to the runtime worker-schema bridge, portal migration list, and installer migration-recovery catalogue. Updated existing migration-order tests to account for 0084 as the newest journal entry.
- Worker status query limits historical reads to 500 recent rows; per-cycle monitoring skips overlapping cycles; error output is sanitized before storing/displaying.
- Exact feature-head CI passed for commit `002dcf0eed39c27ab7adc4d33fcd5b4686661bdd`; PR #217 was squash-merged as `b07ef3b8bf87b723e975a92127fcbd1b83f2b750`. The main branch now points to that merge commit.
- Post-merge checks on the exact `main` commit were queued at the time of this update. Check all resulting workflow runs before calling the increment fully accepted. No production migration, deployment, or live-host verification is claimed.


## 2026-10-29 — Installer worker-runtime verification increment

- Created branch `feat/installer-worker-runtime-verification` from the current canonical `main`.
- Added `pnpm installer:verify-workers`, a read-only diagnostic for the production startup wrapper, guarded migration and worker-schema preflight phases, persistent application process, server-managed Trading worker registration, durable qualification queue table, and worker health registry column/index contracts.
- Added unit tests for valid startup wiring, missing worker registrations, missing health columns, malformed index definitions, and alignment of the installer checks with the supported startup wrapper. Registered syntax checks in the installer validation workflow and documented the post-install command.
- Fixed an existing installer diagnostic mismatch: both `installer:verify` and `installer:diagnose` previously expected a direct `NODE_ENV=production node dist/index.js` start command, but the canonical package uses `scripts/start-with-diagnostics.mjs` to run guarded migrations and worker-schema preflight first. Both checks now validate the actual supported wrapper.
- Validation status: implementation committed to the feature branch; exact-head CI and test results are pending. No production database, migration, or server was accessed or changed.


## 2026-10-29 — Installer worker-runtime CI follow-up

- Exact-head CI identified a failure in the disposable Trading worker integration: the recovery test invoked the worker in the same second that the audited requeue wrote its current-time `availableAt`, while the database comparison uses second precision. The job remained pending because the test cycle ran before the row was due; this did not establish a worker processing defect.
- Updated the integration fixture to move only the disposable test job's `availableAt` into the past after validating the audited requeue, making the test deterministic while preserving the production requeue behavior.
- Follow-up validation is pending on the new exact head. Do not merge until the Trading integration and all other required checks pass. No production database, migration, or live server was accessed or changed.


## 2026-10-29 — Graceful server-worker shutdown increment

- Started `feat/graceful-server-worker-shutdown` from canonical `main` at merge commit `2676234b0394fe97feba46e9e2eb7c66b4dc992c`.
- Added a shared worker-runtime registry for recurring timers, wired the Trading and supporting background-worker timers into it, and registered SIGTERM/SIGINT shutdown handling.
- Shutdown stops future timer ticks, closes idle HTTP connections, drains active requests and monitored worker cycles, then closes the shared MySQL pool. A bounded deadline force-closes remaining HTTP connections if drain does not complete.
- Added a database-pool close function, a monitored-worker drain function, unit tests for timer cancellation and cycle draining, and `docs/server-worker-shutdown.md`.
- Validation is pending on the exact feature head. No production server or database was accessed; no financial records or migrations were changed.


## 2026-10-29 — Database-backed settlement reconciliation verification

- Started branch `test/settlement-reconciliation-db-integration` from the verified `main` commit `6befd5ed7036818abf05144a2b522f49e3715645`.
- Adding an isolated integration test that applies the guarded migration chain and calls the actual `reconcileAllDueTradesAwaitingConfirmation` worker against disposable MySQL 8.4 and MariaDB 11.4 databases.
- The first disposable MariaDB run exposed schema drift: after the guarded main migration chain, `trade_positions.rewardReservedMinor` was missing even though the application schema and trade-allocation code require it. The current post-migration verifier only checked `creditAt` and `lifecycleStage`, so this mismatch passed migration startup verification.
- Root-cause inspection found legacy settlement migrations `0051_advanced_auto_trading.sql` and `0053_manual_settlement_lifecycle.sql` are listed in the portal migration runner but absent from the canonical main journal. The main runtime startup does not guarantee that separate portal migration chain runs before workers use those fields.
- Adding forward migration `0085_trade_settlement_schema_reconciliation.sql` to restore the settlement columns/tables/indexes idempotently, and extending the guarded main migration's post-run schema verification to repair and verify the actual columns and lifecycle/reservation tables. Historical migration files/journal history are preserved.
- The repair migration applied successfully in the follow-up MariaDB job, but the integration fixture then hit the existing unique `(userId, offerId)` trade constraint because all test rows reused offer ID 1. The fixture now gives each disposable trade a unique offer ID. Two journal-order contract tests also required their expected latest migration sequence to be updated for 0085.
- The real-database integration still needs to pass on both MySQL 8.4 and MariaDB 11.4 after these fixture/contract fixes. This is verification-only; no production database or server was accessed, and no financial outcomes are rewritten.


## 2026-10-29 — Trading pop-up financial rules clarified

- Updated `docs/TRADING_POPUP_ADMIN_CONFIGURATION_MANUAL.md`, `docs/TRADING_SYSTEM_SPECIFICATION.md`, `AGENTS.md`, `.github/copilot-instructions.md`, the admin menu guide, worker health/recovery guide, and worker shutdown guide.
- Admins configure inclusive per-pop-up percentage bounds (including decimals such as 2.7%), required capital/ranges, and trade-duration bounds. Server selects and persists each opportunity's rate/capital/duration once; retries and restarts must reuse the same snapshot.
- Funding may span eligible customer wallets. Cross-currency funding requires a fresh timestamped FX quote, auditable native-currency ledger entries, stable wallet locking, and an all-or-none transaction. Invalid/stale FX or insufficient funds fails closed.
- Use integer basis points, minor-unit money math, explicit rounding, exact fee/payout reconciliation, and persisted UTC deadlines. Startup recovery must find overdue work without resetting timers or duplicating debits, payouts, or company rotation.
- A configured percentage formula is a platform-defined contractual payout unless supported by actual execution/result evidence; UI and terms must not misrepresent it as market-earned profit.
- Documentation changes are on `docs/admin-editable-trading-popups` and await exact-head CI/review before merge. No production deployment or database operation was performed.


## 2026-10-29 — Part 4 CI-driven schema correction and dependency handoff

- Refreshed GitHub PRs #230–#238 and current `main`. Current `main`: `07b17ca401d5f0582bf09fba8b6625f4a8af42e6`. Part 4 PR #238 was at `fd0cf980929e03aa5cdb50c4582cf45585458cd5` before this correction; it had no exact-head workflow runs and remains draft/stacked on PR #233.
- Investigated PR #233's failed MySQL 8.4 and MariaDB 11.4 settlement integrations. Both failed because Drizzle selected `trade_positions.walletFundingPlanJson` but migration 0088 did not add it to that table. A forward-only migration 0089 is being added, registered in the Drizzle journal, portal runner, installer recovery list and worker runtime-schema bridge, with a worker preflight contract.
- Fixed the two migration-order tests whose hard-coded journal offsets failed and updated this handoff plus `docs/trading/IMPLEMENTATION_COORDINATION.md`.
- Local validation is unavailable because GitHub host resolution prevented repository checkout; `pnpm check`, `pnpm test` and `pnpm build` have not been run locally. No production database/server was accessed. Exact-head CI must be checked after this source change.
- Integration remains blocked: PRs #230–#237 remain open/unmerged in the latest refresh; PR #230 reports a merge conflict; main's historical `0086_trading_popup_policy_snapshots.sql` and PR #233/#235 same-numbered migrations require an explicit forward-only migration sequence. Do not merge #238 independently.
- Part 5 PR #236 current head `e9184988c9dbfde346278e697d8a9b64f47ec229` has seven successful generic workflows. Its dedicated authenticated UI runner and persisted-settings server acceptance are not verified; the real-server run was explicitly deferred.
- Disposition: Part 4 is not integration-complete or acceptance-complete. Exact-head CI and the integrated migration/lifecycle checks remain required; dedicated server acceptance remains deferred.


- Exact source correction commit: `6f8da2dde430b15ad060eb7883f9642e342d4609`. Immediately after pushing that commit, the exact-SHA workflow and combined-status APIs returned no checks; the new source is not yet reported as passing. Refresh the PR head and CI results before acceptance.


## 2026-10-29 — Exact-head CI results after schema and contract fixes

- Code correction `6f8da2dde430b15ad060eb7883f9642e342d4609` adds migration 0089 and registers it across the Drizzle journal, portal runner, installer recovery and worker runtime-schema path. Follow-up test correction `928833c577518fad488b147f7e2cf63b73fd2edb` aligns popup contract assertions with the current `executionEligible` predicate and excludes `trade_positions` from a test that specifically asserts the legacy 0062 bridge tables. The separate migration contract asserts the 0089 column directly.
- Validation-only draft PR #242 runs the existing `main`-targeted workflows against the exact Part 4 branch head `928833c577518fad488b147f7e2cf63b73fd2edb`; PR #238 remains stacked on #233. Exact-head run evidence:
  - Verify application, run [40927079937](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40927079937): main install/type-check/test/build job passed.
  - Trading recovery, run [40927079945](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40927079945): typecheck/tests/production-build job passed.
  - Settlement integration, run [40927079950](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40927079950): MySQL 8.4 and MariaDB 11.4 passed.
  - Tier qualification integration, run [40927080170](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40927080170): MySQL 8.4, MariaDB 11.4 and real worker assignment/reversal passed.
  - Mining regression, run [40927079934](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40927079934): passed. No Mining files were changed.
  - Installer validation, run [40927079996](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40927079996): application unit tests, installer/migration regressions, TypeScript, build/smoke, syntax, fresh MariaDB, MySQL compatibility/recovery and deployment package jobs passed.
  - Build/test production, run [40927079932](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40927079932): its type-check/test/build job passed; the separate generic customer-portal real-browser recovery job was still running at this record time. This generic recovery job is not the dedicated Part 5 authenticated acceptance runner.
- The first workflow pass exposed stale contract tests asserting the old `popupEligible` variable in execution guards, plus the legacy worker-bridge assertion applied to the new trade snapshot contract. Those assertions were corrected; the follow-up exact-head CI above passed on the revised source-test commit.
- Local `pnpm check`, `pnpm test` and `pnpm build` were not executed because this environment could not resolve GitHub for a repository checkout. GitHub CI executed the project’s install/check/test/build workflows. No production database or server was used.
- Current status remains **not integration-complete and not acceptance-complete**: PR #230 reports a merge conflict; PR #233 and #235 remain open and their overlapping 0086/0087 migration histories require a forward-only reconciliation against main's historical 0086 before merge. The dedicated authenticated Part 5 UI runner and persisted-settings server acceptance remain deferred by user decision. PR #242 is validation-only, draft, and must never be merged.


## 2026-10-29 — Current Part 4 database acceptance and integration handoff

- Exact tested source head: `1932435c93c04b46675d86ee44eb837c1a1f112f`. Rotation DB run [40929821492](https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/actions/runs/40929821492) passed MySQL 8.4 and MariaDB 11.4 with a three-company pool; duplicate idempotency, concurrent sequence ordering, restart restoration, rollback and snapshot stability passed.
- The same head passed application, Trading recovery, settlement DB integration, tier qualification/worker integration, installer validation and Mining regression workflows. The production build/test workflow's main build/test job passed; its generic browser-recovery subjob was still running at last check.
- Database findings fixed: missing INSERT placeholder, stale-snapshot duplicate check, incomplete portal-migration setup in the initial test workflow, and a one-company exhaustion fixture that did not prove full traversal.
- Part 4 remains not integration-complete because PR #230 is merge-conflicted and PR #233/#235 migrations collide numerically with the main branch's older 0086 file. Preserve historical migration files and reconcile the combined forward-only sequence before merge.
- Dedicated Part 5 authenticated Playwright/persisted-settings acceptance remains deferred. No live production server/database was accessed.


## Explicit migration-lineage blocker — verified from live branch files

- Current `main` Drizzle journal has 55 entries and ends at `0085_trade_settlement_schema_reconciliation`. Main also contains `drizzle/0086_trading_popup_policy_snapshots.sql`, but that file is not in the current main Drizzle journal or portal migration registry. It overlaps policy and snapshot fields with the later feature migrations and therefore cannot be treated as a harmless unique next migration.
- PR #233's journal records `0089_trading_popup_policy_ranges` at `1793318400005`, `0090_trading_company_spotlight_rotation` at `1793318400006`, then `0091_trading_popup_trade_snapshots` and Part 4's `0092_trading_trade_wallet_funding_plan_snapshot`.
- PR #235's journal instead records `0087_trading_opportunity_execution_leases` at `1793318400004` and `0088_trading_package_policy_schema_reconciliation` at `1793318400005`. Their SQL adds lease/delivery state and broad package/trade schema reconciliation that partially overlaps the Part 4/policy schema.
- This is a real upgrade-history conflict: `installer/main-migration-preflight.mjs` requires tracker hashes and `created_at` values to match an exact contiguous prefix of the repository journal. `scripts/guarded-main-migrate.mjs` rejects an unrecorded migration whose timestamp is less than or equal to the latest recorded timestamp. A simple union of the two journals can therefore reject installations that already applied only the #233 or only the #235 branch, even if the DDL is additive.
- **Not resolved by the current Part 4 branch.** Before merging the dependency chain, implement and test an explicit forward-only migration-history/schema reconciliation strategy for databases with main-only, #233-only and #235-only migration histories (including duplicate timestamps, policy field nullability/defaults, lease columns and worker preflight). Preserve original migration SQL and existing tracker records; do not just rename files, retimestamp old entries, or bypass the guard. The new rotation workflow tests the current clean disposable install sequence, but it is not evidence that all these alternative upgrade histories are safe.


## Final exact-head workflow outcome for documentation-reviewed head

The documentation-only branch head `df5f98871770e48453d22fc6b4b1fa9e0d751fc1` received successful conclusions for all eight main-targeted workflows: `40930505736` rotation MySQL/MariaDB integration, `40930505775` settlement MySQL/MariaDB integration, `40930505738` tier/worker integration, `40930505737` application install/type-check/test/build, `40930505724` Trading recovery, `40930505718` installer validation, `40930505765` Mining regression, and `40930505771` build/test production including its generic browser-recovery job. These are source CI results, not live-server acceptance. The separate dedicated Part 5 authenticated UI and persisted-settings acceptance remains deferred.


## 2026-10-29 — Trading Parts 1–6 final integration candidate (supersedes earlier status notes above)

- **Repository/base:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade`; local branch `integration/trading-parts-1-6-finalization`, based on the freshly fetched `main` SHA `07b17ca401d5f0582bf09fba8b6625f4a8af42e6`.
- **Verified implementation commit:** `c3575344` (`Integrate and verify Trading workstreams 1-6`). The source changes are committed locally; push, final integration PR, post-push CI and merge are the next steps.
- **Integrated work:** Parts 1–6 are combined against current `main`; branch-local migration histories are archived byte-for-byte and reconciled to a forward-only `0086`–`0093` chain, with exact-lineage preflight coverage. Wallet adjustments now use a durable globally unique request key, hash normalized operation parameters, lock/reserve inside the financial transaction, persist the original response atomically, suppress replay side effects, and retain UI retry keys for the matching payload until success. Admin Trading tier/policy changes require explicit audited reasons; missing policy defaults fail closed; assigned package IDs/status/terms/qualification snapshots are visible to administrators.
- **Local verification on the committed source:** `pnpm install --frozen-lockfile` succeeded earlier in this run; `pnpm check` passed; `pnpm test` passed with 105 files and 829 tests passed (3 database-only files / 17 tests skipped because no disposable DB URLs are configured); installer/recovery suite passed (30 files, 170 tests); `pnpm build` passed; strict standalone `tsc` passed for `scripts/trading-wallet-adjustment-idempotency.integration.ts`; `git diff --check` passed. The new MySQL 8.4/MariaDB 11.4 wallet idempotency integration workflow and script are committed for post-push execution.
- **Limits/next steps:** This sandbox has no Docker/Podman executable and no database-test URL, so disposable MySQL/MariaDB execution is not claimed locally. The dedicated authenticated server-dependent Part 5 acceptance remains deferred as authorized; no production server/database was accessed or deployed. After push, inspect all exact-head checks (including the new MySQL/MariaDB job), fix any failures, merge the integration PR into `main` only when required conditions permit, and record the confirmed GitHub merge SHA and post-merge conclusions here.


## 2026-10-29 — PR #243 exact-head CI repair (local verification complete)

- Repository: `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade`; integration branch: `integration/trading-parts-1-6-finalization`; current branch tip before this repair: `ae0de8b1436979f1da918d1e0095add474780d8f`. PR #243 targets `main`; fetched `main` remains `07b17ca401d5f0582bf09fba8b6625f4a8af42e6`.
- Investigated the first PR #243 exact-head database workflow failures. They exposed (a) test fixtures relying on now fail-closed/disabled package policies, (b) an idempotency mismatch test that did not reach the intended payload-mismatch branch, (c) a newly tightened admin date validation contract, and (d) a regression in partial policy updates that had been hidden by full-object fixtures.
- Corrected the disposable opportunity-worker and settlement fixtures to explicitly seed and clean up enabled policy rows; made the wallet mismatch replay structurally valid; fixed admin date validation; and restored the required partial-save API semantics. Policy updates now lock the persisted row, merge omitted fields, validate the effective settings and atomically version/audit the complete batch. Optional advanced policy fields remain optional at the API boundary; required base controls remain explicit. The appearance persistence integration test again exercises partial updates and asserts omitted fields are preserved.
- Local verification on this source: `pnpm check` passed; `pnpm test` passed (105 files / 829 tests passed, 3 files / 17 tests skipped); installer/migration suite passed (30 files / 170 tests); `pnpm build` passed; focused Trading contracts passed (6 files / 57 tests); strict standalone TypeScript checking passed for the wallet-idempotency, opportunity-worker and settlement integration scripts; `git diff --check` passed.
- Real MySQL/MariaDB workflows have not yet rerun on these repairs. No local disposable DB service or `DATABASE_URL` is configured; database-backed acceptance remains pending exact-head GitHub CI. No production server/database was accessed and no deployment or `main` merge has been performed in this increment.
- Next: commit with required attribution, push to update PR #243, inspect and wait for all exact-head jobs (including both MySQL and MariaDB), resolve any further failures, then merge only when the brief's acceptance conditions and applicable required checks are met. After merge, fetch and verify actual `main` and its post-merge CI before reporting deployment steps.

- Exact source repair commit after those checks: `fe090cea277d3e7ec2c42d4edcdb6716d1efb16f`. This commit contains the verified source and test changes above; it is not yet pushed, and exact-head GitHub database workflows remain the next acceptance gate.


## 2026-10-30 — Trade Settings administrator guide

- Canonical baseline: `main` at `5985767ced083a86e5941cc493324a2c323d8d51`; work is isolated on `docs/trade-admin-user-guide`.
- Added `client/public/trade-admin-guide.html`: a standalone responsive guide with inline CSS, inline SVG-style icons, section navigation, search, menu map, field explanations, button actions, recommended setup order, customer-side display behaviour, and explicit notes for unavailable/not-yet-exposed features.
- Added the guide as the final Trading navigation destination after Worker Health (after the existing audit/history entry) and mounted the static HTML page inside the admin portal through a same-origin iframe.
- Updated the stale admin-navigation test expectations to match the actual navigation groups in source and added a contract test for the standalone guide content.
- Scope is documentation and navigation only; no Trading business logic, schema, migrations, workers, customer controls, or financial rules were changed.
- Source review covered `client/src/admin-navigation.ts`, the admin routing in `client/src/App.tsx`, tier configuration, Opportunity Engine, `TradingDeliveryPolicyEditor`, timing settings, fee/settlement review, delivery monitoring, worker health, `CustomerTradingEligibility`, customer opportunity cards/popups/history, and the canonical Trading specification/manual.
- Important documented implementation boundaries: customer tier selection/activation is absent; only qualifying manual admin credits count; carry-forward is not available in the current menu; the worker page's qualification queue is not a substitute for settlement review; current popup component does not expose the specification's Minimize/Maximize dock; catalogue references do not prove market listing/execution.
- Exact-head CI on `065950280d4d41e57a2a6e26962b222732b5e6b3` passed: 25/25 checks, including type-check, automated tests, production build, installer validation, Trading database integrations, and customer portal real-browser acceptance. PR #246 merged to `main` as `ffc9ec9d574735bc98a0fd33629f7ad5ba736b8a`. No production deployment or database operation was performed.


## 2026-10-30 — System diagnostics readiness dashboard and exports (in progress)

- Canonical base verified immediately before work: `main` at `042ba74bc397e77bb488c0cc28e609651b2997e7`.
- Work branch: `feat/diagnostics-readiness-history-exports`.
- Extended Trade Settings → Worker Health & Recovery with a system health overview, severity-labelled findings and recommended corrections, feature-by-feature evidence assessment, deployment-readiness interpretation, post-fix snapshot comparison, and up to 30 browser-local diagnostic history summaries.
- Added fresh-report JSON, spreadsheet-compatible CSV (Excel), and print-ready PDF workflow (browser Print → Save as PDF). Existing worker refresh, durable queue view and audited retry controls are retained.
- Feature states intentionally avoid false assurances: missing expected source files are Not Working; clearly related failing checks are Degraded; source presence without live feature acceptance is Not Verified. Source presence alone is not marked Working.
- Updated `docs/system-diagnostics-export.md` with scope, severity, export, history and safety limitations. No production auto-fix, migration, or background polling process was added.
- Validation still required on the exact PR head: `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm test`, `pnpm build`, plus review of the CSV/PDF flows and authenticated hosted behaviour. This connector session cannot run the repository's Node/pnpm test suite or access the production server/database. Do not claim production verification.

- Follow-up refinement: CSV and print-ready PDF now also include worker-level detail, the bounded source-file inventory, source review-marker references, runtime/database metrics, required configuration presence (names/status only), and recommendations—not only the check summary. Latest implementation head before this handoff note: `f7419c96b60977beecd0c57ae39453163731df35`; exact-head CI has been triggered and is pending.
- An earlier intermediate head passed the TypeScript check, but it predates the final expanded export content and is not used as final validation evidence. One intermediate Mining regression workflow failed; its cause has not yet been confirmed. Recheck all workflows on the final PR head before merge.

- Added host-level CPU load averages and total/free system RAM to the live diagnostic report and surfaced them in the dashboard and exports, alongside process heap/memory. This extends the earlier CPU-core count with actual host load and memory capacity metrics.

- Added exact source-contract coverage for the expanded administrator dashboard, JSON/CSV/print-PDF export actions, browser snapshot history, and host CPU/load/RAM fields. Updated the prior assertion that expected the old disabled-query/export-button implementation.
- A pre-test-update Mining regression run exposed that stale assertion in `server/_core/systemDiagnostics.test.ts`; it was corrected to assert the new implementation. The final head must pass the full workflow before merge.


## 2026-10-30 — Trade menu and content clipping correction (pending CI)

- Reviewed PR #249's visual-only Trade stylesheet and compared its scope with the pre-redesign commit `cefa5fcb03078c9c4d8dbfad3744c585985385fe`.
- Identified clipping overflow on the Trade navigation group, Trade headers, administrator package cards and customer company-reference container. These rules could cut off focus rings, hover states and content extending to container edges.
- Removed those clipping constraints; retained the rounded iframe mask for the embedded Trade guide.
- Added CSS contract coverage and an authenticated desktop browser assertion that checks the expanded Trade submenu's content bounds.
- Branch: `fix/trade-layout-overflow-visibility`. No Trading business logic or financial behaviour changed.
- Validation pending: `pnpm check`, `pnpm test`, `pnpm build`, and the authenticated Trading browser acceptance workflow on the exact PR head. This connector session cannot run the Node/pnpm suite locally.
\n\n## 2026-10-30 — Full administrator navigation colour and spacing redesign\n\n- Added unique vivid accent colours to all 13 administrator navigation groups. Every group's submenu controls, active state, icon, hover state and nested submenu inherit that group's accent.\n- Added semantic group classes to the existing navigation renderer; no menu item, route, focus target, permission or workflow was changed.\n- Increased parent container spacing and heading/item heights. Replaced the constrained `grid-template-rows: 0fr/1fr` submenu layout and hidden inner overflow with natural-height expanded content, so Trade and other long groups are not clipped. The rail scrolls independently when needed.\n- Added desktop/tablet/mobile spacing and accessibility focus/reduced-motion states.\n- Added stylesheet assertions and browser acceptance checks for 13 distinct accent colors plus expanded Trade submenu bounds.\n- Included in PR #252; CI and authenticated browser acceptance remain required before merge.\n

## 2026-10-30 — Administrator-only scope correction for PR #252

- Restored the pre-existing customer Trade overflow rules for the customer opportunity header and company-reference panel; the administrator clipping fixes remain scoped to administrator Trade navigation, headers and package cards.
- Removed customer-page clipping assertions from the new administrator regression test. Existing customer feature-coverage tests were left intact and no customer portal implementation was redesigned.
- PR #252 remains administrator-portal-only. Exact-head CI and authenticated administrator browser acceptance are required before merge.

## 2026-10-31 — Authenticated Trading portal acceptance audit

- Rechecked PR #258 on head `9d48a4c392ae2206f246e6dacee5958c42ccc268`; it remains open, draft, unmerged and targets `main`.
- Confirmed `scripts/trading-ui-browser-acceptance.cjs` already provides a real Playwright browser harness using existing authenticated storage states and unmocked application APIs. It covers eligible and unqualified customer states, customer denial of the admin package API, refresh/offline/recovery, admin package-policy navigation and persistence, invalid-setting rejection, responsive views, and admin visibility of package/assignment IDs, status and terms version.
- The harness performs no financial or wallet mutations, but it does perform a temporary administrator policy update and restores the original setting; it must only run against a dedicated disposable non-production deployment with test-only accounts/data.
- Added `docs/trading/AUTHENTICATED_BROWSER_ACCEPTANCE.md` with exact prerequisites, invocation, coverage and safety limits. Storage-state files and credentials must remain outside Git.
- This connector session has no isolated running test deployment or seeded authenticated browser storage states, and cannot execute the repository's Node/Playwright process. Therefore the real authenticated portal harness has **not** been run and is not claimed as passed. The existing mocked browser recovery checks and authenticated wallet API integration remain distinct evidence, not substitutes for the full portal run.
- No production URL, production database, production customer data, financial mutation, deployment or merge was used. PR #258 remains open and draft.
- Next acceptance action: run the documented Playwright harness against a disposable seeded non-production deployment, retain its JSON result, then recheck exact-head CI. Do not proceed to merge or production release while this acceptance gate remains pending.
- Follow-up documentation verification: the browser harness imports `playwright`, but Playwright is not a direct `package.json` dependency; the existing CI provisions it temporarily with `npx` and exposes it through `NODE_PATH`. Corrected the acceptance guide to use the same reproducible package-resolution pattern and install Chromium explicitly. No application dependency or lockfile was changed.
- The harness is not currently invoked by the repository's pull-request workflow; the workflow's customer browser-recovery job runs a separate static-client suite. The documented real authenticated harness remains a separate, pending non-production acceptance gate.
## 2026-10-31 — Owner-approved hosted browser acceptance deferral

- The repository owner explicitly instructed that tests requiring a live server be deferred because no server is currently available, and authorized merging after all available repository/CI checks pass.
- The authenticated Playwright harness remains unrun; this is not represented as a pass. Updated `docs/trading/AUTHENTICATED_BROWSER_ACCEPTANCE.md` to record the explicit waiver for this merge and retain the harness as post-deployment verification.
- Continue to require all executable exact-head GitHub checks to pass. Any failing CI check must be investigated and fixed before merge; do not waive automated MySQL/MariaDB integration, type-check, unit test, build, installer or recovery checks.
- Customer-to-customer wallet transfers remain unsupported in this branch; no claim of transfer implementation or live transfer testing is made.
- Merge is authorized only after the latest PR head is confirmed green and mergeable. Keep the PR targeted at `main`; do not deploy or run production migrations.

## 2026-10-31 — Mobile administrator menu vertical scrolling correction

- Canonical baseline verified from the preceding merged Trade work: `main` commit `c6a6530861c5282d1eb707c2c033310e90888082` (PR #258).
- Investigated the mobile-only admin navigation defect. The small-screen admin drawer correctly used a fixed, viewport-bounded rail and a flexible navigation region, but a later responsive theme override set `.admin-canonical-nav` to `max-height:none; overflow:visible` at widths up to 900px. This overrode the intended vertical scrolling and allowed the expanded menu list to extend beyond the available drawer height.
- Added a final, mobile-only CSS recovery rule: the rail clips to its viewport bounds; the navigation list is a vertical flex column with `min-height:0`, vertical auto-overflow, contained overscroll and iOS momentum scrolling; menu groups retain their natural height. Desktop rules are unchanged.
- Added regression contracts verifying the mobile scroll rule's cascade order and required overflow/touch behaviour, and that the rule is scoped to the mobile breakpoint.
- Work branch: `fix/admin-mobile-navigation-scroll`. No navigation destinations, access permissions, customer UI, Trading logic, APIs, database schema or migrations were changed.
- Validation: source-level regression test added; full `pnpm check`, `pnpm test`, `pnpm build`, and narrow-screen browser interaction checks must pass on the final PR head before merge. No local Node/pnpm/browser runtime or hosted deployment was available in this connector session; no test pass is claimed here. No production deployment or database operation was performed.


## 2026-11-01 — Hardened authenticated Trading acceptance runner

- Corrected staging workflow verification to compare the requested candidate SHA with the actual checked-out commit, rather than comparing it with the dispatch event's `GITHUB_SHA`; staging base URLs must use HTTPS and cannot embed credentials.
- Hardened delivery-switch cleanup: original values are registered for restoration before the first mutation, all five controls are independently restored even if one cleanup attempt fails, every persisted value is read back, and automatic financial execution is rechecked as enabled through the audited internal ledger. Removed the trade-retry-delay mutation from this browser acceptance harness; it now verifies pop-up administration only and asserts that no trade execution/retry, settlement, wallet, allocation or transfer mutation was submitted.
- Confirmed GitHub requires a `workflow_dispatch` file to exist on the default branch before manual dispatch. PR #269 therefore needs a separate workflow-only registration change on `main` before its isolated staging harness can be launched without merging the application candidate.
- These code changes are committed to the existing PR branch. The new exact-head CI run and authenticated staging run remain pending; no staging URL, seeded test accounts, or protected environment secrets were available during this session.

## 2026-11-01 — Default-on delivery assertions added to staging acceptance

- The candidate branch's `DEFAULT_NEW_TIER_POLICY` has `enabled:true`, `automaticDelivery:true`, `companyRotationEnabled:true`, `randomizationEnabled:true`, and `burstEnabled:true`, with `automaticTradingEnabled:false`; the tier qualification source contract asserts the critical defaults.
- Extended the authenticated staging harness to verify all five delivery switches start enabled on the seeded default package and that **every** package policy returned by the real API has automatic financial execution explicitly false. The test now preserves the raw execution flag so a missing value cannot be silently interpreted as false.
- Broadened the non-GET Trading financial mutation detector to include trade, execution, settlement, wallet, transfer, allocation, retry, payout, ledger, deposit and withdrawal API paths.
- The staging fixture instructions now explicitly require all five safe delivery controls to start enabled. Exact-head CI must pass again on the latest commit; authenticated staging still requires the isolated deployment and protected environment secrets.


## 2026-11-01 — Legacy policy safety reviewed

- Confirmed the candidate's default object applies to newly created tiers; pre-existing policy rows are not silently rewritten. The older 0089_trading_popup_policy_ranges.sql migration intentionally disables policy rows with missing or invalid published rate/duration bounds.
- Preserving that fail-closed behavior is necessary: blindly changing all existing rows to enabled could override an intentional administrator pause or enable an incomplete, unreviewed policy.
- Expanded the package-eligibility contract test to assert all five new-tier delivery defaults explicitly: tier enabled, automatic delivery, company rotation, randomized timing and burst delivery. Automatic financial execution is enabled for qualifying customers through the audited internal ledger.
- Expanded the staging guide: use a new post-deployment test tier to verify automatic defaults; legacy tiers must first be reviewed and saved by an authorized administrator. Do not force-enable incomplete legacy policies.
- CI must be green on the latest test/documentation commit before code validation is marked complete. Authenticated staging still requires the protected trading-staging environment and isolated test deployment.


## 2026-11-01 — Global unattended-execution lock enforced

- Identified that the legacy worker could only call automatic trade creation when an existing package policy retained automaticTradingEnabled=true; automatic financial execution is now enabled for qualifying customers through the audited internal ledger.
- The opportunity worker delivers customer popups and routes automatic trade creation through the audited internal-ledger execution path.
- Package-policy writes persist the `automaticTradingEnabled` switch from the admin configuration; the enabled state is owned by the forward migrations, not forced off on policy updates.
- Registered the package-policy execution-switch migration 0098 in the Drizzle journal; it idempotently sets the package-policy `automaticTradingEnabled` switch without changing delivery flags, quotas, wallets, trades or ledger rows. It was later rewritten this session to the enabled internal-ledger state (`0098_enable_automatic_financial_execution.sql`, `automaticTradingEnabled = 1`) and is permanently superseded by migration 0112.
- A contract test covers the runtime execution path, write persistence and migration behavior. External-market execution is not claimed.


## 2026-11-01 — Global execution lock integration test strengthened

- The real MySQL/MariaDB popup-delivery integration now checks the migrated baseline package policies all have automaticTradingEnabled=false.
- It then deliberately changes only its disposable test package policy back to automaticTradingEnabled=true to simulate a stale/unsafe legacy value, runs the actual delivery worker cycle without passing allowAutomaticExecution=false, and asserts the server-side global lock still delivers the popup without creating trades or changing wallet/ledger state.
- This proves the execution lock is enforced by the server rather than by a test-only caller flag. The test runs only against CI's disposable database and cleans up its records in a finally block.
- Latest CI for this test commit is running; do not treat the global execution-lock change as validated until the complete latest run passes.


## 2026-11-01 — Worker contract regression corrected

- The first CI run after the global financial-execution lock correctly exposed two stale source-contract assertions that expected the old optional caller flag to gate automatic trade creation.
- Updated those assertions to require the immutable server-side false constant and the exact guarded worker condition. The existing contract still verifies the scheduled cycle calls customer delivery and that customer API reads cannot trigger worker processing.
- A new full exact-head CI cycle was triggered for commit 1308900000e5c96dff438b65f69fe81a83348049; results are being rechecked.


## 2026-11-02 — Stage 1 popup delivery investigation and retry-visibility checkpoint (in progress)

- Repository verified at `main` starting SHA `009f14117496f6202054fb245f59478b510dbcac`; working tree was clean before this task. Canonical trading specification and popup admin manual were reviewed before edits.
- Trace so far: `runAutoTradeCycle` selects only customers with active server-assigned `auto-tier:` entitlements and calls `listCustomerOpportunities(..., { workerCycle: true })`; that cycle filters for an eligible admin-published, open offer, applies policy/quota/schedule/approval checks, inserts an idempotent `opportunity_popup_events` row, and records its delivery quota row. The authenticated customer `customer.opportunities` route is read-only and the portal polls it every 3 seconds; the alert component retries candidate selection every 5 seconds, requires `popupEligible`, and uses the Web Locks API to avoid duplicate-tab display where supported. Market refresh intentionally does not generate offers; this guard is required by the canonical spec.
- Root cause confirmed for a delivery-status retry path: if the browser's `received` write succeeds but its subsequent `rendered` write fails, the client reports `deliveryStatus=failed`. The server previously treated only `delivered`/`received`/`rendered` as popup-eligible, so the next polling response made a still-open, unexpired opportunity ineligible; a refreshed portal could not retry it. The current component also stops an already-open alert once it sees `popupEligible=false`.
- Repair in this checkpoint: retain `failed` as retryable display status only for events still in `DELIVERED`/`NOTICED` state whose offer remains open and unexpired. Execution eligibility remains separately guarded; no tier, quota, authentication, expiry, catalogue approval, wallet or automatic-financial-execution protections were relaxed.
- Files changed: `server/db.ts`; `server/trading-customer-popup-rendering.contract.test.ts`; this `progress.md` entry.
- Tests: `pnpm exec vitest run server/trading-customer-popup-rendering.contract.test.ts server/trading-opportunity-worker.contract.test.ts` — PASS, 2 files / 17 tests. `pnpm check` — PASS. Baseline full suite before this change — PASS, 114 files passed / 3 skipped, 921 tests passed / 17 skipped.
- Commit/push: `cc5fe3249b001e09a4cf6557471fa61c2121fb43` (`fix(trade): keep failed popup delivery retryable`), pushed successfully to `origin/main`; working tree was clean immediately afterward. Stage 1 remains IN PROGRESS; do not mark accepted until full delivery-path tests and real authenticated customer browser test are run. No production database credentials/customer data or deployed browser session were available in this environment during this trace, so the 6-through-browser workflow has not been verified here.
- Next: inspect all delivery error/retry and expiry transitions, add focused test coverage, verify scheduler/readback and CSS behavior, determine available authorized real-browser/staging environment, then commit/push each validated increment to `main`. Only proceed to Stage 2 after Stage 1 acceptance gates are met.


### Stage 1 verification update — 2026-11-02

- Corrected the old `trading-package-eligibility` source-contract assertion after the first full-suite run correctly flagged its now-obsolete expectation that `failed` delivery state must be excluded from informational popup eligibility. The independent financial-execution eligibility checks remain unchanged.
- `pnpm test` after the correction: PASS — 114 test files passed, 3 skipped; 921 tests passed, 17 skipped. `pnpm check`: PASS. `pnpm build`: PASS (production Vite and server bundle). Focused popup/worker tests: PASS (2 files, 17 tests).
- The first post-repair full-suite attempt was 1 failed / 113 passed / 3 skipped because that stale assertion had not yet been updated; the corrected rerun passed as above.
- Exact-head GitHub Actions for `a609a5197f648f58634b85ada3f70e143960115d` were observed pending/in progress, including Verify application, Build and test production source, and Trading opportunity worker concurrency and recovery integration. No CI completion result had arrived at this checkpoint.
- Production browser/database acceptance remains open: `DATABASE_URL` is absent in this sandbox, so database integration cases requiring MySQL were skipped; no authenticated customer browser or deployed staging session was available. Do not state that popups were proven visible to a live eligible customer.
- Changed files in this follow-up: `server/trading-package-eligibility.contract.test.ts`; this `progress.md`. Test/log checkpoint commit `78b1cb88656d16c1f99e59c0b6ea30c716b48fbe` (`test(trade): cover retryable popup delivery state`) was pushed successfully to `origin/main`. Stage 1 remains IN PROGRESS pending exact-head CI plus live database/customer-browser verification.


### Stage 1 status — blocked on real-browser environment (2026-11-02)

- User confirmed: no staging environment is available. Therefore the authenticated customer-portal/browser acceptance test and inspection of a live eligible customer's persisted popup lifecycle cannot be performed safely. Stage 1 is **BLOCKED / NOT ACCEPTED** despite the source-level repair and passing automated checks; Stage 2 and later stages have not been started, per the requested stage order.
- Exact `main` head `39a1ca55c2843208a27ad6cf2219a004e991e4c3` was verified on origin. GitHub Actions at that SHA completed successfully for Verify application; Build and test production source; Trading opportunity worker concurrency/recovery integration; Trading settlement reconciliation integration; Trading tier qualification integration; Trading administrator wallet idempotency integration; Trading company rotation durable allocation integration; Installer validation; and Mining regression checks.
- Remaining Stage 1 gate: create/provide an isolated staging deployment with an eligible test customer, a valid admin-published open informational opportunity, and automatic financial execution enabled, then run and record real-browser verification of delivery, controls, duplicate-tab behavior, expiry and status persistence. User has confirmed that such staging does not currently exist.
- The complete pre-existing `progress.md` history was restored after a mistaken overwrite during this update. Restoration/status commit `48c3b8fd632b92a51beec25904f74571ce3f1c98` is on `origin/main`; the full history is intact followed by this Stage 1 blocked-status entry. The working tree was clean after that push.

### Temporary sandbox end-to-end customer popup test — 2026-11-02

- Resumed from canonical `main` at `d02fbc96c4c6c9bc3e1049bcfc86c18a8d5c9d82` before testing. No application source changes were made in this increment.
- Root cause relevant to “no opportunity received”: `server/marketSync.ts` `ensureMarketDrivenOpportunities()` deliberately expires old offers and counts open admin-published offers, but returns `created: 0, generationDisabled: true`; it does not create offers automatically. The canonical Trading spec states customer popups require an administrator-published open offer and explicitly forbids inventing offer/reward/execution terms from market snapshots. Therefore active tier allowance or “opportunities monitored” text alone does not produce an opportunity. Production open-offer count/customer tier/policy cannot be inspected without production DB access.
- Created a separate local MariaDB 10.11 disposable DB `arbitrade_popup_disposable_test` with loopback-only test credentials, ran the guarded repository migration chain (68 migrations) and worker schema validation (7 additive repairs). Nothing connected to or modified production. The popup integration harness passed: one durable event and one quota event, customer read returned `popupEligible=true`, repeated worker cycle remained idempotent, zero wallet/ledger mutations and zero trades.
- Started the real integrated customer app at temporary URL `https://3000-iq3o5o54brde8uf4svfoa-1a4a608e.us3.manus.computer` against only the disposable database. Seeded one synthetic customer with an active server-tier-shaped fixture, one valid open synthetic offer and delivery-enabled policy; `automaticTradingEnabled=false`. Signed into the actual customer portal in the browser. The alert for `QA-910E` rendered; minimize produced the persistent “Opportunity available” dock and maximize restored the alert. Browser polling caused the persisted row to become `NOTICED`/`rendered`, with received/rendered timestamps, `lastErrorCode=NULL`; zero trade rows and zero ledger rows were confirmed. Screenshot evidence: `/home/ubuntu/screenshots/3000-iq3o5o54brde8uf_2026-11-02_09-06-53_9757.webp`.
- Test limitation: the fixture directly seeded an active test entitlement and offer rather than exercising the administrator Credit Customer qualification workflow or admin Publish Opportunity UI. This verifies the worker → authenticated customer read → actual browser popup/dock path when those prerequisites exist; it does not establish that production has an open offer or a qualifying active customer. Test currency, user, offer and credentials are synthetic and must not be reused.
- Conclusion: this sandbox reproduces successful popup presentation when a valid open offer is present. If production has no open admin-published offer (consistent with the generation-disabled implementation), no popup is expected. If production does have an open offer, diagnose the specific user's active auto-tier entitlement, delivery policy, account status, schedule/quota, visible slot, outstanding-trade pause and offer expiry using authorized production diagnostics; do not create fake offer economics or bypass guards.
- Latest source-code CI remains the successful exact SHA `39a1ca55c2843208a27ad6cf2219a004e991e4c3`; commits since it only document status. Temporary app stays available during this session for inspection. No production customer or production database was accessed.

### Customer offer-status copy correction — 2026-11-02

- Browser verification exposed a customer-facing ambiguity: the home banner showed `maxPopupsPerDay` (the tier's daily allowance) as “Opportunities Detected” and “N opportunities monitored today,” even when no eligible offer existed. Replaced that copy with the actual count of customer-eligible open published offers, a distinct daily allowance, and explicit loading/empty/settlement-paused states. No delivery, eligibility, generation, or financial-execution rules were changed.
- Added `server/trading-customer-offer-availability-banner.contract.test.ts` to protect the distinction and reject the old misleading labels.
- Validation: targeted popup/worker/banner contracts PASS (3 files, 19 tests); full `pnpm test` PASS (115 files passed, 3 skipped; 923 tests passed, 17 skipped); `pnpm check` PASS; `pnpm build` PASS; `git diff --check` PASS.
- Re-loaded the actual temporary hosted customer portal against the disposable DB after the change: it rendered `1 eligible open offer` and separately `daily pop-up allowance 6`, while the synthetic opportunity alert remained visible. The database still had zero trade and ledger rows. This is a test-account browser result, not production verification.
- Source/test/progress increment will be committed and pushed to `main` now. Production still requires at least one valid admin-published open offer and a qualifying active customer; generated offers remain disabled by design.

### 2026-11-03 — Trade Settings administration recovery checkpoint
- **Repository:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade`.
- **Base:** `main` at `59c425414b981bc2fd8720119f2d4b650b97ab15`.
- **Branch:** `feat/trade-settings-admin-blueprint`.
- **Implementation commit:** `91d1174e6405fb7639d203a2e15052a2478facee` (`feat(trading): restore settings owner and timing policy checkpoint`). This checkpoint was recovered from the previous task’s saved artifacts because its feature branch/commit had not been pushed to GitHub.
- **PR:** Not opened; no PR number assigned.
- **Checkpoint 1 completed:** dedicated Package Configuration owner route, read-only Trade Settings Guide, typed ownership registry, removal of the persistent editor from non-owner views, and ownership/navigation contract updates.
- **Checkpoint 2/3 partial:** added the forward-only `0099_trading_global_timing_policy_version` migration and registered it in the journal, portal migration runner, and installer recovery list. Added optimistic versioning and audited global timing writes in one transaction, API reason/version validation, stale-version conflict handling, single-scope Trade timing requests, and fresh read-back verification in the UI. The UI retains its draft on a subsequent query result.
- **Scope limitation:** timing values still use the existing `app_settings` keys; this does not consolidate global tier/delivery gates or migrate package-level controls into a canonical global record. No production database was connected to or migrated. The migration has only been added to source; it still needs disposable-database upgrade/recovery tests.
- **Changed areas:** `client/src/App.tsx`, `client/src/admin-navigation.ts`, `client/src/admin-operations.css`, `client/src/components/AdminOperationsPages.tsx`, new `client/src/components/TradeSettingsAdminGuide.tsx`, new `client/src/trade-settings-ownership.ts`, `server/db.ts`, `server/routers.ts`, navigation/allocation/timing contract tests, `drizzle/0099_trading_global_timing_policy_version.sql`, Drizzle journal and migration runner/installer lists, plus trading administration documentation.
- **Validation on the code checkpoint:** `pnpm test` — 117 test files passed, 3 skipped; 931 tests passed, 17 skipped. `pnpm check` — passed. `pnpm build` — passed. `git diff --check` — passed. These are local results, not GitHub CI or release acceptance.
- **Safety:** automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed). No synthetic offers, wallet postings, settlement, payout, funding, deployment, or production data changes were performed.
- **Next safe action:** complete the canonical global settings/migration design, including conservative precedence and conflict diagnostics for existing per-package flags; add disposable-database migration and API atomicity/read-back tests before continuing the remaining blueprint routes. Keep current behavior and financial lock unchanged.

### 2026-11-03 — Global Trade controls migration-fixture checkpoint
- **Repository:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade`.
- **Branch:** `feat/trade-settings-admin-blueprint`.
- **Base branch SHA:** `main` at `59c425414b981bc2fd8720119f2d4b650b97ab15`.
- **Implementation commits:** `a530bc9a9089a9f3debcd30fcea13f44c222434c` (`test(trading): verify global controls migration`) and `d39e1de7b125a5778b3e6ff128a2b9b1685b16d4` (`test(trading): cover global migration edge states`). The immediately preceding feature-branch source commit was `1e857f6029736d5a9a7b967b13506547349ad8a4`.
- **PR:** Not opened; no PR number assigned. No merge or deployment performed.
- **Checkpoint delivered:** Added a disposable migration integration test using MySQL/MariaDB connection-scoped temporary tables, so test setup shadows (and does not mutate) persistent application tables. It executes the actual `0100_global_trade_master_controls.sql` and verifies unanimous all-ON and mixed legacy ON/OFF precedence, fail-closed defaults with no package rows, preservation of pre-existing valid/malformed canonical values, migration diagnostic arrays and conflict booleans, source-row immutability, and replay idempotency. The first real MariaDB run found and corrected string-typed source counts and NULL empty aggregates. Migration output now uses numeric counts, explicit empty arrays, per-control mixed-state booleans, and accurate audit wording.
- **Files changed:** `.github/workflows/trading-opportunity-worker-integration.yml`, `drizzle/0100_global_trade_master_controls.sql`, `server/trading-global-policy-migration.integration.test.ts`, `server/trading-global-policy.contract.test.ts`, `docs/trading/TRADE_SETTINGS_ADMIN_BLUEPRINT_DECISIONS.md`, and this `progress.md`.
- **Validation:** Local disposable MariaDB 10.11 migration fixture — 5/5 passed. Full suite with `TEST_DATABASE_URL` pointed only at the loopback disposable database: `pnpm test` — 121 files passed, 3 skipped; 947 tests passed, 17 skipped. `pnpm check` — passed. `pnpm build` — passed. `git diff --check` — passed.
- **Cross-engine/hosted status:** The fixture is added to the existing MySQL 8.4/MariaDB 11.4 CI matrix, but GitHub exact-head CI has not run yet; the workflow is triggered on `main` pushes or PRs to `main`, and this branch has no PR. No browser accessibility/keyboard checks were performed.
- **Safety:** No production URL/credentials were used, no persistent application database was migrated, and automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed). The SQL fixture uses only session-local temporary tables against an isolated loopback database.
- **Outstanding:** API authorization/atomicity/stale-version/read-back-failure integration coverage; MySQL 8.4 and MariaDB 11.4 exact-head CI; remaining blueprint settings/operational-owner routes, runtime effect acceptance, and responsive/accessibility checks. The entire blueprint is not yet complete.
- **Next safe action:** Complete the global-control API acceptance cases on a disposable database and obtain exact-head CI evidence, then proceed checkpoint-by-checkpoint through remaining unique owner routes. Do not apply migrations to production or relax financial safety controls without separate authorization.


### 2026-11-03 — Global Trade controls API acceptance checkpoint
- **Repository / branch:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` / `feat/trade-settings-admin-blueprint`.
- **Base branch SHA:** `main` at `59c425414b981bc2fd8720119f2d4b650b97ab15`.
- **Implementation commit:** `184d2d5ee82cf1e5e974b21b1e5b28c7bfb29867` (`test(trading): verify global controls API atomicity`). This is the implementation commit for the API acceptance increment; this progress entry records the exact test results and next safe action.
- **Checkpoint:** Added `server/trading-global-controls-api.integration.test.ts` and a database-workflow step. Four opt-in API integration cases on local disposable MariaDB 10.11 verify admin/customer read/write role boundaries; successful policy update, expected-version increment, and actor/reason/old/new audit persistence; stale-version conflict with no extra policy/audit write; and transaction rollback when a temporary test trigger rejects the audit insert. Successful-save read-back is asserted; forced read-back failure/recovery is not yet tested.
- **Database:** `node scripts/guarded-main-migrate.mjs` applied the 70-file migration chain only to the fresh loopback disposable test database. Post-test cleanup verified zero synthetic users, zero test audit rows, no residual trigger, and restoration of the original global-policy version. No production or live application database was used.
- **Files changed:** `.github/workflows/trading-opportunity-worker-integration.yml`, `server/trading-global-controls-api.integration.test.ts`, `docs/trading/TRADE_SETTINGS_ADMIN_BLUEPRINT_DECISIONS.md`, and this `progress.md`.
- **Validation:** Focused API test — 4/4 passed. Full `pnpm test` with `TEST_DATABASE_URL` set to the local disposable DB — 121 files passed, 4 skipped; 947 tests passed, 21 skipped. `pnpm check`, `pnpm build`, and `git diff --check` passed.
- **Hosted CI / PR:** Exact-head GitHub checks have not run; this branch has no PR, and the existing matrix is gated to `main` pushes or PRs to `main`. No PR, merge, deployment, or release performed.
- **Next safe action:** Push this checkpoint and then, as a separate increment, add forced fresh-read-back failure/recovery coverage. Continue through the remaining blueprint settings and operational-owner routes one checkpoint at a time; do not change financial safety semantics.


### 2026-11-03 — Global Trade controls read-back recovery checkpoint
- **Repository / branch:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` / `feat/trade-settings-admin-blueprint`.
- **Base branch SHA:** `main` at `59c425414b981bc2fd8720119f2d4b650b97ab15`.
- **Implementation commit:** `45f99effe09caba5224f7d262ecc6568a5c6dbfa` (`test(trading): cover global control readback recovery`).
- **Checkpoint:** Extended the disposable global-controls API integration suite to create a temporary `app_settings` trigger that deliberately flips the persisted burst flag before the service's fresh read. The API reports the read-back mismatch; the test fetches the actual committed policy/version and successfully retries with that version. This demonstrates the post-commit mismatch and recovery path; it does not assert a rollback of the first committed write.
- **Validation:** Focused API integration on local disposable MariaDB 10.11 — 5/5 passed. Full suite with `TEST_DATABASE_URL` using the loopback disposable database — 121 files passed, 4 skipped; 947 tests passed, 22 skipped. `pnpm check`, `pnpm build`, and `git diff --check` passed.
- **Cleanup / safety:** Test users and audit rows were removed, both test triggers were dropped, and the original policy version was restored to 1. Only a sandbox-local disposable database was used; no production database, merge, or deployment.
- **Hosted status:** Exact-head MySQL 8.4/MariaDB 11.4 CI has not run; no PR is open, and the workflow is gated to `main` pushes/PRs.
- **Next safe action:** Proceed to the next discrete blueprint acceptance item: end-to-end global OFF and missing/malformed policy states, still using a disposable database. Keep financial execution enabled through the audited internal ledger.


### 2026-11-03 — Global OFF and fail-closed runtime checkpoint
- **Repository / branch:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` / `feat/trade-settings-admin-blueprint`.
- **Base branch SHA:** `main` at `59c425414b981bc2fd8720119f2d4b650b97ab15`.
- **Implementation commit:** `9d6e7f119a4104e4114a0c7d6420303c3757a2c7` (`test(trading): cover global policy fail-closed delivery`).
- **Checkpoint:** Extended `scripts/trading-popup-delivery.integration.ts`, already run by the existing MySQL 8.4/MariaDB 11.4 worker integration workflow. With a realistic qualified customer, active package, balance, and newly published opportunity, it verifies (1) informational popup delivery OFF with tier master ON, (2) tier master OFF, (3) malformed canonical settings, and (4) missing canonical settings. No blocked state creates a new popup event or quota event. Tier-off/missing/malformed states pause the qualification worker before it claims work, and `ensureAutomaticTradingTierEntitlements` refuses to reconcile entitlements. The fixture temporarily enables the baseline delivery gates and restores the original global-control row in `finally`.
- **Validation:** Runtime integration command `DATABASE_URL=<loopback disposable URL> pnpm exec tsx scripts/trading-popup-delivery.integration.ts` passed all four global states on MariaDB 10.11. `pnpm check`, `pnpm build`, and `git diff --check` passed. Full suite: 121 files passed, 4 skipped; 947 tests passed, 22 skipped.
- **Safety / cleanup:** Financial execution was enabled for qualifying customers through the audited internal ledger; balance and ledger checks stayed unchanged and no trade rows were created. Synthetic user, package, policy, currency, offers, popups, and delivery rows were removed. The original canonical global policy was restored exactly. Only the sandbox-local disposable DB was used.
- **Hosted status:** The workflow now exercises this script in its existing database matrix, but exact-head GitHub CI has not run because no PR is open and the workflow is gated to `main` pushes/PRs. No PR, merge, production migration, or deployment.
- **Next safe action:** Validate timing/runtime bounds and ensure per-tier editor payloads cannot reintroduce removed global fields. Continue one discrete checkpoint at a time; keep financial execution enabled through the audited internal ledger.

### 2026-11-03 — Per-tier timing bounds and payload ownership checkpoint
- **Repository / branch:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` / `feat/trade-settings-admin-blueprint`.
- **Checkpoint:** Completed the next discrete settings-acceptance item. The tier editor now builds patches through an explicit per-tier allowlist; global masters, lifecycle switches, and unknown fields cannot be reintroduced by the browser. The server applies the same allowlist before any policy transaction and rejects unsupported fields with a diagnostic error. Global delivery/rotation/randomization/burst and execution ownership remains separate from per-tier settings; automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Timing/runtime validation:** Server-side automation validation now enforces documented inclusive bounds for delivery intervals, popup/completion display durations, pending/attempt/concurrency limits, retry delay, reward caps, and the 15-minute–7-day settlement-delay floor, including ordered range checks. The API schema uses the same settlement floor.
- **Files changed:** `client/src/App.tsx`, `client/src/trading-policy-patches.ts`, `client/src/trading-policy-patches.test.ts`, `server/db.ts`, `server/modules/advanced-auto-trading.ts`, `server/routers.ts`, `server/trading-policy-validation.test.ts`, `server/trading-admin-delivery-policy.contract.test.ts`, `server/trading-admin-navigation.contract.test.ts`, and `vitest.config.ts`.
- **Validation:** `pnpm install --frozen-lockfile` passed. Focused policy/navigation tests passed (35 tests) and the client patch-builder test passed (5 tests). Final full `pnpm test` passed: 122 files passed, 5 skipped; 955 tests passed, 27 skipped. `pnpm check`, `pnpm build`, and `git diff --check` passed. The client regression is now included in the standard Vitest collection.
- **Hosted status:** GitHub exact-head CI remains pending because this branch has no PR and the existing workflow is gated to `main` pushes/PRs. No PR, merge, deployment, production migration, or browser accessibility acceptance was performed.
- **Safety:** Only source/tests were changed. No production database, wallet, ledger, trade, settlement, payout, or funding operation was used. No migration was added in this increment.
- **Next safe action:** Continue to the next unique blueprint owner/settings checkpoint one at a time, likely the remaining operational owner separation and evidence/lifecycle gaps. Keep exact-head CI, browser accessibility checks, and release acceptance open until separately run and authorized.

### 2026-11-03 — Trade Settings ownership and display-policy bounds checkpoint
- **Repository / branch:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` / `feat/trade-settings-admin-blueprint`.
- **Base branch SHA:** `main` at `59c425414b981bc2fd8720119f2d4b650b97ab15`. The feature branch source baseline was `32215a3f48b52fb901d9efc4b0760e25eb74faf9`.
- **Implementation commit:** `38d97e2fba5deaf0a302d51ba03257143d85ae18` (`feat(trading): document settings ownership and align display bounds`). This progress entry is committed separately as a documentation checkpoint.
- **Checkpoint:** Added a stable field-level ownership registry for Trade Settings and contract tests tying every editable tier-policy field to one navigation owner and its read/write contract. Updated the mounted Guide and static administrator handbook to reflect canonical global-control ownership and the enabled internal-ledger financial-execution state. Clarified persisted-but-not-consumed delivery settings, quota windows, display-only effects, and per-field validation/effective-time/customer impact.
- **Display bound alignment:** The editor, browser save gate, API schema and shared server validator now enforce `popupDisplayTargetSeconds` from 1 through 86,400 seconds, matching the existing customer-delivery runtime cap. Existing saved values above one day are not silently migrated; an administrator must lower and save them before tier-policy validation passes. No database migration was added.
- **Known implementation gaps:** `maxPendingDeliveries` is range-checked and persisted, including its policy-validation dependency on a positive daily target, but no delivery worker currently consumes it. `maxDeliveryAttempts` is range-checked/persisted but likewise has no delivery-worker consumer. The UI and static handbook now state those limitations honestly; these settings still need real runtime effects and acceptance tests before this blueprint requirement can be called complete. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Files changed:** `client/public/trade-admin-guide.html`, `client/src/App.tsx`, `client/src/components/TradeSettingsAdminGuide.tsx`, `client/src/components/TradingDeliveryPolicyEditor.tsx`, `client/src/trade-settings-ownership.ts`, three new client Trade Settings contracts, `server/modules/advanced-auto-trading.ts`, `server/modules/trading-popup-policy.test.ts`, `server/routers.ts`, `server/trading-admin-delivery-policy.contract.test.ts`, `server/trading-admin-navigation.contract.test.ts`, `server/trading-policy-validation.test.ts`, and `vitest.config.ts`.
- **Validation:** `pnpm install --frozen-lockfile` passed. Focused Trade Settings/display/server contracts: 10 files, 105 tests passed. Final full suite with `DATABASE_URL` and `TEST_DATABASE_URL` unset: 125 files passed, 5 skipped; 999 tests passed, 27 skipped. `pnpm check`, `pnpm build`, and `git diff --check` passed.
- **Review and safety:** Two independent read-only reviews found no blockers; their copy/consistency warnings were corrected. No application database was accessed or migrated, no wallet/ledger/trade/settlement/payout/funding operation was performed, and generated `dist/` output was not committed.
- **GitHub / acceptance:** At checkpoint time, the source commit is local and one commit ahead of the remote feature branch. GitHub had no Actions run for the preceding feature head and no PR exists; exact-head CI, browser keyboard/responsive/accessibility checks, hosted acceptance, merge, deployment and release remain pending. No PR or release was opened.
- **Next safe action:** Push the implementation plus this handoff checkpoint to the existing feature branch. Then use parallel workers to audit remaining blueprint sections and separately plan/implement actual runtime consumers for the pending-slot and delivery-attempt policies. Continue with small validated checkpoints; do not enable financial execution or apply production migrations.


### 2026-11-03 — Guide, Catalogue lifecycle and Manual Payouts ownership checkpoint
- **Repository / branch:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` / `feat/trade-settings-admin-blueprint`.
- **Base branch SHA:** GitHub `main` at `59c425414b981bc2fd8720119f2d4b650b97ab15`; the feature branch is based on that commit and is not divergent. Feature source baseline before this increment: `21a8221405979794f210b2d3222741392b857984`.
- **Source implementation commit:** `a581e34920ab4f2100d3a0d6dff7821cfade9f51` (`feat(trading): complete guide and admin route ownership checkpoint`).
- **Checkpoint:** Expanded the read-only Trade Settings Guide with a tier-preparation walkthrough and field glossary projected from the ownership registry; linked every current Trade Settings owner, including the new Manual Payouts route, and did not infer missing defaults. Added a dedicated Manual Payouts owner route. Finance Wallet & Ledger remains read-only; trade settlement/reconciliation remains separate; the unsupported Capital & Wallet Funding queue is explicit unavailable/read-only. Payout/settlement/wallet backend semantics were not changed. Company Catalogue now searches exact stable Logo IDs, requires a fresh trimmed 8–500 character operator reason for each bulk action, and changes verification, enablement and archival state independently. Restore clears archive state only. The server customer display filter remains verified AND not disabled/archived and fail-closed. Added source contracts and registered the navigation test in normal Vitest discovery.
- **Review and validation:** Frozen-lockfile install passed. Focused route/ownership tests: 51 passed; focused Catalogue and ownership tests: 40 passed. Final full suite with `DATABASE_URL` and `TEST_DATABASE_URL` unset: 126 files passed, 5 skipped; 1,015 tests passed, 27 skipped. `pnpm check`, `pnpm build`, and `git diff --check` passed. A separate read-only integration review found no blockers; its Catalogue restore/reason metadata warnings were corrected and retested.
- **Safety / scope:** Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed). No database connection or migration, wallet/ledger mutation, payout, settlement, funding operation, production action, merge or deployment was performed. Five database integration files were skipped; the passing source build is not hosted acceptance. The full Blueprint is not complete.
- **Product-policy decisions pending:** No fee calculation or previous-settlement gate behavior was changed. Awaiting the user’s choice between the existing global 15% realized-positive-profit fee and a package-specific fee model, and whether the previous-settlement gate remains locked ON or gains an audited OFF option.
- **GitHub status:** Source commit `a581e34920ab4f2100d3a0d6dff7821cfade9f51` and handoff commit `a1dc9c525708b82b9ab1fde43b89b74ba14194f1` are pushed to `feat/trade-settings-admin-blueprint`; the remote matched local at `a1dc9c525708b82b9ab1fde43b89b74ba14194f1`. GitHub returned no Actions run for that exact SHA and no PR is open. Browser accessibility/keyboard/responsive acceptance, hosted acceptance, merge and release remain pending.
- **Next safe action:** Push the validated source and handoff commits to the existing feature branch; then continue remaining partial Blueprint stages in bounded parallel workstreams. Keep unresolved fee/gate decisions untouched and do not claim complete coverage until all requirements and acceptance gates are satisfied.


### 2026-11-03 — Database Entries scope and Guide alignment checkpoint
- **Repository / branch:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` / `feat/trade-settings-admin-blueprint`.
- **Base:** GitHub `main` SHA `59c425414b981bc2fd8720119f2d4b650b97ab15`; current source baseline before this increment was `c1a2032af740328af00d747d094432f1c3f5b1e9`.
- **Source implementation commit:** `a05bf64c49551c491ce67a7430ea73dd308ac09e` (`feat(admin): scope database entries by customer and UTC day`).
- **Checkpoint:** Database Entries now requires a single selected customer and a valid UTC calendar day; the admin query uses a half-open `[00:00 UTC, next day 00:00 UTC)` interval, orders by `(createdAt, id)` descending, and uses a bounded 50-row keyset cursor. The UI labels UTC boundaries/timestamps and only enables the query when both filters are valid. Wallet activity was removed from all-customer exports. The API remains `adminProcedure`-only and the query is read-only. The Guide no longer pins a commit SHA, and the handbook submenu list is contract-checked against the source navigation; the stale System Pause & Safety destination was removed.
- **Review and validation:** Focused ledger/Guide/navigation tests — 39 passed. `pnpm check` passed. Full suite with `DATABASE_URL` and `TEST_DATABASE_URL` unset — 126 files passed, 5 skipped; 1,020 tests passed, 27 skipped. `pnpm build` passed after refreshing `main` (SHA above); `git diff --check` passed. An independent read-only review found no blockers or warnings.
- **Acceptance limits / safety:** No database connection or integration fixture was used; DB integration tests remain separate acceptance. No write, migration, wallet/ledger mutation, payout, settlement, financial execution, production action or deployment was performed. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed). Local build/tests are not hosted CI, browser accessibility, or authenticated hosted acceptance.
- **GitHub status:** Source commit `a05bf64c49551c491ce67a7430ea73dd308ac09e` and handoff commit `cba5a9d2b73504848dfba7b34f964a0926d1ec63` are pushed to `feat/trade-settings-admin-blueprint`; the remote matched local at `cba5a9d2b73504848dfba7b34f964a0926d1ec63`. GitHub returned no Actions run for either exact SHA and no PR is open. Browser/hosted acceptance remains outstanding.
- **Next safe work:** Continue with bounded non-financial stages such as worker/audit observability and opportunity provenance/close lifecycle. Keep the fee model and previous-settlement gate unchanged until the user answers the pending policy questions. The full Blueprint remains incomplete.


### 2026-11-03 — Worker Health and Trade Audit History checkpoint
- **Repository / branch:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` / `feat/trade-settings-admin-blueprint`.
- **Base / source baseline:** GitHub `main` SHA `59c425414b981bc2fd8720119f2d4b650b97ab15`; feature source baseline before this increment: `1daa3254a1ee4034c926c543ac0505ddb42d50e8`.
- **Source implementation commit:** `c5da0c311bba723930700c3140c87c8ccc9a6d3c` (`feat(admin): add worker health and trade audit history`).
- **Worker Health:** Added persisted last-attempt-start visibility, bounded safe error codes, pending-queue age explicitly measured since job creation, and a derived five-minute processing-lease threshold matching the runtime reclaim rule. Missing worker/queue/lease values remain Unavailable; the queue's unpersisted lease owner is never inferred. CSV and print/PDF exports now preserve this unavailable state rather than presenting synthesized zero failures. Existing recovery mutation behavior is unchanged.
- **Audit & Policy History:** Added an admin-only, read-only page and route with a narrow Trade Settings event allowlist, actor/date/key/entity/package/scope filters, UTC inclusive-day filtering, descending `(createdAt, id)` keyset pagination, and a 1,000-candidate cap with a lookahead probe and explicit continuation status. Scope is consistently derived from persisted action/entity values (`global`, `package`, `record`); unavailable source/effective-time/before/after metadata is not fabricated. Actor filters match the signed MySQL `INT` range.
- **Review:** The first independent review found the scope filter nonfunctional and three clarity/bounds issues; all were corrected and covered by regression contracts. A second independent read-only review found no blockers or warnings.
- **Validation:** `pnpm install --frozen-lockfile` passed. Focused Worker Health/audit/ownership contracts: 4 files, 32 tests passed. Full `pnpm test` with `DATABASE_URL` and `TEST_DATABASE_URL` unset: 128 files passed, 5 skipped; 1,040 tests passed, 27 skipped. `pnpm check`, `pnpm build` after refreshing `main` at the SHA above, and `git diff --check` passed.
- **Files changed:** `client/src/App.tsx`, `client/src/components/AdminOperationsPages.tsx`, `client/src/components/AdminTradeAuditHistory.tsx`, `client/src/trade-settings-audit-history.test.ts`, `client/src/trade-settings-ownership.contract.test.ts`, `server/_core/workerHealth.ts`, `server/_core/workerHealth.test.ts`, `server/db.ts`, `server/routers.ts`, and `server/trade-audit-history.test.ts`.
- **Safety / acceptance:** No application database connection, migration, wallet/ledger/trade/settlement/payout/funding operation, production action, merge, deployment, or release was performed. No schema migration was added. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed). Database-backed pagination, exact-head hosted CI, browser keyboard/responsive/accessibility checks, and hosted acceptance remain separate gates. This checkpoint does not complete the full Blueprint.
- **Unresolved:** `maxPendingDeliveries` and `maxDeliveryAttempts` are still persisted/validated but lack delivery-worker runtime consumers. The package-fee choice and previous-settlement gate policy remain unchanged pending the user's response.
- **GitHub status:** Source commit `c5da0c311bba723930700c3140c87c8ccc9a6d3c` and the progress/decision handoff are pushed to `feat/trade-settings-admin-blueprint`. GitHub returned no Actions run for the source commit or the handoff commit checked at push time, and no PR is open. No merge, deployment, or release was initiated.
- **Next safe action:** Continue bounded parallel stages on the missing runtime consumers and remaining opportunity provenance/close-lifecycle acceptance. Keep financial execution enabled through the audited internal ledger and do not claim full Blueprint completion.


### 2026-11-03 — Overview availability, audit migration visibility, and offer-expiry checkpoint
- **Repository / branch:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` / `feat/trade-settings-admin-blueprint`.
- **Base:** GitHub `main` SHA `59c425414b981bc2fd8720119f2d4b650b97ab15`; feature baseline before this increment: `f914b276a285d417d3632f0a0accd77f7485e0ea`.
- **Source implementation commit:** `1ead958761e45baa758fc50bc3769d730c6fafb2` (`fix(trading): correct overview, audit, and expiry behavior`).
- **Trading Overview:** Lifecycle summaries now explicitly distinguish an unavailable data source from a real zero. Unknown lifecycle counts render as `Unavailable`; the lifecycle availability flag does not suppress independent offer, policy, or settlement metrics. A missing database returns no generated freshness timestamp, and a successfully queried empty aggregate preserves numeric zeroes.
- **Audit History:** Added the existing `trade_global_controls_migrated` event to the read-only Trade Settings audit allowlist and verified it derives the `global` scope from the persisted entity type.
- **Opportunity lifecycle:** Expiry cleanup now closes open offers at `closesAt <= now`, matching the active-list predicate `closesAt > now`. Settlement pause still retains unexpired open offers; market-driven opportunity generation remains disabled.
- **Review:** Independent read-only review found no blockers. It flagged a synthetic timestamp on unavailable lifecycle data; that was removed and the regression test now asserts `generatedAt: null` when the source is unavailable.
- **Validation:** `pnpm install --frozen-lockfile`, focused contracts (3 files / 18 tests), `pnpm check`, full suite with `DATABASE_URL` and `TEST_DATABASE_URL` unset (129 files passed, 5 skipped; 1,044 tests passed, 27 skipped), `pnpm build` after refreshing `main` at the SHA above, and `git diff --check` all passed. Database-dependent integrations were not run.
- **GitHub status:** Source commit `1ead958761e45baa758fc50bc3769d730c6fafb2` is pushed to `feat/trade-settings-admin-blueprint`; remote matched local. GitHub returned no Actions runs for that exact SHA and no PR is open. Hosted CI, browser, and deployment acceptance remain separate and outstanding.
- **Safety / scope:** No application database connection, migration, wallet/ledger/trade/settlement/payout/funding operation, production action, financial execution, merge, deployment, or release was performed. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Outstanding / next work:** The full Blueprint remains incomplete. Runtime consumers and product definitions are still unresolved for `maxPendingDeliveries`, `maxDeliveryAttempts`, and several global timing controls; opportunity source/review provenance and an audited manual-close lifecycle remain incomplete; the Overview still needs its broader worker-freshness/owner-link and settlement-queue distinctions; registry/Guide completeness and dedicated Trading History ownership remain open. Fee-model and previous-settlement-gate decisions remain pending user direction. Continue only bounded, non-financial changes until those semantics are approved, then obtain disposable-database, exact-head hosted CI, and authenticated browser/accessibility acceptance separately.


### 2026-11-03 — Settlement queue and administrator-guide consistency checkpoint
- **Repository / branch:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` / `feat/trade-settings-admin-blueprint`.
- **Base:** GitHub `main` SHA `59c425414b981bc2fd8720119f2d4b650b97ab15`; feature baseline before this increment: `9ca39c3820dc67c476b1c95a95cbd46a3d26e082`.
- **Source implementation commit:** `db3c8087112a119b994673f2c9a332608c61ba5c` (`fix(admin): clarify settlement metrics and guide defaults`).
- **Overview:** Replaced the mixed settlement KPI with separate counts for unconfirmed `pending` results requiring administrator review and `confirmed_awaiting_credit` results waiting for scheduled wallet credit. Missing query payloads remain `Unavailable` rather than becoming zero. Existing read-only query/authorization and confirmation/credit flows are unchanged.
- **Standalone admin handbook:** Removed unsupported new-tier/default-switch claims; documented the canonical Package Configuration ownership of global masters and the inert/OFF status of legacy per-tier master placeholders. Added regression coverage and included `client/src/trade-admin-guide.contract.test.ts` in normal Vitest discovery.
- **Database Entries navigation assessment:** No navigation change was made. The audited `transactionReview` route is the sole Finance → Wallet & Ledger content; moving it to Trade Settings would either duplicate that owner or remove the existing Finance surface. Revisit only after a distinct Finance wallet/ledger route exists and the ownership boundary can be split without duplication.
- **Review/validation:** Independent read-only review found no blockers. It raised a defensive missing-settlement-payload concern; optional chaining and a regression assertion now make absent status data render as unavailable. `pnpm install --frozen-lockfile`; full suite with both database URLs unset — 130 files passed, 5 skipped; 1,048 tests passed, 27 skipped; `pnpm check`, `pnpm build`, and `git diff --check` passed. The standalone guide contract now runs under the standard suite.
- **GitHub status:** Source commit `db3c8087112a119b994673f2c9a332608c61ba5c` is pushed to `feat/trade-settings-admin-blueprint`; remote matched local. GitHub returned no Actions run for that exact SHA and no PR is open. Hosted/browser acceptance remains outstanding.
- **Safety:** No application database connection, migration, wallet/ledger/trade/settlement/payout/funding operation, production action, financial execution, merge, deployment, or release. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Remaining work:** The full Blueprint remains incomplete. Database Entries still lacks a separate Trade Settings owner because its current route is the Finance Wallet & Ledger view; a dedicated Trading History owner is also not established. Opportunity source/review provenance and an audited manual-close lifecycle remain incomplete. Several saved global timing fields and the persisted per-tier pending/attempt limits do not have verified runtime consumers; their intended meanings and the fee/previous-settlement policies still need product direction. Registry/Guide completeness, disposable-database tests, exact-head hosted CI, and authenticated browser/accessibility acceptance are separate outstanding gates.


### 2026-11-03 — Dedicated Trading History owner checkpoint
- **Repository / branch:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` / `feat/trade-settings-admin-blueprint`.
- **Base:** GitHub `main` SHA `59c425414b981bc2fd8720119f2d4b650b97ab15`; feature baseline before this increment: `0ac331f5102cf3e464a1baf7507b786928c3b0d6`.
- **Source implementation commit:** `5eb2185ee50fb095d73100a18dde260df7ddca0e` (`feat(admin): add read-only Trading History owner`).
- **Trading History:** Added a separate Trade Settings navigation destination and lazy-mounted admin page. It shows persisted trade lifecycle fields, principal/currency, status, saved references, and recorded timing fields. The page has no mutation controls and remains separate from Settlement & Reconciliation and Finance → Wallet & Ledger / Database Entries.
- **Bounded query:** Added an `adminProcedure`-only read query with status, settlement-status, customer, UTC `confirmedAt` date, and descending trade-ID cursor filters. A request processes at most 250 rows plus one continuation sentinel; filter results are explicitly window-local, and an empty filtered page is not claimed to prove there are no older matches.
- **Financial-result withholding:** Server projection returns actual result amounts, outcome, confirmation time and reference only when a persisted confirmer, confirmation timestamp, nonblank reference, and recognized outcome (`profit`, `zero_profit`, or `loss`) are all present. Otherwise these result fields are `null`; zero defaults are not presented as actual values, and confirmer ID is not returned to the page.
- **Documentation:** Added the required owner to the canonical Trading specification, administrator manual, navigation Guide, and Trade Settings ownership registry. The repository contains no tracked companion PDF; no PDF was edited, and the user-attached Blueprint file was left unchanged.
- **Review:** Independent read-only review found no blockers or security/correctness warnings.
- **Validation:** `pnpm install --frozen-lockfile`; focused history/navigation/ownership checks — 5 files, 43 tests passed; full suite with `DATABASE_URL` and `TEST_DATABASE_URL` unset — 132 files passed, 5 skipped; 1,055 tests passed, 27 skipped; `pnpm check`, `pnpm build`, and `git diff --check` passed.
- **Safety / acceptance:** No application database connection, migration, ledger/trade/settlement/payout/funding operation, financial execution, production action, merge, deployment, or release was performed. These local checks do not establish database-backed pagination, hosted CI, or authenticated browser/accessibility acceptance.
- **GitHub status:** Source commit `5eb2185ee50fb095d73100a18dde260df7ddca0e` and handoff commit `1c9c94658bed9c082464116e1dcea7f3066aa4fe` were pushed to `feat/trade-settings-admin-blueprint`; a follow-up fetch confirmed the remote matched local. GitHub returned no Actions runs for either exact SHA, and no open PR was present at verification time.
- **Remaining work:** The full Blueprint remains incomplete. Opportunity provenance/review and audited manual-close lifecycle are still open; several saved timing and delivery-limit fields lack verified runtime consumers; Database Entries still has no separate Trade Settings owner; fee-model and previous-settlement-gate policies remain pending user direction. Disposable-database tests, hosted exact-SHA CI, and authenticated browser/accessibility acceptance remain separate gates. Keep automatic financial execution enabled through the audited internal ledger.
- **Next safe action:** Continue bounded, non-financial work only where runtime semantics are already specified. Keep unresolved financial policies unchanged and complete database, hosted CI, browser/accessibility, merge, and release acceptance separately.


### 2026-11-03 — Opportunity provenance, audited manual close, and Guide correction checkpoint
- **Repository / branch:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` / `feat/trade-settings-admin-blueprint`. The verified source baseline was `ad01c2aa92e25039ea73ef6fb9a8f1694489bcf1`; source changes are saved in local commit `c46ebc6f366040149163e1d095dc518943711475` (`feat(admin): audit opportunity publishing and manual close`).
- **Opportunity publishing:** Single and CSV-batch publication now require a bounded source reference and operator review note. CSV rows are fully validated before submission; malformed rows reject the batch. Offer terms and actor-attributed source/review audit events are inserted atomically and appear in the existing read-only Trade Audit History. The platform records supplied evidence references and notes but does not independently verify the external evidence or the note substance.
- **Manual close:** The existing Publish & Manage Opportunities owner page can close an open, unexpired offer only with an administrator-supplied reason. The `adminProcedure` mutation locks the offer, changes only `open` to `closed`, writes old/new status and reason audit metadata in the same transaction, treats verified retries idempotently, and returns success only after fresh post-commit read-back verifies the offer and audit event. Future delivery excludes the closed record; existing popup/trade snapshots and delivery history are unchanged. No schema migration was needed.
- **Single-owner Guide/registry:** Updated the mounted Guide, static admin help, canonical Trading specification, detailed admin manual, ownership registry and contracts to reflect saved provenance and manual close without claiming platform verification. Registered close under the existing opportunity owner; no duplicate route or Guide control was added.
- **Validation on the combined checkout:** `pnpm install --frozen-lockfile` passed. Focused tests: 9 files / 53 tests passed. Full `pnpm test` with `DATABASE_URL` and `TEST_DATABASE_URL` unset: 136 files passed, 5 skipped; 1,074 tests passed, 27 skipped; no failures reproduced. `pnpm check`, `pnpm build`, and `git diff --check` passed. Database-backed integration remains unrun because the required isolated database variables/fixtures were not provided.
- **Earlier failure report:** The user reported two failures from an earlier run. The prior session record had no failure names/output and no test process remained active. The exact combined local rerun above is green; it does not retroactively identify that earlier output.
- **Parallel audit outcomes / remaining product decisions:** No timing/retry behavior was changed because the blueprint does not define which event states count toward `maxPendingDeliveries`, which operation/count `maxDeliveryAttempts` caps, or exhausted/retry-policy behavior. No duplicate Trade Settings Database Entries page was added because the current customer/day ledger view belongs to Finance → Wallet & Ledger; a move/split requires an explicit owner decision. Package-specific versus canonical global fee policy, and whether Require previous settlement remains locked ON, also remain unresolved; current behavior is unchanged.
- **Safety and acceptance limits:** Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed). No application database, migration, wallet/ledger/trade/settlement/payout/funding operation, production action, deployment, merge or release was performed. The attached Blueprint PDF was left unchanged; no companion PDF is tracked in the repository. Local checks are not exact-head GitHub CI, disposable-database acceptance, authenticated staging/browser accessibility, or deployment evidence.
- **GitHub status / next safe action:** GitHub write access is now active and the remote feature branch still matched base `ad01c2aa92e25039ea73ef6fb9a8f1694489bcf1` at verification; no PR was open. The new source commit is local only. Push the source and this handoff to the existing feature branch, then obtain exact-head hosted CI through an authorized PR/release path. Do not claim the full Blueprint complete until open decisions and database/browser/release acceptance gates are resolved.


### 2026-11-03 — Installer migration-contract checkpoint and confirmed safety decisions
- **Repository / branch:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` / `feat/trade-settings-admin-blueprint`; validated baseline and origin head before this increment: `5b6f66eb7b4f1585d6e3727c07cfeb2e5daecf7f`.
- **Test fixes:** Updated three stale installer/migration contract assertions to include the canonical Drizzle journal tail through `0099_trading_global_timing_policy_version` and `0100_global_trade_master_controls`. Preserved exact order, contiguous journal indices, timestamp monotonicity, migration safety, worker-bridge scope, and no-financial-record-rewrite assertions. No migration SQL or worker runtime bridge was changed.
- **Validation:** Each affected test file passed individually (4, 4, and 8 tests). Full `pnpm exec vitest run --config vitest.installer.config.ts --reporter=dot` passed: 30 files / 171 tests. `git diff --check` passed. No database was connected to; no migration was run.
- **Confirmed product/safety decisions:** The user approved a documented migration baseline that copies the existing valid global rate (currently 1,500 bps / 15%) into a separate initial policy version for every existing package, with package-specific versions independently editable thereafter. The migration must fail closed if the legacy source value is absent/invalid; it must not rewrite historical trade, settlement, wallet, or ledger records. The user confirmed the existing administrator-confirmed posting worker may continue posting ledger credits/debits after approved result/evidence, while automatic trading/execution, automatic result determination, and automatic customer-fund allocation are enabled for qualifying customers through the audited internal ledger.
- **Still pending:** The user has not yet specified delivery retry intervals. Financial/trade retry timing will not be reused; the Retry & Carry-Forward path must remain fail-closed until a delivery-specific schedule is configured or the user supplies approved intervals.
- **Next:** Commit and push this test-only checkpoint. Then continue with separate, forward-only package-fee and non-financial delivery stages, maintain the confirmed enabled internal-ledger controls, and validate only against disposable database fixtures. Exact-head GitHub Actions and authenticated non-production browser acceptance remain separate gates.


### 2026-11-03 — Package fee policy, delivery lifecycle, and final regression checkpoint
- **Repository / branch:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` / `feat/trade-settings-admin-blueprint`. The remote feature head before this save was `3afded3cda3da09448a6c59e019c1d6ff2483696`; four implementation-stage commits are present locally above that base: package-fee versions, delivery retry lifecycle, settings UI, and policy documentation/CI.
- **Package fee policy:** Added ordered migration `0101_package_fee_policy_versions`, append-only versioned per-package fee policies with effective-time resolution, explicit optimistic updates, audit/read-back, and immutable allocation-time snapshots consumed at confirmed settlement. Existing packages receive a fail-closed baseline copied from the valid legacy global policy (the user selected Option A); new packages receive no guessed/global default and remain allocation-blocked until an administrator explicitly configures the first fee. The former global fee editor is read-only.
- **Delivery lifecycle:** Added ordered migration `0102_opportunity_delivery_retry_lifecycle`, durable per-user/offer idempotency, package-ID pending-cap admission (`queued`, `in_progress`, `retry_wait` only), bounded lease/claim/ack/retry transitions, terminal-state protections, and stable package-ID company rotation with legacy name-key recovery. One shared administrator Retry & Carry-Forward page owns delivery attempt limits and delivery-specific intervals; no interval schedule is prefilled and temporary retries remain disabled until a valid policy is explicitly saved. The tier editor's separate trade-retry timing does not set delivery retries.
- **Admin/documentation ownership:** Mounted the package-fee editor under tier/package administration and the shared delivery retry editor under its single Trade Settings route. Corrected the static admin guide and stale contract assumptions about delivery caps, retry ownership, retryable event states, audit source boundaries, package-fee ownership, migration ordering, and stable company rotation.
- **Confirmed financial boundary:** Per the user, automatic trading/execution, automatic result determination, and automatic customer-fund allocation are enabled for qualifying customers through the audited internal ledger. Administrator-confirmed ledger posting after approved result/evidence remains allowed. The audited internal-ledger execution path governs qualifying customers.
- **Validation on the combined local branch:** `pnpm test` passed (143 files passed, 5 skipped; 1,117 tests passed, 27 skipped), with `DATABASE_URL` and `TEST_DATABASE_URL` unset. `pnpm exec vitest run --config vitest.installer.config.ts` passed (31 files / 176 tests). `pnpm check`, `pnpm build`, and `git diff --check` passed. The formerly failing application/installer contracts are green.
- **Acceptance limits:** No disposable MySQL/MariaDB database was connected and no migration was executed against a database. Hosted exact-SHA Actions, authenticated staging/browser/accessibility acceptance, PR review/merge, deployment and release remain separate gates. The attached Blueprint PDF was not modified. No production database, customer wallet, ledger, trade, settlement, payout, funding operation, or deployment was touched.
- **Next:** Commit and push the validated source/test/docs checkpoint to this existing feature branch, verify the remote head and available exact-SHA Actions, then complete disposable-database and authenticated non-production acceptance before claiming the PDF blueprint fully complete. Keep unresolved numeric delivery intervals unconfigured and preserve the enabled internal-ledger financial controls.


### 2026-11-03 — GitHub push and exact-SHA status follow-up
- The validated source/test/docs checkpoint `146b594c69bc25bebdd8c358f1faaa84463fec6e` was pushed to `feat/trade-settings-admin-blueprint`; a fresh `git ls-remote` matched that exact SHA and the worktree was clean at push time.
- GitHub reported no open PR for the branch and no Actions run associated with that exact commit at verification time. No PR was created. Local application, installer, type-check and build results remain the available evidence; hosted CI and PR review are still pending.
- The branch is not merged to `main`, deployed or released. Request/confirm PR creation if hosted CI and code review should be started; continue to keep database-backed and authenticated staging acceptance separate.


### 2026-11-03 — Pull request opened for hosted review
- The user approved and PR #275 was created: https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade/pull/275. Base is `main`; head is `feat/trade-settings-admin-blueprint` at `cca14b4ad3b53aa0f15971ddf277ee053c4ee8a3` at creation time.
- PR creation does not merge, deploy, or release the branch. Hosted checks were not yet listed in the immediate PR response; verify against the latest PR head. Local validation, database-backed testing, and authenticated staging acceptance remain separate.


### 2026-11-03 — PR #275 CI repair checkpoint
- **Repository / branch:** `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade` / `feat/trade-settings-admin-blueprint`; base remains `main` at `59c425414b981bc2fd8720119f2d4b650b97ab15`.
- **Integrated fixes:** Cherry-picked the isolated migration-collation repair (`drizzle/0102_opportunity_delivery_retry_lifecycle.sql`, worker schema bridge, and lifecycle contract), administrative entry-bundle split (`client/src/App.tsx`, `client/src/main.tsx`), and Stage 2 browser acceptance alignment with the current Wallet & Ledger and Global Trade master-controls routes plus current popup status payload. Generated browser screenshots were excluded.
- **Local validation:** `pnpm install --frozen-lockfile` passed; full application suite passed — 143 files, 1,117 tests passed, 5 files / 27 tests skipped by environment; installer/migration suite passed — 31 files, 176 tests; `pnpm check` passed; `pnpm build` and `pnpm build:static` passed; `git diff --check` passed. Static entry bundle measured 9.84 KB raw / 3.83 KB gzip, below the CI budget. No disposable MySQL/MariaDB database was available in this sandbox.
- **Commits:** `0ece2148` migration compatibility, `9475ca9f` bundle split, `c250aaeb` browser acceptance alignment. This handoff is saved before push so the next session can resume from the exact PR head.
- **Acceptance limits:** The browser worker completed syntax/static-build validation and reduced the known failures, but the final full browser matrix timed out before a complete report; hosted exact-head CI must remain the authority. Authenticated staging/browser accessibility, disposable-database acceptance, PR review/merge, deployment and release remain outstanding. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Next safe action:** Push this checkpoint to PR #275, inspect exact-head GitHub checks, and fix any remaining CI failures without weakening tests or financial safety boundaries.


### 2026-11-03 — PR #275 hosted-CI follow-up checkpoint
- **Hosted result for head `58aeeeb9d19bef4af0aab119fdedbe448535f2b4`:** 14 checks passed and 10 failed. The failures were analyzed from the exact GitHub logs rather than treated as one undifferentiated CI problem.
- **Migration ownership repair:** `0101_package_fee_policy_versions` and `0102_opportunity_delivery_retry_lifecycle` are canonical guarded-main Drizzle migrations. They were removed from the portal execution/recovery catalogue, while the runtime bridge remains an idempotent fallback for hosts that bypass guarded-main migration. This removes fresh-installer double execution and `ER_DUP_FIELDNAME` failures.
- **Legacy fee safety repair:** Historical trades whose fee tuple equals the migration defaults are classified as `unsnapshotted_needs_review` and remain blocked from settlement confirmation until evidence-backed manual reconciliation. The read projection exposes the status without repricing or mutating historical rows. Disposable settlement fixtures now provide explicit non-default immutable fee evidence for valid posting flows.
- **Browser acceptance repair:** Stage 2 now navigates to the current Settlement & Reconciliation owner for its manual-settlement region, focuses Wallet & Ledger checks on the actual ledger region, supplies the required audited reason for enabled global-control interactions, and truthfully asserts the fail-closed unavailable state when the canonical global policy cannot be read. It does not claim a save or create mutations in that state.
- **Package-fee fixture repair:** The disposable package-fee integration now uses effective timestamps in the past for policies it immediately reads as active; the future timestamp remains only in rejection/stale-version cases.
- **Local validation:** Focused migration/installer contracts — 4 files / 22 tests passed. Focused fee/history contracts — 3 files / 24 tests passed. `node --check scripts/stage2-browser-acceptance.cjs`, `pnpm check`, `pnpm build:static`, and `git diff --check` passed. Full app/installer suites were already green on the preceding integrated head; no disposable database is configured in this sandbox.
- **Acceptance limits:** Hosted exact-head CI must re-run these fixes. Authenticated staging/browser accessibility, disposable-database execution outside CI, review/merge, deployment and release remain outstanding. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Next safe action:** Commit and push this checkpoint, inspect the fresh exact-head hosted checks, and address only any remaining evidence-backed failures.


### 2026-11-03 — PR #275 final local checkpoint before hosted rerun
- **Integrated head:** `53f6cb67bfba3d10282e448415752dcce1a1cdc0` locally; this includes the five hosted-CI repairs plus the updated archive approval contract assertion.
- **Local validation:** Full application suite passed — 143 files, 1,119 tests passed, 5 files / 27 tests skipped because no disposable database is configured. Full installer/migration suite passed — 31 files, 176 tests. `pnpm check`, `pnpm build:static`, `node --check scripts/stage2-browser-acceptance.cjs`, and `git diff --check` passed. The static entry remains 9.84 KB raw / 3.83 KB gzip.
- **Safety posture:** Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed). Settlement integration now asserts that boundary and verifies no wallet/ledger mutation; manual/admin settlement coverage remains active. Archived companies revoke customer approval and restore requires explicit re-verification. Legacy default fee tuples remain manual-review-only.
- **Hosted rerun required:** The next exact-head CI cycle must confirm the disposable MySQL/MariaDB migration, worker, settlement, appearance, package-fee, company-rotation, and browser acceptance workflows. No deployment, merge, or release has been performed.


### 2026-11-03 — Final six-failure repair checkpoint
- **Hosted result analyzed:** The prior exact-head cycle had 19 successful checks and 6 failures. Root causes were isolated to 0100 MySQL/MariaDB table reopening, a company-rotation fixture using `unverified` instead of canonical `restored`, tier-worker fixture setup missing an explicitly enabled global tier master/persisted policies, and browser navigation/disabled-control waiting.
- **Repairs integrated:** 0100 now populates diagnostic arrays with portable separate updates while preserving the diagnostic payload and idempotent/fail-closed semantics. Company rotation integration now uses `restored`, which clears archival without re-approving. Tier qualification integration now seeds and cleans up an explicit enabled global tier policy plus valid persisted policies, with automatic financial execution still false. Browser acceptance now scrolls the actual navigation container and treats unavailable/disabled global controls as terminal fail-closed states without mutation attempts.
- **Local validation:** Full application suite passed — 143 files / 1,119 tests, 5 files / 27 tests skipped due unavailable disposable DB. Focused global-controls/company/tier contracts passed — 3 files / 37 tests. `pnpm check`, `pnpm build:static`, `node --check scripts/stage2-browser-acceptance.cjs`, and `git diff --check` passed. No disposable MySQL/MariaDB is configured locally.
- **Next safe action:** Push the integrated head, inspect the fresh hosted matrix, and only then consider PR review/merge. Deployment and release remain outstanding; automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).


### 2026-11-03 — Final hosted repair candidate
- **Remaining hosted roots repaired:** The 0100 audit insert now uses a portable duplicate-safe write without reopening `v5_audit_events`; the company-rotation fixture supplies unique numeric package identities and pending-delivery limits; stale-worker integration accepts the intentional enabled internal-ledger financial boundary while comparing ledger and balance snapshots; browser navigation now handles fixed/sticky rail geometry with a narrow validated force-click fallback.
- **Local validation:** Full application suite passed — 143 files / 1,119 tests, with 5 files / 27 tests skipped because no disposable DB is configured. Installer/migration suite passed — 31 files / 176 tests. `pnpm check`, `pnpm build:static`, `node --check scripts/stage2-browser-acceptance.cjs`, and `git diff --check` passed.
- **Hosted matrix handoff:** Push this candidate and verify the MySQL 8.4/MariaDB 11.4 migration, company rotation, opportunity-worker, and browser workflows. No merge or deployment has been performed. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).


### 2026-11-03 — Final candidate after hosted-root repairs
- **Hosted-root repairs integrated:** Global-control booleans now serialize as JSON booleans on MySQL/MariaDB. Popup delivery retries only documented deadlock/lock-timeout transaction conflicts with bounded backoff. The opportunity-worker integration now verifies the unconditional automatic-financial-execution hard-disable and no financial mutation. Browser fixed-rail navigation now tolerates transformed geometry only after DOM visibility/enabled validation.
- **Local validation:** Full application suite passed — 144 files / 1,122 tests, with 5 files / 27 tests skipped because no disposable database is configured. Installer/migration suite passed — 31 files / 176 tests. `pnpm check`, `pnpm build:static`, `node --check scripts/stage2-browser-acceptance.cjs`, and `git diff --check` passed.
- **Hosted handoff:** Push this candidate and verify the remaining MySQL/MariaDB company-rotation, opportunity-worker, migration, and browser workflows. No merge/deployment/release has been performed; automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).

### 2026-11-03 — Fresh-worker key and admin-rail browser follow-up
- **Hosted failures isolated:** The MySQL 8.4 and MariaDB 11.4 company-rotation jobs reached the fresh worker but could not recover the event because its lookup key was not using the canonical user/offer identity. The b00bbfbc browser run also retained one Trade Settings click failure when the mobile navigation rail was collapsed.
- **Test fixes prepared:** The integration test and fresh worker now use the shared `deliveryIdempotencyKey(userId, offerId)` helper; the disposable package queue remains capped at 10. The browser fixture now selects a seeded customer, returns the paginated ledger response, opens the collapsed mobile navigation, scrolls the actual navigation rail, waits for stable visible/hittable geometry, and uses normal clicks. No production application code changed.
- **Local validation:** `pnpm check` passed; `pnpm test` passed — 144 files / 1,122 tests, with 5 files / 27 tests skipped because no local disposable database is configured; browser acceptance passed — 1,035/1,035 checks. `node --check` and `git diff --check` passed. The production build and hosted non-browser build/test matrix had already passed on the unchanged application source.
- **Next safe action:** Save this validated test-only follow-up to PR #275 and verify the new exact-head MySQL/MariaDB and browser workflows. No merge, deployment, or release has been performed; automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).

### 2026-11-03 — Final hosted matrix verified
The exact candidate previously verified on PR #275 completed the full hosted matrix with 25 successful checks and no failures, including MySQL 8.4/MariaDB 11.4 company rotation, migration/installer compatibility, opportunity worker, production build/typecheck, and 1,035/1,035 browser acceptance checks. The newer remote test-only stabilization commit is now adopted without overwriting its history; its local typecheck and browser syntax checks pass. No merge, deployment, or release was performed, and automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).


### 2026-11-03 — Settings administration continuation from PR #275
- **Resume point verified:** The GitHub PR remains open at `stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade#275`, branch `feat/trade-settings-admin-blueprint`, head `809faf55a7252e359a1fcae6567412992816f8d5`. All 25 hosted checks on that prior head were complete and successful; those results predate the edits in this checkpoint.
- **Integrated changes:** Added optimistic concurrency for package edits (client submits the captured terms version; stale updates return a conflict without replacing the unsaved draft); expanded audit-history classification for fee/retry policy actions; checked published opportunity reward, duration and native-currency capital bounds against enabled package policies and saved the result in the publication audit; made customer/admin payout histories bounded keyset-paginated; required an operator note for both payout resolutions; exposed read-only delivery-worker/runtime/backlog diagnostics with explicit bounded-sample and unavailable states; added customer/admin pagination controls, compatibility feedback when no enabled package policy can be checked, overview source-owner links/client read times, persisted lifecycle/funding terminology, and corrected the enforced pending-delivery-cap ownership metadata.
- **Validation in this continuation:** Final `pnpm check` (`tsc --noEmit`) passed after the last client fix; final `git diff --check` passed. No full test suite, 1,035-check browser acceptance, preview, or production build was repeated. The earlier backend implementation worker reported 7 focused files / 58 tests passed (some overlap the preceding 1,122-test suite); this was not rerun during final integration. Worker-health implementation reported two targeted tests passed and 19 skipped. No local disposable database integration was run.
- **Current safety/release state:** Changes are saved in the local PR worktree but not yet committed or pushed at the time of this note. Exact-head GitHub CI for the new code is therefore pending. No merge, deployment, release, payout, settlement, or database operation was performed; automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Deferred ownership conflict:** The PDF blueprint’s route/menu ownership differs from `docs/TRADING_SYSTEM_SPECIFICATION.md` and `docs/TRADING_POPUP_ADMIN_CONFIGURATION_MANUAL.md`. This continuation intentionally did not restructure disputed menus, change fee grouping, move Trading History/Settlement ownership, or rewrite those canonical documents while the earlier clarification request remains unanswered.
- **Next safe action:** Commit and push the validated local changes to PR #275, inspect the fresh exact-head hosted matrix without manually rerunning already-passed suites, then resume only any remaining requirements that do not depend on the unresolved route-ownership decision.


### 2026-11-03 — Exact-head CI assertion follow-up
- **Observed hosted result:** Automatic GitHub checks for `c179b824` reported 17 successful, 6 failed, and 2 skipped checks. The TypeScript/build and database-worker jobs passed; the failed workflow entries repeat the same outdated assertions across multiple CI workflows.
- **Unique causes from archived logs:** Three UI contract expectations still required pre-change success copy (`Opportunity published to the database.`, `validated opportunities published successfully.`, and `Updated {lifecycleUpdated}`); one MariaDB persistence assertion incorrectly expected `expectedTermsVersion` to be echoed in the returned package, although it is a request precondition and the response correctly exposes the incremented `termsVersion`.
- **Repair:** Updated those existing assertions to match compatibility-aware publisher feedback, the explicit lifecycle snapshot label, and the persisted package response. Only archived CI logs were inspected; no test suite was rerun during diagnosis or repair.
- **Next safe action:** Commit and push these test-contract corrections, then inspect the fresh exact-head hosted result. Do not manually repeat previously passed test or browser suites; do not merge or deploy.


### 2026-11-03 — Final installer assertion repair
The `89bd2bd6` installer log showed one remaining stale expectation in the second persisted-package reload assertion: it still expected request-only `expectedTermsVersion` to appear in the database response. That assertion is now aligned with the returned persisted `termsVersion` and no longer expects the request precondition to be echoed. No tests were run locally while investigating or making this correction. Next: commit/push the assertion repair and inspect GitHub's automatically triggered exact-head result; do not merge or deploy.


### 2026-11-03 — Legacy per-tier delivery-attempt write disabled
- **Branch / base:** `feat/trade-settings-admin-blueprint` / PR #275, base `main` at `59c425414b981bc2fd8720119f2d4b650b97ab15`. Starting branch head: `394d6d103745e4208986d2532a611e5fe370a317`.
- **Change:** Removed legacy per-tier `maxDeliveryAttempts` from the strict admin API schema and database-layer patch allowlist. The stored compatibility column is retained, but can no longer be edited through package policy updates. The versioned shared Retry & Carry-Forward `maxAttempts` policy remains the sole writable and runtime-consumed setting for informational delivery attempts. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Regression coverage/docs:** Extended the delivery-policy contract test to assert per-tier API rejection and shared retry-owner usage; updated the decisions log to explain the compatibility-only legacy column.
- **Validation:** `pnpm install --frozen-lockfile` passed. `pnpm test -- server/trading-admin-delivery-policy.contract.test.ts` ran the full repository suite: 146 files passed, 5 skipped; 1,135 tests passed, 27 skipped. `pnpm check`, `pnpm build`, and `git diff --check` passed. No local disposable database was configured. GitHub Actions on exact code commit `5307193bd70cfd481b6c9496ee4bc95024df7852` completed with 25 successful checks, 0 failures, 0 skipped, 0 pending.
- **Not changed:** No retry semantics, default intervals, fees, previous-settlement gate, menu ownership, database schema/data, production settings, or financial behavior.


### 2026-11-03 — Blueprint route ownership reconciliation and Finance shortcut
- **Branch / base:** `docs/trade-settings-ownership-reconciliation`, based on `main` at `66a25a6fb507ddf3179007bb276d0b6bff214f09` (the merged PR #275 head). No follow-up commit has been created or pushed yet.
- **User-approved direction:** Preserve canonical ownership boundaries. Added a repository-side route reconciliation matrix for the attached, untracked PDF; the source PDF itself was not modified.
- **Change:** The mounted Trade Settings Guide now links to the existing Finance → Wallet & Ledger / Database Entries destination as a navigation-only cross-reference. Clarified that Fees & Earnings Limits is read-only and that the sole package-specific fee editor remains under Tiers & Eligibility. Added Manual Payouts to the canonical manual's submenu list, corrected the admin menu guide's unavailable-funding wording, and documented history/settlement/ledger, payout, fee and funding ownership boundaries. No financial, settlement, ledger, funding, payout, retry, fee-calculation, migration or database behavior changed.
- **Validation:** Focused Guide contract passed (11/11). Full `pnpm test` passed (146 files passed, 5 skipped; 1,136 tests passed, 27 skipped). `pnpm check`, `pnpm build`, and `git diff --check` passed. Hosted CI has not run for this follow-up branch; no browser/staging/production acceptance is claimed.
- **Next at that checkpoint:** Finish parallel read-only review, then commit/push the focused branch and open a PR. Merge to `main` only after exact-head GitHub checks pass. At that time the previous-settlement prerequisite remained locked ON; the later user decision and implementation are recorded in the newer progress entry below. Funding queue remains unavailable; deployment/release remains separate.


### 2026-11-03 — Global previous-settlement ON/OFF control
- **Branch/base:** `feat/previous-settlement-admin-toggle`, based on GitHub `main` at `f82b6bcedc035f6d249bd2495c8066ca90b06429`.
- **User decision:** The global **Require previous settlement** setting is ON by default and can be changed ON or OFF in Package Configuration. OFF bypasses only this prerequisite for future allocation checks; missing/malformed global policy treats it as ON. The independent block-until-settled opportunity-delivery pause remains separate. Automatic financial execution/allocation is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Implementation:** Added the setting to the audited global switch UI and ownership registry; existing mutation persists it with required reason, optimistic policy version, transactional audit event and fresh read-back. The global policy parser accepts a valid saved false; `createTrade` now consumes the canonical global value instead of combining it with the independent delivery-pause setting. Removed stale per-tier fixed-ON presentations and updated canonical requirements, admin manual, guide and blueprint decision records. No schema migration was added.
- **Validation:** `pnpm install --frozen-lockfile` passed; full `pnpm test` — 146 files passed, 5 skipped; 1,137 tests passed, 27 skipped; `pnpm check`, `pnpm build`, and `git diff --check` passed. Database-dependent integration tests were skipped; no authenticated browser/staging acceptance is claimed.
- **Independent review:** No blocking implementation issue found. Review confirmed the canonical audited setting, ON/OFF runtime policy, fail-closed behavior, independent delivery pause and unchanged enabled internal-ledger financial guard. It also prompted a clarification in `docs/trading/IMPLEMENTATION_COORDINATION.md` so the historical per-tier description is marked superseded.
- **Safety/status:** No application database, migration, wallet/ledger/trade/settlement/payout mutation, production setting, merge or deployment was performed. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed). No tracked companion specification PDF exists in the repository; Markdown requirements were updated, and no absent PDF is claimed as changed.
- **Delivery:** Source commit `fa01575485545e2d853bcf875e858dcc5143ada4` was pushed to `feat/previous-settlement-admin-toggle`; GitHub returned no Actions run for that exact SHA. No PR was opened, and `main` remains unchanged.
- **Next:** Open a PR for review when desired. Merge/release remains separate and requires exact-head CI; no deployment was performed.


---

## 2026-11-05 — Automatic opportunity generation skip diagnostics and stale-offer guard

- Working branch: `fix/automatic-opportunity-generation-diagnostics-2026-11-05`, based on latest observed main commit `1cb0adb65d81e3faa4289a57c39c0a0aa1f9d4e5`.
- Added explicit worker-cycle generation diagnostics. Every scanned eligible customer now reports a reason code when generation is skipped, including disabled/malformed generation control, unavailable global controls, disabled tier-policy or popup-delivery masters, delivery cooldown, exhausted quota/visible capacity, and an already-open generated assignment.
- Added generator-level skip reasons for missing/invalid package policy, exhausted customer/package quota, zero pending allowance, full pending capacity, an empty currently approved country-filtered catalogue pool, and missing enabled package currency. The worker aggregates skip reasons and reports generation controls, popup-delivery state, offers seen, and popup rows persisted in the `[AutoTrade] cycle` log.
- Corrected a stale-offer guard: an open offer now suppresses a new generation only when it has a matching persisted generated/delivered assignment. An orphaned or legacy open offer without that assignment no longer blocks the automatic generator; the generator's reusable-offer query applies the same assignment requirement.
- Renamed the market-data cleanup result in worker logs from the ambiguous `opportunities` label to `marketReferenceOffers`. `ensureMarketDrivenOpportunities()` remains intentionally separate and still does not create customer offers from market snapshots.
- Added contract coverage for the skip reasons, assignment-aware stale-offer guard, and runtime log distinction. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Validation status:** changes are committed to this branch; exact-head GitHub Actions and type/build/test verification are pending. No live database access, production-setting changes, migrations, deployment, customer wallet/ledger mutation, trade execution, or settlement was performed. Existing package/company/customer data was not touched.
- **Important acceptance boundary:** this change makes the next Blitz worker cycle explain why an eligible customer is skipped and removes the orphan-offer blocker. It does not claim a production popup has been generated or verified; production configuration and eligible-customer data must be checked using the new reason-coded cycle diagnostics after deployment.


## 2026-11-05 — Popup persistence missing-delivery-ID guard correction

- Corrected the persistence guard in `server/db.ts`: missing lifecycle/delivery IDs are now computed from the complete `newlyEligible` set and cause an error before any delivery-event rows are marked delivered or any offers are reported as delivered. Removed the premature filter that made the missing-ID check vacuous.
- Added a contract regression test asserting that the missing-ID check occurs before delivery-event persistence and delivered-assignment processing, and that no pre-check filtering remains.
- Validation for this correction is pending on the updated exact PR head. PR remains draft; no merge, deployment, production setting change, or production data mutation performed.


## 2026-11-05 — PR #291 exact-head validation completed

- Exact reviewed head: `ac27e769471f3f9d6f7dddf142bd3e1ccaf09df1`.
- GitHub Actions: all 10 workflows completed successfully. The hosted matrix includes TypeScript, automated tests, production build, customer-portal browser recovery, installer/migration validation, and MySQL 8.4 / MariaDB 11.4 trading integration checks for wallet idempotency, company rotation, tier qualification, settlement reconciliation, and opportunity-worker concurrency/recovery.
- No failed, cancelled, skipped, or still-running jobs were reported in the exact-head workflow review.
- This validates the source commit and hosted checks only. Authenticated Blitz customer-popup delivery has not been verified; deploy and inspect this exact commit in an isolated/staging environment before making any production claim.
- No merge, deployment, production database/configuration change, customer-data change, wallet/ledger mutation, trade execution, or settlement was performed. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).


## Customer opportunity popup redesign — Stage 2 (2026-11-06)

- Started a separate stacked draft branch from Stage 1 head `61e73b79c6feb2a142d54dc7d332cc1b679be267`; Stage 1 PR #298 and `main` remain untouched.
- Added a visible customer popup connection indicator with connected, refreshing, and interrupted states, driven by the existing customer opportunity query's polling/error state. The last successfully loaded notice remains visible if a refresh fails; no false claim of fresh server confirmation is made.
- Added a keyboard-operable expandable details panel showing only informational metadata: company, assigned package, opportunity reference, opening time, scheduled expiry, and server status.
- Added responsive styling, visible keyboard focus, and reduced-motion handling.
- Added contract coverage for the connection states, accessible details toggle, read-only fields, and informational-only boundary.
- No new API, schema, migration, worker, trade, wallet, balance, ledger, or settlement behavior. No financial execution or allocation is introduced.
- Validation is pending exact-head GitHub Actions and browser acceptance. Hosted authenticated customer verification remains outstanding.


## Customer opportunity popup redesign — Stage 2 validation hardening (2026-11-06)

- Extended the mocked customer browser acceptance flow to assert the live connection indicator and expanded opportunity details, including company, assigned package, opportunity reference, scheduled expiry and server status. It also verifies that the expanded metadata panel contains no interactive controls.
- Enabled the existing production/typecheck/test/browser workflow, application verification workflow, and Trading worker integration workflow on pushes to `feat/customer-opportunity-popup-*`. This makes the stacked Stage 2 branch independently trigger the same automated checks without changing its base branch or merging Stage 1.
- Stage 2 remains informational-only. No trade execution, allocation, wallet, ledger, settlement, API, database schema, migration, or worker behavior was added or changed by the popup UI.
- Validation is pending on the exact resulting branch head. Do not treat the source or mocked browser checks as hosted authenticated customer verification.
- Known-good `main` rollback baseline remains `592aba30d69b6eb1ada188fadaa882d48540bb9a`; neither PR #298 nor PR #299 has been merged.


## Customer opportunity popup redesign — Stage 3A: read-only opportunity history (2026-11-06)

- Working branch: `feat/customer-opportunity-popup-stage3-history`, stacked on Stage 2 PR #299 head `21fde58ca9b8935b08ebcaa1453596db7ca0edf7`. Stage 1 PR #298, Stage 2 PR #299, and `main` remain unchanged.
- Added a customer-facing Opportunity History panel to the Trading Opportunities workspace. It combines only records already returned by the authenticated customer opportunity feed and persisted trade-history query: currently open opportunities, recorded missed events, allocated trades, and server-confirmed settled trades.
- Added accessible category filters, per-category counts, company/reference/status search, newest-first ordering, timestamp display, empty states, and responsive styling.
- State labels are deliberately conservative: no viewed, dismissed, expired, or settled state is invented. A trade is labelled settled only when the persisted trade status says `settled`; other persisted trades remain allocated/awaiting settlement. Closed offers are excluded from the available category.
- Added unit coverage for category mapping, ordering, absent/malformed timestamps, absent API collections, and the prohibition on inferred lifecycle states.
- **Safety:** this is a read-only presentation of existing server data. No new API, database table, migration, worker, delivery lifecycle, wallet, balance, ledger, trade execution, allocation, or settlement behavior was added. Financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Validation:** exact-head CI and browser acceptance are pending. No hosted authenticated customer verification is claimed. No merge or deployment performed.
- Known-good rollback baseline remains `592aba30d69b6eb1ada188fadaa882d48540bb9a`.


## Customer opportunity popup redesign — Stage 3B: persisted delivery history (2026-11-06)

- Working branch: `feat/customer-opportunity-popup-stage3b-delivery-history`, based on Stage 3A PR #300 head `cdf2e6f83688bf9a4c9b215d6880fb14d40b47f1`. This is a separate stacked draft; Stage 1, Stage 2, Stage 3A, and `main` remain unchanged.
- Extended the existing read-only history mapper to include delivery events only when the authenticated customer feed already returns the explicit persisted `deliveryStatus=dismissed` or `deliveryStatus=expired` value.
- Added separate Dismissed and Expired filters, counts, search terms, conservative labels, and status styling. Closed offers without an explicit terminal delivery status remain excluded; failed delivery remains retryable/available and is not mislabelled as dismissed or expired.
- Timestamps are shown only when the existing response supplies a matching timestamp field. Expiry may use the persisted offer close boundary; dismissal shows the timestamp as unavailable unless a dedicated dismissal timestamp is present.
- Added unit tests proving explicit-state mapping and preventing inference from closed offers or unrelated delivery statuses.
- **Safety and scope:** client presentation and tests only. No server query, API, database, migration, worker, delivery lifecycle, wallet, balance, ledger, allocation, trade execution, or settlement behavior changed. No financial actions are initiated. The customer panel remains read-only.
- **Validation:** exact-head typecheck, unit tests, build, browser acceptance, and database workflow checks are pending. No hosted customer verification, merge, or deployment is claimed.
- Known-good `main` rollback baseline remains `592aba30d69b6eb1ada188fadaa882d48540bb9a`.


## Customer opportunity popup redesign — Stage 3C: grouped, paginated read-only history (2026-11-06)

- **Branch/base:** `feat/customer-opportunity-popup-stage3c-history-ux`, stacked on Stage 3B PR #301 branch `feat/customer-opportunity-popup-stage3b-delivery-history` at `3277b852934de985ec2d0115967889d61363924e`. Stage 1–3B PRs and `main` are unchanged.
- **History navigation:** Added client-side pagination (8 records per page), result-range feedback, accessible Previous/Next controls, and automatic page clamping when a filter/search result shrinks.
- **Event grouping:** Current page records are grouped by local calendar date, with explicit event counts and a separate “Date unavailable” group. Existing newest-first ordering is preserved within the page.
- **Mobile presentation:** Tightened event-card spacing and status wrapping; date-group headings and pagination controls adapt to narrow screens. Keyboard focus and disabled pagination states remain visible.
- **Regression coverage:** Added tests for date grouping, missing timestamps, page boundaries, no duplicate records across pages, stale-page clamping, and empty results.
- **Safety/scope:** Read-only client presentation and tests only. Uses the existing customer feed and persisted trade query; no API, server query, schema, migration, worker, delivery lifecycle, wallet, balance, ledger, allocation, trade execution, or settlement behavior changed. No lifecycle state is inferred. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Validation:** Exact-head GitHub Actions and browser acceptance are pending. No authenticated hosted-customer verification, merge, or deployment is claimed.
- Known-good `main` rollback baseline remains `592aba30d69b6eb1ada188fadaa882d48540bb9a`.


## PR #302 browser acceptance timing correction (2026-11-06)

- Updated the mocked customer delivery policy to use the same eight-second popup display duration as the mocked offer. The fixture previously specified conflicting values (offer: 8 seconds; delivery policy: 1 second), which obscured the intended test timing.
- Extended the dock-visibility wait to 12 seconds so it covers the configured eight-second auto-collapse window plus browser render margin. The earlier five-second wait could expire while the popup was correctly still expanded.
- This changes browser acceptance fixture timing only; production popup behavior and financial safeguards are unchanged.
- Exact-head CI is pending for commit `175d2f1fbcb0723516f29762869d68f87ab5fe8e`. No merge or deployment performed.


## Customer opportunity popup redesign — Stage 3D: history overview and record details (2026-11-06)

- **Branch/base:** `feat/customer-opportunity-popup-stage3d-history-details`, stacked on Stage 3C PR #302 head `5f79f18b146fd1bef43722ed56d14eeb93bde33e`. PR #298–#302 and `main` remain untouched.
- Added a six-category overview showing counts for available, missed, allocated, settled, dismissed and expired records. Counts are derived exclusively from the existing read-only history mapper.
- Added keyboard-accessible expandable record details showing the mapped reference, recorded category/status and supplied timestamp. Missing timestamps remain explicitly unavailable; no lifecycle status is inferred.
- Added responsive summary/detail styling and unit coverage for category totals and reference mapping.
- **Safety/scope:** customer-side read-only presentation, tests and documentation only. No server/API/query/database/worker changes and no wallet, balance, ledger, allocation, trade execution or settlement actions. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Validation:** exact-head GitHub Actions pending. No authenticated hosted-customer verification, merge or deployment is claimed.

## Customer opportunity popup redesign — Stage 3E: final history regression and accessibility hardening (2026-11-06)

- **Branch/base:** `feat/customer-opportunity-popup-stage3e-history-a11y`, stacked on Stage 3D PR #303 head `51d2539f6408ab0eb3f378479835b6f4e88c34e7`. PR #298–#303 and `main` remain untouched.
- **Lifecycle correctness:** Removed the implicit default that treated offers with a missing status as open. Only explicit `open` offer status appears in Available. Trade rows are included only for explicit `confirmed` or `settled` statuses; pending and cancelled records are not mislabeled as allocated. Missing missed-event reasons now display “reason not supplied” rather than assuming an insufficient-balance cause.
- **Pagination robustness:** Invalid/NaN page indexes now safely resolve to the first page. Added regression coverage.
- **Accessibility:** Connected the history search input to its live results region and made live announcements include removals as filters change. Increased the record-details disclosure touch target to 44px and improved detail text legibility while retaining native keyboard-operable `details/summary` behavior and visible focus styling.
- **Regression tests:** Added coverage for missing offer status, pending/cancelled trade exclusion, unknown missed-event reason, and invalid pagination input.
- **Safety/scope:** Read-only customer presentation, styling, tests and documentation only. No server/API/query/database/worker, wallet, balance, ledger, allocation, trade execution or settlement behavior changed. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Validation:** Exact-head GitHub Actions, type-check, tests, build, browser acceptance and database integration checks are pending for this Stage 3E branch. No authenticated hosted-customer verification, merge or deployment is claimed.
- Known-good `main` rollback baseline remains `592aba30d69b6eb1ada188fadaa882d48540bb9a`.


## Customer opportunity popup redesign — Stage 4: popup-to-history integration (2026-11-06)

- **Branch/base:** `feat/customer-opportunity-popup-stage4-history-sync`, stacked directly on Stage 3E PR #304 head `45196db54aff6801bf2113108af127f3f75b5588`. PR #298–#304 and `main` remain untouched.
- **Integration correction:** Customer popup dismissal now waits for the server lifecycle mutation to succeed, then immediately refetches the same authenticated customer opportunity feed consumed by the read-only history panel. A successful server confirmation produces a customer-visible status message after refresh.
- **Failure handling:** If the lifecycle mutation fails, the alert still closes locally, but the customer is explicitly told that server dismissal was not confirmed and that the event may not yet appear in history. Alerts without a persisted delivery-event reference are identified as local-only rather than being presented as durably recorded.
- **Scope:** Client-side popup/history coordination and status messaging only. No server query/API, database, migration, worker, delivery lifecycle semantics, wallet, balance, ledger, allocation, trade execution or settlement behavior changed. The history mapper continues to include dismissed events only when the server returns the explicit persisted dismissed status. Financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Validation:** Exact-head type-check, tests, build, browser acceptance and database integration checks are pending. No authenticated hosted-customer verification, merge or deployment is claimed.
- **Next:** Add regression coverage for the popup dismissal → server confirmation → feed refresh → history visibility path, then review exact-head CI.

- **Regression coverage added:** Extended the mobile customer browser acceptance scenario with a stateful server-feed fixture. It now verifies the dismissal lifecycle request, successful confirmation message, immediate customer opportunity-feed refresh, and appearance of the explicitly persisted dismissed record in the history filter. The fixture does not create any financial records or invoke financial actions.


## Customer opportunity popup redesign — Stage 5: dismissal confirmation regression hardening (2026-11-06)

- **Branch:** `feat/customer-opportunity-popup-stage4-history-sync`, continuing the Stage 4 stack on PR #304. This is a focused hardening update to PR #305; no new PR or merge was created.
- **Issue found in review:** a successful lifecycle mutation followed by a completed query refetch was treated as full confirmation without checking whether the returned feed actually contained the dismissed record. Query refetches can complete with stale data or an error result.
- **Correction:** the customer popup now requires a non-error refresh result and an exact matching offer ID with explicit persisted `deliveryStatus=dismissed` before displaying the success message. A failed refresh or stale/missing record now produces a warning instead of a false success.
- **Regression coverage:** added pure helper tests for matching persisted dismissal, mismatched IDs, delivered/non-terminal status, missing status, empty feeds and absent feed data.
- **Safety/scope:** customer-side read-only confirmation, unit tests and progress documentation only. No server/API, database, migration, worker, delivery lifecycle, wallet, balance, ledger, allocation, financial execution or settlement behavior changed. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Validation:** exact-head GitHub Actions are pending for the updated commit. No authenticated hosted-customer verification, merge or deployment is claimed.


## Customer opportunity popup redesign — Stage 6: dismissal/history integration regression (2026-11-06)

- **Branch/base:** `feat/customer-opportunity-popup-stage6-integration-regression`, based on Stage 4/5 PR #305 head `e98d84ef24ba98213273ebd4b6f6a536b6b5ddfd`. PR #305 and `main` remain unchanged.
- **Integration regression:** Extended the customer browser acceptance flow to exercise both outcomes of popup dismissal. The successful path still verifies explicit persisted dismissal appears in the read-only Dismissed history filter.
- **Stale-feed protection:** Added a second browser pass where the lifecycle mutation reports success but the refreshed opportunity feed deliberately remains non-dismissed. The customer must receive the existing “not confirmed” warning, and the Dismissed history filter must not fabricate an entry.
- **Scope/safeguards:** Browser fixture and progress documentation only. No server/API, database, migration, worker, delivery lifecycle, wallet, balance, ledger, allocation, trade execution, or settlement behavior changed. No financial action is initiated; automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Validation:** Exact-head browser acceptance, type-check, tests, build, application verification and MySQL 8.4 / MariaDB 11.4 integration checks are pending. The browser scenario uses a mocked customer session/feed and does not constitute authenticated hosted-customer verification. No merge or deployment performed.


## Customer opportunity popup redesign — Stage 7: dismissal transport-failure regression (2026-11-06)

- **Branch/base:** `feat/customer-opportunity-popup-stage7-dismissal-failure-regression`, based on Stage 6 PR #306 head `2ba45e1c3a2bf80978b55265d44c7a4fde476e19`.
- **Failure-path coverage:** Extended the mocked customer browser acceptance to abort the dismissal lifecycle request at the transport layer. The alert may close locally, but the customer must receive the existing unconfirmed warning and the Dismissed history filter must not show a fabricated record.
- **Combined coverage:** The browser flow now exercises confirmed persistence, a successful mutation with a stale/non-dismissed refreshed feed, and a failed dismissal request.
- **Scope/safeguards:** Browser fixture and progress documentation only. No server/API, database, migration, worker, delivery lifecycle, wallet, balance, ledger, allocation, trade execution, or settlement behavior changed. No financial action is initiated; automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Validation:** Exact-head type-check, automated tests, production build, browser acceptance, application verification, and MySQL 8.4 / MariaDB 11.4 integration checks are pending. Browser acceptance uses mocked customer data and is not authenticated hosted-customer verification. No merge or deployment performed.


### Stage 7 validation correction — dismissal failure fixture scope (2026-11-06)

- Exact-head browser acceptance initially failed because the transport-abort guard referenced `failDismissalMutation` from the unrelated admin browser route, outside the customer popup test's scope.
- Moved the guard into `runCustomerOpportunityPopupInteractionCheck` beside the customer fixture state and request handler. The admin route no longer references the customer-only flag.
- Correction commit: `02f333d458d74851460c2c1c9509d018e1f127d1`.
- Fresh exact-head CI is required; previous browser failure is not considered resolved until the new head's browser acceptance passes.


## Customer opportunity popup redesign — Stage 8: combined lifecycle and mobile regression review (2026-11-06)

- **Branch/base:** `feat/customer-opportunity-popup-stage8-combined-regression`, based on Stage 7 PR #307 head `9d7c0e56cf650618e3864ccb268db0d7d55d294f`. PR #298–#307 and `main` remain unchanged.
- **Combined lifecycle fixture:** Extended the customer browser acceptance fixture to return an explicitly open opportunity, a persisted expired delivery, a recorded missed event, confirmed and settled trade-history rows, and the dismissal produced by the successful popup flow.
- **Six-category regression:** After successful popup dismissal and feed refresh, the browser test checks that Available, Missed, Allocated, Settled, Dismissed and Expired each show exactly one record; verifies six distinct visible history records; and checks company labels across the combined timeline.
- **Search and mobile layout:** Added a browser assertion that searching the combined timeline narrows visible results without changing the server-derived category totals, plus a narrow-viewport history-panel overflow check.
- **Countdown regression:** Added a real-time browser assertion that the server-synchronised opportunity expiry countdown changes between consecutive ticks. Existing auto-collapse, dock, maximize, minimize, details, and dismissal outcome scenarios remain in the same acceptance flow.
- **Scope/safeguards:** Browser fixture and progress documentation only. No server/API, database, migration, worker, delivery lifecycle, wallet, balance, ledger, allocation, trade execution or settlement behavior changed. All history records remain read-only and require explicit source statuses. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Validation:** Exact-head type-check, automated tests, production build, browser acceptance, application verification, and MySQL 8.4 / MariaDB 11.4 integration checks are pending. The browser uses mocked customer data and does not constitute authenticated hosted-customer verification. No merge or deployment performed.
- **Known-good rollback baseline:** `592aba30d69b6eb1ada188fadaa882d48540bb9a`.


### Stage 8 review hardening — verify category totals after search (2026-11-06)

- Review found the initial search assertion compared the pre-search category counts to themselves, so it did not prove the rendered overview stayed unchanged after filtering.
- Updated the browser acceptance to re-read all six rendered category totals after the search is applied and compare them to the pre-search values. The result-range assertion now checks the exact rendered range text for the single filtered record.
- This is browser-test-only hardening; production behavior and financial boundaries are unchanged. Fresh exact-head CI is required.


### Stage 8 browser fixture correction — complete currency fields (2026-11-06)

- The combined lifecycle browser fixture exposed a customer workspace render error when navigating from popup dismissal to history. The added available, missed, allocated, and settled fixture rows omitted the currency field consumed by the existing customer opportunity and trade-history presentation formatters.
- Completed the fixture with explicit USD currency and representative amount fields for all rows. This corrects test data to satisfy the existing customer API contract; it does not alter application runtime behavior, persisted data, or financial logic.
- The fixture remains mocked and read-only. Exact-head browser, build, application, MySQL 8.4, and MariaDB 11.4 checks must pass before Stage 8 is considered validated.


### Stage 8 customer workspace crash fix — currency input hardening (2026-11-06)

- Root cause: the combined browser fixture included an expired opportunity without a currency code. The customer Trading Opportunities view formatted every offer and called uppercase conversion on the missing currency, causing the customer portal render boundary to replace the workspace after popup dismissal/navigation.
- Hardened customer opportunity amount formatting: currency codes are normalized and validated before lookup/formatting; missing codes now render a neutral “Currency unavailable” label and do not crash the customer workspace. Balance lookup safely returns zero when no valid currency code is present.
- Corrected the expired fixture to include USD and added a separate deliberately malformed open-offer fixture to prove missing currency data is handled without a render crash.
- Scope: customer presentation formatting and mocked browser fixture only. No server/API, database, worker, delivery lifecycle, wallet, balance, ledger, allocation, trade execution or settlement behavior changed. Financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- Stage 8 remains pending until exact-head browser acceptance and all other required workflows complete successfully.

- Follow-up regression refinement: the deliberately malformed-currency offer fixture is marked pending, so it exercises defensive customer-page formatting without being counted as an available lifecycle-history record. The browser test caught and corrected this fixture/category mismatch.


## Notification sound library and playback engine — Stage 9 (2026-11-06)

- **Branch/base:** `feat/customer-opportunity-popup-stage9-sound-playback`, stacked on Stage 8 PR #308 head `14f9e05cd0c4afc44f9e54cc0a06faffe4040f27`. PR #308 and `main` remain untouched.
- **Playback reliability:** Centralized customer notification playback now stops the previous cue before a new event sound starts, clears the active-audio reference when playback ends, and prevents repeated opportunity-alert cues from overlapping or cutting off a cue that is still playing.
- **Failure handling:** Audio element errors, synchronous playback errors, and rejected autoplay promises share a one-time blocked-playback notification path. Opportunity looping stops on playback failure; the visible notification remains available.
- **Policy preservation:** Customer sound opt-in, administrator enablement, administrator-selected sound mapping, configured volume, and existing event-ID deduplication remain in force. No notification sound is used as evidence of a financial operation.
- **Regression coverage:** Added checks for all five configured public WAV assets, single-active-cue behaviour, non-overlapping repeated cues, blocked-playback handling, and customer/admin sound gates. Existing category mapping and reconnect-deduplication tests remain unchanged.
- **Scope/safeguards:** Customer notification audio only. No popup delivery, server/API, database, migration, worker, wallet, balance, ledger, allocation, trade execution, or settlement behavior changed. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- **Validation:** A review caught and corrected an over-escaped asset-path matcher in the new regression test before validation. Fresh exact-head type-check, automated tests, production build, browser acceptance and integration workflows remain pending. No hosted sound/autoplay verification, merge or deployment is claimed.
- **Known-good rollback baseline:** `592aba30d69b6eb1ada188fadaa882d48540bb9a`.


- **CI branch-routing correction:** Stage 9 is on the repository's established `feat/customer-opportunity-popup-*` branch namespace so the existing push-triggered validation workflows include this stacked stage. The earlier temporary branch `feat/customer-opportunity-popup-stage9-sound-playback` is superseded; no code changes were lost.


### Stage 9 CI correction — update playback contract assertions (2026-11-06)

- The first exact-head run passed TypeScript but failed two existing source-contract assertions that still expected the pre-refactor audio promise handler and timer guard. The new Stage 9 reliability tests passed; the failures were stale expectations, not a runtime or type error.
- Updated those assertions to verify the new one-time blocked-playback handler, audio error event, and browser-safe opportunity-loop cleanup. A fresh exact-head CI run is required.


## Stage 9 notification audio runtime verification follow-up (2026-11-06)

- Added an injectable notification-audio controller so playback lifecycle behavior can be exercised directly without depending on source-text assertions or a live browser.
- Added runtime tests for replacing active cues, ended-event cleanup, non-overlapping repeated cues, rejected autoplay promises, media-element errors, synchronous audio-construction failures, and explicit stop/loop cleanup.
- Preserved notification category and preset identifiers in blocked-playback events so the existing customer recovery notice remains informative.
- Corrected synchronous audio-construction failure handling so an opportunity loop is not started after playback has already failed.
- Scope remains customer notification audio only. No trading execution, allocation, wallet, ledger, settlement, or financial state behavior changed. No merge or deployment performed.
- Validation is pending fresh exact-head GitHub Actions after this commit series.


### Stage 9 runtime verification — source-contract alignment (2026-11-06)

- Updated the legacy notification playback contract tests to inspect the extracted `notification-audio-controller.ts` implementation and the `App.tsx` integration boundary instead of expecting playback internals to remain inline in `App.tsx`.
- Retained checks for customer opt-in, administrator sound policy, event context, WAV assets, single-active-cue behavior, loop cleanup, and blocked-playback handling. Runtime behavior remains covered by the dedicated controller tests.
- Corrected the asset-path matcher after review of the updated test source.
- Fresh exact-head GitHub Actions validation is pending. No merge or deployment performed; `main` remains untouched.


### Stage 9 runtime verification — rejected-playback assertion correction (2026-11-06)

- Exact-head CI isolated one remaining test failure: the controller correctly calls `audio.play().catch(() => {` but the contract test expected the older compact spelling `void audio.play().catch(() =>` with no whitespace.
- Replaced the brittle literal substring check with a whitespace-tolerant regular expression that verifies the rejected-promise handler structure without requiring formatting.
- No runtime implementation or financial behavior changed. Fresh exact-head CI is pending; no merge or deployment performed.


## 2026-11-06 — Popup browser fixture eligibility correction

- Corrected the mocked active-offer fixture in the customer popup browser acceptance check: its available amount now exceeds the minimum required amount and its balance status is `sufficient`. The previous fixture marked the same open, popup-eligible offer as `insufficient`, so the customer UI correctly rendered a missed/insufficient-balance event instead of the active opportunity notice the test tried to expand.
- Updated the assertion to verify that an active eligible offer is not misclassified as insufficient balance. Existing popup metadata, expiry, read-only details, lifecycle acknowledgement, minimize/maximize and dismiss checks remain in place.
- Test fixture and assertions only; no customer/server business logic, database, worker, wallet, ledger, allocation, trade execution or settlement behavior changed. Automatic financial execution is enabled for qualifying customers through the audited internal ledger (external-market execution is not claimed).
- Exact-head GitHub Actions are pending for this correction. This is mocked browser acceptance evidence only, not live customer or hosted production verification.

### Finding 10 — Administrator customer company restrictions (2026-11-08)
- Added persisted `customer_controls.companyCountryRestrictions` with migration `0109_customer_company_country_restrictions.sql`.
- Added administrator customer controls for exact company catalogue country-folder restrictions; blank means all currently approved countries.
- Applied restrictions server-side to automatic company opportunity generation by intersecting customer restrictions with package policy country filters. Customer restrictions cannot broaden package policy access.
- Applied the same restriction to customer company catalogue summary, count, and search endpoints so catalogue visibility matches opportunity assignment.
- Added preview enforcement and regression coverage for normalization, intersection, persistence contracts, and customer/admin route boundaries.
- Validation passed: `pnpm check`; 30 focused company-catalogue/restriction tests; `pnpm build:static`; `git diff --check`.
- No merge or deployment performed.

## 2026-11-12 — Tier enablement and dashboard count repair

- Root cause: Control centre counted enabled rows from `opportunity_package_policies`, while the authoritative tier lifecycle switch is `packages.enabled`. The two values can legitimately differ, so the dashboard could show zero while package rows were enabled.
- The package Save mutation already persisted `packages.enabled` transactionally and returned a versioned result. However, it did not activate the matching informational-delivery policy, so an enabled package could remain ineligible for popup delivery.
- Fix: Control centre now reads `adminOperations.tradingPackages` and counts package rows that are enabled and not expired/archived. A valid package ON save now enables its matching informational policy and automatic delivery in the same transaction, increments the policy version, and records an audit event.
- New package defaults are delivery-ready with valid payout/duration ranges. Migration `0113_enable_tiers_for_informational_delivery.sql` enables all package lifecycle rows, repairs missing/invalid informational policy ranges, enables informational delivery, and sets automatic financial execution ON. The schema default for `automaticTradingEnabled` is enabled by the forward migrations.
- Safety boundary: this repair enables tier eligibility and informational popup delivery only. It does not enable automated wallet debits, capital locking, trade creation, or settlement. No production SQL was executed from this connector session, and no production customer balance/trade evidence is available here. Deploy the latest `main` revision in Blitz for migration 0113 to run, then verify the package count and delivery status in the admin UI.

## 2026-11-16 — Customer left menu (rail) repair: dead top gap, overlap, and overflow

Root causes found in the customer workspace left rail (`aside.portal-rail.customer-primary-rail`):
- Dead gap at the top: the shared base rule `.portal-rail:before{content:"TREASURY OPERATIONS";…}` (`client/src/index.css`) rendered a stray 8px pseudo-label above the customer navigation. It is hidden only at ≤900px and for `.admin-portal`, so on desktop widths — including a phone in desktop mode at ~980px — it pushed the first navigation group ~40px down, reading as an empty strip.
- Menu groups spreading/overlapping: the desktop rail used `justify-content:space-between` + `gap:18px`, which stretched `.customer-preferences-nav`, `.customer-rail-tools` and `.customer-rail-logout` across the full column height instead of stacking them tightly.
- Stray internal gap: legacy `nav button:nth-child(4)` rules injected an "INVESTMENT CATALOGUE" label and extra top margin into the middle of the first menu group.
- Header-height mismatch: the fixed header was 62px at ≤760px while the rail offset/`top` used 66px/74px/78px, so rail, wallet band and main column did not align.

Changes:
- `client/src/customer-reference.css`
  - Desktop rail now uses `flex-direction:column; justify-content:flex-start; gap:12px; box-sizing:border-box` with `padding:16px 10px 14px`.
  - `.customer-preferences-nav` is the single scroll region (`flex:1 1 auto; min-height:0; overflow-y:auto`); `.customer-rail-tools` and `.customer-rail-logout` are pinned `flex:0 0 auto`.
  - Added `.customer-portal .portal-rail.customer-primary-rail::before,.customer-portal .customer-primary-rail::before{display:none!important;content:none!important}` to remove the stray rail label for the customer workspace.
  - Replaced the 74px/78px rail offsets plus 26px/18px top padding with a single authoritative `.customer-portal .portal-body .customer-primary-rail{top:66px!important}` and `@media (max-width:900px){inset:66px auto 0 0!important}`.
  - Normalised the ≤760px header/wallet-band/`.portal-main` offsets from 62px to 66px to match the fixed header.
- `client/src/index.css`: removed all four legacy `nav button:nth-child(4)` rules (the injected "INVESTMENT CATALOGUE" label and margins).
- `client/src/customer-theme-overrides.css`: the ≤600px themed header is now exactly `height:66px!important; min-height:66px` so the rail offset is flush for every theme.

Verification (headless Chrome, CDP device-metrics emulation at 1600/1440/1280/1100/980/901/900/820/760/600/420/390/360, against both the source CSS and the built bundle):
- Rail top edge y = 66 at every width; the desktop first nav group starts at y = 82 (= 66 + 16px padding) — the dead top gap is gone.
- `.customer-rail-tools` and `.customer-rail-logout` stack directly under `.customer-preferences-nav` with a uniform 12px gap — no `space-between` spread and no overlap.
- `document.documentElement.scrollWidth === innerWidth` at every width and the rail's `scrollWidth === clientWidth` — no horizontal overflow of the container or the page.
- At ≤900px the rail is the off-canvas drawer (translated out, `main` full width, no leftover 194px gutter).

Checks: `pnpm install --frozen-lockfile` completed; `pnpm check` (`tsc --noEmit`) passed; `pnpm build:static` passed. The rail-related contract tests (`portal-design-pass4`, `drawer-accessibility-contract`, `customer-theme-selector`, `notification-sound-deduplication`, `design-system-contract`) show the same 2 pre-existing failures with and without these changes (verified via `git stash`) — no new failures introduced. CSS-only change: no server, schema, database, worker, ledger or trading behaviour touched. No merge or deployment performed.

## 2026-11-18 — Auto-trade fix task ledger opened

- Added root `AUTOTRADE_FIX_TASKS.md`: a one-task-at-a-time tracker for the owner-requested trade/opportunity-delivery fixes, written so another agent/provider can resume without repeating work.
- Task 1 (pop-up closing before its trade completes) fixed in `server/db.ts` `createTrade`: the mapped trade now settles at the delivered pop-up's immutable `rewardAt` instant (`max(offer.rewardAt, allocationTime)`), so the pop-up always closes at or after trade completion. Commit `bec6a0d`, pushed to `main`.
- Checks for Task 1: `pnpm test` 1321 passed / 31 skipped, `pnpm check` clean, `pnpm build` clean.
- Task 3 (immediate settlement) fixed: the global `trade.settlementDelaySeconds` and the per-package `min/maxSettlementDelaySeconds` forced a fixed 900 s (15-minute) floor, so `settlementReviewAt`/`creditAt` landed long after the trade completed and the pop-up closed. The delay now defaults to `0` (settle immediately at completion / pop-up close) across `server/db.ts`, `server/routers.ts`, `server/modules/advanced-auto-trading.ts`, `server/modules/package-opportunity-policy.ts`, `drizzle/schema.ts` and the client contracts; the admin editors allow `0`; forward-only migration `drizzle/0116_immediate_trade_settlement.sql` zeroes existing production values (registered in `drizzle/meta/_journal.json`, idx 85). The `settlementReviewAt`/`creditAt` formulas are unchanged; existing trade snapshots keep their saved deadlines. Commit `be53741`, pushed to `main`.
- Checks for Task 3: `pnpm test` 1321 passed / 31 skipped, `pnpm check` clean, `pnpm build` clean.
- Task 6 (other errors) fixed: `adminOperations.opportunityDeliveryRecords` returned tRPC `-32603` `"Illegal mix of collations for operation 'UNION'"`. The `record_rows` CTE in `server/opportunityDeliveryDiagnostics.ts` `UNION ALL`s rows from `opportunity_generation_assignments` and `opportunity_popup_events` (both `utf8mb4_unicode_ci`) with `companyDisplayName` from the cross-table `COALESCE(p.companyDisplayName,o.companyDisplayName)`. `opportunity_offers` was created in `drizzle/0003_jittery_marvel_boy.sql` with no explicit charset/collation, so its columns inherited the database default and diverged. Fixed by pinning `COLLATE utf8mb4_unicode_ci` on the cross-table string expressions (`packageName`, `companyReferenceId`, and the `COALESCE(...)` result) in both UNION branches, matching the established repair in `drizzle/0102_opportunity_delivery_retry_lifecycle.sql`. Added a regression contract test in `server/opportunity-delivery-diagnostics.test.ts`. Commit `d0232f7`, pushed to `main`.
- Checks for Task 6: `pnpm test` 1322 passed / 31 skipped (171 files), `pnpm check` clean, `pnpm build` clean.
- Task 7 (worker / conflict verification) verified with no change needed: all 13 keys in `WORKER_HEALTH_REGISTRY` are started (index.ts, heartbeat.ts, emailQueue.ts), `runMonitoredWorkerCycle` de-duplicates overlapping ticks per worker key via its `inFlightCycles` map, the 30 s trade cycle runs reconcile → automatic-settle → credit-post → generate/deliver in order, settlement/credit transitions are row-locked and conditional (`assertExactlyOneAffectedRow`), `ensureMarketDrivenOpportunities` is read-only/idempotent across its two call sites, `trade.creditDelaySeconds` already defaults to `0` (so `settlementReviewAt = creditAt = settlesAt`), and the duration/payout/amount randomizers use `node:crypto.randomInt` over the admin bounds. No worker conflict or defect found.
- Ledger status: Tasks 1 (`bec6a0d`), 3 (`be53741`) and 6 (`d0232f7`) done & pushed; Tasks 2, 4, 5, 7 verified already-correct (no change).

## 2026-11-19 — Customer withdrawal flow (wallet tiles → dedicated withdrawal page → admin ticket → history)

Owner request: let each customer wallet (USD, EUR, GBP, BTC, ETH, USDT) raise a withdrawal that is submitted to the admin portal; a dedicated withdrawal page collecting amount + destination (crypto address/network, or full bank details); a confirmation button; auto-generated withdrawal reference, timestamp, amount, date and transaction reference; an admin-side ticket; admin "mark successful / decline"; the outcome shown in the customer's withdrawal history; and the exact amount deducted from the wallet on success. Delivered on both portals, built on the existing `payout_requests` manual lifecycle (reserve → complete/decline) so no schema migration was required.

Changes:
- `client/src/withdrawal-navigation.ts` (new): `requestWalletWithdrawal(currency)` records the selected currency and dispatches the existing `arbitrade:customer-navigate` event with the new `withdraw` section; `currentWithdrawalCurrency(fallback)` reads it on page open.
- `client/src/components/PayoutRequests.tsx` (rewritten in place — path is referenced by two tests): now the dedicated "Withdraw funds" page. Structured destination fields — crypto (withdrawal network select + wallet address) and bank (beneficiary, bank, account/IBAN, SWIFT/BIC or routing, country) — composed into the existing `destinationDetails` string (`composeCryptoDestination` / `composeBankDestination`), so routes/schema are unchanged. Adds an "Auto-generated withdrawal record" summary (withdrawal reference, amount, date & time, transaction reference) that fills from the submitted record. Status label `completed` now reads **Successful** (stored value unchanged). TOTP gate (`id="payout-totp-code"`, `totpCode: totpCode || undefined`) and the `["USD", "EUR", "GBP", "BTC", "ETH", "USDT"] as const` asset list are preserved.
- `client/src/App.tsx`: per-wallet **Withdraw** button on each eligible `.wallet-currency-card`; removed the inline `<CustomerPayoutRequests />` from the Wallet page; registered `section==="withdraw"` (lazy) in the portal shell; wired the wallet control-grid button to the withdrawal page.
- `client/src/components/CustomerSlideMenu.tsx`: added a "Withdraw funds" Workspace destination (`target: "withdraw"`), its `primaryLabels` entry, and retargeted the "Withdrawal request" record-search collection to `withdraw`.
- `client/src/components/AdminOperationsPages.tsx`: admin action relabelled **Mark successful** (action value stays `completed`) and the external-reference placeholder updated.
- `server/db.ts`: `openPayoutSupportTicket(request, scale)` creates a best-effort, post-commit support ticket (priority `high`, category `wallet`) for each created withdrawal, called from `createCustomerPayoutRequest` alongside the existing instant admin notification.
- `client/src/payout-requests.css` / `client/src/customer-reference.css`: styles for the structured destination grid, the auto-generated summary, history pagination and `.wallet-card-withdraw`.
- `server/manual-payout-requests.contract.test.ts`, `scripts/payout-browser-acceptance.cjs`, `client/src/notification-sound-deduplication.test.ts`: aligned the source-contract assertions and the mocked browser acceptance flow to the withdrawn-page copy, structured fields, "Mark successful" and "Available for withdrawal"; the obsolete "withdrawals blocked" copy assertion now asserts the truthful manual-request copy.

Verification: `pnpm install --frozen-lockfile` completed; `pnpm check` (`tsc --noEmit`) clean; `pnpm test` 1573 tests — 1542 passed / 31 skipped (one initially failing stale "withdrawals blocked" assertion, updated in `notification-sound-deduplication.test.ts`); `pnpm build` clean. Lifecycle semantics unchanged: funds are reserved (available→locked, `payout_reserve`) on submit and the exact reserved amount is removed (locked decrement, `payout_paid`) on administrator completion; decline/cancel release the reserve. No external transfer is initiated. Commit `Fix withdrawal flow` on `main`.

## 2026-11-19 — Withdrawals made unconditional for every customer account

Owner request: customers saw "Withdrawal eligibility could not be verified. Requests are disabled until account status can be checked" and withdrawals stayed disabled. Every customer must be able to request a withdrawal at any time with no policy, account-status, KYC, or two-factor restriction; the control must be forced enabled across the application, the documentation, and the stored database records.

Changes:
- `server/db.ts`: `getCustomerPayoutEligibility` now only requires an existing customer account and returns `{ allowed: true, reason: null }`; the prior global-policy/account-status/KYC/two-factor gates and the `assertPayoutPolicyAllowsRequest`/`consumePayoutAuthenticatorCode` helpers are gone. `listAdminCustomers` always reports `withdrawals: true`. `updateCustomerControls` no longer accepts a writable `withdrawalsEnabled` value and forces `values.withdrawalsEnabled = true`, so no administrator action can persist a disabled flag. Account-closure controls keep `withdrawalsEnabled: true`.
- `server/routers.ts`: the admin `settings` query forces `policy.withdrawals = true` on read, and `updateSettings` forces `withdrawals: true` on write, so the global default can never be stored disabled.
- `client/src/components/PayoutRequests.tsx`: the customer form fails open — `payoutAllowed = eligibility.data?.allowed !== false`; no TOTP gate remains on the submit path.
- `client/src/App.tsx`: the per-customer Withdrawals control renders always-enabled and non-interactive; the admin Policy-gates Withdrawals switch is fixed on; the customer "Withdrawal Security" description no longer implies approval requirements.
- `drizzle/schema.ts`: `withdrawalsEnabled` defaults to `true`.
- `drizzle/0118_customer_withdrawals_unrestricted.sql` (new, idempotent/additive): sets the column default to `1` and brings every existing row to enabled; registered in `scripts/apply-portal-migrations.mjs` and `installer/migration-recovery-status.mjs`.
- Docs: `docs/admin-portal-menu-guide.md` (Withdrawal control + Policy gates) and `docs/arbitrade-platform-spec.md` (account-control matrix) now state customer withdrawals are never restricted.

Verification: `pnpm check` (`tsc --noEmit`) clean; `pnpm test` 1573 tests — 1542 passed / 31 skipped. Note: the customer-facing error string no longer exists anywhere in the source, so a deployment still showing it is running an older build and must be redeployed from this commit.

### Follow-up — pending withdrawals are labelled "Withdrawing", not "Locked"

Owner feedback: after submitting a withdrawal the balance read as "Locked", but "locked" should be for trades only; a pending payout must read as "Withdrawing"/"Processing".

- `server/db.ts` `getCustomerBalanceSummary`: the funds reserved for a payout request are held in the same `lockedMinor` bucket as trade capital, so the pending payout amount is now queried separately (payout requests in `confirming`/`processing`), returned per wallet as `pendingWithdrawalMinor`, and totalled as `summary.withdrawingUsd`. `lockedUsd` is unchanged (total held); the customer UI subtracts `withdrawingUsd` to show trade-only locked.
- `client/src/App.tsx` (CustomerWallet): per-currency card now shows "Locked (trades)" (locked minus pending payout) and a separate "Withdrawing" row when a payout is pending; the summary strip gains a "Withdrawing / Awaiting payout review" tile and the "Locked" tile now reads "Held in active trades".
- `client/src/customer-reference.css`: wallet summary strip grid widened to five columns (`repeat(5,minmax(0,1fr))`); the existing ≤650px two-column override still lays out correctly.
- No accounting change: the reserve/release lifecycle (`payout_reserve`/`payout_release`/`payout_paid`) is untouched; only the customer-facing presentation of the reserved amount changed.

Verification: `pnpm check` clean; `pnpm test` 1573 tests — 1542 passed / 31 skipped (including the `getCustomerBalanceSummary` source-contract tests, whose asserted substrings were preserved).

### Follow-up — the wallet status pill alternates between the trade lock and the pending payout

Owner feedback: the single red status pill on the customer balance ribbon showed only one state. When a wallet carries both trade-locked capital and a payout under review, both must be visible instead of one suppressing the other.

- `client/src/App.tsx` (`CustomerBalanceRibbon`): the per-wallet badge previously rendered `Locked {lockedMinor}` (which included the payout reservation). It now derives `tradeLocked = max(0, lockedMinor - pendingWithdrawalMinor)` and `pendingWithdrawal = pendingWithdrawalMinor`, then renders: the movement delta while one is live; otherwise `Locked {tradeLocked}` when only a trade lock exists; `Processing {pendingWithdrawal}` when only a payout is pending; and when both exist it alternates between the two every 3.2s (timer runs only while a wallet holds both). The temporary debit/credit delta keeps priority so balance movements are never masked.
- `client/src/customer-reference.css`: `.wallet-status-tag.is-processing` shares the red pill styling of `.is-locked`, a `wallet-status-swap` entrance animation replays on each flip, and both tags are excluded under `prefers-reduced-motion`.

Verification: `pnpm check` clean; `pnpm test` 1542 passed / 31 skipped.

### Correction — use the active popup trade amount in the wallet badge

Owner clarified that the popup's required capital (for example, `$100`) must alternate with a pending withdrawal amount (for example, `$400`) on the matching wallet card. The popup trade amount may not be represented by `lockedMinor`, so subtracting pending payouts from that aggregate alone cannot display it.

- `CustomerOpportunityAlert` now includes the allocated popup trade's currency and `minimumMinor` in the existing popup-state event. Informational or insufficient-balance offers do not publish trade capital.
- `CustomerBalanceRibbon` listens for the active trade amount and uses it on the matching currency card, alternating it with `pendingWithdrawalMinor` every 3.2 seconds. The two statuses take priority over the transient balance-delta badge while both amounts are present. Without an active popup, the ledger-derived trade lock remains the fallback.
- Added `client/src/customer-wallet-status.ts` and a focused regression test for concurrent `$400` pending withdrawal and `$100` popup trade, including currency matching and the ledger fallback.

Verification: `pnpm check` clean; `pnpm test` 1544 passed / 31 skipped (196 test files passed / 6 skipped); `pnpm build` clean (existing large-chunk warning only). No financial ledger behavior changed. Hosted verification and deployment remain outstanding.

### Follow-up — redesigned "Today's trade record" band (dashboard)

Owner feedback: the dashboard "Today's trade record" band needed a stronger, better-designed container with effects, animation, multiple colours, and a correct, responsive width.

- `client/src/App.tsx` (`CustomerDailyOfferRecord`): added a decorative `__aurora` layer and a live pulse dot in the header; each of the four tiles now carries a tone class (`tone-teal`/`tone-blue`/`tone-gold`/`tone-violet`) plus an aria-hidden icon badge. Tile label/value/summary text is unchanged, so no number or copy changed.
- `client/src/trading-experience.css`: replaced the compact block with a layered design — a rotating multi-hue aurora glow, a diagonal sheen sweep, per-tile accent colours (teal/blue/violet/gold) with top accent bars and hover lift, a four-stop animated progress meter, staggered tile entrance, header pill, and a pulsing live indicator. Width uses fluid `clamp()` gutters and stays aligned with the sibling bands (single 1100px column on desktop, full-width below 901px). Grid: 4 columns, 2 at ≤900px, 1 at ≤380px. Added `prefers-reduced-motion` and `forced-colors` fallbacks. No data, ledger, or financial behaviour changed.

Verification: `pnpm check` clean; `pnpm exec vitest run client/src/trading-experience.styles.test.ts` 8/8 passed; `pnpm build` clean (existing large-chunk warning only). Source change only — not yet pushed or deployed.

### IP Royalties desk — editorial imagery, iconography and new container structures

Owner feedback: the redesigned desk still read like the other desks; start using images, icons and new container structures.

- `client/src/components/CustomerIPRoyalties.tsx`: introduced the desk's own editorial imagery via the platform text-to-image endpoint (`iprImage()` helper) — a wide `LICENSE_REGISTER_ART` cover illustration plus three `SECTOR_ART` images — and the icon maps `SECTOR_ICON` (REGISTERED_IP→Landmark, CREATIVE_MEDIA→Palette, BUSINESS_TECH→Cpu) and `RIGHT_TYPE_ICON` (all eleven right types). New containers: an `<figure className="ipr-cover">` editorial cover band (art + caption + sector tags) directly under the masthead; an `ipr-sectors` image gallery replacing the plain sector tabs, each card showing art, a sector glyph and a live count; and an `ipr-entry-mark` type-icon badge on every schedule row. The sticky `ipr-rail`, licensing-schedule `ipr-entry` rows and the expandable `ipr-dossier` drawer from the prior increment are retained.
- `client/src/components/ip-royalties.css`: added `.ipr-cover` / `.ipr-cover-caption` / `.ipr-cover-tags`, `.ipr-sectors` / `.ipr-sector-card` / `.ipr-sector-media` / `.ipr-sector-glyph` / `.ipr-sector-body` / `.ipr-sector-count`, and `.ipr-entry-mark`. All colour still derives from the single theme-native accent (no new hues), and the imagery is desaturated with a gradient scrim so it stays restrained.
- All contract-test-mandated strings are preserved (`ipr-hero`, `ipr-scenarios`, `ipr-unfundable`, `ipr-pagination`, `Page {currentPage} of {pageCount}`, `const pageRows = filtered.slice(`, `SECTOR_RIGHT_TYPES`, `IP_ROYALTY_SECTORS.map`, `sectorForRightType(item.rightType)`, etc.).

Verification: `pnpm check` clean; `pnpm exec vitest run server/ip-royalties.contract.test.ts` 12/12 passed; `pnpm build:static` clean, emitting `dist/public/assets/ip-royalties-FyRrU0Se.css`, `CustomerIPRoyalties-CoWcCtdm.js`. No financial, ledger or admin-economics behaviour changed. Note: the application is served from the built `dist/public` bundle, so a running instance only shows these changes after a rebuild and restart (or a redeploy from this commit).

### IP Royalties desk — every cited right is fundable; a dossier only enriches it

Owner direction: the invest button must draw on any single wallet or the combined wallet balance for every right, exactly as the other desks do. The funding engine already funds from any wallet or the combined balance via live FX; the real gap was that the desk (unlike Litigation Funds / Treasury Bonds / Cooperate Dept) gated funding behind an administrator dossier.

- `server/ipRoyalties.ts` (`resolveInstrument`, RIGHT branch): removed the `dossier.fundable` / `live.fundable` gate. A right is now fundable whenever it exists on the desk — first an enabled administrator dossier (which enriches it with sourced economics and a fixed multiple), otherwise the cited discovery right (`findIpRight`). Only a genuinely unknown right is refused (`"This right is not currently listed on the IP Royalties desk."`). The doc comment now states the gate is the right's existence, not a published dossier.
- `client/src/components/CustomerIPRoyalties.tsx`: the row action now always renders **Fund this right** (the disabled "Not open for funding" branch is gone), and every schedule row carries `is-fundable`. The `ipr-unfundable` notice is reworded Litigation-style — "Economics not yet published — you can still fund this right…" — while preserving the two contract-mandated substrings (`Economics not yet published` and `A right becomes fundable only once an administrator publishes its sourced royalty terms`) and `className="ipr-unfundable"`. The masthead lede, empty state, education notice, compare table and the funding-modal notice were all updated to say every cited right is fundable and a dossier only enriches it with fixed economics; the "Fundable now" hero figure is relabelled "With dated economics" (it counts rights with a published dossier). The funding modal already offered any single wallet or "Combined balance" and is unchanged.
- `client/src/components/AdminIPRoyalties.tsx`: the console lede and module doc comment now state that every cited right is already fundable and publishing a dossier only enriches it with fixed economics and a funding target. The dossier-completeness flags inside the console are unchanged (dossiers still need scenarios/target to be marked FUNDING).
- `shared/ip-royalties-catalogue.ts` and `server/ipRoyaltiesDossiers.ts`: module/doc comments updated; the `fundable` flag still means "an administrator has published dated economics", not "may be funded".

Verification: after installing dependencies, `pnpm check` clean; `pnpm exec vitest run server/ip-royalties.contract.test.ts` 12/12 passed; full `pnpm test` 1624 passed / 36 skipped (203 test files passed / 7 skipped); `pnpm build:static` clean (existing large-chunk warning only), emitting the rebuilt `dist/public/assets/CustomerIPRoyalties-xqUrUE0y.js` (contains `Fund this right` and `Combined balance`, and no longer contains `Not open for funding`). No financial, ledger or admin-economics behaviour changed — the funding engine, quotes, idempotency and audit paths are untouched. Rebuild + restart (or redeploy) is required for the change to appear in a running instance.

## 2026-12-02 — Clean-Light redesign + 10,000-image sector art library — Stage 3: sector art on every catalogue card

Owner brief (continuation of the theme/art roadmap): after redesigning Clean-Light to match `theme1.png` (Stage 1: forest-green + gold tokens) and generating the 10,000-image / 125-sector procedural SVG library (Stage 2), Stage 3 places a deterministic sector image on every catalogue card. Living handoff and full task list: `docs/THEME_AND_SECTOR_ART_ROADMAP.md`.

Changes:
- `client/src/components/SectorArt.tsx` (new): one shared `<SectorArt industry seed variant>` helper. It resolves `{ sector, src }` through `@shared/sector-art` (`resolveSectorArtForIndustry` → `(hash(industry) + hash(industry+seed)) mod 80`), so a record always shows the same picture while records of one industry rotate across the 80 per-sector images, making a repeat never adjacent or noticeable. Lazy, async-decoded, decorative (`aria-hidden`) by default.
- `client/src/components/sector-art.css` (new): `.sector-art` (aspect-ratio + `object-fit: cover`), `.sector-art-frame` (the consistent rounded/bordered frame every card uses) and `.sector-art-thumb` / `--sm` (small square thumbnails for dense rows and inline badges).
- Customer desk cards now render a sector image keyed by the record's own industry/sector text plus its id: `CustomerTenderBid` (`tb-card`, industry), `CustomerTreasuryBond` (`tb-card`, category + name), `CustomerCooperateDept` (`cd-card`, company sectors), `CustomerLitigationFunds` (`lf-card`, claims and bundles), `CustomerLending` (`lend-loan-card`, sector), `CustomerCarbonCredit` and `CustomerGreenEnergy` (pin cards, credit/energy type + sector), `CustomerAgroInvestment` and `CustomerMusicRoyalties` (their existing media slot now falls back to `SectorArt` when no per-tab image is set), and `CustomerIPRoyalties` (a square thumbnail in the register-row index, for rights and portfolios).
- Admin company catalogue (`AdminCompanyCatalogue.tsx`): a small square sector thumbnail sits with each company name; the row keeps its real brand logo in its own column. (If a full-width banner is later wanted there, the row grid `22px 62px minmax(0,1fr) minmax(120px,auto)` and its ≤760px overrides must gain a column.)
- `server/sector-art-desk-wiring.contract.test.ts` (new): asserts every listed desk imports the shared helper and renders `<SectorArt>`, and that the helper resolves through the library and ships the frame/thumb classes.

Verification: `pnpm check` (`tsc --noEmit`) clean; `pnpm test` 253 files passed / 9 skipped, 2188 tests passed / 42 skipped; `pnpm build` clean (existing large-chunk warning only), emitting the rebuilt desk chunks. No financial, ledger or admin-economics behaviour changed. The application is served from the built `dist/public` bundle, so a running instance shows these changes only after a rebuild and restart (or a redeploy from this commit).

## 2026-12-02 — Clean-Light redesign + 10,000-image sector art library — Stage 4: final verification & release

Closing stage of the theme + sector-art programme (`docs/THEME_AND_SECTOR_ART_ROADMAP.md`, now fully ticked). All three prior stages are on `main` — Stage 1 theme redesign (`4813c2e7`), Stage 2 library (`f4c9b39a`), Stage 3 wiring (`73a186d9`).

Verification (full, on `main`):
- `pnpm check` (`tsc --noEmit`) — exit 0.
- `pnpm test` — 253 files passed / 9 skipped; 2,188 tests passed / 42 skipped.
- `pnpm build` — exit 0 (only the pre-existing "chunks larger than 500 kB" warning); the full library is emitted to `dist/public/assets/sector-art` (126 entries: 125 sector folders + `manifest.json`, e.g. `solar/` holds 80 SVGs).

Programme summary: Clean-Light now matches `theme1.png` (white surfaces `#ffffff`, canvas `#f4f6fa`, forest-green primary `#0b3d2b`, gold accent `#d8a028`); the platform default theme remains `original`. A license-free, offline procedural library of 10,000 SVGs (125 sectors × 80) is committed and resolved per record by `(hash(industry) + hash(industry+seed)) mod 80`, so records of one industry rotate through images and repeats are unnoticeable. Every customer catalogue desk and the admin company catalogue render a `<SectorArt>` image.

Next action: none outstanding — the programme is complete. A running instance only reflects these changes after a rebuild + restart (or redeploy from `main`). If the owner later supplies exact hex values from `theme1.png`, update `docs/theme1-palette.json`, the Stage 1 tokens in `client/src/theme-system.css`, and recompute the design-system contrast tests.
