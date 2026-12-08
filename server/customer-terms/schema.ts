import { getRawDbPool } from "../db";

// The customer's Terms & Conditions acceptance is versioned on the
// `customer_controls` table (additive portal migration
// `drizzle/0150_customer_terms_acceptance.sql`). A host that starts the app from
// the guarded main migration chain never runs that additive portal migration, so
// the columns can be absent and every read/write against them 500s. Because the
// first-login gate must never open the portal when the acceptance cannot be
// read, a missing column silently turned into "portal granted". This helper
// repairs the columns idempotently on boot and on first read, mirroring the
// authenticator / support-ticket / customer-API schema repair helpers.

const TABLE = "customer_controls";

const REQUIRED_COLUMNS = [
  ["termsAcceptedVersion", "varchar(40) NOT NULL DEFAULT ''"],
  ["termsAcceptedAt", "timestamp NULL"],
  ["termsDeclinedAt", "timestamp NULL"],
] as const;

let schemaReady: Promise<void> | null = null;

async function readColumnNames(pool: NonNullable<Awaited<ReturnType<typeof getRawDbPool>>>) {
  const [rows] = await pool.query<any[]>(
    "SELECT column_name AS columnName FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=?",
    [TABLE],
  );
  return new Set(rows.map((row) => String(row.columnName ?? row.COLUMN_NAME ?? "")));
}

async function tableExists(pool: NonNullable<Awaited<ReturnType<typeof getRawDbPool>>>) {
  const [rows] = await pool.query<any[]>(
    "SELECT table_name AS tableName FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?",
    [TABLE],
  );
  return rows.length > 0;
}

/**
 * Repair the additive Terms & Conditions acceptance columns for hosts that start
 * the app without running the separate portal migration tracker, so the
 * first-login gate can always read (and therefore always enforce) the recorded
 * acceptance.
 */
export function ensureCustomerTermsSchema(): Promise<void> {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    if (!process.env.DATABASE_URL) return;
    const pool = await getRawDbPool();
    if (!pool) throw new Error("Database connection is unavailable.");

    if (!(await tableExists(pool))) {
      throw new Error(
        "The customer_controls table is missing. Apply the base migrations before enabling the customer Terms & Conditions gate.",
      );
    }

    let present = await readColumnNames(pool);
    for (const [column, definition] of REQUIRED_COLUMNS) {
      if (present.has(column)) continue;
      try {
        await pool.query(`ALTER TABLE \`${TABLE}\` ADD COLUMN \`${column}\` ${definition}`);
      } catch (error) {
        present = await readColumnNames(pool);
        if (!present.has(column)) throw error;
      }
      present.add(column);
    }

    present = await readColumnNames(pool);
    const missing = REQUIRED_COLUMNS.map(([column]) => column).filter((column) => !present.has(column));
    if (missing.length) {
      throw new Error(`The ${TABLE} table is missing required Terms columns: ${missing.join(", ")}.`);
    }
    console.info("[CustomerTerms] Terms acceptance schema is ready.");
  })().catch((error) => {
    schemaReady = null;
    const code = String((error as { code?: unknown } | null)?.code ?? "SCHEMA_UNAVAILABLE")
      .replace(/[^A-Z0-9_]/gi, "")
      .slice(0, 40);
    console.error("[CustomerTerms] Could not ensure terms acceptance schema.", { code: code || "SCHEMA_UNAVAILABLE" });
    throw new Error(
      "Customer Terms & Conditions database schema is unavailable. Verify the base migrations and database DDL permissions.",
    );
  });
  return schemaReady;
}
