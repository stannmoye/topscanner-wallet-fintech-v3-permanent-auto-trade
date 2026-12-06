import { getRawDbPool } from "../db";

const REQUIRED_COLUMNS = [
  ["starred", "TINYINT(1) NOT NULL DEFAULT 0"],
  ["firstResponseAt", "TIMESTAMP NULL"],
  ["satisfactionRating", "TINYINT NULL"],
  ["satisfactionComment", "TEXT NULL"],
  ["satisfactionSubmittedAt", "TIMESTAMP NULL"],
] as const;

const CREATE_NOTES_TABLE_SQL = `CREATE TABLE IF NOT EXISTS \`support_ticket_notes\` (
  \`id\` INT NOT NULL AUTO_INCREMENT,
  \`ticketId\` INT NOT NULL,
  \`authorId\` INT NOT NULL,
  \`body\` TEXT NOT NULL,
  \`createdAt\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  KEY \`support_ticket_notes_ticket_idx\` (\`ticketId\`)
) ENGINE=InnoDB`;

const CREATE_CANNED_RESPONSES_TABLE_SQL = `CREATE TABLE IF NOT EXISTS \`support_canned_responses\` (
  \`id\` INT NOT NULL AUTO_INCREMENT,
  \`adminId\` INT NULL,
  \`title\` VARCHAR(120) NOT NULL,
  \`body\` TEXT NOT NULL,
  \`createdAt\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updatedAt\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB`;

let schemaReady: Promise<void> | null = null;

async function readColumnNames(pool: NonNullable<Awaited<ReturnType<typeof getRawDbPool>>>) {
  const [rows] = await pool.query<any[]>(
    "SELECT column_name AS columnName FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=?",
    ["support_tickets"],
  );
  return new Set(rows.map((row) => String(row.columnName ?? row.COLUMN_NAME ?? "")));
}

/**
 * Repair the additive support-ticket schema for hosts that start the app
 * without running the separate portal migration tracker.
 */
export function ensureSupportTicketSchema(): Promise<void> {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    if (!process.env.DATABASE_URL) return;
    const pool = await getRawDbPool();
    if (!pool) throw new Error("Database connection is unavailable.");

    const [tables] = await pool.query<any[]>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=? LIMIT 1",
      ["support_tickets"],
    );
    if (!tables.length) {
      throw new Error("The base support_tickets table is missing; the main database migration must be applied first.");
    }

    let present = await readColumnNames(pool);
    for (const [column, definition] of REQUIRED_COLUMNS) {
      if (present.has(column)) continue;
      try {
        await pool.query(`ALTER TABLE \`support_tickets\` ADD COLUMN \`${column}\` ${definition}`);
      } catch (error) {
        present = await readColumnNames(pool);
        if (!present.has(column)) throw error;
      }
      present.add(column);
    }

    await pool.query(CREATE_NOTES_TABLE_SQL);
    await pool.query(CREATE_CANNED_RESPONSES_TABLE_SQL);

    present = await readColumnNames(pool);
    const missing = REQUIRED_COLUMNS.map(([column]) => column).filter((column) => !present.has(column));
    if (missing.length) {
      throw new Error(`The support_tickets table is missing required columns: ${missing.join(", ")}.`);
    }
    console.info("[SupportTickets] Advanced support schema is ready.");
  })().catch((error) => {
    schemaReady = null;
    const code = String((error as { code?: unknown } | null)?.code ?? "SCHEMA_UNAVAILABLE")
      .replace(/[^A-Z0-9_]/gi, "")
      .slice(0, 40);
    console.error("[SupportTickets] Could not ensure ticket schema.", { code: code || "SCHEMA_UNAVAILABLE" });
    throw new Error("Support ticket database schema is unavailable. Verify the base migrations and database DDL permissions.");
  });
  return schemaReady;
}
