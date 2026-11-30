# Tender Bid — Build Specification

Status: **Draft for owner approval (Stage 0)**
Owner decisions locked: official open APIs + portal scraping; **52 country sources** (26 national portals/APIs +
26 served by the shared per-country EU TED adapter) plus **3 world-wide feeds** (EU TED, World Bank, UNDP), together
presenting tenders from **~170 countries**; bid/qualification amount = an administrator-configured **percentage
of the contract value**, clamped to **$1,000–$600,000** (the Auto Wizard auto-assigns a missing amount inside
the owner-locked **0.067%–0.26%** band), overridable per tender; the administrative charge is the
same configured amount.

This document is the build plan. Each stage below is delivered and pushed to `main` independently.
It is a plan and a requirements record, not a claim that any source is live. All amounts, percentages,
ranges, wallet order, and enable flags are administrator-configured, persisted, validated, and audited —
nothing is hard-coded. Every figure shown to a customer traces to a durable source record and an FX
snapshot; when a source or rate is missing or invalid the feature fails closed.

---

## 1. Purpose

Give customers a real, verifiable **Tender Bid** desk. The platform ingests public and private-sector
tenders from national government procurement portals and commercial tender sources across **52 country
sources** plus the three world-wide feeds (EU TED, the World Bank and UNDP), presenting tenders from **~170
countries**,
normalises them into one schema, and displays each tender with the information needed to decide whether
to bid. A customer can place a bid; the administrator is notified, reviews it, and may deduct the
administrative charge from the customer's wallet. A commitment moves no money, so any customer can bid
regardless of their balance; the balance is shown for the administrator's context only.

The desk replaces the placeholder customer section currently keyed `tender-bid` (renamed from
`token-launch`).

### 1.1 Non-goals

- Not a bid-submission bridge to the issuing authority. Bidding here is an internal platform workflow
  (record the customer's intent, notify the administrator, apply the configured charge). We do not
  submit anything to the source portal.
- Not a guarantee of award. A "win" is recorded only when the administrator records an award outcome.
- No synthetic or demo tenders. Every displayed tender must carry a real source record and a source URL.

---

## 2. Owner decisions (locked)

| Decision | Value |
| --- | --- |
| Source strategy | Official open APIs/OCDS where they exist; scrape national portals that have none |
| Country coverage | The 52 country sources in §4 (26 national + 26 EU TED-served), plus the 3 world-wide feeds; **~170 countries** presentable |
| Contract value inclusion range | $100,000 – $250,000,000 (USD equivalent) |
| Qualification / bid amount | Administrator-configured **percent of contract value**, clamped to **$1,000 – $600,000** |
| Administrative charge | The same configured amount as the qualification amount |
| Charge application | **Manual** by the administrator (no automatic debit on bid) |
| Insufficient balance | Not a barrier — a commitment moves no money, so any customer may bid; the balance is shown for admin context only |
| Plan record | This document, committed as Stage 0 |

---

## 3. Data sources

Two classes of source:

- **Government** — national/official procurement portals. Some publish a documented API/OCDS feed;
  the rest are HTML/PDF portals that must be scraped.
- **Private** — commercial tender aggregators, development-bank portals and UN-agency feeds (EU TED, World Bank, UNDP) that
  already consolidate many countries and expose APIs or structured feeds.

Adapters live behind one interface (§6), so a source can be an API, an open-data file, or a scraper
without changing the rest of the system. Scrapers are treated as inherently fragile: they carry a
health/last-success status and degrade gracefully (a dead scraper never zeroes or fabricates tender
data; it simply stops refreshing and is flagged).

### 3.1 Source attribution and legal

- Every tender stores its `sourceUrl` and source name, shown to the customer.
- Each adapter respects the source's robots/ToS and documented rate limits, and identifies the platform
  in its user agent.
- API keys are secrets, read server-side from encrypted secret storage or an environment fallback,
  never committed or exposed to customer/admin browser responses.
- Administrators manage the current keyed sources in **Admin Portal → Tender Bid → Tender API Keys**.
  SAM.gov, ChileCompra/Mercado Público, and KONEPS/data.go.kr keys are encrypted at rest in
  `app_settings`, audited on save/removal, and take effect on the next adapter request without a
  redeploy. The UI exposes only configuration state and a masked key suffix; it can run a live
  request through the same adapter used by ingestion.
- A saved key takes precedence over its environment fallback. Removing the saved key resumes the
  environment value, if set. A provider that does not publish an authorized machine-readable feed
  cannot be repaired by adding a key to an unrelated adapter; it stays fail-closed and its source
  health must report the upstream access/format error.

---

## 4. Country coverage (52 country sources; 26 national + 26 EU TED-served)

Every listed country has a primary source that publishes a documented API/OCDS feed or a portal that can be
read, and each is verified to deliver tenders. The catalogue holds **52 country sources**: **26** read a
national portal/API directly (South Korea (KONEPS/data.go.kr) and Kazakhstan (Goszakup) activate as soon as an
administrator saves the provider key in **Admin Portal → Tender Bid → Tender API Keys**), and **26** are
served by the shared per-country EU TED adapter (every EU member state, the EEA, and the neighbouring
accession partners). Sources that exposed no usable API/feed (JavaScript-only or bot-protected portals that
never produced a tender) are not listed; their rows are removed by `drizzle/0130_tender_source_cleanup.sql`.

Together with the three world-wide feeds (EU TED, World Bank, UNDP) and the full ISO 3166-1 country map in
`server/modules/tender/countries.ts`, the desk surfaces tenders from **~170 countries**.

| # | Country | Primary source | Access method |
| --- | --- | --- | --- |
| 1 | United States | SAM.gov Get Opportunities | Official API (key) |
| 2 | United Kingdom | Find a Tender (+ Contracts Finder) | Official OCDS API |
| 3 | Canada | CanadaBuys | Official open-data file |
| 4 | Germany | oeffentlichevergabe.de | Official API |
| 5 | France | BOAMP / PLACE | Open data |
| 6 | Netherlands | TenderNed | Open data / OCDS |
| 7 | Spain | Plataforma de Contratación del Sector Público | Open data |
| 8 | Poland | e-Zamówienia | Open data |
| 9 | Denmark | udbud.dk | Official |
| 10 | Switzerland | simap.ch | Portal feed |
| 11 | Australia | AusTender | Official open data |
| 12 | Kenya | PPIP / e-GP | Structured feed |
| 13 | South Africa | eTenders (National Treasury) | Structured feed |
| 14 | Ghana | GHANEPS | HTML listing (fail-closed) |
| 15 | Ukraine | Prozorro | Official OCDS-style JSON API (`/api/2.5/tenders`) |
| 16 | Brazil | PNCP — Portal Nacional de Contratações Públicas | Official JSON API (`/api/consulta/v1/contratacoes/publicacao`) |
| 17 | Chile | Mercado Público | Official OCDS API (`/APISOCDS/OCDS/listaOCDSAgnoMes`, keyless) |
| 18 | Colombia | SECOP II | Official open-data API (Socrata `p6dx-8zbt`) |
| 19 | South Korea | KONEPS / nara-jangteo | Official data.go.kr API (**key-gated**) |
| 20 | Kazakhstan | Goszakup | Official OCDS API (`ows.goszakup.gov.kz/v2/ocds`, **key-gated**) |
| 21 | Japan | Kokusai Chotatsu Joho (KKJ) | HTML listing (fail-closed) |
| 22 | Philippines | PhilGEPS | HTML listing (fail-closed) |
| 23 | Vietnam | MuaSamCong | HTML listing (fail-closed) |
| 24 | Bangladesh | e-Procurement (e-GP) | HTML listing (fail-closed) |
| 25 | Pakistan | EPMS / PPRA | HTML listing (fail-closed) |
| 26 | Austria | EU TED (per-country) | Official EU API (`buyer-country=AUT`) |
| 27 | Sweden | EU TED (per-country) | Official EU API (`buyer-country=SWE`) |
| 28 | Portugal | EU TED (per-country) | Official EU API (`buyer-country=PRT`) |
| 29 | Greece | EU TED (per-country) | Official EU API (`buyer-country=GRC`) |
| 30 | Czechia | EU TED (per-country) | Official EU API (`buyer-country=CZE`) |
| 31 | Slovakia | EU TED (per-country) | Official EU API (`buyer-country=SVK`) |
| 32 | Hungary | EU TED (per-country) | Official EU API (`buyer-country=HUN`) |
| 33 | Romania | EU TED (per-country) | Official EU API (`buyer-country=ROU`) |
| 34 | Bulgaria | EU TED (per-country) | Official EU API (`buyer-country=BGR`) |
| 35 | Croatia | EU TED (per-country) | Official EU API (`buyer-country=HRV`) |
| 36 | Belgium | EU TED (per-country) | Official EU API (`buyer-country=BEL`) |
| 37 | Italy | EU TED (per-country) | Official EU API (`buyer-country=ITA`) |
| 38 | Finland | EU TED (per-country) | Official EU API (`buyer-country=FIN`) |
| 39 | Ireland | EU TED (per-country) | Official EU API (`buyer-country=IRL`) |
| 40 | Estonia | EU TED (per-country) | Official EU API (`buyer-country=EST`) |
| 41 | Latvia | EU TED (per-country) | Official EU API (`buyer-country=LVA`) |
| 42 | Lithuania | EU TED (per-country) | Official EU API (`buyer-country=LTU`) |
| 43 | Luxembourg | EU TED (per-country) | Official EU API (`buyer-country=LUX`) |
| 44 | Malta | EU TED (per-country) | Official EU API (`buyer-country=MLT`) |
| 45 | Slovenia | EU TED (per-country) | Official EU API (`buyer-country=SVN`) |
| 46 | Cyprus | EU TED (per-country) | Official EU API (`buyer-country=CYP`) |
| 47 | Norway | EU TED (per-country) | Official EU API (`buyer-country=NOR`) |
| 48 | Iceland | EU TED (per-country) | Official EU API (`buyer-country=ISL`) |
| 49 | Liechtenstein | EU TED (per-country) | Official EU API (`buyer-country=LIE`) |
| 50 | North Macedonia | EU TED (per-country) | Official EU API (`buyer-country=MKD`) |
| 51 | Moldova | EU TED (per-country) | Official EU API (`buyer-country=MDA`) |
| 52 | Paraguay | Contrataciones Abiertas (DNCP) | Official OCDS API (`/datos/api/v3/doc/search/processes`, keyless) |

Rows 26–51 (the 26 EU TED-served rows) are served by the shared per-country EU TED adapter
(`ted_country`), which reads the same official EU feed filtered to that buyer country, so coverage is verified
per country by a live `buyer-country` query. Row 52 (Paraguay, added in Stage 14) reads the DNCP OCDS search
API directly. Portal sources that expose no static notice feed use the tolerant
HTML-listing scraper and fail closed until their markup or an API path becomes available, in line with §12 — a
source never produces a fabricated tender.

Supranational feeds (**EU TED**, **World Bank**, **UNDP**) are used as additional sources: they cover many of these
countries and provide a resilient fallback for above-threshold and development contracts. The exact adapter
build order is set in §11 (Stage 2 and Stage 6).

---

## 5. Domain model (new tables)

Drizzle tables + a guarded migration (idempotent, journaled). All money is integer minor units.

**`tender_sources`**
- `id`, `key` (unique, e.g. `sam_gov`), `label`, `countryCode`, `kind` enum(`government`,`private`),
  `adapter`, `configJson`, `enabled`, `expectedIntervalMs`, `lastSyncAt`, `lastStatus`, `lastError`,
  `createdAt`, `updatedAt`.

**`tenders`**
- `id`, `sourceId` → `tender_sources.id`, `externalId`, `countryCode`
- `title`, `buyer` (authority), `buyerType`, `industry`, `tenderType`, `procedure`
- `contractAmountMinor`, `contractCurrency`, `contractAmountUsdMinor`, `fxSnapshotId`
- `qualificationPctBps`, `qualificationAmountUsdMinor`, `qualificationOverridden`
- `bidOpenAt`, `bidCloseAt` (expiry), `payoutAt` (expected payment), `publishedAt`
- `summary`, `descriptionText`, `documentsJson`, `sourceUrl`, `status` enum(`upcoming`,`open`,`closing`,`closed`,`awarded`)
- `lastSyncedAt`, `rawJson`, `createdAt`, `updatedAt`
- unique(`sourceId`,`externalId`)

**`tender_field_history`** (admin corrections audit)
- `id`, `tenderId`, `adminUserId`, `field`, `oldValue`, `newValue`, `note`, `createdAt`.

**`tender_bids`**
- `id`, `tenderId`, `userId`, `status` enum(`placed`,`charge_pending`,`charged`,`won`,`lost`,`cancelled`),
  `qualificationAmountUsdMinor` (snapshot), `chargeAmountUsdMinor`, `chargeLedgerId`, `idempotencyKey`
  (unique), `createdAt`, `updatedAt`, unique(`userId`,`tenderId`).

**`tender_bid_events`** (audit trail)
- `id`, `bidId`, `type`, `payloadJson`, `createdAt`.

Reused existing infrastructure:
- **Notifications** — `createNotification(...)` (per admin, as in `notifyAdminsOfPayoutRequest`) and the
  customer `customerNotifications` surface. New categories `tender` (customer) reused from the existing
  event taxonomy where possible.
- **Ledger** — the administrative charge is posted through the existing **classified manual adjustment**
  path (`balance_ledger`, `admin_manual_deposit_credit` / debit with classification + reversal), never a
  bespoke un-audited write.
- **Email** — `v5_email_jobs` for durable notification email.

---

## 6. Provider interface & ingestion

```ts
export interface TenderProvider {
  key: string;                       // "sam_gov"
  countryCode: string;               // "US"
  kind: "government" | "private";
  fetch(params: { since?: Date; cursor?: string }): Promise<RawTenderPage>;
}

export type NormalizedTender = {
  externalId: string;
  countryCode: string;
  title: string;
  buyer: string | null;
  industry: string | null;
  tenderType: string | null;
  procedure: string | null;
  contractAmountMinor: number | null;
  contractCurrency: string | null;
  bidOpenAt: string | null;
  bidCloseAt: string | null;
  payoutAt: string | null;
  publishedAt: string | null;
  summary: string | null;
  descriptionText: string | null;
  documents: { label: string; url: string }[];
  sourceUrl: string;
  raw: unknown;
};
```

**Ingestion worker** (`tender-ingest`), registered in `WORKER_HEALTH_REGISTRY` like `daily-reports`.
The worker runs one ingestion cycle **once a week** (`TENDER_INGEST_INTERVAL_MS`, 7 days) instead of
polling continuously, so the portal never depends on constant API traffic and the process keeps a low
memory footprint. Each enabled source carries its own `expectedIntervalMs` (default 7 days) and is
fetched only when it is due. An administrator may also trigger one immediate, audited cycle from the
Sources console ("Fetch now"), which forces every enabled source to run regardless of its due time.
1. For each enabled source that is due, call the adapter (paginated, rate-limited, retrying). A page
   that fails after its bounded retries marks only that source (`error`), never the cycle; a rate-limit
   (429/503) that outlasts those bounded retries is transient back-pressure on a shared egress IP, so
   the source is left `partial` — with any pages already read kept and resuming next cycle — rather than
   flagged `error`. This holds on the first page (a page-1 throttle, as Mercado Publico's shared-IP
   concurrency limit returns) as much as mid-drain, because a provider that throttles us has answered
   and is not reporting a fault.
2. Normalise (CPV/NAICS/category → canonical industry; currency kept with its code).
3. Convert contract value to USD using a **fresh FX snapshot**; if the rate is missing/stale, keep the
   tender but mark the USD value unavailable (never guess) and exclude it from range filtering.
4. Upsert by `(sourceId, externalId)`; never overwrite an administrator override.
5. Refresh `status` from the dates; set `sourceUrl`/`rawJson`; record `lastSyncAt`/health.

**Deduplication** — same external id from the same source updates in place; the same tender seen via
two sources (e.g. a UK notice also on TED) is kept as two source records but grouped by a
`dedupeGroup` hash for the customer view so it is shown once with all source links.

---

## 7. Fee model

- Each tender in range ($100k–$250M USD) gets a **qualification amount** = a **percentage of the USD
  contract value**, **clamped to $1,000–$600,000**.
- The percentage is an administrator setting (e.g. per-package or global), stored with the tender once
  computed (`qualificationPctBps`) and overridable per tender.
- **Auto-assignment band (0.067%–0.26%).** When the **Auto Wizard** fills a missing qualification amount
  it derives it from that tender's contract value and keeps it inside the owner-locked band
  **0.067% (670 ppm) – 0.26% (2,600 ppm)**:
  - **At or below $1,000,000**, the auto-assigned percentage rests at the band **minimum** — a lower
    auto-assigned amount that the contract can support.
  - **Above $1,000,000**, the band centre **ramps from low to high** across the administrator's
    configured contract range (0.067% at the range bottom, toward 0.26% at the configured contract
    maximum), so the amount rises with the contract.
  - The band is intersected with the administrator's configured qualification range (itself clamped to the
    owner-locked $1,000–$600,000). Where the band's ceiling and the $1,000 floor cannot both hold — a
    contract below ~$385,000, whose 0.26% is under $1,000 — the **floor wins**, so the amount is never
    below $1,000 (and symmetrically a contract so large that 0.067% exceeds $600,000 collapses to the
    ceiling). There is no second, conflicting rule: the wizard draws only from this single window.
- The **administrative charge** equals the qualification amount. It is deducted **manually** by the
  administrator; the ledger entry is classified and audited, and reversible with a compensating entry.
- A commitment moves no money, so no balance is required to bid: the customer's **available balance
  (all wallets, USD equivalent, fresh FX)** is reported for the administrator's context only and never
  blocks the bid. The qualification amount governs the later, manually-applied charge.

---

## 8. Customer experience

On the **Tender Bid** desk (`tender-bid`):
- A filterable list (country, industry, tender type, status, closing soon, contract-value band) with
  cards showing: contract amount (USD), qualification amount, bidding opens, bidding expires, expected
  payout date, status, source badge (government/private).
- The **country filter** lists every country the catalogue currently holds, each option showing the
  country's **flag** and its **full English name**. A stored value is an ISO 3166-1 alpha-2 code (e.g.
  `PY`), so the label is resolved through the shared ISO 3166-1 reference (`shared/country-options.ts`,
  every assigned alpha-2 code plus Kosovo) — an abbreviated code is completed to its full name and is
  never displayed as a bare code. The same flag + full-name rule is applied everywhere the desk names a
  country (the card country chip and the detail pop-up), and to the other customer-desk country
  selections (treasury bonds, IP royalties, litigation funds, cooperate department).
- The list is drawn **per-country-fair**: the newest tenders from **every** country are considered
  first (up to a per-country floor), then the remaining budget is filled with the newest tenders
  overall (up to 76,000 rows). A small country whose notices are older than the global cut-off stays
  visible rather than being crowded off the desk by a few high-volume portals.
- The catalogue is **streamed in continuously** (Stage 15): the desk never waits for the whole
  catalogue. It first paints the per-country coverage (every country's newest tenders, one bounded
  index-backed read), then fetches the rest in bounded pages (`TENDER_DESK_PAGE_ROWS`) in the same
  newest-first order, merging and painting each page the moment it arrives. The grid fills and the
  summary counts (**Published tenders / Open for bidding / Closing within 24 hours / …**) climb live
  while the remaining pages are still being fetched, instead of a single "…" until an all-at-once load
  finishes. Each page is a strict continuation of the same ordering, and each tender carries a stable
  `groupId`, so a dedupe group that straddles a page boundary is still shown exactly once. An
  index-backed *instant head* read (`customer.tender.overviewHead`) and the single-shot overview
  (`customer.tender.overview`) remain available for other callers.
- A per-tender detail view/pop-up for the full record: description (long text scrolls in the pop-up),
  buyer, industry, procedure, all dates, documents/source links, attribution, and the bid panel.
- The **bid panel** shows the qualification amount and the customer's eligible balance for context, and
  a **Commit** button that every customer can use while the bidding window is open (a commitment moves
  no money, so no balance is required).
- After a bid: a status chip (`Placed → Charge pending → Charged → Won/Lost`), driven by
  `tender_bids.status`, plus notifications.
- **Optional supporting documents** (follow-up): once they have bid, a customer may attach **PDF-only**
  documents to their own bid — a proposal report, company licence, company bank statement or any other
  document. Nothing is required: they can commit without a document and add one whenever it becomes
  available; attaching never blocks or changes the bid. Only real PDFs are accepted (validated from the
  bytes) and each file is stored server-side in a private namespace, readable only by the owning customer
  and by administrators.
- Every figure is labelled as a **configured/contractual** value; nothing implies an external-market
  execution or a guaranteed award.
- Freshness: the desk streams in when it is opened, and then **keeps refreshing for as long as the tab
  stays open** (Stage 16) — including while the customer has switched to another application or the tab
  is hidden — so the counts stay current without a manual Refresh. The background beat runs on a
  dedicated **Web Worker** heartbeat (`client/src/lib/tender-live-refresh.ts`) that is not subject to the
  hidden-tab timer throttling a page's main-thread timers suffer; each beat re-reads only the bounded
  per-country coverage and merges it in additively, so newly published tenders appear and the counts climb
  while the rest of the catalogue is left untouched. The desk therefore deliberately opts **out** of the
  shared `visibility-aware-polling` pause used by every other live screen.
- **Resumable, self-healing stream (Stage 16 hardening).** A mobile OS can fully **suspend** a hidden tab
  mid-fetch, killing its in-flight `deskPage` read and its Worker without any chance to clean up — so a
  naive "one catalogue read in flight" guard stays stuck `true` forever and the counts freeze until the
  menu is re-opened. The stream is therefore **resumable**: the walk's next offset lives in a ref
  (`catalogueOffset`) and the last time a fetch advanced it is stamped (`catalogueProgressAt`). The beat
  treats a walk that has gone quiet longer than `CATALOGUE_STALL_MS` (30 s) as frozen, supersedes it and
  resumes it from its saved offset — re-fetching only what is left, never the pages already painted. A
  **forced** resume runs the instant the tab returns to the foreground (`visibilitychange → visible`),
  regains `focus`, is restored from the back/forward cache (`pageshow` with `persisted`), or reconnects
  (`online`), so a returning customer's counts start climbing again immediately rather than waiting out
  the stall window. The wake handlers are gated on a `wasHidden` ref, so the initial load (which also fires
  `focus`/`pageshow`) is never interrupted. A manual Refresh restarts the full incremental stream from the
  coverage read.

---

## 9. Bidding flow & notifications

1. Customer clicks **Commit** on any tender that is not closed/awarded (the button is enabled while the
   bidding window is open, whatever the balance).
2. Server (idempotent on `idempotencyKey`):
   - returns the customer's existing bid if one already exists (at most one bid per tender);
   - rejects only a `closed`/`awarded` tender;
   - values the customer's eligible balance (all wallets, USD equivalent, fresh FX) for context only —
     it never blocks the bid;
   - inserts `tender_bids` (`placed`), writes a `tender_bid_events` row; the snapshot is the configured
     qualification amount, or zero until an administrator configures it.
3. **Admin notification** — `notifyAdminsOfTenderBid(...)` mirrors `notifyAdminsOfPayoutRequest`:
   `createNotification` to every administrator + a durable ticket/email, with the customer, tender,
   and qualification amount. `href` → the new admin Tender Bids queue.
4. Administrator reviews the bid in the **Tender Bids** admin queue and either:
   - **Applies the charge** — posts a classified manual debit of the configured amount from the
     customer's wallet (existing ledger path), sets bid `charged`, records `chargeLedgerId`; or
   - **Declines** — sets bid `cancelled` with a reason (no ledger movement).
5. A bid that is charged but whose tender closes without award is marked `lost`; an administrator can
   record `won`. Any reversal is a compensating ledger entry; historical entries are never edited.
6. **Attachments (optional).** The customer may attach PDF documents to their own bid at any time via a
   two-phase flow (prepare → upload bytes → register metadata). The row is written to
   `tender_bid_documents` only after the bid is confirmed to belong to the customer and the stored bytes
   are re-validated as a real PDF; the administrators are notified and the documents appear in the queue.
   Attachments are never required and never gate the bid.

---

## 10. Admin experience

- **Tender Bids queue** — every bid with customer, tender, qualification amount, balance at bid time,
  status, the **documents** the customer attached (type, file, size, uploaded-at) each with a
  **Download** link, and the **Apply charge** / **Decline** / **Record outcome** actions (all audited).
- **Tender corrections menu** — a dedicated administrator menu to edit any tender field (title, buyer,
  industry, type, amounts, dates, description, status, links) and submit. Each change writes a
  `tender_field_history` row (old → new, admin, note) and takes effect on the customer side
  immediately; administrator overrides survive re-ingestion. Source-derived fields can be reverted to
  the source value.
- **Auto Wizard** — fill the blanks a source leaves (contract value, qualification amount, expected
  payout terms, procedure, tender type, industry) from admin-set USD ranges, filling only what is missing
  and never re-assigning a value. A missing qualification amount is derived from the tender's contract
  value inside the owner-locked **0.067%–0.26%** band (§7).
- **Tender Deadlines** — extend the bidding-expiry date of every tender closing within an admin-set window
  by an admin-set number of days, in one audited action. Only the bidding-expiry date shown to customers
  is moved; the original source date is captured as an override so ingestion never reverts it and the
  corrections menu can restore it; the page previews exactly which tenders will move.
- **Sources health** — enable/disable each source, see `lastSyncAt`/`lastStatus`/`lastError`, and a
  per-source tender count.

---

## 11. Staged delivery

| Stage | Scope | Done when |
| --- | --- | --- |
| **0** | This specification committed to `main`. | Doc merged. |
| **1** | Schema + guarded migration + `TenderProvider` interface + normalised model + source registry + admin seed of the 23 countries/sources. Contract tests. | Migration is idempotent; registry lists the 23 countries; tests pass; `pnpm check`/`build` green. |
| **2** | Adapters for the first cohort (US SAM.gov, UK Find a Tender, CanadaBuys, Germany, EU TED, World Bank) + ingestion worker + dedupe/upsert + FX + health. | Worker ingests real tenders; dedupe proven; health recorded; nothing fabricated. |
| **3** | Customer **Tender Bid** desk: list, filters, detail pop-up, timing/status, attribution, replacing the placeholder. | Desk renders only real ingested tenders; long descriptions open in the pop-up. |
| **4** | Bidding: Commit button (no balance gate), admin notification, admin charge/decline workflow with classified audited ledger entries. | A bid notifies admins; the charge posts a classified ledger entry; any customer can commit and a duplicate commit records no second bid. |
| **5** | Admin corrections menu (any field, audit history, revert to source) + bid queue + source health. | Edits persist with history and reflect on the customer side; overrides survive re-ingestion. |
| **6** | Remaining country adapters up to 23 + hardening: retries/backoff, rate limits, retention, timezones/i18n, load, monitoring, tests. | All 23 countries represented; `pnpm check`/`test`/`build` green. |
| **7** | Guardrail hardening: monitored, rotating ingestion worker; bounded reads and ingestion cycles; per-country-fair desk selection. | Worker registered and monitored; every bound pinned by a contract test. |
| **8** | Country expansion cohort + cleanup: retained national sources kept, unusable rows removed (`drizzle/0130_tender_source_cleanup.sql`). | Retained countries represented exactly once; removed rows deleted. |
| **9** | Admin **Auto Wizard**: fill source blanks (contract value, qualification amount, payout terms, procedure, tender type, industry) from admin-configured USD ranges — idempotent, varied, audited. | Only blanks filled, never re-assigned; report matches the run. |
| **10** | **Deadline extension** (extend soon-expiring bidding windows, override-safe, audited) + **optional PDF bid documents** (customer upload, admin download). | Extension touches only the window; documents gated to owner/admin and never block a bid. |
| **11** | Coverage expansion to **~170 countries**: complete the EU/EEA via the shared per-country EU TED adapter (catalogue 35 → **51** country sources) and raise the desk cap to **18,000** rows (later raised to **76,000**; see Stage 13). | Registry and seed migration in lockstep; full ISO country map; desk cap pinned. |
| **12** | Supranational feed expansion: add the keyless, world-wide **UNDP Procurement Notices** feed (a third world-wide feed alongside EU TED and the World Bank), scraped live from `procurement-notices.undp.org` and verified to yield ~1,000 current notices across 130+ countries. | Registry and seed migration in lockstep; adapter fails closed; live-verified before adding. |
| **13** | **Instant catalogues + 76,000 cap**: an index-backed **instant head** read on both the customer desk and the administrator corrections desk paints the newest rows while the full catalogue loads; the desk cap is raised **18,000 → 76,000** and every read path is index-backed (`tenders_published_id_idx`, `tenders_country_published_id_idx`, `tenders_last_synced_id_idx`). | Head rows are a strict prefix of the full ordering; nothing is fabricated; `pnpm check`/`test`/`build` green. |
| **14** | Country expansion: add **Paraguay** (Contrataciones Abiertas, DNCP) as a national source reading its keyless OCDS search API (`/datos/api/v3/doc/search/processes`) over a bounded publication window, taking the catalogue 51 → **52** country sources. | Registry and seed migration in lockstep; adapter pages and fails closed; live-verified before adding. |
| **15** | **Continuous catalogue streaming**: the customer desk no longer waits for the whole catalogue. A bounded coverage read paints every country's newest tenders immediately, then the rest streams in `TENDER_DESK_PAGE_ROWS`-sized pages (`customer.tender.deskCoverage` / `deskPage`) that are merged and painted as they arrive, so the grid fills and the summary counts climb live. Each tender carries a stable `groupId` so a dedupe group spanning a page boundary is shown once. | Reader is offset-backed and index-driven; pages continue the full read's ordering; counts derive from the rows already painted; `pnpm check`/`test`/`build` green. |
| **16** | **Background live refresh (resumable)**: the customer desk keeps updating for as long as the tab is open — even when the customer has switched to another application — through a dedicated Web Worker heartbeat (`client/src/lib/tender-live-refresh.ts`) that is not throttled like a hidden tab's main-thread timers. Each beat re-reads only the bounded per-country coverage and merges it in additively, so the grid and the summary counts keep climbing without re-walking the whole catalogue. A mobile OS can **suspend** a hidden tab mid-fetch, killing its in-flight read and Worker, so the stream is **resumable**: the walk's next offset is kept in a ref, a walk quiet longer than `CATALOGUE_STALL_MS` (30 s) is treated as frozen and resumed, and a tab-return / `focus` / `pageshow`-restore / reconnect forces an immediate resume (gated on a `wasHidden` ref so the initial load is unaffected). The desk deliberately opts out of the `visibility-aware-polling` pause. | Heartbeat survives a hidden tab; a suspended-then-resumed walk continues from its saved offset instead of freezing; the background refresh is bounded and additive; the counts derive from the rows already painted; `pnpm check`/`test`/`build` green. |

Every stage: `pnpm run check`, targeted contract tests, full `pnpm test`, `pnpm build`, then update
`progress.md` and push to `main`.

---

## 12. Guardrails (must hold at every stage)

- **Real data only.** No synthetic or seeded tenders in any environment that customers can see.
- **Fail closed.** Missing/stale/invalid FX or configuration ⇒ no USD figure, no qualification, no bid.
- **Admin-configured + audited.** Percentages, ranges, enable flags, and overrides come from the admin
  portal, are persisted with the tender, and are audited. Nothing hard-coded.
- **Idempotent bids.** Retries/concurrent clicks cannot create duplicate bids or charges.
- **Ledger discipline.** Charges/reversals are classified internal-ledger entries; history is immutable.
- **Attribution.** Every tender shows its source; scrapers respect robots/ToS and rate limits.
- **Labelling.** Qualification/charge amounts are configured/contractual values, not market execution.

---

## 13. Open items

- The exact per-country source for the remaining HTML-listing portals (Ghana, Japan, the Philippines,
  Vietnam, Bangladesh, Pakistan) is revisited if a documented API/OCDS feed becomes available.
- Whether the remaining HTML-listing scrapes are run in-process or via an isolated scraper service is
  decided once the first scraper is load-tested.
- Coverage beyond the 52 country sources (Africa, Asia, the Middle East, Latin America) leans on the three
  world-wide feeds and the full ISO country map today. Additional national sources are added only when a
  source can be verified to deliver tenders, in line with the cleanup principle of §4 (no source is listed
  merely to inflate the country count).
- Administrator-charge ledger classification string to be finalised with the existing manual-adjustment
  taxonomy in Stage 4.
