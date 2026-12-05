import { desc, eq, getTableColumns, inArray, lte, sql } from "drizzle-orm";
import { getDb } from "../../db";
import { tenderSources, tenders } from "../../../drizzle/schema";
import { deriveTenderStatus } from "./normalise";
import { hasTenderFieldOverride } from "./corrections";
import { TENDER_STATUSES, type TenderSourceKind, type TenderStatus } from "./provider";

/**
 * Tender Bid — customer desk (Stage 3, read-only).
 *
 * This module is the single read seam between the ingestion store and the
 * customer portal. It renders only what ingestion actually recorded: every row
 * comes from the `tenders` table joined to its `tender_sources` row, so a tender
 * always carries a real source URL and source attribution. Nothing is
 * synthesised, and a missing USD value is reported as `null` (never guessed).
 *
 * The same tender seen via more than one source (e.g. a UK notice also on TED)
 * is grouped by `dedupeGroup` and shown once with every source link, so the
 * customer sees it a single time. The customer-visible status is derived live
 * from the bidding window at read time (an `awarded` tender keeps its recorded
 * outcome), so a tender's status is correct even between ingestion cycles.
 */

/**
 * Upper bound on the rows returned per request, so one busy desk cannot stall
 * the portal. It is set high enough to present the full catalogue the expanded
 * source set can ingest (up to roughly 76,000 tenders across every country the
 * feeds reach) in one read, while still bounding the request. The list
 * projection drops the long-text columns (`rawJson`, `summary`,
 * `descriptionText`), so this ceiling carries a materially smaller payload than
 * the row count suggests.
 */
export const TENDER_DESK_MAX_ROWS = 76000;

/**
 * Per-country floor for the desk: the newest this-many tenders from **every**
 * country are always considered, before the remaining budget is filled with the
 * newest tenders overall. A handful of high-volume portals publish far more
 * recent notices than the rest, so without this floor a small country whose
 * notices all sit below the global cut-off (South Africa, Kenya, Chile…) would
 * be crowded off the desk entirely even though its tenders are stored.
 */
export const TENDER_DESK_PER_COUNTRY_ROWS = 50;

/**
 * How many rows the instant "head" read returns. The desk paints these the
 * moment the menu opens, then swaps in the full catalogue when
 * {@link getTenderDeskOverview} resolves — so the first screenful appears
 * immediately instead of waiting for the whole catalogue to be read.
 */
export const TENDER_DESK_HEAD_ROWS = 60;

/**
 * Rows painted per incremental page. The customer desk no longer waits for the
 * whole catalogue: it reads this many tenders at a time (in the same
 * newest-first order) and paints each page the moment it arrives, so the grid
 * fills continuously and the summary counts climb while the rest is still being
 * read. Small enough to return quickly, large enough to keep the request count
 * modest even at the 76,000-row ceiling.
 */
export const TENDER_DESK_PAGE_ROWS = 200;

/**
 * Rows in the browser-memory window the customer desk keeps. The desk loads this
 * bounded prefix of the catalogue into the browser once (see
 * `client/src/lib/tender-catalogue-store.ts`), so re-opening the menu paints
 * instantly from local memory instead of waiting on a fresh read — while the
 * rest of the catalogue still streams live. It is deliberately small (a few
 * hundred rows) so storing it can never burden a low-memory browser, and it is
 * always a strict prefix of the newest-first order the live stream uses, so it
 * reconciles seamlessly.
 */
export const TENDER_DESK_SNAPSHOT_ROWS = 500;

export type TenderDeskSourceRef = {
  key: string | null;
  label: string;
  kind: TenderSourceKind | string;
  url: string;
};

export type CustomerTender = {
  id: number;
  /**
   * Stable identity of the tender's dedupe group (`g:<dedupeGroup>` when the
   * tender is seen via more than one source, else `t:<id>`). The desk reads the
   * catalogue in pages; a dedupe group can straddle a page boundary, so the
   * client merges pages by this key to keep showing each tender exactly once.
   */
  groupId: string;
  title: string;
  countryCode: string;
  buyer: string | null;
  buyerType: string | null;
  industry: string | null;
  tenderType: string | null;
  procedure: string | null;
  status: TenderStatus;
  contractAmountMinor: number | null;
  contractCurrency: string | null;
  contractAmountUsdMinor: number | null;
  qualificationAmountUsdMinor: number | null;
  qualificationConfigured: boolean;
  bidOpenAt: string | null;
  bidCloseAt: string | null;
  payoutAt: string | null;
  /** Expected payout terms, e.g. "Upon Mobilization" (often set by the admin Auto Wizard). */
  payoutTerms: string | null;
  publishedAt: string | null;
  summary: string | null;
  descriptionText: string | null;
  documents: { label: string; url: string }[];
  sourceUrl: string;
  sources: TenderDeskSourceRef[];
  sourceCount: number;
  lastSyncedAt: string | null;
};

export type TenderDeskOverview = {
  tenders: CustomerTender[];
  facets: {
    countries: string[];
    industries: string[];
    tenderTypes: string[];
    statuses: readonly TenderStatus[];
  };
  total: number;
  truncated: boolean;
  generatedAt: string;
};

type TenderRow = typeof tenders.$inferSelect;

/**
 * The customer desk never renders `rawJson` (the provider's raw payload) or the
 * row timestamps. At up to {@link TENDER_DESK_MAX_ROWS} rows per request that
 * longtext column is by far the largest item in the result set, so excluding it
 * keeps each desk request's heap footprint small without changing any value the
 * customer sees.
 */
const { rawJson: _rawJson, createdAt: _createdAt, updatedAt: _updatedAt, ...deskTenderColumns } =
  getTableColumns(tenders);

/**
 * The overview list never renders the long description or the summary — those
 * appear only in the detail pop-up, which reads the full record through
 * {@link getCustomerTender}. So the list projection drops `summary` and
 * `descriptionText` as well. At up to {@link TENDER_DESK_MAX_ROWS} rows the
 * description longtext is the largest remaining column, so omitting it keeps each
 * catalogue request's heap footprint materially smaller with no visible change.
 */
const { summary: _summary, descriptionText: _descriptionText, ...listTenderColumns } = deskTenderColumns;

type TenderDeskRow = Omit<TenderRow, "rawJson" | "createdAt" | "updatedAt">;
/** A desk row that may omit the detail-only long-text columns (the list view). */
type TenderRowShape = Omit<TenderDeskRow, "summary" | "descriptionText"> & {
  summary?: string | null;
  descriptionText?: string | null;
};

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function safeInteger(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

/** Read the stored documents JSON, keeping only entries that carry a usable URL. */
function readDocuments(value: unknown): { label: string; url: string }[] {
  if (!Array.isArray(value)) return [];
  const documents: { label: string; url: string }[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const url = typeof record.url === "string" ? record.url.trim() : "";
    if (!url) continue;
    const label = typeof record.label === "string" && record.label.trim() ? record.label.trim() : url;
    documents.push({ label, url });
  }
  return documents;
}

/**
 * An administrator-pinned status is shown as-is (Stage 5 corrections take effect
 * immediately); otherwise a tender keeps its recorded award outcome, and for
 * every other status the clock decides.
 */
function liveStatus(row: TenderRowShape): TenderStatus {
  if (hasTenderFieldOverride(row.overridesJson, "status")) return row.status;
  if (row.status === "awarded") return "awarded";
  return deriveTenderStatus({ bidOpenAt: iso(row.bidOpenAt), bidCloseAt: iso(row.bidCloseAt) });
}

/** Rank a row by how complete it is, so the richest record fronts a dedupe group. */
function completeness(row: TenderRowShape): number {
  let score = 0;
  if (row.contractAmountUsdMinor != null) score += 4;
  if (row.buyer) score += 1;
  if (row.industry) score += 1;
  if (row.tenderType) score += 1;
  if (row.descriptionText) score += 1;
  if (row.bidCloseAt) score += 1;
  return score;
}

type JoinedRow = {
  tender: TenderRowShape;
  sourceKey: string | null;
  sourceLabel: string | null;
  sourceKind: string | null;
};

function toSourceRef(row: JoinedRow): TenderDeskSourceRef {
  return {
    key: row.sourceKey,
    label: row.sourceLabel ?? "Tender source",
    kind: row.sourceKind ?? "government",
    url: row.tender.sourceUrl,
  };
}

/** The stable dedupe-group identity used to merge the incremental pages. */
function groupKeyFor(row: TenderRowShape): string {
  const dedupe = row.dedupeGroup;
  return dedupe && dedupe.length ? `g:${dedupe}` : `t:${row.id}`;
}

function toCustomerTender(canonical: JoinedRow, members: JoinedRow[], groupId: string): CustomerTender {
  const row = canonical.tender;
  const sources: TenderDeskSourceRef[] = [];
  const seen = new Set<string>();
  for (const member of members) {
    const ref = toSourceRef(member);
    const key = `${ref.key ?? ""}|${ref.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sources.push(ref);
  }
  if (!sources.length) sources.push(toSourceRef(canonical));
  return {
    id: row.id,
    groupId,
    title: row.title,
    countryCode: row.countryCode,
    buyer: row.buyer ?? null,
    buyerType: row.buyerType ?? null,
    industry: row.industry ?? null,
    tenderType: row.tenderType ?? null,
    procedure: row.procedure ?? null,
    status: liveStatus(row),
    contractAmountMinor: safeInteger(row.contractAmountMinor),
    contractCurrency: row.contractCurrency ?? null,
    contractAmountUsdMinor: safeInteger(row.contractAmountUsdMinor),
    qualificationAmountUsdMinor: safeInteger(row.qualificationAmountUsdMinor),
    qualificationConfigured: safeInteger(row.qualificationAmountUsdMinor) != null,
    bidOpenAt: iso(row.bidOpenAt),
    bidCloseAt: iso(row.bidCloseAt),
    payoutAt: iso(row.payoutAt),
    payoutTerms: row.payoutTerms ?? null,
    publishedAt: iso(row.publishedAt),
    summary: row.summary ?? null,
    descriptionText: row.descriptionText ?? null,
    documents: readDocuments(row.documentsJson),
    sourceUrl: row.sourceUrl,
    sources,
    sourceCount: sources.length,
    lastSyncedAt: iso(row.lastSyncedAt),
  };
}

/**
 * Group joined rows into customer tenders, one entry per `dedupeGroup`. The
 * richest member fronts the group; every member's source link is kept.
 */
function groupTenders(rows: JoinedRow[]): CustomerTender[] {
  const groups = new Map<string, JoinedRow[]>();
  for (const row of rows) {
    const key = groupKeyFor(row.tender);
    const bucket = groups.get(key);
    if (bucket) bucket.push(row);
    else groups.set(key, [row]);
  }
  const tenders: CustomerTender[] = [];
  for (const [key, members] of groups) {
    const canonical = members.reduce((best, candidate) => {
      const delta = completeness(candidate.tender) - completeness(best.tender);
      if (delta > 0) return candidate;
      if (delta === 0 && candidate.tender.id < best.tender.id) return candidate;
      return best;
    }, members[0]);
    tenders.push(toCustomerTender(canonical, members, key));
  }
  return tenders;
}

function distinct(values: (string | null)[]): string[] {
  const set = new Set<string>();
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) set.add(trimmed);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

/** Build the filter facets from the whole catalogue, so the list can be narrowed. */
function buildFacets(tenders: CustomerTender[]): TenderDeskOverview["facets"] {
  return {
    countries: distinct(tenders.map((tender) => tender.countryCode)),
    industries: distinct(tenders.map((tender) => tender.industry)),
    tenderTypes: distinct(tenders.map((tender) => tender.tenderType)),
    statuses: TENDER_STATUSES,
  };
}

/**
 * Order rows newest-first by publication instant, then by id — matching the
 * `orderBy(desc(publishedAt), desc(id))` the desk reads with, so the in-memory
 * merge of the coverage and volume passes preserves that order (a missing
 * publication instant sorts last, as `desc` places a SQL NULL).
 */
function compareByPublishedDesc(a: TenderRowShape, b: TenderRowShape): number {
  const aTime = a.publishedAt ? new Date(a.publishedAt).getTime() : Number.NEGATIVE_INFINITY;
  const bTime = b.publishedAt ? new Date(b.publishedAt).getTime() : Number.NEGATIVE_INFINITY;
  if (aTime !== bTime) return bTime - aTime;
  return b.id - a.id;
}

/**
 * Read the customer-facing tender catalogue. Returns only real ingested tenders
 * grouped by dedupe group, most recently published first.
 *
 * The selection is per-country-fair: a coverage pass takes the newest
 * {@link TENDER_DESK_PER_COUNTRY_ROWS} tenders from every country so no country
 * is crowded off the desk by a few high-volume portals, then a volume pass fills
 * the remaining budget (up to {@link TENDER_DESK_MAX_ROWS}) with the newest
 * tenders overall, without repeating a tender already chosen by the coverage
 * pass.
 */
export async function getTenderDeskOverview(): Promise<TenderDeskOverview> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  const joinedSelection = {
    tender: listTenderColumns,
    sourceKey: tenderSources.key,
    sourceLabel: tenderSources.label,
    sourceKind: tenderSources.kind,
  };

  // Coverage pass: rank tenders within each country and keep the newest
  // TENDER_DESK_PER_COUNTRY_ROWS of them, so every country is represented.
  const ranked = db
    .select({
      id: tenders.id,
      rowNumber: sql<number>`row_number() over (partition by ${tenders.countryCode} order by ${tenders.publishedAt} desc, ${tenders.id} desc)`.as(
        "rowNumber",
      ),
    })
    .from(tenders)
    .as("ranked");

  const coverageIds = (
    await db.select({ id: ranked.id }).from(ranked).where(lte(ranked.rowNumber, TENDER_DESK_PER_COUNTRY_ROWS))
  ).map((row) => row.id);

  const coverageRows: JoinedRow[] = coverageIds.length
    ? await db
        .select(joinedSelection)
        .from(tenders)
        .innerJoin(tenderSources, eq(tenders.sourceId, tenderSources.id))
        .where(inArray(tenders.id, coverageIds))
    : [];

  // Volume pass: the newest tenders overall, filling the rest of the budget.
  const volumeRows: JoinedRow[] = await db
    .select(joinedSelection)
    .from(tenders)
    .innerJoin(tenderSources, eq(tenders.sourceId, tenderSources.id))
    .orderBy(desc(tenders.publishedAt), desc(tenders.id))
    .limit(TENDER_DESK_MAX_ROWS);

  // Coverage rows are taken first (so every country survives), then the newest
  // overall up to the cap, never repeating a tender the coverage pass chose.
  const seen = new Set<number>();
  const rows: JoinedRow[] = [];
  for (const row of coverageRows) {
    if (seen.has(row.tender.id)) continue;
    seen.add(row.tender.id);
    rows.push(row);
  }
  for (const row of volumeRows) {
    if (rows.length >= TENDER_DESK_MAX_ROWS) break;
    if (seen.has(row.tender.id)) continue;
    seen.add(row.tender.id);
    rows.push(row);
  }
  rows.sort((a, b) => compareByPublishedDesc(a.tender, b.tender));

  const deskTenders = groupTenders(rows);
  return {
    tenders: deskTenders,
    facets: buildFacets(deskTenders),
    total: deskTenders.length,
    truncated: rows.length >= TENDER_DESK_MAX_ROWS,
    generatedAt: new Date().toISOString(),
  };
}

export type TenderDeskHead = {
  tenders: CustomerTender[];
  generatedAt: string;
};

/**
 * The instant head of the desk: the newest {@link TENDER_DESK_HEAD_ROWS}
 * tenders, read with a single index-backed
 * `ORDER BY publishedAt DESC, id DESC LIMIT n` (backed by
 * `tenders_published_id_idx`) so it returns in milliseconds even while the full
 * catalogue is still being read. The customer desk paints these rows
 * immediately and replaces them with {@link getTenderDeskOverview} when it
 * arrives. It is a strict prefix of the ordering the full read uses, so the
 * swap is seamless.
 */
export async function getTenderDeskHead(limit: number = TENDER_DESK_HEAD_ROWS): Promise<TenderDeskHead> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  const rows = await db
    .select({
      tender: listTenderColumns,
      sourceKey: tenderSources.key,
      sourceLabel: tenderSources.label,
      sourceKind: tenderSources.kind,
    })
    .from(tenders)
    .innerJoin(tenderSources, eq(tenders.sourceId, tenderSources.id))
    .orderBy(desc(tenders.publishedAt), desc(tenders.id))
    .limit(Math.max(1, Math.min(TENDER_DESK_MAX_ROWS, Math.floor(limit))));

  return { tenders: groupTenders(rows), generatedAt: new Date().toISOString() };
}

export type TenderDeskCoverage = {
  tenders: CustomerTender[];
  generatedAt: string;
};

/**
 * The per-country coverage of the desk: the newest
 * {@link TENDER_DESK_PER_COUNTRY_ROWS} tenders from every country, in one
 * bounded, index-backed read. The customer desk paints these first — so every
 * country is represented the moment the menu opens — then streams the rest of
 * the catalogue in pages. It is exactly the coverage pass
 * {@link getTenderDeskOverview} runs, so nothing here changes what the customer
 * ultimately sees; it only lets the desk show it sooner.
 */
export async function getTenderDeskCoverage(): Promise<TenderDeskCoverage> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  // Rank tenders within each country, backed by the
  // `tenders_country_published_id_idx` covering index, and keep the newest
  // TENDER_DESK_PER_COUNTRY_ROWS of each, so every country is represented
  // without a full-table sort.
  const ranked = db
    .select({
      id: tenders.id,
      rowNumber: sql<number>`row_number() over (partition by ${tenders.countryCode} order by ${tenders.publishedAt} desc, ${tenders.id} desc)`.as(
        "rowNumber",
      ),
    })
    .from(tenders)
    .as("ranked");

  const coverageIds = (
    await db.select({ id: ranked.id }).from(ranked).where(lte(ranked.rowNumber, TENDER_DESK_PER_COUNTRY_ROWS))
  ).map((row) => row.id);
  if (!coverageIds.length) return { tenders: [], generatedAt: new Date().toISOString() };

  const rows: JoinedRow[] = await db
    .select({
      tender: listTenderColumns,
      sourceKey: tenderSources.key,
      sourceLabel: tenderSources.label,
      sourceKind: tenderSources.kind,
    })
    .from(tenders)
    .innerJoin(tenderSources, eq(tenders.sourceId, tenderSources.id))
    .where(inArray(tenders.id, coverageIds))
    .orderBy(desc(tenders.publishedAt), desc(tenders.id))
    .limit(TENDER_DESK_MAX_ROWS);

  return { tenders: groupTenders(rows), generatedAt: new Date().toISOString() };
}

export type TenderDeskPage = {
  tenders: CustomerTender[];
  /** The next offset to request, or null once the catalogue is exhausted. */
  nextOffset: number | null;
  generatedAt: string;
};

/**
 * One incremental page of the customer catalogue, in the same newest-first
 * order the full read uses. The client requests the pages back to back, painting
 * each one as it arrives, so rows appear continuously and the summary counts
 * climb instead of waiting for the whole catalogue. `nextOffset` is null once
 * the end is reached (or the {@link TENDER_DESK_MAX_ROWS} ceiling is hit), which
 * is how the client knows to stop.
 *
 * The page is bounded by {@link TENDER_DESK_PAGE_ROWS} and read with a single
 * index-backed `ORDER BY publishedAt DESC, id DESC LIMIT n OFFSET m` (backed by
 * `tenders_published_id_idx`), so each request is cheap regardless of the
 * catalogue size.
 */
export async function getTenderDeskPage(input: { offset: number; limit?: number }): Promise<TenderDeskPage> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  const offset = Math.max(0, Math.min(TENDER_DESK_MAX_ROWS, Math.floor(Number(input.offset) || 0)));
  const limit = Math.max(
    1,
    Math.min(TENDER_DESK_PAGE_ROWS, Math.floor(Number(input.limit) || TENDER_DESK_PAGE_ROWS)),
  );

  const rows: JoinedRow[] = await db
    .select({
      tender: listTenderColumns,
      sourceKey: tenderSources.key,
      sourceLabel: tenderSources.label,
      sourceKind: tenderSources.kind,
    })
    .from(tenders)
    .innerJoin(tenderSources, eq(tenders.sourceId, tenderSources.id))
    .orderBy(desc(tenders.publishedAt), desc(tenders.id))
    .limit(limit)
    .offset(offset);

  const consumed = offset + rows.length;
  const nextOffset = rows.length < limit || consumed >= TENDER_DESK_MAX_ROWS ? null : consumed;

  return { tenders: groupTenders(rows), nextOffset, generatedAt: new Date().toISOString() };
}

export type TenderDeskSnapshot = {
  /** Content token for the catalogue; changes when a tender is added or edited. */
  version: string;
  generatedAt: string;
  /** The bounded browser-memory window (empty when `notModified`). */
  tenders: CustomerTender[];
  /** True when the catalogue holds more rows than the window returned. */
  truncated: boolean;
  /** True when the caller's version already matches — the window is unchanged. */
  notModified: boolean;
};

/** How long a computed catalogue version is reused before it is recomputed. */
const CATALOGUE_VERSION_TTL_MS = 60_000;

let catalogueVersionMemo: { version: string; at: number } | null = null;

/**
 * A cheap content token for the customer catalogue. It only changes when a
 * tender is added or edited — `max(id)` catches inserts, `max(updatedAt)`
 * catches edits and administrator corrections — so the browser can tell whether
 * its cached window is still current with a single bounded query instead of
 * re-reading the whole catalogue. The result is memoised for a minute, so the
 * desk's background beat costs at most one cheap read a minute however many
 * customers are connected.
 */
export async function getTenderCatalogueVersion(): Promise<string> {
  const now = Date.now();
  if (catalogueVersionMemo && now - catalogueVersionMemo.at < CATALOGUE_VERSION_TTL_MS) {
    return catalogueVersionMemo.version;
  }
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db
    .select({
      maxId: sql<number>`coalesce(max(${tenders.id}), 0)`,
      maxUpdatedAt: sql<number | null>`unix_timestamp(max(${tenders.updatedAt}))`,
    })
    .from(tenders);
  const row = rows[0];
  const version = `t${row?.maxId ?? 0}.${row?.maxUpdatedAt ?? 0}`;
  catalogueVersionMemo = { version, at: now };
  return version;
}

/** How long a compiled browser-memory window is reused before it is rebuilt. */
const SNAPSHOT_TTL_MS = 5 * 60_000;

let snapshotMemo: { version: string; at: number; snapshot: TenderDeskSnapshot } | null = null;

/**
 * The browser-memory window of the customer catalogue: the newest
 * {@link TENDER_DESK_SNAPSHOT_ROWS} tenders plus the catalogue version. The desk
 * loads this once into the browser (IndexedDB) so re-opening the menu paints
 * instantly from local memory; it then streams the remainder live. When the
 * caller already holds `version`, `notModified` is returned with no rows, so a
 * browser that is already current pays only the version query — never a fresh
 * catalogue read — which is what keeps the desk cheap for the server too.
 */
export async function getTenderDeskSnapshot(
  input: { version?: string; limit?: number } = {},
): Promise<TenderDeskSnapshot> {
  const version = await getTenderCatalogueVersion();
  if (input.version && input.version === version) {
    return { version, generatedAt: new Date().toISOString(), tenders: [], truncated: false, notModified: true };
  }
  const now = Date.now();
  if (snapshotMemo && snapshotMemo.version === version && now - snapshotMemo.at < SNAPSHOT_TTL_MS) {
    return snapshotMemo.snapshot;
  }
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const limit = Math.max(
    1,
    Math.min(TENDER_DESK_SNAPSHOT_ROWS, Math.floor(Number(input.limit) || TENDER_DESK_SNAPSHOT_ROWS)),
  );
  const rows: JoinedRow[] = await db
    .select({
      tender: listTenderColumns,
      sourceKey: tenderSources.key,
      sourceLabel: tenderSources.label,
      sourceKind: tenderSources.kind,
    })
    .from(tenders)
    .innerJoin(tenderSources, eq(tenders.sourceId, tenderSources.id))
    .orderBy(desc(tenders.publishedAt), desc(tenders.id))
    .limit(limit);
  const snapshot: TenderDeskSnapshot = {
    version,
    generatedAt: new Date().toISOString(),
    tenders: groupTenders(rows),
    truncated: rows.length >= limit,
    notModified: false,
  };
  snapshotMemo = { version, at: now, snapshot };
  return snapshot;
}

/**
 * Read one tender with its full record (long description, documents, every
 * source link in its dedupe group). Returns null when the tender does not exist.
 */
export async function getCustomerTender(tenderId: number): Promise<CustomerTender | null> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  const rows = await db
    .select({
      tender: deskTenderColumns,
      sourceKey: tenderSources.key,
      sourceLabel: tenderSources.label,
      sourceKind: tenderSources.kind,
    })
    .from(tenders)
    .innerJoin(tenderSources, eq(tenders.sourceId, tenderSources.id))
    .where(eq(tenders.id, tenderId))
    .limit(1);

  const target = rows[0];
  if (!target) return null;

  // Collect the whole dedupe group so the detail view lists every source link.
  let members = rows;
  const dedupe = target.tender.dedupeGroup;
  if (dedupe && dedupe.length) {
    members = await db
      .select({
        tender: deskTenderColumns,
        sourceKey: tenderSources.key,
        sourceLabel: tenderSources.label,
        sourceKind: tenderSources.kind,
      })
      .from(tenders)
      .innerJoin(tenderSources, eq(tenders.sourceId, tenderSources.id))
      .where(eq(tenders.dedupeGroup, dedupe))
      .limit(TENDER_DESK_MAX_ROWS);
    if (!members.some((member) => member.tender.id === target.tender.id)) members = rows;
  }

  const grouped = groupTenders(members);
  return grouped.find((tender) => tender.id === target.tender.id)
    ?? toCustomerTender(target, members, groupKeyFor(target.tender));
}
