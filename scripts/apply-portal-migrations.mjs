import { createHash } from "node:crypto";
import mysql from "mysql2/promise";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyPortalMigrationRecord } from "./portal-migration-tracker.mjs";
import { executeCompatibleMigrationSql } from "./mysql-compatible-migration-sql.mjs";
import { assertWorkerSchemaContracts } from "./worker-schema-contracts.mjs";
import { ensureMiningCustomerPackageSchema } from "./mining-customer-package-schema.mjs";
import { ensureMiningPackageThemeSchema } from "./mining-package-theme-schema.mjs";
import { ensureVisitorAnalyticsSchema } from "./analytics-schema.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required. Load the private application environment before running portal migrations.");
}

const migrationFiles = [
  "0033_kyc_v2.sql",
  "0034_email_notifications.sql",
  "0035_default_portal_accounts.sql",
  "0036_crypto_mining_portal.sql",
  "0037_coinki_token_configuration.sql",
  "0038_mining_admin_package_grants.sql",
  "0043_wallet_minor_units_bigint.sql",
  "0051_advanced_auto_trading.sql",
  "0052_delivery_diagnostics.sql",
  "0053_manual_settlement_lifecycle.sql",
  "0054_notification_event_idempotency.sql",
  "0055_notification_campaign_delivery_tracking.sql",
  "0056_support_ticket_assignment.sql",
  "0057_notification_history_pagination.sql",
  "0058_withdrawable_notification_campaigns.sql",
  "0059_manual_payout_requests.sql",
  "0060_customer_totp_authenticators.sql",
  "0061_customer_totp_recovery_codes.sql",
  "0062_privacy_center.sql",
  "0063_privacy_notice_html.sql",
  "0064_remove_auto_trade_inherit.sql",
  "0065_remove_obsolete_auto_trade_limits.sql",
  "0066_remove_unused_customer_daily_trade_limit.sql",
  "0067_trade_settlement_reference_claims.sql",
  "0068_trade_realized_profit_accounting.sql",
  "0069_trading_package_activation.sql",
  "0070_local_scheduled_jobs.sql",
  "0071_trade_allocation_pause.sql",
  "0076_trading_admin_policy_read_repair.sql",
  "0077_trading_package_catalogue_schema_repair.sql",
  "0078_trading_customer_package_subscription_repair.sql",
  "0079_trade_settlement_timing_schema_repair.sql",
  "0080_qualifying_admin_deposit_attribution.sql",
  "0081_trading_tier_policy_alignment.sql",
  "0082_trading_tier_qualification_jobs.sql",
  "0083_trading_opportunity_worker_indexes.sql",
  "0084_worker_health_registry.sql",
  "0085_trade_settlement_schema_reconciliation.sql",
  "0086_trading_popup_policy_snapshots.sql",
  "0087_trading_opportunity_execution_leases.sql",
  "0088_trading_package_policy_schema_reconciliation.sql",
  "0089_trading_popup_policy_ranges.sql",
  "0090_trading_company_spotlight_rotation.sql",
  "0091_trading_popup_trade_snapshots.sql",
  "0092_trading_trade_wallet_funding_plan_snapshot.sql",
  "0093_admin_wallet_adjustment_idempotency.sql",
  "0094_trading_policy_duration_bounds_nullable.sql",
  "0095_fx_snapshot_source_timestamp_precision.sql",
  "0096_trade_settlement_review_timestamp.sql",
  "0097_trading_daily_execution_attempt_accounting.sql",
  "0099_trading_global_timing_policy_version.sql",
  "0100_global_trade_master_controls.sql",
  // Creates or migrates the manual payout request lifecycle table onto the
  // confirming/processing -> completed/declined vocabulary. Idempotent and additive.
  "0117_manual_payout_lifecycle.sql",
  // Enables the per-customer withdrawal flag for every existing account so no
  // stored record can leave customer withdrawals disabled. Idempotent/additive.
  "0118_customer_withdrawals_unrestricted.sql",
  // Customer API v1 access-governance tables (scoped API keys, signed webhook
  // endpoints/deliveries, write idempotency, request audit). Idempotent/additive
  // (CREATE TABLE IF NOT EXISTS), so it is safe to replay.
  "0120_customer_api_v1.sql",
  // Per-customer API access policy (enable/disable, default rate limit, scope
  // ceiling). Idempotent/additive (CREATE TABLE IF NOT EXISTS).
  "0121_customer_api_settings.sql",
  // Administrator "Publish" command centre — customer-facing information pages,
  // their versioned blocks/theme and the append-only content audit trail.
  // Idempotent/additive (CREATE TABLE IF NOT EXISTS), safe to replay.
  "0141_content_publishing.sql",
  // Crypto deposits (BTC / ETH / USDT) — permanent per-customer watch-only
  // deposit addresses, the derivation counters, the detected-deposit queue and
  // the append-only audit trail. Idempotent/additive, safe to replay.
  "0142_crypto_deposits.sql",
  // Administrator "Edit Content → Customer UI" search/replace rules applied to
  // the live customer portal DOM. Idempotent/additive, safe to replay.
  "0144_customer_ui_overrides.sql",
  // Bounded, de-identified catalogue of the static strings each customer page
  // renders, so the administrator editor can target an exact string.
  // Idempotent/additive, safe to replay.
  "0145_customer_ui_strings.sql",
  // Administrator "Theme Colors" per-theme customer-portal colour overrides
  // (semantic design tokens, then region rules). Idempotent/additive, safe to replay.
  "0146_theme_color_overrides.sql",
  // Advanced support-ticket workspace: administrator triage flag / first-response
  // timestamp / customer satisfaction columns, plus administrator-only internal
  // notes and reusable reply templates. Idempotent/additive, safe to replay.
  "0147_support_ticket_advanced.sql",
  // Self-registration email-confirmation gate: a `registrationVerified` column on
  // customer_controls defaulting to 1 (verified). Only self-registered accounts are
  // written as 0 until they confirm the emailed 6-digit code. Idempotent/additive.
  "0148_registration_email_verification.sql",
  // Customer Google / Microsoft sign-in: durable links from a provider's stable
  // subject to the owning customer account, so social sign-in resolves to one
  // account instead of duplicating an existing email/password account.
  // Idempotent/additive, safe to replay.
  "0149_customer_social_identities.sql",
  // First-login Terms & Conditions acceptance: the version a customer accepted
  // (plus accepted/declined timestamps) on customer_controls. Empty version
  // means nothing accepted yet, so the gate is shown once per version.
  // Idempotent/additive, safe to replay.
  "0150_customer_terms_acceptance.sql",
  // Custody-free external-wallet links (BANK / CRYPTO / EWALLET) and their
  // append-only audit trail. Declared in drizzle/schema.ts and required by the
  // installer's worker-schema verification. Idempotent/additive
  // (CREATE TABLE IF NOT EXISTS), safe to replay.
  "0160_customer_external_wallets.sql",
  // 0101/0102 are canonical Drizzle-journal migrations. They must not be
  // replayed by this legacy portal tracker after guarded-main-migrate.
];
// These tables are schema-baseline indicators for first-time portal migration tracking.
// Some also belong to the main Drizzle chain; none of them alone proves that a
// particular portal migration has been fully applied without a trusted tracker record.
const targetTables = [
  "kyc_settings", "kyc_profiles", "password_reset_tokens", "admin_email_messages",
  "mining_economics_versions", "mining_packages", "mining_customer_packages", "payout_requests", "customer_totp_authenticators",
  "privacy_policy_versions", "privacy_requests", "privacy_request_events", "privacy_audit_events",
  "content_pages", "content_page_versions", "content_audit_events",
  "crypto_deposit_addresses", "crypto_deposit_derivation_counters", "crypto_deposits", "crypto_deposit_audit_events",
  "customer_ui_overrides", "customer_ui_strings", "v5_theme_color_overrides",
];
const baselineReviewed = process.argv.includes("--baseline-reviewed");
// The installer sets this only for a brand-new database whose schema was built
// by this same run's main migration chain (guarded-main-migrate.mjs). That chain
// legitimately pre-creates a subset of the baseline tables below through its
// idempotent reconciliations, so their presence must not be mistaken for an
// untracked, imported portal schema. In that case the tracked runner applies the
// (additive, replay-safe) portal migrations and records each one normally.
const freshInstall = process.env.ARBITRADE_FRESH_INSTALL === "1";

// Migrations whose statements are pure width-widening `ALTER TABLE ... MODIFY
// COLUMN ... BIGINT` operations with no other side effect. Every statement is
// idempotent (re-widening an already-widened column is a no-op), so a run that
// was interrupted part way — the classic "MySQL committed some DDL, then failed"
// case — can be safely replayed without duplicating or damaging the columns it
// already changed. This lets the runner recover a partially executed 0043
// instead of dead-ending on the tracker's generic failed/started stop. Keep this
// list to files whose re-application is provably side-effect free.
const replaySafeMigrations = new Set(["0043_wallet_minor_units_bigint.sql"]);

// Columns the authoritative main migration chain has retired. The portal chain
// replays legacy files after the main chain, so a file that once ADDed one of
// these columns (0051, 0088) would otherwise re-create retired schema on every
// fresh install. 0154_retire_dormant_tier_policy_controls.sql drops them from
// opportunity_package_policies because no runtime path reads them; passing this
// list lets the executor skip those clauses and keep the retirement intact.
const retiredColumns = new Set([
  "opportunity_package_policies.popupDisplayTargetSeconds",
  "opportunity_package_policies.maxDeliveryAttempts",
  "opportunity_package_policies.maxSuccessfulTradesPerDay",
  "opportunity_package_policies.maxConcurrentActiveTrades",
  "opportunity_package_policies.closePolicy",
]);
let url;
try {
  url = new URL(databaseUrl);
} catch {
  console.error("DATABASE_URL is malformed. Check private configuration; its value is not displayed.");
  process.exit(1);
}
if (!["mysql:", "mariadb:"].includes(url.protocol) || !url.pathname.replace(/^\/+/, "")) {
  console.error("DATABASE_URL must identify a MySQL/MariaDB database. No portal migrations were run.");
  process.exit(1);
}
if (url.protocol === "mariadb:") url.protocol = "mysql:";
url.searchParams.set("multipleStatements", "true");
url.searchParams.set("timezone", "Z");
let databaseName;
let databaseUser;
let databasePassword;
try {
  databaseName = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  databaseUser = decodeURIComponent(url.username);
  databasePassword = decodeURIComponent(url.password);
} catch {
  console.error("DATABASE_URL contains malformed database-name or credential encoding. The configured value is not displayed.");
  process.exit(1);
}
let connection;
try {
  connection = await mysql.createConnection({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: databaseUser,
    password: databasePassword,
    database: databaseName,
    ssl: url.searchParams.get("ssl") === "true" ? {} : undefined,
    // Portal migration files contain multiple trusted SQL statements; set the mysql2 option explicitly.
    multipleStatements: true,
    connectTimeout: 10000,
  });
} catch (error) {
  const errorCode = String(error?.code || "UNAVAILABLE").replace(/[^A-Z0-9_]/gi, "").slice(0, 40);
  console.error(`Could not connect to the configured portal database (code: ${errorCode || "UNAVAILABLE"}). Check private connection settings; credentials are not displayed.`);
  process.exit(1);
}

async function tableExists(tableName) {
  const [rows] = await connection.query(
    "SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=? LIMIT 1",
    [tableName],
  );
  return rows.length > 0;
}

async function getMigrationSql(filename) {
  return readFile(resolve(root, "drizzle", filename), "utf8");
}

function checksum(content) {
  return createHash("sha256").update(content).digest("hex");
}

try {
  const trackerExisted = await tableExists("portal_schema_migrations");
  if (!trackerExisted) {
    const [targetRows] = await connection.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN (" +
        targetTables.map(() => "?").join(",") + ")",
      targetTables,
    );
    if (baselineReviewed && targetRows.length === 0) {
      throw new Error("--baseline-reviewed requires existing portal schema objects. For a fresh schema, omit this flag and let the tracked runner apply migrations.");
    }
    if (targetRows.length > 0 && !baselineReviewed && !freshInstall) {
      throw new Error(
        "Existing portal schema objects were found but no per-file tracker exists. No migration SQL was run and no tracker table was created. " +
        "Review each migration against the actual schema and data, take a restorable backup, then rerun with " +
        "--baseline-reviewed only after confirming that every listed migration is already represented in this database. " +
        "Detected: " + targetRows.map((row) => row.table_name).join(", "),
      );
    }
    if (targetRows.length > 0 && freshInstall && !baselineReviewed) {
      console.log(
        "Fresh install: " + targetRows.length + " portal baseline table(s) were created by the main migration chain in this same run. " +
        "The tracked runner will apply the portal migrations and record each one.",
      );
    }
  }

  await connection.query(`
    CREATE TABLE IF NOT EXISTS portal_schema_migrations (
      migrationName VARCHAR(160) NOT NULL PRIMARY KEY,
      checksum CHAR(64) NOT NULL,
      status VARCHAR(32) NOT NULL,
      startedAt TIMESTAMP NULL,
      appliedAt TIMESTAMP NULL,
      errorCode VARCHAR(80) NULL,
      detailsJson JSON NULL,
      createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX portal_schema_migrations_status_idx (status, updatedAt)
    ) ENGINE=InnoDB
  `);

  if (!trackerExisted) {
    if (baselineReviewed) {
      for (const filename of migrationFiles) {
        const sql = await getMigrationSql(filename);
        await connection.execute(
          "INSERT INTO portal_schema_migrations (migrationName,checksum,status,detailsJson) VALUES (?,?,?,?)",
          [filename, checksum(sql), "baseline_confirmed", JSON.stringify({ method: "operator-confirmed baseline", note: "The tool does not independently prove historical application." })],
        );
      }
      console.log("Recorded an operator-confirmed baseline for the listed portal migrations. No migration SQL was executed.");
      console.log("This is an administrative assertion, not automatic schema verification.");
      process.exitCode = 0;
      // Keep the connection cleanup in the finally block.
      throw Object.assign(new Error("BASELINE_RECORDED"), { baselineRecorded: true });
    }
  } else if (baselineReviewed) {
    throw new Error("--baseline-reviewed is only valid when portal_schema_migrations does not already exist. No changes to migration records were made.");
  }

  for (const filename of migrationFiles) {
    const sql = await getMigrationSql(filename);
    const fileChecksum = checksum(sql);
    const [rows] = await connection.execute(
      "SELECT checksum,status FROM portal_schema_migrations WHERE migrationName=?",
      [filename],
    );
    const record = rows[0];
    const replaySafe = replaySafeMigrations.has(filename);
    const classification = classifyPortalMigrationRecord(record, fileChecksum, { replaySafe });
    if (classification.action === "skip") {
      console.log(`Skipping ${filename}: ${classification.reason}`);
      continue;
    }
    if (classification.action !== "run") {
      throw new Error(`${filename}: ${classification.reason} No SQL was executed for this migration. Inspect the database and migration file manually before recovery.`);
    }
    if (record && replaySafe) {
      console.log(`Recovering ${filename}: ${classification.reason}`);
    }

    // Upsert the in-progress record so an interrupted replay-safe migration can
    // be re-run without hitting the migrationName primary key.
    await connection.execute(
      "INSERT INTO portal_schema_migrations (migrationName,checksum,status,startedAt,errorCode,detailsJson) VALUES (?,?,?,?,NULL,?) " +
        "ON DUPLICATE KEY UPDATE checksum=VALUES(checksum),status=VALUES(status),startedAt=VALUES(startedAt),appliedAt=NULL,errorCode=NULL,detailsJson=VALUES(detailsJson)",
      [filename, fileChecksum, "started", new Date(), JSON.stringify({ runner: "scripts/apply-portal-migrations.mjs" })],
    );

    try {
      await executeCompatibleMigrationSql(connection, sql, {
        // The portal chain replays legacy migrations AFTER the authoritative
        // main migration chain. That chain now retires tables some of these
        // legacy files still reference (for example 0154 drops
        // customer_opportunity_rules, which 0043 widens). A reference to a
        // table the main chain removed is not an error: there is nothing left
        // to alter. Skip it and keep the install moving instead of failing the
        // whole run with ER_NO_SUCH_TABLE. The main chain keeps this off so a
        // genuinely missing table still fails loudly.
        skipMissingTables: true,
        // Same idea at the column level: skip clauses that target a column the
        // main chain has retired, so a replayed file cannot resurrect it.
        skipColumns: retiredColumns,
        onSkip: ({ label }) =>
          console.log(`Skipping ${label}: this object was retired by the main migration chain or does not exist in this schema.`),
      });
      if (filename === "0037_coinki_token_configuration.sql") {
        const { migrateMiningTokenToCki } = await import("./migrate-mining-token-to-cki.mjs");
        await migrateMiningTokenToCki(connection);
      }
      await connection.execute(
        "UPDATE portal_schema_migrations SET status='applied',appliedAt=?,errorCode=NULL WHERE migrationName=?",
        [new Date(), filename],
      );
      console.log(`Applied and recorded ${filename}`);
    } catch (error) {
      const errorCode = String(error?.code || "UNKNOWN").replace(/[^A-Z0-9_]/gi, "").slice(0, 80);
      await connection.execute(
        "UPDATE portal_schema_migrations SET status='failed',errorCode=? WHERE migrationName=?",
        [errorCode || "UNKNOWN", filename],
      ).catch(() => {});
      console.error(`Migration ${filename} failed (code: ${errorCode || "UNKNOWN"}).`);
      console.error("MySQL may have committed some DDL before the failure. This migration is marked failed and will not be automatically rerun.");
      throw new Error("Portal migration failed; use the sanitized migration code above and complete manual recovery review before retrying.");
    }
  }
  const miningCustomerPackageSchema = await ensureMiningCustomerPackageSchema(connection, { required: true });
  console.log(`[portal-migrate] ${miningCustomerPackageSchema.repaired ? "Repaired and verified" : "Verified"} mining_customer_packages.acquisitionType.`);
  const miningPackageThemeSchema = await ensureMiningPackageThemeSchema(connection, { required: true });
  console.log(`[portal-migrate] ${miningPackageThemeSchema.repaired ? "Repaired and verified" : "Verified"} mining_package_versions.themeKey.`);
  const visitorAnalyticsSchema = await ensureVisitorAnalyticsSchema(connection, { required: true });
  console.log(`[portal-migrate] ${visitorAnalyticsSchema.repaired ? "Created and verified" : "Verified"} site_analytics_events.`);
  const verified = await assertWorkerSchemaContracts(connection);
  console.log(`[portal-migrate] PASS: verified ${verified.checkedTables} worker-critical table contracts after portal migrations.`);
} catch (error) {
  if (error?.baselineRecorded) {
    // Expected control flow after writing the explicit baseline.
  } else {
    const safeMessage = error && typeof error.message === "string" && !error.code
      ? error.message
      : "Portal migration runner stopped after an unexpected database or file error. Review the sanitized diagnostics above and complete manual recovery before retrying.";
    console.error(safeMessage);
    process.exitCode = 1;
  }
} finally {
  await connection.end();
}
