/**
 * Administrator "Edit Content → Customer UI" string catalogue service.
 *
 * The customer UI has no copy dictionary, so the administrator editor cannot
 * list the strings a page shows without help. The customer portal therefore
 * reports a bounded, de-identified set of the static-looking strings it renders
 * per page (see shared/customer-ui-strings.ts and
 * client/src/lib/ui-override-engine.ts). This module owns the durable store: the
 * defensive schema ensure, the report the customer portal performs, and the read
 * the administrator editor uses to offer exact strings.
 *
 * Only de-identified interface copy is stored — numbers, e-mail addresses, URLs
 * and currency values are filtered out before insert, so no customer identity,
 * balance or other personal data is ever catalogued.
 */
import { asc, eq, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { customerUiStrings } from "../drizzle/schema";
import {
  MAX_CATALOG_SEARCH_RESULTS,
  isSearchableCatalogQuery,
  rankCatalogSearch,
  sanitizeCustomerUiStrings,
  type CatalogSearchMatch,
} from "../shared/customer-ui-strings";
import { getDb, getRawDbPool } from "./db";

// ---------------------------------------------------------------------------
// Schema (defensive, memoized)
// ---------------------------------------------------------------------------

const CREATE_STRINGS_SQL = `CREATE TABLE IF NOT EXISTS customer_ui_strings (
  id int NOT NULL AUTO_INCREMENT,
  section varchar(64) NOT NULL,
  stringText varchar(120) NOT NULL,
  seenCount int NOT NULL DEFAULT 1,
  firstSeenAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lastSeenAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY customer_ui_strings_section_text (section, stringText)
) ENGINE=InnoDB`;

let stringsSchemaReady: Promise<void> | null = null;

/** Idempotently ensure the string catalogue table exists (memoized). */
export function ensureCustomerUiStringsSchema(): Promise<void> {
  if (stringsSchemaReady) return stringsSchemaReady;
  stringsSchemaReady = (async () => {
    try {
      if (!process.env.DATABASE_URL) return;
      const pool = await getRawDbPool();
      if (!pool) return;
      await pool.query(CREATE_STRINGS_SQL);
    } catch (error) {
      stringsSchemaReady = null;
      console.error("[CustomerUiStrings] Failed to ensure schema:", error instanceof Error ? error.message : "UnknownError");
    }
  })();
  return stringsSchemaReady;
}

async function requireDb() {
  await ensureCustomerUiStringsSchema();
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Customer UI content editing is temporarily unavailable." });
  return db;
}

function toIso(value: unknown): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function normalizeSection(value: unknown): string {
  return String(value ?? "").trim().slice(0, 64);
}

/** Largest number of strings written in a single statement. */
const UPSERT_CHUNK = 100;

export interface CustomerUiCatalogEntry {
  stringText: string;
  seenCount: number;
  lastSeenAt: string;
}

/**
 * Record the de-identified strings a customer page rendered. Filtering,
 * de-duplication and the per-page cap are enforced by
 * `sanitizeCustomerUiStrings`, so a hostile or buggy client cannot flood the
 * table. Repeated observations only bump a counter; the row text is never
 * changed by a report.
 */
export async function reportCustomerUiStrings(section: unknown, values: unknown): Promise<{ stored: number }> {
  const page = normalizeSection(section);
  if (!page) throw new TRPCError({ code: "BAD_REQUEST", message: "A customer page is required to record its strings." });
  const strings = sanitizeCustomerUiStrings(values);
  if (!strings.length) return { stored: 0 };
  const db = await requireDb();
  for (let index = 0; index < strings.length; index += UPSERT_CHUNK) {
    const chunk = strings.slice(index, index + UPSERT_CHUNK);
    await db
      .insert(customerUiStrings)
      .values(chunk.map((stringText) => ({ section: page, stringText })))
      .onDuplicateKeyUpdate({
        set: {
          seenCount: sql`${customerUiStrings.seenCount} + 1`,
          lastSeenAt: sql`CURRENT_TIMESTAMP`,
        },
      });
  }
  return { stored: strings.length };
}

/** The catalogue for one page, for the administrator editor. */
export async function listCustomerUiStrings(section: unknown): Promise<CustomerUiCatalogEntry[]> {
  const page = normalizeSection(section);
  if (!page) return [];
  const db = await requireDb();
  const rows = await db
    .select()
    .from(customerUiStrings)
    .where(eq(customerUiStrings.section, page))
    .orderBy(asc(customerUiStrings.stringText));
  return rows.map((row) => ({
    stringText: row.stringText,
    seenCount: row.seenCount,
    lastSeenAt: toIso(row.lastSeenAt),
  }));
}

// ---------------------------------------------------------------------------
// Cross-page finder
// ---------------------------------------------------------------------------

/**
 * Largest number of catalogue rows read for one search. The catalogue is
 * bounded by construction (distinct de-identified strings per page), so this
 * only guards against an unexpected table size; ranking is pure (see
 * shared/customer-ui-strings.ts).
 */
const MAX_SEARCH_SCAN = 20000;

/**
 * Search the whole catalogue — every page — for a query, so the administrator
 * editor can prove the copy really exists and on which page before a change is
 * allowed. Results are ranked exact → contains → closest suggestion. A query
 * shorter than the minimum returns nothing rather than scanning.
 */
export async function searchCustomerUiStrings(query: unknown, limit?: number): Promise<CatalogSearchMatch[]> {
  if (!isSearchableCatalogQuery(query)) return [];
  const db = await requireDb();
  const rows = await db
    .select({
      section: customerUiStrings.section,
      stringText: customerUiStrings.stringText,
      seenCount: customerUiStrings.seenCount,
      lastSeenAt: customerUiStrings.lastSeenAt,
    })
    .from(customerUiStrings)
    .limit(MAX_SEARCH_SCAN);
  const candidates = rows.map((row) => ({
    section: row.section,
    stringText: row.stringText,
    seenCount: row.seenCount,
    lastSeenAt: toIso(row.lastSeenAt),
  }));
  return rankCatalogSearch(query, candidates, typeof limit === "number" ? limit : MAX_CATALOG_SEARCH_RESULTS);
}
