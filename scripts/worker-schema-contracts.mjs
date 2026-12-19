// Schema contracts for raw-SQL tables queried directly by background workers.
// Presence alone is insufficient: CREATE TABLE IF NOT EXISTS leaves malformed
// pre-existing tables unchanged, so migration success must include shape checks.
export const WORKER_SCHEMA_CONTRACTS = Object.freeze({
  mining_pending_boost_rewards: {
    columns: [
      "id", "userId", "rewardEventId", "rewardDay", "amountCki",
      "status", "settledAt", "settlementReference", "createdAt",
    ],
    dataTypes: { rewardDay: "date", amountCki: "decimal", status: "varchar" },
    exactColumnTypes: {
      amountCki: "decimal(36,18)",
      status: "varchar(24)",
      settledAt: "datetime(3)",
      settlementReference: "varchar(120)",
      createdAt: "datetime(3)",
    },
    nullable: { rewardEventId: true, settledAt: true, settlementReference: true },
    indexes: {
      PRIMARY: { unique: true, columns: ["id"] },
      uq_pending_boost_reward_event: { unique: true, columns: ["rewardEventId"] },
      uq_pending_boost_settlement_reference: { unique: true, columns: ["settlementReference"] },
      idx_pending_boost_day_status: { unique: false, columns: ["rewardDay", "status", "userId"] },
    },
  },
  trading_tier_qualification_jobs: {
    columns: [
      "id", "userId", "sourceLedgerId", "status", "attempts", "availableAt",
      "lockedAt", "lastError", "createdAt", "updatedAt",
    ],
    dataTypes: { status: "enum" },
    exactColumnTypes: {
      status: "enum('pending','processing','completed','dead')",
    },
    nullable: { lockedAt: true, lastError: true },
    indexes: {
      PRIMARY: { unique: true, columns: ["id"] },
      trading_tier_qualification_jobs_source_ledger_uq: { unique: true, columns: ["sourceLedgerId"] },
      trading_tier_qualification_jobs_status_available_idx: { unique: false, columns: ["status", "availableAt", "id"] },
      trading_tier_qualification_jobs_user_status_idx: { unique: false, columns: ["userId", "status"] },
    },
  },
  opportunity_delivery_events: {
    columns: ["id", "userId", "offerId", "quotaDay", "deliveredAt", "status", "attemptCount", "lastErrorCode", "expiresAt", "policyVersion"],
    dataTypes: { id: "int", userId: "int", offerId: "int", quotaDay: "varchar", deliveredAt: "timestamp", status: "enum", attemptCount: "int", lastErrorCode: "varchar", expiresAt: "timestamp", policyVersion: "int" },
    exactColumnTypes: { status: "enum('pending','delivered','expired','failed')" },
    nullable: { lastErrorCode: true, expiresAt: true },
    indexes: {
      PRIMARY: { unique: true, columns: ["id"] },
      opportunity_delivery_user_offer_day_unique: { unique: true, columns: ["userId", "offerId", "quotaDay"] },
      opportunity_delivery_user_day_idx: { unique: false, columns: ["userId", "quotaDay", "deliveredAt"] },
    },
  },
  opportunity_popup_events: {
    // Delivery diagnostics, execution fencing, and immutable customer/trade
    // snapshots are one contract for this table; duplicate object keys silently
    // discarded the lease checks in the prior merged source.
    columns: ["id", "eventKey", "userId", "offerId", "packageId", "deliveryStatus", "deliveryAttemptCount", "deliveryRetryAfter", "deliveryLeaseToken", "deliveryLeaseExpiresAt", "deliveryPolicyVersionSnapshot", "lastErrorCode", "receivedAt", "renderedAt", "expiredAt", "tradeId", "policyVersion", "executionLeaseToken", "durationSeconds", "badgeLabel", "badgeStyle", "configuredProfitRateBps", "configuredDurationSeconds", "configuredPopupDisplaySeconds", "packagePolicyVersionSnapshot", "packageBadgeLabel", "companyReferenceId", "companyDisplayName", "companyLogoUrl", "companyReferenceMetadataJson", "companyReferenceOnly", "executionDailyAttemptCount", "executionDailyAttemptDay"],
    dataTypes: { id: "int", eventKey: "varchar", deliveryStatus: "enum", deliveryAttemptCount: "int", lastErrorCode: "varchar", receivedAt: "timestamp", renderedAt: "timestamp", expiredAt: "timestamp", tradeId: "int", policyVersion: "int", executionLeaseToken: "varchar", durationSeconds: "int", badgeLabel: "varchar", badgeStyle: "varchar", configuredProfitRateBps: "int", configuredDurationSeconds: "int", configuredPopupDisplaySeconds: "int", packagePolicyVersionSnapshot: "int", packageBadgeLabel: "varchar", companyReferenceId: "varchar", companyDisplayName: "varchar", companyLogoUrl: "varchar", companyReferenceMetadataJson: "text", companyReferenceOnly: "tinyint", executionDailyAttemptCount: "int", executionDailyAttemptDay: "varchar" },
    nullable: { packageId: true, deliveryRetryAfter: true, deliveryLeaseToken: true, deliveryLeaseExpiresAt: true, lastErrorCode: true, receivedAt: true, renderedAt: true, expiredAt: true, tradeId: true, executionLeaseToken: true, durationSeconds: true, badgeLabel: true, packageBadgeLabel: true, companyReferenceId: true, companyDisplayName: true, companyLogoUrl: true, companyReferenceMetadataJson: true, executionDailyAttemptDay: true },
    indexes: {
      PRIMARY: { unique: true, columns: ["id"] },
      opportunity_popup_event_key_unique: { unique: true, columns: ["eventKey"] },
      opportunity_popup_user_daily_attempt_day_idx: { unique: false, columns: ["userId", "executionDailyAttemptDay"] },
      opportunity_popup_pending_package_id_idx: { unique: false, columns: ["userId", "packageId", "deliveryStatus"] },
      opportunity_popup_retry_due_idx: { unique: false, columns: ["deliveryStatus", "deliveryRetryAfter"] },
    },
  },
  opportunity_delivery_idempotency: {
    columns: ["id", "userId", "offerId", "popupEventId", "packageId", "packageName", "createdAt"],
    dataTypes: { id: "int", userId: "int", offerId: "int", popupEventId: "int", packageId: "int", packageName: "varchar", createdAt: "timestamp" },
    nullable: { popupEventId: true },
    indexes: {
      PRIMARY: { unique: true, columns: ["id"] },
      opportunity_delivery_idempotency_user_offer_uq: { unique: true, columns: ["userId", "offerId"] },
      opportunity_delivery_idempotency_popup_idx: { unique: false, columns: ["popupEventId"] },
    },
  },
  opportunity_delivery_schedule: {
    columns: ["id", "userId", "dayKey", "slotIndex", "scheduledAt", "status", "attempts", "lastReason", "lockedUntil", "deliveredAt", "createdAt", "updatedAt"],
    dataTypes: { id: "bigint", userId: "int", dayKey: "varchar", slotIndex: "int", scheduledAt: "timestamp", status: "enum", attempts: "int", lastReason: "varchar", lockedUntil: "timestamp", deliveredAt: "timestamp", createdAt: "timestamp", updatedAt: "timestamp" },
    nullable: { lastReason: true, lockedUntil: true, deliveredAt: true },
    indexes: {
      PRIMARY: { unique: true, columns: ["id"] },
      opportunity_delivery_schedule_user_day_slot_uq: { unique: true, columns: ["userId", "dayKey", "slotIndex"] },
      opportunity_delivery_schedule_due_idx: { unique: false, columns: ["status", "scheduledAt", "id"] },
      opportunity_delivery_schedule_day_status_idx: { unique: false, columns: ["dayKey", "status"] },
    },
  },
  trade_positions: {
    columns: ["walletFundingPlanJson", "settlementReviewAt", "packageIdSnapshot", "packageFeeRateBpsSnapshot", "packageFeeRoundingModeSnapshot", "packageFeePolicyVersionSnapshot", "packageFeeEffectiveAtSnapshot"],
    dataTypes: { walletFundingPlanJson: "text", settlementReviewAt: "timestamp", packageIdSnapshot: "int", packageFeeRateBpsSnapshot: "int", packageFeeRoundingModeSnapshot: "varchar", packageFeePolicyVersionSnapshot: "int", packageFeeEffectiveAtSnapshot: "datetime" },
    nullable: { walletFundingPlanJson: true, settlementReviewAt: true, packageIdSnapshot: true, packageFeeRateBpsSnapshot: true, packageFeeRoundingModeSnapshot: true, packageFeePolicyVersionSnapshot: true, packageFeeEffectiveAtSnapshot: true },
    indexes: {},
  },
  trading_package_fee_policy_versions: {
    columns: ["packageId", "version", "feeRateBps", "roundingMode", "effectiveAt", "changedBy", "changedAt", "reason", "source"],
    dataTypes: { packageId: "int", version: "int", feeRateBps: "int", roundingMode: "varchar", effectiveAt: "datetime", changedBy: "varchar", changedAt: "datetime", reason: "text", source: "varchar" },
    nullable: {},
    indexes: {
      PRIMARY: { unique: true, columns: ["packageId", "version"] },
      trading_package_fee_policy_effective_idx: { unique: false, columns: ["packageId", "effectiveAt", "version"] },
    },
  },
  admin_wallet_adjustment_idempotency: {
    columns: ["id", "adminId", "idempotencyKey", "requestHash", "responseJson", "createdAt", "updatedAt"],
    dataTypes: { id: "bigint", adminId: "int", idempotencyKey: "varchar", requestHash: "varchar", responseJson: "longtext", createdAt: "timestamp", updatedAt: "timestamp" },
    nullable: { responseJson: true },
    indexes: {
      PRIMARY: { unique: true, columns: ["id"] },
      admin_wallet_adjustment_key_uq: { unique: true, columns: ["idempotencyKey"] },
      admin_wallet_adjustment_created_idx: { unique: false, columns: ["createdAt"] },
    },
  },
  notification_campaigns: {
    columns: [
      "id", "createdBy", "eventKey", "title", "body", "category", "priority",
      "href", "targetUserId", "status", "scheduledAt", "expiresAt", "publishedAt",
      "totalRecipientCount", "createdAt", "updatedAt",
    ],
    dataTypes: { status: "enum" },
    exactColumnTypes: {
      status: "enum('draft','scheduled','published','expired','failed','withdrawn')",
    },
    nullable: {
      href: true, targetUserId: true, scheduledAt: true, expiresAt: true, publishedAt: true,
    },
    indexes: {
      PRIMARY: { unique: true, columns: ["id"] },
      notification_campaign_creator_event_uq: { unique: true, columns: ["createdBy", "eventKey"] },
      notification_campaign_status_scheduled_idx: { unique: false, columns: ["status", "scheduledAt"] },
      notification_campaign_expiry_idx: { unique: false, columns: ["expiresAt"] },
    },
  },
  notification_campaign_deliveries: {
    columns: [
      "id", "campaignId", "userId", "notificationId", "status", "errorCode",
      "attemptedAt", "deliveredAt", "readAt", "createdAt", "updatedAt",
    ],
    dataTypes: { status: "enum" },
    exactColumnTypes: {
      status: "enum('pending','delivered','read','failed','expired','withdrawn')",
    },
    nullable: {
      notificationId: true, errorCode: true, attemptedAt: true, deliveredAt: true, readAt: true,
    },
    indexes: {
      PRIMARY: { unique: true, columns: ["id"] },
      notification_campaign_delivery_recipient_uq: { unique: true, columns: ["campaignId", "userId"] },
      notification_campaign_delivery_status_idx: { unique: false, columns: ["campaignId", "status"] },
      notification_campaign_delivery_user_status_idx: { unique: false, columns: ["userId", "status"] },
    },
  },
});

const normalize = (value) => String(value ?? "").toLowerCase().replace(/\s+/g, "");
const field = (row, camel, upper) => row?.[camel] ?? row?.[upper];

/**
 * Compare information_schema metadata with the schema shapes the mining and
 * notification workers query. This function only reports discrepancies; callers
 * must not auto-drop indexes, coerce column types, or rewrite existing data.
 */
export function findWorkerSchemaContractFailures(columnRows, indexRows, selectedTables = Object.keys(WORKER_SCHEMA_CONTRACTS)) {
  const failures = [];
  const columnsByTable = new Map();
  for (const row of columnRows ?? []) {
    const table = String(field(row, "tableName", "TABLE_NAME") ?? "");
    const column = String(field(row, "columnName", "COLUMN_NAME") ?? "");
    if (!table || !column) continue;
    if (!columnsByTable.has(table)) columnsByTable.set(table, new Map());
    columnsByTable.get(table).set(column, row);
  }

  const indexesByTable = new Map();
  for (const row of indexRows ?? []) {
    const table = String(field(row, "tableName", "TABLE_NAME") ?? "");
    const index = String(field(row, "indexName", "INDEX_NAME") ?? "");
    if (!table || !index) continue;
    if (!indexesByTable.has(table)) indexesByTable.set(table, new Map());
    const byName = indexesByTable.get(table);
    if (!byName.has(index)) byName.set(index, []);
    byName.get(index).push(row);
  }

  for (const table of selectedTables) {
    const contract = WORKER_SCHEMA_CONTRACTS[table];
    if (!contract) {
      failures.push(`unknown worker schema contract: ${table}`);
      continue;
    }
    const tableColumns = columnsByTable.get(table);
    if (!tableColumns) {
      failures.push(`${table}: table is missing or has no visible columns`);
      continue;
    }

    for (const column of contract.columns) {
      const found = tableColumns.get(column);
      if (!found) {
        failures.push(`${table}.${column}: required column is missing`);
        continue;
      }
      const expectedDataType = contract.dataTypes?.[column];
      if (expectedDataType) {
        const actual = normalize(field(found, "dataType", "DATA_TYPE"));
        if (actual !== expectedDataType) {
          failures.push(`${table}.${column}: expected data type ${expectedDataType}, found ${actual || "unknown"}`);
        }
      }
      const expectedExactType = contract.exactColumnTypes?.[column];
      if (expectedExactType) {
        const actual = normalize(field(found, "columnType", "COLUMN_TYPE"));
        if (actual !== normalize(expectedExactType)) {
          failures.push(`${table}.${column}: expected ${expectedExactType}, found ${actual || "unknown"}`);
        }
      }
      const expectedNullable = contract.nullable?.[column];
      if (expectedNullable !== undefined) {
        const actualNullable = normalize(field(found, "isNullable", "IS_NULLABLE"));
        const wanted = expectedNullable ? "yes" : "no";
        if (actualNullable !== wanted) {
          failures.push(`${table}.${column}: expected nullable=${wanted.toUpperCase()}, found ${actualNullable.toUpperCase() || "unknown"}`);
        }
      }
    }

    const tableIndexes = indexesByTable.get(table) ?? new Map();
    for (const [indexName, expected] of Object.entries(contract.indexes)) {
      const actualRows = [...(tableIndexes.get(indexName) ?? [])]
        .sort((a, b) => Number(field(a, "sequenceInIndex", "SEQ_IN_INDEX")) - Number(field(b, "sequenceInIndex", "SEQ_IN_INDEX")));
      if (actualRows.length !== expected.columns.length) {
        failures.push(`${table}.${indexName}: expected index columns (${expected.columns.join(",")}), found ${actualRows.map((row) => String(field(row, "columnName", "COLUMN_NAME") ?? "?")).join(",") || "missing"}`);
        continue;
      }
      const actualColumns = actualRows.map((row) => String(field(row, "columnName", "COLUMN_NAME") ?? ""));
      if (actualColumns.some((column, index) => column !== expected.columns[index])) {
        failures.push(`${table}.${indexName}: expected index column order (${expected.columns.join(",")}), found (${actualColumns.join(",")})`);
      }
      const expectedNonUnique = expected.unique ? 0 : 1;
      if (actualRows.some((row) => Number(field(row, "nonUnique", "NON_UNIQUE")) !== expectedNonUnique)) {
        failures.push(`${table}.${indexName}: expected ${expected.unique ? "unique" : "non-unique"} index`);
      }
    }
  }
  return failures;
}

export async function assertWorkerSchemaContracts(db, selectedTables = Object.keys(WORKER_SCHEMA_CONTRACTS)) {
  if (!Array.isArray(selectedTables) || selectedTables.length === 0) {
    throw new TypeError("At least one worker schema contract must be selected.");
  }
  const tables = [...new Set(selectedTables)];
  const unknownTables = tables.filter((table) => !Object.hasOwn(WORKER_SCHEMA_CONTRACTS, table));
  if (unknownTables.length) {
    throw new Error("Unknown worker schema contract(s): " + unknownTables.join(", "));
  }
  const placeholders = tables.map(() => "?").join(",");
  const [columnRows] = await db.query(
    "SELECT table_name AS tableName, column_name AS columnName, data_type AS dataType, column_type AS columnType, is_nullable AS isNullable " +
    "FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name IN (" + placeholders + ")",
    tables,
  );
  const [indexRows] = await db.query(
    "SELECT table_name AS tableName, index_name AS indexName, non_unique AS nonUnique, seq_in_index AS sequenceInIndex, column_name AS columnName " +
    "FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name IN (" + placeholders + ")",
    tables,
  );
  const failures = findWorkerSchemaContractFailures(columnRows, indexRows, tables);
  if (failures.length) {
    throw new Error("Required worker schema contract failed: " + failures.slice(0, 12).join("; "));
  }
  return { checkedTables: tables.length, failures: [] };
}
