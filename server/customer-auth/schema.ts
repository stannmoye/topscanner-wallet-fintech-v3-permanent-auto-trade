import { getRawDbPool } from "../db";

// The customer authenticator (TOTP) table is created by the additive portal
// migration chain (drizzle/0060 + 0061). A host that starts the app from the
// guarded main migrations never runs that chain, so the table can be absent and
// every read/write against it 500s — which is what breaks the customer Account
// Settings authenticator panel and the withdrawal page. This helper repairs the
// table idempotently on boot and on first read, mirroring the support-ticket and
// customer-API schema repair helpers.

const REQUIRED_COLUMNS = [
  ["recoveryCodesHash", "TEXT NULL"],
] as const;

const CREATE_AUTHENTICATOR_TABLE_SQL = `CREATE TABLE IF NOT EXISTS \`customer_totp_authenticators\` (
  \`id\` int NOT NULL AUTO_INCREMENT,
  \`userId\` int NOT NULL,
  \`secretCiphertext\` varchar(512) NULL,
  \`pendingSecretCiphertext\` varchar(512) NULL,
  \`pendingExpiresAt\` timestamp NULL,
  \`confirmedAt\` timestamp NULL,
  \`lastUsedStep\` bigint NOT NULL DEFAULT -1,
  \`recoveryCodesHash\` text NULL,
  \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`customer_totp_user_unique\` (\`userId\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

let schemaReady: Promise<void> | null = null;

async function readColumnNames(pool: NonNullable<Awaited<ReturnType<typeof getRawDbPool>>>) {
  const [rows] = await pool.query<any[]>(
    "SELECT column_name AS columnName FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=?",
    ["customer_totp_authenticators"],
  );
  return new Set(rows.map((row) => String(row.columnName ?? row.COLUMN_NAME ?? "")));
}

/**
 * Repair the additive customer authenticator (TOTP) schema for hosts that start
 * the app without running the separate portal migration tracker.
 */
export function ensureCustomerAuthenticatorSchema(): Promise<void> {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    if (!process.env.DATABASE_URL) return;
    const pool = await getRawDbPool();
    if (!pool) throw new Error("Database connection is unavailable.");

    await pool.query(CREATE_AUTHENTICATOR_TABLE_SQL);

    let present = await readColumnNames(pool);
    for (const [column, definition] of REQUIRED_COLUMNS) {
      if (present.has(column)) continue;
      try {
        await pool.query(`ALTER TABLE \`customer_totp_authenticators\` ADD COLUMN \`${column}\` ${definition}`);
      } catch (error) {
        present = await readColumnNames(pool);
        if (!present.has(column)) throw error;
      }
      present.add(column);
    }

    present = await readColumnNames(pool);
    const missing = REQUIRED_COLUMNS.map(([column]) => column).filter((column) => !present.has(column));
    if (missing.length) {
      throw new Error(`The customer_totp_authenticators table is missing required columns: ${missing.join(", ")}.`);
    }
    console.info("[CustomerAuthenticator] Authenticator schema is ready.");
  })().catch((error) => {
    schemaReady = null;
    const code = String((error as { code?: unknown } | null)?.code ?? "SCHEMA_UNAVAILABLE")
      .replace(/[^A-Z0-9_]/gi, "")
      .slice(0, 40);
    console.error("[CustomerAuthenticator] Could not ensure authenticator schema.", { code: code || "SCHEMA_UNAVAILABLE" });
    throw new Error("Customer authenticator database schema is unavailable. Verify the base migrations and database DDL permissions.");
  });
  return schemaReady;
}
