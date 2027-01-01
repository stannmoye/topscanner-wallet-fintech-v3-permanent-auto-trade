import { createHash } from "node:crypto";
import mysql from "mysql2/promise";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { executeCompatibleMigrationSql, splitStatements } from "./mysql-compatible-migration-sql.mjs";
import { classifyMainMigrationPreflight, loadExpectedMainMigrationHistory, validateMainMigrationHistory } from "../installer/main-migration-preflight.mjs";
import { assertWorkerSchemaContracts } from "./worker-schema-contracts.mjs";
import { inspectMainMigrationSchema } from "./main-migration-schema-diagnostic.mjs";
import { ensureMiningCustomerPackageSchema } from "./mining-customer-package-schema.mjs";
import { ensureMiningPackageThemeSchema } from "./mining-package-theme-schema.mjs";
import { ensurePrivacyCenterSchema } from "./privacy-schema.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const databaseUrl = process.env.DATABASE_URL;
const lockName = "arbitrade-main-migrations";
const guardTable = "main_migration_run_guard";

// Boot resilience for small/constrained hosts. The database is often
// co-located on the same box, or is a cold managed instance that takes longer
// than a single 10s TCP connect to start accepting connections. This retries
// ONLY the initial connection — before any migration SQL, guard read or lock is
// attempted — so it can never replay a non-idempotent migration. Replaying
// migration SQL after a recorded failure stays blocked (see the guard logic).
const CONNECT_MAX_ATTEMPTS = readPositiveIntEnv("MAIN_MIGRATE_CONNECT_ATTEMPTS", 3, 1, 20);
const CONNECT_RETRY_BASE_MS = readPositiveIntEnv("MAIN_MIGRATE_CONNECT_RETRY_BASE_MS", 2000, 100, 60000);
const CONNECT_RETRY_MAX_MS = readPositiveIntEnv("MAIN_MIGRATE_CONNECT_RETRY_MAX_MS", 8000, 100, 60000);
// Codes that describe a transient network/availability problem rather than a
// configuration error, so a bounded retry is worthwhile.
const RETRYABLE_CONNECT_CODES = new Set([
  "ETIMEDOUT",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
  "PROTOCOL_CONNECTION_LOST",
]);

function readPositiveIntEnv(name, fallback, min, max) {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.min(Math.max(Math.floor(raw), min), max);
}

// The guard exists to stop blind replay of the non-idempotent historical
// Drizzle chain. The post-migration schema reconciliations below are a
// different class of work: every one of them only adds a column/index, widens
// nullability, or widens an enum, and each is written to be safely re-runnable.
// A failure recorded at one of these steps does not describe a partially
// applied non-idempotent migration, so it is safe to clear the guard and
// replay the reconciliation instead of blocking the host indefinitely.
const IDEMPOTENT_RECONCILIATION_STEPS = new Set([
  "trading-package-schema-drift-reconciliation",
  "trading-opportunity-execution-lease-schema-reconciliation",
  "trading-package-policy-schema-reconciliation",
  "manual-payout-request-lifecycle-schema-reconciliation",
  "customer-controls-schema-reconciliation",
  "admin-permissions-schema-reconciliation",
  "kyc-schema-reconciliation",
  "kyc-access-schema-reconciliation",
  "support-ticket-schema-reconciliation",
  "delivery-diagnostics-schema-reconciliation",
  "mining-customer-package-schema-reconciliation",
  "privacy-center-schema-reconciliation",
]);

function safeCode(error, fallback = "UNKNOWN") {
  return String(error?.code || fallback).replace(/[^A-Z0-9_]/gi, "").slice(0, 80) || fallback;
}

function parseDatabaseUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("DATABASE_URL is malformed; its value is not displayed.");
  }
  if (!["mysql:", "mariadb:"].includes(url.protocol) || !url.pathname.replace(/^\/+/, "")) {
    throw new Error("DATABASE_URL must identify a MySQL/MariaDB database.");
  }
  const sslParam = url.searchParams.get("ssl");
  let ssl;
  if (sslParam) {
    try {
      const parsed = JSON.parse(sslParam);
      ssl = parsed === true ? {} : parsed && typeof parsed === "object" ? parsed : undefined;
    } catch {
      ssl = undefined;
    }
  }
  return {
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.replace(/^\/+/, "")),
    ssl,
    connectTimeout: readPositiveIntEnv("MAIN_MIGRATE_CONNECT_TIMEOUT_MS", 10000, 1000, 120000),
    multipleStatements: true,
  };
}

/**
 * Establish the migration connection, retrying a transient network failure with
 * exponential backoff. Only the TCP handshake is retried; no migration SQL,
 * guard read or named lock is attempted until a connection is established, so a
 * retry cannot replay a migration. A non-transient error (for example a bad
 * SASL/authentication response or a malformed URL) is rethrown immediately.
 */
async function connectWithRetry(options) {
  let lastError;
  for (let attempt = 1; attempt <= CONNECT_MAX_ATTEMPTS; attempt += 1) {
    try {
      return await mysql.createConnection(options);
    } catch (error) {
      lastError = error;
      const code = safeCode(error);
      if (attempt >= CONNECT_MAX_ATTEMPTS || !RETRYABLE_CONNECT_CODES.has(code)) {
        throw error;
      }
      const delayMs = Math.min(CONNECT_RETRY_BASE_MS * 2 ** (attempt - 1), CONNECT_RETRY_MAX_MS);
      console.warn(
        "[main-migrate] Database connection attempt " + attempt + "/" + CONNECT_MAX_ATTEMPTS +
          " failed (code: " + code + "); retrying in " + Math.round(delayMs / 1000) +
          "s. No migration SQL has run and the guard is untouched.",
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}


async function reconcileTradingPackageSchema(connection, root) {
  const readColumns = async () => {
    const [rows] = await connection.query(
      "SELECT table_name AS tableName, column_name AS columnName FROM information_schema.columns " +
      "WHERE table_schema=DATABASE() AND table_name IN (?, ?)",
      ["packages", "customer_package_subscriptions"],
    );
    const result = new Map();
    for (const row of rows) {
      const table = String(row.tableName ?? row.TABLE_NAME ?? "");
      const column = String(row.columnName ?? row.COLUMN_NAME ?? "");
      if (!result.has(table)) result.set(table, new Set());
      result.get(table).add(column);
    }
    return result;
  };

  let columns = await readColumns();
  if (!columns.has("packages")) {
    throw new Error("Trading package schema verification failed: the packages table is missing; automatic repair cannot safely reconstruct package terms.");
  }

  const packageColumns = [
    "id", "name", "minimumQualifyingBalanceUsdMinor", "durationMonths",
    "opportunitiesPerDay", "termsVersion", "startsAt", "expiresAt",
    "maxPopupsPerDay", "maxActiveInvestments", "enabled", "createdAt",
  ];
  const packageRepairableColumns = [
    "startsAt", "expiresAt", "maxPopupsPerDay", "maxActiveInvestments", "enabled", "createdAt",
  ];
  const missingPackageColumns = packageColumns.filter(column => !columns.get("packages").has(column));
  if (missingPackageColumns.some(column => packageRepairableColumns.includes(column))) {
    const migrationPath = resolve(root, "drizzle", "0077_trading_package_catalogue_schema_repair.sql");
    const sql = await readFile(migrationPath, "utf8");
    await executeCompatibleMigrationSql(connection, sql);
    console.log("[main-migrate] Reconciled Trading package catalogue schema drift using the idempotent 0077 repair.");
    columns = await readColumns();
  }

  const subscriptionColumns = [
    "id", "userId", "packageId", "startsAt", "expiresAt", "status",
    "activationKey", "termsSnapshotJson", "qualifyingBalanceUsdMinor",
    "packageTermsVersion", "activatedAt", "createdAt",
  ];
  const subscriptionRepairableColumns = subscriptionColumns.filter(column => column !== "id");
  const presentSubscriptionColumns = columns.get("customer_package_subscriptions") ?? new Set();
  const missingSubscriptionColumns = subscriptionColumns.filter(column => !presentSubscriptionColumns.has(column));
  if (missingSubscriptionColumns.length) {
    if (missingSubscriptionColumns.some(column => subscriptionRepairableColumns.includes(column)) ||
        !columns.has("customer_package_subscriptions")) {
      const migrationPath = resolve(root, "drizzle", "0078_trading_customer_package_subscription_repair.sql");
      const sql = await readFile(migrationPath, "utf8");
      await executeCompatibleMigrationSql(connection, sql);
      console.log("[main-migrate] Reconciled Trading customer subscription schema drift using the idempotent 0078 repair.");
      columns = await readColumns();
    }
  }

  const finalPackages = columns.get("packages") ?? new Set();
  const finalSubscriptions = columns.get("customer_package_subscriptions") ?? new Set();
  const remainingPackageColumns = packageColumns.filter(column => !finalPackages.has(column));
  const remainingSubscriptionColumns = subscriptionColumns.filter(column => !finalSubscriptions.has(column));
  if (remainingPackageColumns.length || remainingSubscriptionColumns.length) {
    const details = [
      remainingPackageColumns.length ? "packages missing columns: " + remainingPackageColumns.join(", ") : "",
      remainingSubscriptionColumns.length ? "customer_package_subscriptions missing columns: " + remainingSubscriptionColumns.join(", ") : "",
    ].filter(Boolean).join("; ");
    throw new Error("Trading package schema verification failed after additive repair: " + details);
  }
  return { checkedTables: 2 };
}


async function reconcileTradingPackagePolicySchema(connection, root) {
  const requiredColumns = [
    "automaticDelivery", "dailyPopupTarget", "schedulingPeriod", "minIntervalSeconds",
    "maxIntervalSeconds", "randomizationEnabled",
    "completionDisplaySeconds", "postCompletionIntervalSeconds", "maxPendingDeliveries",
    "deliveryRetryPolicy", "expiryHandling", "duplicatePrevention",
    "audioEnabled", "audioSound", "automaticTradingEnabled", "maxTradeAttemptsPerDay",
    "requirePreviousSettlement",
    "minSettlementDelaySeconds", "maxSettlementDelaySeconds", "minimumRewardBps",
    "allowedOpportunityTypes", "maxDailyRewardMinor", "rewardLimitCurrency",
    "dailyRewardWindow", "maxRewardPerTradeMinor", "unsettledRewardPolicy",
    "capReachedPolicy", "settlementConfirmationState", "settlementRetryPolicy",
    "maxSettlementAttempts", "policyVersion",
  ];
  const [columnRows] = await connection.query(
    "SELECT column_name AS columnName FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=? AND column_name IN (" +
      requiredColumns.map(() => "?").join(",") + ")",
    ["opportunity_package_policies", ...requiredColumns],
  );
  const [tableRows] = await connection.query(
    "SELECT table_name AS tableName FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN (?, ?)",
    ["trade_reward_reservations", "opportunity_schedule_decisions"],
  );
  const existingColumns = new Set(columnRows.map((row) => String(row.columnName)));
  const existingTables = new Set(tableRows.map((row) => String(row.tableName)));
  if (requiredColumns.every((column) => existingColumns.has(column)) &&
      existingTables.has("trade_reward_reservations") &&
      existingTables.has("opportunity_schedule_decisions")) return { repaired: false };

  const migrationPath = resolve(root, "drizzle", "0088_trading_package_policy_schema_reconciliation.sql");
  const sql = await readFile(migrationPath, "utf8");
  await executeCompatibleMigrationSql(connection, sql);
  const [verifiedRows] = await connection.query(
    "SELECT column_name AS columnName FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=? AND column_name IN (" +
      requiredColumns.map(() => "?").join(",") + ")",
    ["opportunity_package_policies", ...requiredColumns],
  );
  const [verifiedTablesRows] = await connection.query(
    "SELECT table_name AS tableName FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN (?, ?)",
    ["trade_reward_reservations", "opportunity_schedule_decisions"],
  );
  const verifiedColumns = new Set(verifiedRows.map((row) => String(row.columnName)));
  const verifiedTables = new Set(verifiedTablesRows.map((row) => String(row.tableName)));
  const missingColumns = requiredColumns.filter((column) => !verifiedColumns.has(column));
  const missingTables = ["trade_reward_reservations", "opportunity_schedule_decisions"].filter((table) => !verifiedTables.has(table));
  if (missingColumns.length || missingTables.length) {
    throw new Error("Trading package policy schema verification failed after additive repair: " +
      [...missingColumns.map((column) => "opportunity_package_policies." + column), ...missingTables].join(", "));
  }
  console.log("[main-migrate] Reconciled Trading package policy schema using the idempotent 0088 repair.");
  return { repaired: true };
}


async function reconcileOpportunityExecutionLeaseSchema(connection, root) {
  const requiredColumns = ["deliveryStatus", "deliveryAttemptCount", "lastErrorCode", "receivedAt", "renderedAt", "expiredAt", "tradeId", "policyVersion", "executionLeaseToken"];
  const [rows] = await connection.query(
    "SELECT column_name AS columnName FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=? AND column_name IN (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ["opportunity_popup_events", ...requiredColumns],
  );
  const existingColumns = new Set(rows.map((row) => String(row.columnName)));
  if (requiredColumns.every((column) => existingColumns.has(column))) return { repaired: false };
  const migrationPath = resolve(root, "drizzle", "0087_trading_opportunity_execution_leases.sql");
  const sql = await readFile(migrationPath, "utf8");
  await executeCompatibleMigrationSql(connection, sql);
  const [verified] = await connection.query(
    "SELECT column_name AS columnName FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=? AND column_name IN (?, ?, ?, ?, ?, ?, ?)",
    ["opportunity_popup_events", ...requiredColumns],
  );
  const verifiedColumns = new Set(verified.map((row) => String(row.columnName)));
  const missingColumns = requiredColumns.filter((column) => !verifiedColumns.has(column));
  if (missingColumns.length) throw new Error("Trading opportunity execution lease schema verification failed after additive repair: " + missingColumns.join(", "));
  console.log("[main-migrate] Reconciled Trading opportunity execution lease schema using the idempotent 0087 repair.");
  return { repaired: true };
}


async function reconcileTradeSettlementTimingSchema(connection, root) {
  const readSchema = async () => {
    const [rows] = await connection.query(
      "SELECT table_name AS tableName, column_name AS columnName FROM information_schema.columns " +
      "WHERE table_schema=DATABASE() AND table_name IN (?, ?, ?)",
      ["trade_positions", "trade_lifecycle_events", "trade_reward_reservations"],
    );
    const tables = new Map();
    for (const row of rows) {
      const table = String(row.tableName ?? row.TABLE_NAME ?? "");
      const column = String(row.columnName ?? row.COLUMN_NAME ?? "");
      if (!tables.has(table)) tables.set(table, new Set());
      tables.get(table).add(column);
    }
    return tables;
  };

  const requiredTradeColumns = [
    "id", "userId", "offerId", "packageSubscriptionId", "currency", "principalMinor",
    "expectedRewardMinor", "status", "confirmedAt", "settlesAt", "settlementReviewAt", "creditAt", "settledAt",
    "lifecycleStage", "settlementStatus", "rewardReservedMinor", "rewardCreditedMinor",
    "realizedGrossProfitMinor", "platformFeeMinor", "netProfitMinor", "feePolicyVersion",
    "platformFeeRateBps", "platformFeeRoundingMode", "settlementOutcome", "walletUpdatedAt",
    "completionAt", "transactionReference", "settlementReference", "settlementConfirmedAt",
    "settlementConfirmedBy", "settlementNotes", "policyVersion",
  ];
  const requiredLifecycleColumns = ["id", "tradeId", "userId", "eventType", "stage", "payloadJson", "createdAt"];
  const requiredReservationColumns = ["id", "userId", "tradeId", "packageName", "windowKey", "currency", "reservedMinor", "status", "createdAt", "updatedAt"];
  let schema = await readSchema();
  if (!schema.has("trade_positions")) {
    throw new Error("Trading settlement schema verification failed: trade_positions table is missing.");
  }

  const missing = [
    ...requiredTradeColumns.filter(column => !schema.get("trade_positions").has(column)).map(column => "trade_positions." + column),
    ...requiredLifecycleColumns.filter(column => !schema.get("trade_lifecycle_events")?.has(column)).map(column => "trade_lifecycle_events." + column),
    ...requiredReservationColumns.filter(column => !schema.get("trade_reward_reservations")?.has(column)).map(column => "trade_reward_reservations." + column),
  ];
  if (missing.length) {
    const migrationPath = resolve(root, "drizzle", "0085_trade_settlement_schema_reconciliation.sql");
    const sql = await readFile(migrationPath, "utf8");
    await executeCompatibleMigrationSql(connection, sql);
    console.log("[main-migrate] Reconciled Trading settlement schema drift using the idempotent 0085 repair.");
    schema = await readSchema();
  }

  const remaining = [
    ...requiredTradeColumns.filter(column => !schema.get("trade_positions")?.has(column)).map(column => "trade_positions." + column),
    ...requiredLifecycleColumns.filter(column => !schema.get("trade_lifecycle_events")?.has(column)).map(column => "trade_lifecycle_events." + column),
    ...requiredReservationColumns.filter(column => !schema.get("trade_reward_reservations")?.has(column)).map(column => "trade_reward_reservations." + column),
  ];
  if (remaining.length) {
    throw new Error("Trading settlement schema verification failed after additive repair: missing " + remaining.join(", "));
  }
  return { checkedColumns: requiredTradeColumns.length + requiredLifecycleColumns.length + requiredReservationColumns.length, checkedTables: 3 };
}

async function reconcilePayoutRequestLifecycleSchema(connection, root) {
  const readStatusType = async () => {
    const [rows] = await connection.query(
      "SELECT column_type AS columnType FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='payout_requests' AND column_name='status' LIMIT 1",
    );
    return String(rows[0]?.columnType ?? "");
  };
  const hasLifecycleEnum = (type) =>
    type.includes("'confirming'") && type.includes("'processing'") && type.includes("'completed'") && type.includes("'declined'");

  const statusType = await readStatusType();
  if (hasLifecycleEnum(statusType)) return { repaired: false };

  const migrationPath = resolve(root, "drizzle", "0117_manual_payout_lifecycle.sql");
  const sql = await readFile(migrationPath, "utf8");
  await executeCompatibleMigrationSql(connection, sql);
  if (!hasLifecycleEnum(await readStatusType())) {
    throw new Error("Manual payout request schema verification failed after additive repair: payout_requests.status is missing the confirming/processing/completed/declined lifecycle values.");
  }
  console.log("[main-migrate] Reconciled manual payout request schema using the idempotent 0117 repair.");
  return { repaired: true };
}

// The `customer_controls` columns below are introduced only by the legacy portal
// migration chain (0148 registration-email-verification and 0150 Terms
// acceptance). A host that boots through guarded-main-migrate alone — the
// supported startup path — never applies the portal chain, so the live table is
// missing these columns and every insert/select against customer_controls fails.
// That is what made the admin "create customer" action return HTTP 500 (and the
// customer directory and Terms gate fail with it). Apply the same idempotent
// additive DDL here so a main-migration-only host self-heals the columns.
async function reconcileCustomerControlsSchema(connection, root) {
  const requiredColumns = ["registrationVerified", "termsAcceptedVersion", "termsAcceptedAt", "termsDeclinedAt"];
  const readColumns = async () => {
    const [rows] = await connection.query(
      "SELECT column_name AS columnName FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='customer_controls'",
    );
    return new Set(rows.map((row) => String(row.columnName ?? row.COLUMN_NAME ?? "")));
  };

  let columns = await readColumns();
  if (requiredColumns.every((column) => columns.has(column))) return { repaired: false };

  for (const filename of ["0148_registration_email_verification.sql", "0150_customer_terms_acceptance.sql"]) {
    const sql = await readFile(resolve(root, "drizzle", filename), "utf8");
    await executeCompatibleMigrationSql(connection, sql);
  }

  columns = await readColumns();
  const missing = requiredColumns.filter((column) => !columns.has(column));
  if (missing.length) {
    throw new Error("customer_controls schema verification failed after additive repair: missing " + missing.join(", "));
  }
  console.log("[main-migrate] Reconciled customer_controls schema using the idempotent 0148/0150 portal repairs.");
  return { repaired: true };
}

// The `admin_permissions` table backs the per-menu administrator permission
// model. It is additive (`CREATE TABLE IF NOT EXISTS`), so it is safe to replay
// on any host; do it here so a main-migration-only host repairs the table on
// boot without depending on the portal-only migration runner.
async function reconcileAdminPermissionsSchema(connection, root) {
  const [rows] = await connection.query(
    "SELECT table_name AS tableName FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='admin_permissions'",
  );
  if (rows.length) return { present: true, repaired: false };

  const sql = await readFile(resolve(root, "drizzle", "0151_admin_permissions.sql"), "utf8");
  await executeCompatibleMigrationSql(connection, sql);

  const [verify] = await connection.query(
    "SELECT table_name AS tableName FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='admin_permissions'",
  );
  if (!verify.length) throw new Error("admin_permissions schema verification failed after additive repair.");
  console.log("[main-migrate] Reconciled admin_permissions schema using the idempotent 0151 additive repair.");
  return { present: true, repaired: true };
}

// The KYC v2 tables are created only by the legacy portal-only migration chain
// (drizzle/0033_kyc_v2.sql). A host that boots through guarded-main-migrate
// alone — the supported startup path — never applies the portal chain, so the
// whole KYC menu set (dashboard, customers, queue, settings, audit) failed with
// HTTP 500: "Table 'kyc_stage_states'/'kyc_profiles'/'kyc_stages'/
// 'kyc_audit_logs' doesn't exist". The file is entirely additive
// (CREATE TABLE IF NOT EXISTS + INSERT IGNORE), so replay it here to self-heal a
// main-migration-only host.
const KYC_REQUIRED_TABLES = [
  "kyc_settings", "kyc_profiles", "kyc_levels", "kyc_stages", "kyc_stage_requirements",
  "kyc_stage_dependencies", "kyc_stage_states", "kyc_verification_sessions", "kyc_attempts",
  "kyc_email_verifications", "kyc_phone_verifications", "kyc_address_verifications",
  "kyc_documents", "kyc_document_extractions", "kyc_consistency_results", "kyc_liveness_checks",
  "kyc_face_verifications", "kyc_risk_scores", "kyc_risk_rules", "kyc_manual_reviews",
  "kyc_admin_overrides", "kyc_consents", "kyc_screening_results", "kyc_provider_configs",
  "kyc_provider_attempts", "kyc_rejection_reasons", "kyc_retention_policies", "kyc_audit_logs",
];

// Journal migrations that ALTER the portal-chain KYC v2 tables above. Because the
// KYC v2 tables are created only by the portal-only chain (drizzle/0033_kyc_v2.sql),
// a host that boots through guarded-main-migrate alone reaches these migrations
// before the tables exist and aborts with ER_NO_SUCH_TABLE. Ensure the additive KYC
// v2 schema (reconcileKycSchema) before applying any of them. drizzle/0156 alters
// kyc_documents and kyc_face_verifications, both created by 0033.
const JOURNAL_MIGRATIONS_REQUIRING_KYC_V2 = new Set(["0156_kyc_document_capture"]);

async function reconcileKycSchema(connection, root) {
  const readTables = async () => {
    const [rows] = await connection.query(
      "SELECT table_name AS tableName FROM information_schema.tables WHERE table_schema=DATABASE()",
    );
    return new Set(rows.map((row) => String(row.tableName ?? row.TABLE_NAME ?? "")));
  };

  let tables = await readTables();
  if (KYC_REQUIRED_TABLES.every((table) => tables.has(table))) return { repaired: false };

  const sql = await readFile(resolve(root, "drizzle", "0033_kyc_v2.sql"), "utf8");
  await executeCompatibleMigrationSql(connection, sql);

  tables = await readTables();
  const missing = KYC_REQUIRED_TABLES.filter((table) => !tables.has(table));
  if (missing.length) throw new Error("KYC schema verification failed after additive repair: missing " + missing.join(", "));
  console.log("[main-migrate] Reconciled KYC v2 schema using the idempotent 0033 portal repair.");
  return { repaired: true };
}

// The KYC capture and withdrawal-limit tables are introduced only by the main
// journal migration drizzle/0155_kyc_capture_and_withdrawal_limits.sql. The file
// is entirely additive (CREATE TABLE IF NOT EXISTS + INSERT IGNORE), so replay it
// here so a host that boots with a partially applied journal still self-heals
// the admin access/limits editor and the customer capture guide.
const KYC_ACCESS_REQUIRED_TABLES = [
  "kyc_withdrawal_limits", "kyc_liveness_challenges", "kyc_capture_instructions",
];

async function reconcileKycAccessSchema(connection, root) {
  const readTables = async () => {
    const [rows] = await connection.query(
      "SELECT table_name AS tableName FROM information_schema.tables WHERE table_schema=DATABASE()",
    );
    return new Set(rows.map((row) => String(row.tableName ?? row.TABLE_NAME ?? "")));
  };

  let tables = await readTables();
  if (KYC_ACCESS_REQUIRED_TABLES.every((table) => tables.has(table))) return { repaired: false };

  const sql = await readFile(resolve(root, "drizzle", "0155_kyc_capture_and_withdrawal_limits.sql"), "utf8");
  await executeCompatibleMigrationSql(connection, sql);

  tables = await readTables();
  const missing = KYC_ACCESS_REQUIRED_TABLES.filter((table) => !tables.has(table));
  if (missing.length) throw new Error("KYC access/limits schema verification failed after additive repair: missing " + missing.join(", "));
  console.log("[main-migrate] Reconciled KYC capture and withdrawal-limit schema using the idempotent 0155 repair.");
  return { repaired: true };
}

// The Phase 2 capture columns are introduced only by the main journal migration
// drizzle/0156_kyc_document_capture.sql. The file is entirely additive
// (ALTER TABLE ... ADD COLUMN IF NOT EXISTS + INSERT IGNORE), so replay it here
// so a host that boots with a partially applied journal still self-heals real
// document capture and the 1:1 face-match reference selfie.
const KYC_DOCUMENT_CAPTURE_REQUIRED_COLUMNS = [
  ["kyc_documents", "captureMode"],
  ["kyc_documents", "ocrJson"],
  ["kyc_documents", "mrzJson"],
  ["kyc_documents", "qualityJson"],
  ["kyc_documents", "portraitDescriptorJson"],
  ["kyc_face_verifications", "selfieStorageKey"],
];

async function reconcileKycDocumentCaptureSchema(connection, root) {
  const readColumns = async () => {
    const [rows] = await connection.query(
      "SELECT table_name AS tableName, column_name AS columnName FROM information_schema.columns WHERE table_schema=DATABASE()",
    );
    return new Set(rows.map((row) =>
      String(row.tableName ?? row.TABLE_NAME ?? "") + "." + String(row.columnName ?? row.COLUMN_NAME ?? "")));
  };

  let columns = await readColumns();
  if (KYC_DOCUMENT_CAPTURE_REQUIRED_COLUMNS.every(([table, column]) => columns.has(table + "." + column))) return { repaired: false };

  const sql = await readFile(resolve(root, "drizzle", "0156_kyc_document_capture.sql"), "utf8");
  await executeCompatibleMigrationSql(connection, sql);

  columns = await readColumns();
  const missing = KYC_DOCUMENT_CAPTURE_REQUIRED_COLUMNS.filter(([table, column]) => !columns.has(table + "." + column));
  if (missing.length) throw new Error("KYC document-capture schema verification failed after additive repair: missing " + missing.map(([table, column]) => table + "." + column).join(", "));
  console.log("[main-migrate] Reconciled KYC document-capture schema using the idempotent 0156 repair.");
  return { repaired: true };
}

// The Phase 5 screening entries table is introduced only by the main journal
// migration drizzle/0158_kyc_screening_entries.sql. The file is additive
// (CREATE TABLE IF NOT EXISTS), so replay it here so a host that boots with a
// partially applied journal still self-heals the offline screening engine.
const KYC_SCREENING_REQUIRED_TABLES = ["kyc_screening_entries"];

async function reconcileKycScreeningSchema(connection, root) {
  const readTables = async () => {
    const [rows] = await connection.query(
      "SELECT table_name AS tableName FROM information_schema.tables WHERE table_schema=DATABASE()",
    );
    return new Set(rows.map((row) => String(row.tableName ?? row.TABLE_NAME ?? "")));
  };

  let tables = await readTables();
  if (KYC_SCREENING_REQUIRED_TABLES.every((table) => tables.has(table))) return { repaired: false };

  const sql = await readFile(resolve(root, "drizzle", "0158_kyc_screening_entries.sql"), "utf8");
  await executeCompatibleMigrationSql(connection, sql);

  tables = await readTables();
  const missing = KYC_SCREENING_REQUIRED_TABLES.filter((table) => !tables.has(table));
  if (missing.length) throw new Error("KYC screening schema verification failed after additive repair: missing " + missing.join(", "));
  console.log("[main-migrate] Reconciled KYC screening schema using the idempotent 0158 repair.");
  return { repaired: true };
}

// The opportunity delivery schedule table is introduced only by the main journal
// migration drizzle/0159_opportunity_delivery_schedule.sql. The file is additive
// (CREATE TABLE IF NOT EXISTS), so replay it here so a host that boots with a
// partially applied journal still self-heals before the due-now delivery worker
// reads the table. No financial row is written by this repair.
const OPPORTUNITY_SCHEDULE_REQUIRED_TABLES = ["opportunity_delivery_schedule"];

async function reconcileOpportunityScheduleSchema(connection, root) {
  const readTables = async () => {
    const [rows] = await connection.query(
      "SELECT table_name AS tableName FROM information_schema.tables WHERE table_schema=DATABASE()",
    );
    return new Set(rows.map((row) => String(row.tableName ?? row.TABLE_NAME ?? "")));
  };

  let tables = await readTables();
  if (OPPORTUNITY_SCHEDULE_REQUIRED_TABLES.every((table) => tables.has(table))) return { repaired: false };

  const sql = await readFile(resolve(root, "drizzle", "0159_opportunity_delivery_schedule.sql"), "utf8");
  await executeCompatibleMigrationSql(connection, sql);

  tables = await readTables();
  const missing = OPPORTUNITY_SCHEDULE_REQUIRED_TABLES.filter((table) => !tables.has(table));
  if (missing.length) throw new Error("Opportunity schedule schema verification failed after additive repair: missing " + missing.join(", "));
  console.log("[main-migrate] Reconciled opportunity delivery schedule schema using the idempotent 0159 repair.");
  return { repaired: true };
}

// The advanced support-ticket columns and side tables are introduced only by the
// legacy portal migration chain (0056_support_ticket_assignment.sql adds
// support_tickets.assignedAdminId; 0147_support_ticket_advanced.sql adds the
// triage/quality columns plus support_ticket_notes and support_canned_responses).
// A main-migration-only host never applies the portal chain, so the admin
// support inbox failed with HTTP 500: "Unknown column 'st.assignedAdminId' in
// 'SELECT'". Both files are additive and idempotent, so replay them here.
const SUPPORT_TICKET_REQUIRED_COLUMNS = [
  "assignedAdminId", "starred", "firstResponseAt",
  "satisfactionRating", "satisfactionComment", "satisfactionSubmittedAt",
];
const SUPPORT_TICKET_REQUIRED_TABLES = ["support_ticket_notes", "support_canned_responses"];

async function reconcileSupportTicketSchema(connection, root) {
  const readAllTables = async () => {
    const [rows] = await connection.query(
      "SELECT table_name AS tableName FROM information_schema.tables WHERE table_schema=DATABASE()",
    );
    return new Set(rows.map((row) => String(row.tableName ?? row.TABLE_NAME ?? "")));
  };
  const readTicketColumns = async () => {
    const [rows] = await connection.query(
      "SELECT column_name AS columnName FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='support_tickets'",
    );
    return new Set(rows.map((row) => String(row.columnName ?? row.COLUMN_NAME ?? "")));
  };

  let columns = await readTicketColumns();
  let tables = await readAllTables();
  const columnsReady = SUPPORT_TICKET_REQUIRED_COLUMNS.every((column) => columns.has(column));
  const tablesReady = SUPPORT_TICKET_REQUIRED_TABLES.every((table) => tables.has(table));
  if (columnsReady && tablesReady) return { repaired: false };

  for (const filename of ["0056_support_ticket_assignment.sql", "0147_support_ticket_advanced.sql"]) {
    const sql = await readFile(resolve(root, "drizzle", filename), "utf8");
    await executeCompatibleMigrationSql(connection, sql);
  }

  columns = await readTicketColumns();
  tables = await readAllTables();
  const missing = [
    ...SUPPORT_TICKET_REQUIRED_COLUMNS.filter((column) => !columns.has(column)).map((column) => "support_tickets." + column),
    ...SUPPORT_TICKET_REQUIRED_TABLES.filter((table) => !tables.has(table)),
  ];
  if (missing.length) throw new Error("Support ticket schema verification failed after additive repair: missing " + missing.join(", "));
  console.log("[main-migrate] Reconciled advanced support-ticket schema using the idempotent 0056/0147 portal repairs.");
  return { repaired: true };
}

async function main() {
  if (!databaseUrl) {
    console.error("[main-migrate] ERROR: DATABASE_URL is required.");
    process.exitCode = 1;
    return;
  }

  let connection;
  let lockAcquired = false;
  let runStarted = false;
  let currentMigration = null;
  let currentStatement = null;
  try {
    connection = await connectWithRetry(parseDatabaseUrl(databaseUrl));

    // Verify repository journal and imported tracker before creating guard tables or running DDL.
    const expectedHistory = await loadExpectedMainMigrationHistory(root);
    const [tableRows] = await connection.query(
      "SELECT COUNT(*) AS tableCount FROM information_schema.tables WHERE table_schema=DATABASE()",
    );
    const tableCount = Number(tableRows[0]?.tableCount);
    const [trackerTableRows] = await connection.query(
      "SELECT COUNT(*) AS tableCount FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='__drizzle_migrations'",
    );
    const trackerExists = Number(trackerTableRows[0]?.tableCount) === 1;
    let trackerRows = [];
    let trackerHistoryValid = false;
    if (trackerExists) {
      const [rows] = await connection.query("SELECT hash, created_at FROM __drizzle_migrations");
      trackerRows = rows;
      trackerHistoryValid = validateMainMigrationHistory(trackerRows, expectedHistory.migrations).allowed;
    }
    const trackerCount = trackerRows.length;
    const preflight = classifyMainMigrationPreflight({
      mode: tableCount === 0 ? "fresh" : "existing",
      tableCount,
      trackerExists,
      trackerCount,
      trackerHistoryValid,
    });
    if (!preflight.allowed) {
      console.error("[main-migrate] ERROR: " + preflight.reason + " No migrations were run. Back up and review the database, then establish a verified baseline before retrying.");
      process.exitCode = 1;
      return;
    }
    await connection.query(`
      CREATE TABLE IF NOT EXISTS \`${guardTable}\` (
        id TINYINT NOT NULL PRIMARY KEY,
        status VARCHAR(16) NOT NULL,
        startedAt TIMESTAMP NULL,
        finishedAt TIMESTAMP NULL,
        failureCode VARCHAR(80) NULL,
        failureMigration VARCHAR(160) NULL,
        failureStatementIndex INT NULL,
        failureStatementLabel VARCHAR(180) NULL,
        updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB
    `);
    // Existing installations may have the original guard-table shape. Add only
    // diagnostic columns; this does not clear a failure or modify business data.
    await executeCompatibleMigrationSql(connection, `
      ALTER TABLE \`${guardTable}\`
        ADD COLUMN IF NOT EXISTS failureMigration VARCHAR(160) NULL,
        ADD COLUMN IF NOT EXISTS failureStatementIndex INT NULL,
        ADD COLUMN IF NOT EXISTS failureStatementLabel VARCHAR(180) NULL
    `);

    const [lockRows] = await connection.execute("SELECT GET_LOCK(?, 0) AS acquired", [lockName]);
    lockAcquired = Number(lockRows[0]?.acquired) === 1;
    if (!lockAcquired) {
      console.error("[main-migrate] ERROR: Another main migration run is already active. No migration SQL was executed.");
      process.exitCode = 1;
      return;
    }

    const [guardRows] = await connection.execute(
      `SELECT status, failureCode, failureMigration, failureStatementIndex, failureStatementLabel FROM \`${guardTable}\` WHERE id=1 FOR UPDATE`,
    );
    const previousStatus = guardRows[0]?.status;
    const previousFailureCode = String(guardRows[0]?.failureCode || "").replace(/[^A-Z0-9_]/gi, "").slice(0, 80);
    const previousMigration = String(guardRows[0]?.failureMigration || "").replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 160);
    const previousStatementLabel = String(guardRows[0]?.failureStatementLabel || "").replace(/[^A-Za-z0-9 _.-]/g, "").slice(0, 180);
    const previousStatementIndex = Number(guardRows[0]?.failureStatementIndex || 0);
    if (previousStatus === "failed" || previousStatus === "running") {
      const appliedHashesBeforeRetry = new Set(trackerRows.map(row => String(row.hash)));
      const firstUnrecordedMigration = expectedHistory.migrations.find(migration => !appliedHashesBeforeRetry.has(migration.hash));
      const diagnosticMigration = firstUnrecordedMigration?.tag || "post-migration-schema-verification";
      let diagnostics = null;
      try {
        diagnostics = await inspectMainMigrationSchema(connection, diagnosticMigration);
        console.error("[main-migrate] Read-only schema check for " + diagnosticMigration + ".sql (no schema or data changes made):");
        if (!diagnostics.length) console.error("[main-migrate] Focused schema checks passed.");
        else for (const diagnostic of diagnostics.slice(0, 20)) console.error("[main-migrate] SCHEMA CHECK: " + diagnostic.replace(/[^A-Za-z0-9 _.,;:()'.-]/g, "").slice(0, 240));
      } catch {
        console.error("[main-migrate] Read-only schema check could not complete. The existing failure remains blocked for manual review.");
      }

      let narrow0112Retry = false;
      if (diagnostics !== null && previousStatus === "failed" &&
          previousMigration === "0112_permanent_automatic_financial_execution" &&
          previousFailureCode === "ER_NO_DEFAULT_FOR_FIELD" && previousStatementIndex === 5 &&
          diagnosticMigration === "0112_permanent_automatic_financial_execution") {
        const failedSql = await readFile(resolve(root, "drizzle", "0112_permanent_automatic_financial_execution.sql"), "utf8");
        const statements = splitStatements(failedSql).map(statement => statement.replace(/^(?:\s*--[^\r\n]*(?:\r?\n|$)\s*)+/, "").trim()).filter(Boolean);
        const expectedColumns = ["packageId", "version", "feeRateBps", "roundingMode", "effectiveAt", "changedBy", "changedAt", "reason", "source"];
        const feeInsert = statements[4] || "";
        const columnList = feeInsert.match(/\(\s*`packageId`[\s\S]*?\)/i)?.[0] || "";
        narrow0112Retry = statements.length === 6 &&
          statements.every(statement => /^(UPDATE|INSERT)\b/i.test(statement)) &&
          /^INSERT\s+INTO\s+`trading_package_fee_policy_versions`/i.test(feeInsert) &&
          expectedColumns.every(column => columnList.includes("`" + column + "`")) &&
          /WHERE\s+NOT\s+EXISTS/i.test(feeInsert) && diagnostics.length === 0;
      }

      if (narrow0112Retry) {
        console.warn("[main-migrate] APPROVED NARROW RECOVERY: failed 0112 statement 5 matched ER_NO_DEFAULT_FOR_FIELD; live fee-policy schema matches the INSERT and all six statements are repeatable UPDATE/INSERT operations. Replaying 0112.");
        await connection.execute("UPDATE `" + guardTable + "` SET status='running',startedAt=CURRENT_TIMESTAMP,finishedAt=NULL,failureCode=NULL,failureMigration=NULL,failureStatementIndex=NULL,failureStatementLabel=NULL WHERE id=1");
        runStarted = true;
      } else if (previousStatus === "failed" && IDEMPOTENT_RECONCILIATION_STEPS.has(previousMigration)) {
        console.warn("[main-migrate] APPROVED RECONCILIATION RECOVERY: the previous run failed at the idempotent reconciliation step " + previousMigration + ", which only adds columns/indexes and widens nullability/enums and is safe to replay. Clearing the recorded failure and retrying.");
        await connection.execute("UPDATE `" + guardTable + "` SET status='running',startedAt=CURRENT_TIMESTAMP,finishedAt=NULL,failureCode=NULL,failureMigration=NULL,failureStatementIndex=NULL,failureStatementLabel=NULL WHERE id=1");
        runStarted = true;
      } else {
        const location = previousMigration ? " Last recorded failure location: " + previousMigration + ".sql" +
          (previousStatementIndex > 0 ? " statement " + previousStatementIndex : "") +
          (previousStatementLabel ? " (" + previousStatementLabel + ")" : "") + "." :
          " This failure predates migration-location diagnostics; run the read-only schema audit before approving recovery.";
        console.error("[main-migrate] ERROR: Automatic retry is blocked because the previous main migration run is " +
          previousStatus + (previousStatus === "failed" && previousFailureCode ? " (recorded failure code: " + previousFailureCode + ")" : "") +
          "." + location + " The narrow 0112 recovery checks did not all pass. Inspect the live schema before retrying.");
        process.exitCode = 1;
        return;
      }
    }

    if (guardRows.length) {
      await connection.execute(
        `UPDATE \`${guardTable}\` SET status='running',startedAt=CURRENT_TIMESTAMP,finishedAt=NULL,failureCode=NULL,failureMigration=NULL,failureStatementIndex=NULL,failureStatementLabel=NULL WHERE id=1`,
      );
    } else {
      await connection.execute(
        `INSERT INTO \`${guardTable}\` (id,status,startedAt) VALUES (1,'running',CURRENT_TIMESTAMP)`,
      );
    }
    runStarted = true;

    const journal = expectedHistory.journal;
    if (!Array.isArray(journal.entries)) throw new Error("Drizzle migration journal has no entries array.");

    await connection.query(`
      CREATE TABLE IF NOT EXISTS __drizzle_migrations (
        id SERIAL PRIMARY KEY,
        hash TEXT NOT NULL,
        created_at BIGINT
      )
    `);
    const [appliedRows] = await connection.query("SELECT hash, created_at FROM __drizzle_migrations");
    if (tableCount > 0 && !validateMainMigrationHistory(appliedRows, expectedHistory.migrations).allowed) {
      throw new Error("The imported Drizzle migration history changed or became invalid while acquiring the migration lock.");
    }
    const appliedHashes = new Set(appliedRows.map(row => String(row.hash)));
    const hasExistingHistory = appliedRows.length > 0;
    const latestRecordedTimestamp = hasExistingHistory
      ? Math.max(...appliedRows.map(row => Number(row.created_at) || 0))
      : -1;
    let appliedCount = 0;

    // The journal contains historical timestamps that are not strictly increasing.
    // On a fresh database, apply every journal entry in file order. For a database
    // with existing history, refuse to backfill an older missing migration after a
    // newer one has been recorded; that recovery requires an explicit schema review.
    for (const entry of journal.entries) {
      const migrationTimestamp = Number(entry.when);
      if (!Number.isFinite(migrationTimestamp) || !entry.tag) {
        throw new Error("Drizzle migration journal contains an invalid entry.");
      }

      const migrationPath = resolve(root, "drizzle", entry.tag + ".sql");
      const sql = await readFile(migrationPath, "utf8");
      const hash = createHash("sha256").update(sql).digest("hex");
      if (appliedHashes.has(hash)) continue;
      if (hasExistingHistory && migrationTimestamp <= latestRecordedTimestamp) {
        throw new Error("An unrecorded migration predates the latest recorded Drizzle history; automatic out-of-order recovery is blocked.");
      }

      if (JOURNAL_MIGRATIONS_REQUIRING_KYC_V2.has(entry.tag)) {
        const kycV2 = await reconcileKycSchema(connection, root);
        if (kycV2.repaired) {
          console.log("[main-migrate] Pre-created the additive KYC v2 schema required by " + entry.tag + ".sql.");
        }
      }

      currentMigration = entry.tag;
      currentStatement = null;
      await executeCompatibleMigrationSql(connection, sql, {
        onStatement: (statement) => { currentStatement = statement; },
      });
      currentStatement = { index: null, label: "record migration history" };
      await connection.execute(
        "INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)",
        [hash, migrationTimestamp],
      );
      appliedHashes.add(hash);
      appliedCount++;
      console.log("[main-migrate] Applied " + entry.tag + ".sql");
      currentMigration = null;
      currentStatement = null;
    }

    currentMigration = "trading-package-schema-drift-reconciliation";
    currentStatement = { index: null, label: "Trading package schema verification and additive repair" };
    const tradingPackageSchema = await reconcileTradingPackageSchema(connection, root);
    console.log("[main-migrate] Verified " + tradingPackageSchema.checkedTables + " Trading package schema contracts.");
    const tradeSettlementSchema = await reconcileTradeSettlementTimingSchema(connection, root);
    console.log("[main-migrate] Verified " + tradeSettlementSchema.checkedColumns + " Trading settlement timing columns.");
    currentMigration = "trading-opportunity-execution-lease-schema-reconciliation";
    currentStatement = { index: null, label: "Trading opportunity execution lease schema verification and additive repair" };
    await reconcileOpportunityExecutionLeaseSchema(connection, root);
    currentMigration = "trading-package-policy-schema-reconciliation";
    currentStatement = { index: null, label: "Trading package policy and reservation schema verification and additive repair" };
    await reconcileTradingPackagePolicySchema(connection, root);
    currentMigration = "manual-payout-request-lifecycle-schema-reconciliation";
    currentStatement = { index: null, label: "manual payout request lifecycle schema verification and additive repair" };
    await reconcilePayoutRequestLifecycleSchema(connection, root);
    currentMigration = "customer-controls-schema-reconciliation";
    currentStatement = { index: null, label: "customer_controls portal-column verification and additive repair" };
    const customerControlsSchema = await reconcileCustomerControlsSchema(connection, root);
    console.log("[main-migrate] customer_controls schema " +
      (customerControlsSchema.repaired ? "reconciled using the idempotent 0148/0150 portal repairs." : "verified."));
    currentMigration = "admin-permissions-schema-reconciliation";
    currentStatement = { index: null, label: "admin_permissions table verification and additive repair" };
    const adminPermissionsSchema = await reconcileAdminPermissionsSchema(connection, root);
    console.log("[main-migrate] admin_permissions table " +
      (adminPermissionsSchema.repaired ? "reconciled using the idempotent 0151 additive repair." : "verified."));
    // KYC v2 and the advanced support-ticket schema live only in the legacy
    // portal chain. Self-heal them here so a main-migration-only host no longer
    // returns HTTP 500 from the KYC menus or the admin support inbox.
    currentMigration = "kyc-schema-reconciliation";
    currentStatement = { index: null, label: "KYC v2 tables verification and additive repair" };
    const kycSchema = await reconcileKycSchema(connection, root);
    console.log("[main-migrate] KYC v2 schema " +
      (kycSchema.repaired ? "reconciled using the idempotent 0033 portal repair." : "verified."));
    currentMigration = "kyc-access-schema-reconciliation";
    currentStatement = { index: null, label: "KYC capture and withdrawal-limit tables verification and additive repair" };
    const kycAccessSchema = await reconcileKycAccessSchema(connection, root);
    console.log("[main-migrate] KYC capture/withdrawal-limit schema " +
      (kycAccessSchema.repaired ? "reconciled using the idempotent 0155 repair." : "verified."));
    currentMigration = "kyc-document-capture-schema-reconciliation";
    currentStatement = { index: null, label: "KYC document-capture columns verification and additive repair" };
    const kycDocumentCaptureSchema = await reconcileKycDocumentCaptureSchema(connection, root);
    console.log("[main-migrate] KYC document-capture schema " +
      (kycDocumentCaptureSchema.repaired ? "reconciled using the idempotent 0156 repair." : "verified."));
    currentMigration = "kyc-screening-schema-reconciliation";
    currentStatement = { index: null, label: "KYC screening entries table verification and additive repair" };
    const kycScreeningSchema = await reconcileKycScreeningSchema(connection, root);
    console.log("[main-migrate] KYC screening schema " +
      (kycScreeningSchema.repaired ? "reconciled using the idempotent 0158 repair." : "verified."));
    currentMigration = "support-ticket-schema-reconciliation";
    currentStatement = { index: null, label: "advanced support-ticket schema verification and additive repair" };
    const supportTicketSchema = await reconcileSupportTicketSchema(connection, root);
    console.log("[main-migrate] Advanced support-ticket schema " +
      (supportTicketSchema.repaired ? "reconciled using the idempotent 0056/0147 portal repairs." : "verified."));
    currentMigration = "opportunity-schedule-schema-reconciliation";
    currentStatement = { index: null, label: "opportunity delivery schedule table verification and additive repair" };
    const opportunityScheduleSchema = await reconcileOpportunityScheduleSchema(connection, root);
    console.log("[main-migrate] Opportunity delivery schedule schema " +
      (opportunityScheduleSchema.repaired ? "reconciled using the idempotent 0159 repair." : "verified."));
    currentMigration = null;
    currentStatement = null;

    // The worker contract includes delivery diagnostics, which historically lived
    // in the portal migration chain. Apply its idempotent additive DDL here too,
    // before validating worker SQL, so main-migration-only hosts cannot start with
    // a stale opportunity_delivery_events table.
    currentMigration = "delivery-diagnostics-schema-reconciliation";
    currentStatement = { index: null, label: "opportunity delivery diagnostics schema repair" };
    const deliveryDiagnosticsSql = await readFile(resolve(root, "drizzle", "0052_delivery_diagnostics.sql"), "utf8");
    await executeCompatibleMigrationSql(connection, deliveryDiagnosticsSql);

    currentMigration = "mining-customer-package-schema-reconciliation";
    currentStatement = { index: null, label: "Mining customer package acquisition type verification and additive repair" };
    const miningCustomerPackageSchema = await ensureMiningCustomerPackageSchema(connection);
    if (miningCustomerPackageSchema.present) {
      console.log("[main-migrate] Verified mining_customer_packages.acquisitionType" +
        (miningCustomerPackageSchema.repaired ? " after additive repair." : "."));
    }
    const miningPackageThemeSchema = await ensureMiningPackageThemeSchema(connection);
    if (miningPackageThemeSchema.present) {
      console.log("[main-migrate] Verified mining_package_versions.themeKey" +
        (miningPackageThemeSchema.repaired ? " after additive repair." : "."));
    }

    // The Privacy Centre tables live outside the Drizzle journal. Apply their
    // idempotent additive DDL here too so a main-migration-only host cannot
    // start with the customer/admin privacy menus returning HTTP 500.
    currentMigration = "privacy-center-schema-reconciliation";
    currentStatement = { index: null, label: "privacy centre schema verification and additive repair" };
    const privacyCenterSchema = await ensurePrivacyCenterSchema(connection, { required: false });
    console.log("[main-migrate] Privacy Centre schema " +
      (privacyCenterSchema.present
        ? (privacyCenterSchema.repaired ? "created and verified." : "verified.")
        : "verification incomplete; the startup privacy repair phase will retry."));

    currentMigration = "post-migration-schema-verification";
    currentStatement = { index: null, label: "worker schema contract verification" };
    const verified = await assertWorkerSchemaContracts(connection);
    await connection.execute(
      `UPDATE \`${guardTable}\` SET status='completed',finishedAt=CURRENT_TIMESTAMP,failureCode=NULL,failureMigration=NULL,failureStatementIndex=NULL,failureStatementLabel=NULL WHERE id=1`,
    );
    runStarted = false;
    currentMigration = null;
    currentStatement = null;
    console.log("[main-migrate] Main migrations completed; " + appliedCount + " migration file(s) applied. Verified " + verified.checkedTables + " worker-critical table contracts.");
  } catch (error) {
    const code = safeCode(error);
    if (connection && runStarted) {
      await connection.execute(
        `UPDATE \`${guardTable}\`
          SET status='failed',finishedAt=CURRENT_TIMESTAMP,failureCode=?,
              failureMigration=?,failureStatementIndex=?,failureStatementLabel=?
          WHERE id=1`,
        [
          code,
          currentMigration ? String(currentMigration).slice(0, 160) : null,
          Number.isInteger(currentStatement?.index) ? currentStatement.index : null,
          currentStatement?.label ? String(currentStatement.label).slice(0, 180) : null,
        ],
      ).catch(() => {});
    }
    const location = currentMigration
      ? " Migration: " + String(currentMigration).replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 160) +
        (Number.isInteger(currentStatement?.index) ? ", statement " + currentStatement.index : "") +
        (currentStatement?.label ? " (" + String(currentStatement.label).replace(/[^A-Za-z0-9 _.-]/g, "").slice(0, 180) + ")" : "") + "."
      : "";
    const sqlMessage = String(error?.sqlMessage || "");
    const unknownColumn = sqlMessage.match(/Unknown column ['"\x60]([^'"\x60]+)['"\x60] in ['"\x60]([^'"\x60]+)['"\x60]/i);
    if (!connection && code === "ECONNREFUSED") {
      console.error("[main-migrate] ERROR: Database connection was refused before migration SQL ran (code: ECONNREFUSED). This attempt could not inspect or update the migration guard; any existing guard state remains unchanged. Check database service availability, DATABASE_URL host/port, and network access from the app runtime.");
    } else if (!connection && RETRYABLE_CONNECT_CODES.has(code)) {
      console.error("[main-migrate] ERROR: The database could not be reached before any migration SQL ran (code: " + code + "), after " + CONNECT_MAX_ATTEMPTS + " attempt(s). Nothing was inspected or changed; any existing guard state is unchanged. Verify that the database is running and reachable from this host: check the DATABASE_URL host/port, that the database host's firewall/security group allows this server's address, and — on a small server that also runs the database — that MySQL/MariaDB has not been stopped or OOM-killed.");
    } else {
      console.error("[main-migrate] ERROR: Main migration run failed" + location + " (code: " + code + "). Review the migration guard and database state before retrying; do not assume this attempt updated the guard unless the connection and migration run had started.");
      const failureDetail = String(error?.message || error?.sqlMessage || "")
        .replace(/[^A-Za-z0-9 _.,;:()'=/<>#-]/g, "")
        .trim()
        .slice(0, 300);
      if (failureDetail) console.error("[main-migrate] Failure detail: " + failureDetail);
    }
    if (code === "MIGRATION_RENAME_COLUMNS_MISSING" || code === "MIGRATION_RENAME_COLUMNS_CONFLICT") {
      const renameDetail = String(error?.message || "").replace(/[^A-Za-z0-9 _.,;:()'.-]/g, "").slice(0, 240);
      if (renameDetail) console.error("[main-migrate] Schema diagnostic: " + renameDetail);
    }
    if (unknownColumn) {
      const column = unknownColumn[1].replace(/[^A-Za-z0-9_.$-]/g, "").slice(0, 120);
      const context = unknownColumn[2].replace(/[^A-Za-z0-9_ .$-]/g, "").slice(0, 120);
      console.error("[main-migrate] Schema diagnostic: unknown column " + column + " in " + context + ".");
    }
    process.exitCode = 1;
  } finally {
    if (connection) {
      if (lockAcquired) {
        await connection.execute("SELECT RELEASE_LOCK(?)", [lockName]).catch(() => {});
      }
      await connection.end().catch(() => {});
    }
  }
}

await main();
