import { createHash } from "node:crypto";
import { config } from "dotenv";
import mysql from "mysql2/promise";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyMigrationTracker } from "./migration-recovery-utils.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
config({ path: resolve(root, ".env"), override: false });
const rawDatabaseUrl = process.env.DATABASE_URL;
if (!rawDatabaseUrl) {
  console.error("Migration recovery diagnostics require DATABASE_URL in the private .env file.");
  process.exit(2);
}

const journalPath = resolve(root, "drizzle/meta/_journal.json");
const portalMigrationFiles = [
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
  // 0098_enable_automatic_financial_execution.sql is intentionally absent:
  // migration 0112 permanently supersedes it, and the forward migrations own the
  // enabled automatic financial execution state.
  "0099_trading_global_timing_policy_version.sql",
  "0100_global_trade_master_controls.sql",
  "0117_manual_payout_lifecycle.sql",
  "0118_customer_withdrawals_unrestricted.sql",
  "0120_customer_api_v1.sql",
  "0121_customer_api_settings.sql",
  "0141_content_publishing.sql",
  "0142_crypto_deposits.sql",
  "0144_customer_ui_overrides.sql",
  "0145_customer_ui_strings.sql",
  "0146_theme_color_overrides.sql",
  "0147_support_ticket_advanced.sql",
  "0148_registration_email_verification.sql",
  // Customer Google / Microsoft sign-in links and first-login Terms &
  // Conditions acceptance. Idempotent/additive, safe to replay.
  "0149_customer_social_identities.sql",
  "0150_customer_terms_acceptance.sql",
  // Custody-free external-wallet links (BANK / CRYPTO / EWALLET) and their
  // append-only audit trail. Idempotent/additive, safe to replay.
  "0160_customer_external_wallets.sql",
  // 0101/0102 are reported through MAIN DRIZZLE MIGRATIONS, not this
  // portal tracker, because guarded-main-migrate owns their execution.
];
let journal;
try {
  journal = JSON.parse(await readFile(journalPath, "utf8"));
} catch {
  console.error("Cannot read drizzle/meta/_journal.json. No database changes were made.");
  process.exit(2);
}
if (!Array.isArray(journal.entries) || journal.entries.length === 0) {
  console.error("The Drizzle migration journal is invalid or empty. No database changes were made.");
  process.exit(2);
}

let url;
try {
  url = new URL(rawDatabaseUrl);
} catch {
  console.error("DATABASE_URL is malformed. Check the private configuration; the value is not displayed.");
  process.exit(2);
}
if (![ "mysql:", "mariadb:" ].includes(url.protocol) || !url.pathname.replace(/^\/+/, "")) {
  console.error("DATABASE_URL must identify a MySQL/MariaDB database. No database changes were made.");
  process.exit(2);
}
if (url.protocol === "mariadb:") url.protocol = "mysql:";
url.searchParams.set("timezone", "Z");
let databaseName;
try {
  databaseName = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  decodeURIComponent(url.username);
  decodeURIComponent(url.password);
} catch {
  console.error("DATABASE_URL contains malformed encoding. The configured value is not displayed; no database changes were made.");
  process.exit(2);
}
if (!databaseName) {
  console.error("DATABASE_URL must include a database name. No database changes were made.");
  process.exit(2);
}
let db;
try {
  db = await mysql.createConnection({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: databaseName,
    ssl: url.searchParams.get("ssl") === "true" ? {} : undefined,
    connectTimeout: 10000,
  });
} catch (error) {
  console.error("Could not connect to the configured database. Check private connection settings and database availability; credentials are not displayed.");
  console.error("Database error code: " + String(error?.code || "unavailable").replace(/[^A-Z0-9_]/gi, "").slice(0, 40));
  process.exit(2);
}

const miningMarkers = [
  "0037_coinki_token_configuration",
  "0039_mining_database_driven_packages",
  "0040_mining_package_daily_rewards",
  "0041_mining_purchase_claims_and_boost_cooldown",
  "0042_mining_independent_package_purchases",
  "0043_mining_engine_activity",
  "0044_mining_initial_cki_package_rewards",
  "0045_mining_reward_calculation_methods",
  "0046_mining_reward_processing_enabled",
  "0122_mining_catalog_engine_controls",
  "0123_mining_token_branding_bulk",
  "0124_mining_package_visual_themes",
];

async function tableExists(tableName) {
  const [rows] = await db.query(
    "SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=? LIMIT 1",
    [tableName],
  );
  return rows.length > 0;
}

console.log("Arbitrade migration recovery diagnostics (READ ONLY)");
console.log("No migrations are executed, no markers are cleared, and no schema/data is modified.");
console.log("Treat any incomplete/unknown result as a stop signal; take a restorable backup before recovery.\n");

try {
  const [drizzleExists, miningExists, portalSignals, portalTrackerExists] = await Promise.all([
    tableExists("__drizzle_migrations"),
    tableExists("mining_schema_migrations"),
    Promise.all(["kyc_profiles", "email_notification_settings", "opportunity_popup_events", "opportunity_delivery_events"].map(tableExists)),
    tableExists("portal_schema_migrations"),
  ]);

  let drizzleCount = 0;
  if (drizzleExists) {
    const [rows] = await db.query("SELECT COUNT(*) AS count FROM __drizzle_migrations");
    drizzleCount = Number(rows[0]?.count ?? 0);
  }
  const drizzleStatus = classifyMigrationTracker({
    trackerExists: drizzleExists,
    appliedCount: drizzleCount,
    expectedCount: journal.entries.length,
  });
  console.log("MAIN DRIZZLE MIGRATIONS");
  console.log("Expected journal entries in this checkout: " + journal.entries.length);
  console.log("Recorded tracker entries: " + (drizzleExists ? drizzleCount : "tracker missing"));
  console.log("Evidence status: " + drizzleStatus.status);
  console.log(drizzleStatus.explanation);

  console.log("\nPORTAL SQL MIGRATIONS");
  if (!portalTrackerExists) {
    console.log("Per-file tracker: missing");
    console.log("Evidence status: cannot_verify_per_migration");
  } else {
    const [portalRows] = await db.query(
      "SELECT migrationName,status,checksum,errorCode FROM portal_schema_migrations WHERE migrationName IN (" +
        portalMigrationFiles.map(() => "?").join(",") + ")",
      portalMigrationFiles,
    );
    const portalByName = new Map(portalRows.map((row) => [String(row.migrationName), row]));
    let checksumMatchCount = 0;
    for (const name of portalMigrationFiles) {
      const row = portalByName.get(name);
      let checksumStatus = "";
      if (row) {
        try {
          const sql = await readFile(resolve(root, "drizzle", name), "utf8");
          const currentChecksum = createHash("sha256").update(sql).digest("hex");
          if (row.checksum === currentChecksum) {
            checksumStatus = "; checksum matches checkout";
            checksumMatchCount += 1;
          } else {
            checksumStatus = "; CHECKSUM MISMATCH";
          }
        } catch {
          checksumStatus = "; migration file unavailable in checkout";
        }
      }
      console.log("- " + name + ": " + (row ? String(row.status) + (row.errorCode ? " (code: " + String(row.errorCode).replace(/[^A-Z0-9_]/gi, "").slice(0, 40) + ")" : "") + checksumStatus : "not recorded"));
    }
    const appliedCount = portalMigrationFiles.filter((name) => ["applied", "baseline_confirmed"].includes(String(portalByName.get(name)?.status || ""))).length;
    const trackerComplete = appliedCount === portalMigrationFiles.length;
    const checksumsComplete = checksumMatchCount === portalMigrationFiles.length;
    console.log("Expected tracked portal migration files: " + portalMigrationFiles.length);
    console.log("Recorded as applied/baseline-confirmed: " + appliedCount);
    console.log("Checksums matching checked-out SQL files: " + checksumMatchCount);
    console.log("Evidence status: " + (trackerComplete && checksumsComplete ? "tracker_complete_schema_unverified" : "incomplete_or_partial_or_checksum_mismatch"));
    console.log("Tracker statuses and matching files do not prove schema integrity; compare actual schema before retrying.");
  }
  console.log("Read-only schema signals:");
  ["kyc_profiles", "email_notification_settings", "opportunity_popup_events", "opportunity_delivery_events"].forEach((name, index) => {
    console.log("- " + name + ": " + (portalSignals[index] ? "present" : "missing"));
  });
  console.log("Do not rerun SQL based solely on missing tracker rows; inspect actual schema and migration history first.");

  console.log("\nMINING SQL MIGRATIONS");
  if (!miningExists) {
    console.log("Tracker table: missing");
    console.log("Evidence status: cannot_verify");
  } else {
    const placeholders = miningMarkers.map(() => "?").join(",");
    const [rows] = await db.query(
      "SELECT migrationKey FROM mining_schema_migrations WHERE migrationKey IN (" + placeholders + ")",
      miningMarkers,
    );
    const applied = new Set(rows.map((row) => String(row.migrationKey)));
    for (const key of miningMarkers) console.log("- " + key + ": " + (applied.has(key) ? "recorded" : "not recorded"));
    const recordedCount = miningMarkers.filter((key) => applied.has(key)).length;
    if (recordedCount === 0) {
      console.log("Evidence status: not_started_or_untracked");
    } else if (recordedCount === miningMarkers.length) {
      console.log("Evidence status: selected_markers_complete_schema_unverified");
    } else {
      console.log("Evidence status: incomplete_or_partial");
    }
    console.log("Only selected marker keys are checked; this is not a full mining-schema validation.");
  }

  console.log("\nSAFE NEXT STEP");
  console.log("Do not rerun a migration solely because a tracker entry is missing. MySQL DDL may have committed partially before a failure.");
  console.log("Capture this report, inspect the private installer output and migration SQL, compare actual columns/indexes/data, and confirm a restorable backup.");
} catch (error) {
  console.error("\nCould not complete the read-only diagnostic. No migration was run.");
  console.error("Database error code: " + String(error?.code || "unavailable").replace(/[^A-Z0-9_]/gi, "").slice(0, 40));
  process.exitCode = 1;
} finally {
  try {
    await db.end();
  } catch (error) {
    console.error("Could not close the diagnostic database connection cleanly.");
    console.error("Database error code: " + String(error?.code || "unavailable").replace(/[^A-Z0-9_]/gi, "").slice(0, 40));
    process.exitCode = 1;
  }
}
