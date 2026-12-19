import { bigint, int, json, longtext, mysqlEnum, mysqlTable, text, timestamp, varchar, boolean, index, uniqueIndex, foreignKey } from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";

/**
 * Core user table backing auth flow.
 * Extend this file with additional tables as your product grows.
 * Columns use camelCase to match both database fields and generated types.
 */
export const users = mysqlTable("users", {
  /**
   * Surrogate primary key. Auto-incremented numeric value managed by the database.
   * Use this for relations between tables.
   */
  id: int("id").autoincrement().primaryKey(),
  /** Arbitrade-local identity key, unique per registered account. */
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
  passwordHash: varchar("passwordHash", { length: 255 }),
  authVersion: int("authVersion").default(0).notNull(),
  packageName: varchar("packageName", { length: 40 }).default("Starter").notNull(),
  reportingTimezone: varchar("reportingTimezone", { length: 80 }),
}, (table) => ({
  deliveryDiagnosticsNameIdx: index("users_delivery_diagnostics_name_idx").on(sql`name(120)`, table.id),
}));

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

export const customerControls = mysqlTable("customer_controls", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique(),
  accountStatus: mysqlEnum("accountStatus", ["active", "suspended", "restricted"]).default("active").notNull(),
  tradingEnabled: boolean("tradingEnabled").default(true).notNull(),
  opportunitiesEnabled: boolean("opportunitiesEnabled").default(true).notNull(),
  autoTradeEnabled: boolean("autoTradeEnabled").default(false).notNull(),
  autoTradeMode: mysqlEnum("autoTradeMode", ["enabled", "disabled"]).default("disabled").notNull(),
  autoTradeMinRewardBps: int("autoTradeMinRewardBps").default(0).notNull(),
  withdrawalsEnabled: boolean("withdrawalsEnabled").default(true).notNull(),
  kycRequired: boolean("kycRequired").default(true).notNull(),
  twoFactorRequired: boolean("twoFactorRequired").default(false).notNull(),
  emailVerified: boolean("emailVerified").default(false).notNull(),
  // Cleared (0) only for self-registered accounts until they confirm the emailed
  // 6-digit code. Admin-created and pre-existing accounts default to verified (1),
  // so they are never gated by the self-registration email confirmation flow.
  registrationVerified: boolean("registrationVerified").default(true).notNull(),
  // The Terms & Conditions version this customer accepted. Empty means nothing
  // accepted yet, so the first-login gate is shown. The accepted version is
  // compared to the live Terms version; matching versions skip the gate.
  termsAcceptedVersion: varchar("termsAcceptedVersion", { length: 40 }).default("").notNull(),
  termsAcceptedAt: timestamp("termsAcceptedAt"),
  termsDeclinedAt: timestamp("termsDeclinedAt"),
  riskTier: varchar("riskTier", { length: 24 }).default("standard").notNull(),
  adminNote: text("adminNote"),
  companyCountryRestrictions: text("companyCountryRestrictions"),
  updatedBy: int("updatedBy"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

// Per-administrator, per-menu permission grants. Every administrator account is
// created with the full set of menu units (see shared/admin-permissions.ts). The
// first administrator ever created (the main administrator) always keeps full
// access and is the only account allowed to edit another administrator's grants.
export const adminPermissions = mysqlTable("admin_permissions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique(),
  /** JSON array of granted menu unit ids; null means "not restricted" (full access). */
  grantedGroups: json("grantedGroups").$type<string[]>(),
  updatedBy: int("updatedBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

// Maps the KYC profile table created by drizzle/0033_kyc_v2.sql for payout policy checks.
export const kycProfiles = mysqlTable("kyc_profiles", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique(),
  overallStatus: varchar("overallStatus", { length: 32 }).default("NOT_STARTED").notNull(),
  currentLevel: varchar("currentLevel", { length: 16 }).default("L0").notNull(),
  riskLevel: varchar("riskLevel", { length: 32 }).default("LOW_RISK").notNull(),
  grandfathered: boolean("grandfathered").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

// KYC-gated withdrawal limits. One row per KYC level (or the unverified "NONE"
// base tier) per currency; a `*` currency is the fallback applied when the
// requested currency has no explicit row. A stored 0 means "no ceiling" for that
// dimension. Every dimension is administrator-editable (server/kyc.ts).
export const kycWithdrawalLimits = mysqlTable("kyc_withdrawal_limits", {
  id: int("id").autoincrement().primaryKey(),
  levelCode: varchar("levelCode", { length: 16 }).notNull(),
  currency: varchar("currency", { length: 12 }).default("*").notNull(),
  perTransactionMinor: bigint("perTransactionMinor", { mode: "number" }).default(0).notNull(),
  dailyMinor: bigint("dailyMinor", { mode: "number" }).default(0).notNull(),
  monthlyMinor: bigint("monthlyMinor", { mode: "number" }).default(0).notNull(),
  enabled: boolean("enabled").default(true).notNull(),
  updatedBy: int("updatedBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  levelCurrencyUnique: uniqueIndex("kyc_withdrawal_limits_level_currency_unique").on(table.levelCode, table.currency),
}));

// Administrator-editable catalogue of active-liveness prompts. The customer
// capture component draws a randomised subset; the server re-checks every
// required prompt before it accepts a liveness verdict.
export const kycLivenessChallenges = mysqlTable("kyc_liveness_challenges", {
  id: int("id").autoincrement().primaryKey(),
  code: varchar("code", { length: 32 }).notNull(),
  label: varchar("label", { length: 120 }).notNull(),
  instruction: varchar("instruction", { length: 240 }).notNull(),
  enabled: boolean("enabled").default(true).notNull(),
  rank: int("rank").default(0).notNull(),
  updatedBy: int("updatedBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  codeUnique: uniqueIndex("kyc_liveness_challenges_code_unique").on(table.code),
}));

// Administrator-editable on-screen copy for the camera capture guide, keyed by
// step/condition and locale so the live positioning instructions are fully
// controllable from the admin portal.
export const kycCaptureInstructions = mysqlTable("kyc_capture_instructions", {
  id: int("id").autoincrement().primaryKey(),
  step: varchar("step", { length: 48 }).notNull(),
  locale: varchar("locale", { length: 12 }).default("en").notNull(),
  title: varchar("title", { length: 160 }).notNull(),
  body: varchar("body", { length: 400 }).notNull(),
  enabled: boolean("enabled").default(true).notNull(),
  updatedBy: int("updatedBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  stepLocaleUnique: uniqueIndex("kyc_capture_instructions_step_locale_unique").on(table.step, table.locale),
}));

// Administrator-imported watchlist rows (public government sanctions/PEP lists)
// that the offline screening matcher compares customers against. The matcher is
// deterministic and runs server-side; no external screening API is called, so
// there is no quota or commercial licence restriction.
export const kycScreeningEntries = mysqlTable("kyc_screening_entries", {
  id: int("id").autoincrement().primaryKey(),
  listCode: varchar("listCode", { length: 80 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  dateOfBirth: varchar("dateOfBirth", { length: 16 }),
  countryCode: varchar("countryCode", { length: 8 }),
  source: varchar("source", { length: 255 }),
  enabled: boolean("enabled").default(true).notNull(),
  updatedBy: int("updatedBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  lookupIdx: index("kyc_screening_lookup").on(table.listCode, table.name),
}));

export const payoutRequests = mysqlTable("payout_requests", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  requestReference: varchar("requestReference", { length: 72 }).notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 180 }).notNull(),
  currency: varchar("currency", { length: 12 }).notNull(),
  amountMinor: bigint("amountMinor", { mode: "number" }).notNull(),
  destinationType: mysqlEnum("destinationType", ["bank_transfer", "crypto_transfer"]).notNull(),
  destinationDetails: text("destinationDetails").notNull(),
  status: mysqlEnum("status", ["confirming", "processing", "completed", "declined", "cancelled"]).default("processing").notNull(),
  externalReference: varchar("externalReference", { length: 160 }),
  resolutionNote: varchar("resolutionNote", { length: 1000 }),
  resolvedBy: int("resolvedBy"),
  resolvedAt: timestamp("resolvedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  requestReferenceUnique: uniqueIndex("payout_requests_reference_unique").on(table.requestReference),
  idempotencyKeyUnique: uniqueIndex("payout_requests_idempotency_unique").on(table.idempotencyKey),
  externalReferenceUnique: uniqueIndex("payout_requests_external_reference_unique").on(table.externalReference),
  userCreatedIdx: index("payout_requests_user_created_idx").on(table.userId, table.createdAt, table.id),
  statusCreatedIdx: index("payout_requests_status_created_idx").on(table.status, table.createdAt, table.id),
}));

export const customerTotpAuthenticators = mysqlTable("customer_totp_authenticators", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique(),
  secretCiphertext: varchar("secretCiphertext", { length: 512 }),
  pendingSecretCiphertext: varchar("pendingSecretCiphertext", { length: 512 }),
  pendingExpiresAt: timestamp("pendingExpiresAt"),
  confirmedAt: timestamp("confirmedAt"),
  lastUsedStep: bigint("lastUsedStep", { mode: "number" }).default(-1).notNull(),
  recoveryCodesHash: text("recoveryCodesHash"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const customerSessions = mysqlTable("customer_sessions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  deviceLabel: varchar("deviceLabel", { length: 160 }).notNull(),
  ipAddress: varchar("ipAddress", { length: 128 }),
  countryCode: varchar("countryCode", { length: 8 }),
  userAgent: text("userAgent"),
  isCurrent: boolean("isCurrent").default(true).notNull(),
  lastSeenAt: timestamp("lastSeenAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  retentionIndex: index("customer_sessions_retention_idx").on(table.lastSeenAt),
}));

export const riskReports = mysqlTable("risk_reports", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  requestedFor: varchar("requestedFor", { length: 200 }),
  status: mysqlEnum("status", ["requested", "in_review", "ready", "closed"]).default("requested").notNull(),
  summary: text("summary"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const supportTickets = mysqlTable("support_tickets", {
  id: int("id").autoincrement().primaryKey(),
  ticketNumber: varchar("ticketNumber", { length: 32 }).notNull().unique(),
  customerId: int("customerId").notNull(),
  assignedAdminId: int("assignedAdminId"),
  subject: varchar("subject", { length: 200 }).notNull(),
  category: varchar("category", { length: 40 }).default("account").notNull(),
  priority: mysqlEnum("priority", ["low", "normal", "high", "urgent"]).default("normal").notNull(),
  status: mysqlEnum("status", ["open", "answered", "resolved", "closed"]).default("open").notNull(),
  /** Administrator triage flag; true pins the ticket to the top of the queue. */
  starred: boolean("starred").default(false).notNull(),
  /** Timestamp of the first administrator reply, used for first-response visibility. */
  firstResponseAt: timestamp("firstResponseAt"),
  /** Customer satisfaction (1-5) recorded after the ticket is resolved or closed. */
  satisfactionRating: int("satisfactionRating"),
  satisfactionComment: text("satisfactionComment"),
  satisfactionSubmittedAt: timestamp("satisfactionSubmittedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  assignedAdminIndex: index("support_tickets_assigned_admin_idx").on(table.assignedAdminId),
}));

/** Administrator-only internal notes. They are never shown to the customer. */
export const supportTicketNotes = mysqlTable("support_ticket_notes", {
  id: int("id").autoincrement().primaryKey(),
  ticketId: int("ticketId").notNull(),
  authorId: int("authorId").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  ticketNoteIndex: index("support_ticket_notes_ticket_idx").on(table.ticketId),
}));

/** Reusable administrator reply templates ("canned responses"). */
export const supportCannedResponses = mysqlTable("support_canned_responses", {
  id: int("id").autoincrement().primaryKey(),
  adminId: int("adminId"),
  title: varchar("title", { length: 120 }).notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const supportMessages = mysqlTable("support_messages", {
  id: int("id").autoincrement().primaryKey(),
  ticketId: int("ticketId").notNull(),
  authorId: int("authorId").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const supportAttachments = mysqlTable("support_attachments", {
  id: int("id").autoincrement().primaryKey(),
  ticketId: int("ticketId").notNull(),
  messageId: int("messageId"),
  uploadedBy: int("uploadedBy").notNull(),
  fileName: varchar("fileName", { length: 255 }).notNull(),
  mimeType: varchar("mimeType", { length: 160 }).notNull(),
  sizeBytes: int("sizeBytes").notNull(),
  storageKey: varchar("storageKey", { length: 512 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const customerNotifications = mysqlTable("customer_notifications", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  body: text("body").notNull(),
  eventKey: varchar("eventKey", { length: 180 }).unique(),
  category: varchar("category", { length: 40 }).default("account").notNull(),
  priority: varchar("priority", { length: 20 }).default("normal").notNull(),
  href: varchar("href", { length: 512 }),
  readAt: timestamp("readAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  userCreatedIdIdx: index("customer_notifications_user_created_id_idx").on(table.userId, table.createdAt, table.id),
  retentionIdx: index("customer_notifications_retention_idx").on(table.createdAt),
}));

export const notificationCampaigns = mysqlTable("notification_campaigns", {
  id: int("id").autoincrement().primaryKey(),
  createdBy: int("createdBy").notNull(),
  eventKey: varchar("eventKey", { length: 120 }).notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  body: text("body").notNull(),
  category: varchar("category", { length: 40 }).notNull(),
  priority: varchar("priority", { length: 20 }).notNull(),
  href: varchar("href", { length: 512 }),
  targetUserId: int("targetUserId"),
  status: mysqlEnum("status", ["draft", "scheduled", "published", "expired", "failed", "withdrawn"]).default("draft").notNull(),
  scheduledAt: timestamp("scheduledAt"),
  expiresAt: timestamp("expiresAt"),
  publishedAt: timestamp("publishedAt"),
  totalRecipientCount: int("totalRecipientCount").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  creatorEventUnique: uniqueIndex("notification_campaign_creator_event_uq").on(table.createdBy, table.eventKey),
  statusScheduledIndex: index("notification_campaign_status_scheduled_idx").on(table.status, table.scheduledAt),
  expiryIndex: index("notification_campaign_expiry_idx").on(table.expiresAt),
}));

export const notificationCampaignDeliveries = mysqlTable("notification_campaign_deliveries", {
  id: int("id").autoincrement().primaryKey(),
  campaignId: int("campaignId").notNull(),
  userId: int("userId").notNull(),
  notificationId: int("notificationId"),
  status: mysqlEnum("status", ["pending", "delivered", "read", "failed", "expired", "withdrawn"]).default("pending").notNull(),
  errorCode: varchar("errorCode", { length: 80 }),
  attemptedAt: timestamp("attemptedAt"),
  deliveredAt: timestamp("deliveredAt"),
  readAt: timestamp("readAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  campaignRecipientUnique: uniqueIndex("notification_campaign_delivery_recipient_uq").on(table.campaignId, table.userId),
  campaignStatusIndex: index("notification_campaign_delivery_status_idx").on(table.campaignId, table.status),
  userStatusIndex: index("notification_campaign_delivery_user_status_idx").on(table.userId, table.status),
  retentionIndex: index("notification_campaign_deliveries_retention_idx").on(table.createdAt),
}));

export const opportunityDeliveryEvents = mysqlTable("opportunity_delivery_events", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  offerId: int("offerId").notNull(),
  quotaDay: varchar("quotaDay", { length: 10 }).notNull(),
  deliveredAt: timestamp("deliveredAt").defaultNow().notNull(),
  status: mysqlEnum("status", ["pending", "delivered", "expired", "failed"]).default("delivered").notNull(),
  attemptCount: int("attemptCount").default(1).notNull(),
  lastErrorCode: varchar("lastErrorCode", { length: 80 }),
  expiresAt: timestamp("expiresAt"),
  policyVersion: int("policyVersion").default(1).notNull(),
});
export const opportunityDeliveryIdempotency = mysqlTable("opportunity_delivery_idempotency", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  offerId: int("offerId").notNull(),
  popupEventId: int("popupEventId"),
  packageId: int("packageId").notNull().default(0),
  packageName: varchar("packageName", { length: 80 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  customerOfferUnique: uniqueIndex("opportunity_delivery_idempotency_user_offer_uq").on(table.userId, table.offerId),
  popupEventIdx: index("opportunity_delivery_idempotency_popup_idx").on(table.popupEventId),
}));
export const opportunityPopupEvents = mysqlTable("opportunity_popup_events", {
  id: int("id").autoincrement().primaryKey(),
  eventKey: varchar("eventKey", { length: 180 }).notNull().unique(),
  publicTradeId: varchar("publicTradeId", { length: 17 }),
  userId: int("userId").notNull(),
  offerId: int("offerId").notNull(),
  quotaDay: varchar("quotaDay", { length: 10 }).notNull(),
  packageId: int("packageId"),
  packageName: varchar("packageName", { length: 80 }).notNull(),
  symbol: varchar("symbol", { length: 40 }).notNull(),
  currency: varchar("currency", { length: 32 }).notNull(),
  minimumMinor: bigint("minimumMinor", { mode: "number" }).notNull(),
  expectedRewardBps: int("expectedRewardBps").notNull(),
  configuredProfitRateBps: int("configuredProfitRateBps").default(0).notNull(),
  configuredDurationSeconds: int("configuredDurationSeconds").default(0).notNull(),
  configuredPopupDisplaySeconds: int("configuredPopupDisplaySeconds").default(0).notNull(),
  packagePolicyVersionSnapshot: int("packagePolicyVersionSnapshot").default(1).notNull(),
  packageBadgeLabel: varchar("packageBadgeLabel", { length: 48 }),
  companyReferenceId: varchar("companyReferenceId", { length: 80 }),
  companyDisplayName: varchar("companyDisplayName", { length: 240 }),
  companyLogoUrl: varchar("companyLogoUrl", { length: 512 }),
  companyReferenceMetadataJson: text("companyReferenceMetadataJson"),
  companyReferenceOnly: boolean("companyReferenceOnly").default(true).notNull(),
  durationSeconds: int("durationSeconds"),
  badgeLabel: varchar("badgeLabel", { length: 40 }),
  badgeStyle: varchar("badgeStyle", { length: 16 }).default("neutral").notNull(),
  balanceAvailableMinor: bigint("balanceAvailableMinor", { mode: "number" }).default(0).notNull(),
  balanceStatus: mysqlEnum("balanceStatus", ["sufficient", "insufficient", "unknown"]).default("unknown").notNull(),
  marketObservedAt: timestamp("marketObservedAt"),
  marketSnapshotJson: text("marketSnapshotJson"),
  eventStatus: mysqlEnum("eventStatus", ["DELIVERED", "NOTICED", "OPENED", "DISMISSED", "WITHDRAWN", "TRADED", "SETTLED"]).default("DELIVERED").notNull(),
  deliveredAt: timestamp("deliveredAt").defaultNow().notNull(),
  deliveryStatus: mysqlEnum("deliveryStatus", ["queued", "in_progress", "retry_wait", "delivered", "received", "rendered", "failed", "dismissed", "expired"]).default("delivered").notNull(),
  deliveryAttemptCount: int("deliveryAttemptCount").default(0).notNull(),
  deliveryRetryAfter: timestamp("deliveryRetryAfter"),
  deliveryLeaseToken: varchar("deliveryLeaseToken", { length: 64 }),
  deliveryLeaseExpiresAt: timestamp("deliveryLeaseExpiresAt"),
  deliveryPolicyVersionSnapshot: int("deliveryPolicyVersionSnapshot").default(1).notNull(),
  lastErrorCode: varchar("lastErrorCode", { length: 80 }),
  executionStatus: mysqlEnum("executionStatus", ["READY", "RUNNING", "RETRYING", "SUCCEEDED", "FAILED"]).default("READY").notNull(),
  executionAttemptCount: int("executionAttemptCount").default(0).notNull(),
  executionRetryAfter: timestamp("executionRetryAfter"),
  executionLeaseToken: varchar("executionLeaseToken", { length: 64 }),
  executionRetryDay: varchar("executionRetryDay", { length: 10 }),
  executionDailyAttemptCount: int("executionDailyAttemptCount").default(0).notNull(),
  executionDailyAttemptDay: varchar("executionDailyAttemptDay", { length: 10 }),
  executionLastErrorCode: varchar("executionLastErrorCode", { length: 80 }),
  receivedAt: timestamp("receivedAt"),
  renderedAt: timestamp("renderedAt"),
  expiredAt: timestamp("expiredAt"),
  tradeId: int("tradeId"),
  policyVersion: int("policyVersion").default(1).notNull(),
  noticedAt: timestamp("noticedAt"),
  openedAt: timestamp("openedAt"),
  dismissedAt: timestamp("dismissedAt"),
  withdrawnAt: timestamp("withdrawnAt"),
  tradedAt: timestamp("tradedAt"),
  settledAt: timestamp("settledAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  publicTradeIdUnique: uniqueIndex("opportunity_popup_public_trade_id_uq").on(table.publicTradeId),
  dailyAttemptUserDayIdx: index("opportunity_popup_user_daily_attempt_day_idx").on(table.userId, table.executionDailyAttemptDay),
  pendingPackageIdIdx: index("opportunity_popup_pending_package_id_idx").on(table.userId, table.packageId, table.deliveryStatus),
  retryDueIdx: index("opportunity_popup_retry_due_idx").on(table.deliveryStatus, table.deliveryRetryAfter),
  customerOfferHistoryIdx: index("opportunity_popup_customer_offer_history_idx").on(table.userId, table.offerId, table.id),
  deliveryPackageCreatedIdx: index("opportunity_popup_delivery_package_idx").on(table.packageName, table.createdAt, table.id),
  deliveryCompanyCreatedIdx: index("opportunity_popup_delivery_company_idx").on(table.companyDisplayName, table.createdAt, table.id),
  deliveryStatusCreatedIdx: index("opportunity_popup_delivery_status_created_idx").on(table.deliveryStatus, table.createdAt, table.id),
}));
export const opportunityPopupDaily = mysqlTable("opportunity_popup_daily", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  eventDate: varchar("eventDate", { length: 10 }).notNull(),
  generatedCount: int("generatedCount").default(0).notNull(),
  queuedCount: int("queuedCount").default(0).notNull(),
  receivedCount: int("receivedCount").default(0).notNull(),
  renderedCount: int("renderedCount").default(0).notNull(),
  failedCount: int("failedCount").default(0).notNull(),
  expiredCount: int("expiredCount").default(0).notNull(),
  deliveredCount: int("deliveredCount").default(0).notNull(),
  noticedCount: int("noticedCount").default(0).notNull(),
  openedCount: int("openedCount").default(0).notNull(),
  dismissedCount: int("dismissedCount").default(0).notNull(),
  withdrawnCount: int("withdrawnCount").default(0).notNull(),
  tradedCount: int("tradedCount").default(0).notNull(),
  settledCount: int("settledCount").default(0).notNull(),
  zeroBalanceCount: int("zeroBalanceCount").default(0).notNull(),
  lastEventAt: timestamp("lastEventAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/**
 * First-party website analytics events (visits, logins, signups) used by the
 * administrator performance dashboard. Unlike the opportunity aggregate table,
 * raw events are kept so distinct-visitor/unique-login counts and the
 * country breakdown can be computed exactly on read. `eventDate` is the UTC day
 * key (YYYY-MM-DD) and is indexed with `eventType` for the daily rollups.
 */
export const siteAnalyticsEvents = mysqlTable("site_analytics_events", {
  id: int("id").autoincrement().primaryKey(),
  eventType: varchar("eventType", { length: 16 }).notNull(),
  eventDate: varchar("eventDate", { length: 10 }).notNull(),
  visitorKey: varchar("visitorKey", { length: 64 }),
  userId: int("userId"),
  countryCode: varchar("countryCode", { length: 8 }),
  source: varchar("source", { length: 24 }),
  path: varchar("path", { length: 255 }),
  userAgent: varchar("userAgent", { length: 255 }),
  ipAddress: varchar("ipAddress", { length: 128 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  eventDateTypeIdx: index("site_analytics_event_date_type_idx").on(table.eventDate, table.eventType),
  countryDateIdx: index("site_analytics_country_date_idx").on(table.countryCode, table.eventDate),
  visitorDateIdx: index("site_analytics_visitor_date_idx").on(table.visitorKey, table.eventDate),
  userTypeIdx: index("site_analytics_user_type_idx").on(table.userId, table.eventType),
}));

export const appSettings = mysqlTable("app_settings", {
  id: int("id").autoincrement().primaryKey(),
  settingKey: varchar("settingKey", { length: 120 }).notNull().unique(),
  settingValue: text("settingValue").notNull(),
  updatedBy: int("updatedBy"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const opportunityPackagePolicies = mysqlTable("opportunity_package_policies", {
  id: int("id").autoincrement().primaryKey(),
  packageName: varchar("packageName", { length: 80 }).notNull().unique(),
  badgeLabel: varchar("badgeLabel", { length: 40 }),
  badgeStyle: varchar("badgeStyle", { length: 16 }).default("neutral").notNull(),
  minimumPayoutRateBps: int("minimumPayoutRateBps"),
  maximumPayoutRateBps: int("maximumPayoutRateBps"),
  minimumTradeDurationSeconds: int("minimumTradeDurationSeconds"),
  maximumTradeDurationSeconds: int("maximumTradeDurationSeconds"),
  companyRotationEnabled: boolean("companyRotationEnabled").default(true).notNull(),
  companyRotationCountryNames: text("companyRotationCountryNames"),
  companyRotationRepeatPolicy: mysqlEnum("companyRotationRepeatPolicy", ["avoid_until_exhausted", "allow_repeats"]).default("avoid_until_exhausted").notNull(),
  maxPopupsPerDay: int("maxPopupsPerDay").default(10).notNull(),
  maxVisibleOffers: int("maxVisibleOffers").default(10).notNull(),
  minimumTradeUnits: int("minimumTradeUnits").default(1000).notNull(),
  maximumTradeUnits: int("maximumTradeUnits").default(100000).notNull(),
  minHourlyTarget: int("minHourlyTarget").default(0).notNull(),
  normalHourlyTarget: int("normalHourlyTarget").default(0).notNull(),
  marketInfluenceBps: int("marketInfluenceBps").default(5000).notNull(),
  burstEnabled: boolean("burstEnabled").default(false).notNull(),
  maxBurstSize: int("maxBurstSize").default(0).notNull(),
  enabled: boolean("enabled").default(false).notNull(),
  automaticDelivery: boolean("automaticDelivery").default(false).notNull(),
  dailyPopupTarget: int("dailyPopupTarget").default(10).notNull(),
  schedulingPeriod: mysqlEnum("schedulingPeriod", ["rolling_24h", "calendar_day"]).default("rolling_24h").notNull(),
  minIntervalSeconds: int("minIntervalSeconds").default(45).notNull(),
  maxIntervalSeconds: int("maxIntervalSeconds").default(3600).notNull(),
  randomizationEnabled: boolean("randomizationEnabled").default(true).notNull(),
  completionDisplaySeconds: int("completionDisplaySeconds").default(8).notNull(),
  postCompletionIntervalSeconds: int("postCompletionIntervalSeconds").default(30).notNull(),
  maxPendingDeliveries: int("maxPendingDeliveries").default(3).notNull(),
  deliveryRetryPolicy: mysqlEnum("deliveryRetryPolicy", ["none", "temporary"]).default("temporary").notNull(),
  expiryHandling: mysqlEnum("expiryHandling", ["expire", "retry"]).default("expire").notNull(),
  duplicatePrevention: boolean("duplicatePrevention").default(true).notNull(),
  audioEnabled: boolean("audioEnabled").default(true).notNull(),
  audioSound: varchar("audioSound", { length: 80 }).default("soft-chime").notNull(),
  automaticTradingEnabled: boolean("automaticTradingEnabled").default(true).notNull(),
  // Retired allocation gates (owner-approved simplification). Retained as columns
  // for the main-migration schema contract; 0/false means "no additional limit".
  maxTradeAttemptsPerDay: int("maxTradeAttemptsPerDay").default(0).notNull(),
  tradeRetryDelaySeconds: int("tradeRetryDelaySeconds").default(30).notNull(),
  requirePreviousSettlement: boolean("requirePreviousSettlement").default(false).notNull(),
  minSettlementDelaySeconds: int("minSettlementDelaySeconds").default(0).notNull(),
  maxSettlementDelaySeconds: int("maxSettlementDelaySeconds").default(0).notNull(),
  minimumRewardBps: int("minimumRewardBps").default(0).notNull(),
  allowedOpportunityTypes: text("allowedOpportunityTypes"),
  maxDailyRewardMinor: bigint("maxDailyRewardMinor", { mode: "number" }).default(0).notNull(),
  rewardLimitCurrency: varchar("rewardLimitCurrency", { length: 12 }).default("USD").notNull(),
  dailyRewardWindow: mysqlEnum("dailyRewardWindow", ["rolling_24h", "calendar_day"]).default("calendar_day").notNull(),
  maxRewardPerTradeMinor: bigint("maxRewardPerTradeMinor", { mode: "number" }).default(0).notNull(),
  unsettledRewardPolicy: mysqlEnum("unsettledRewardPolicy", ["reserve", "ignore"]).default("reserve").notNull(),
  capReachedPolicy: mysqlEnum("capReachedPolicy", ["stop_new_trades", "allow_principal_only"]).default("stop_new_trades").notNull(),
  settlementConfirmationState: mysqlEnum("settlementConfirmationState", ["ledger_and_wallet", "ledger_only"]).default("ledger_and_wallet").notNull(),
  settlementRetryPolicy: mysqlEnum("settlementRetryPolicy", ["temporary", "manual"]).default("temporary").notNull(),
  maxSettlementAttempts: int("maxSettlementAttempts").default(3).notNull(),
  policyVersion: int("policyVersion").default(1).notNull(),
  updatedBy: int("updatedBy"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const customerBalances = mysqlTable("customer_balances", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  currency: varchar("currency", { length: 12 }).notNull(),
  availableMinor: bigint("availableMinor", { mode: "number" }).default(0).notNull(),
  lockedMinor: bigint("lockedMinor", { mode: "number" }).default(0).notNull(),
  promotionalMinor: bigint("promotionalMinor", { mode: "number" }).default(0).notNull(),
  earnedMinor: bigint("earnedMinor", { mode: "number" }).default(0).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  userCurrencyIdx: index("customer_balances_user_currency_idx").on(table.userId, table.currency),
}));

export const currencyRegistry = mysqlTable("currency_registry", {
  id: int("id").autoincrement().primaryKey(),
  code: varchar("code", { length: 32 }).notNull().unique(),
  name: varchar("name", { length: 120 }).notNull(),
  symbol: varchar("symbol", { length: 16 }).notNull(),
  scale: int("scale").default(2).notNull(),
  assetType: mysqlEnum("assetType", ["fiat", "crypto", "token"]).default("fiat").notNull(),
  usdRate: varchar("usdRate", { length: 64 }).default("1").notNull(),
  rateProvider: varchar("rateProvider", { length: 120 }).default("manual").notNull(),
  externalCode: varchar("externalCode", { length: 80 }),
  enabled: boolean("enabled").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const balanceLedger = mysqlTable("balance_ledger", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  currency: varchar("currency", { length: 12 }).notNull(),
  amountMinor: bigint("amountMinor", { mode: "number" }).notNull(),
  /** Positive, evidence-backed USD-minor snapshot for an authorized admin-entered qualifying deposit; null for all other ledger entries. */
  qualifyingDepositUsdMinor: bigint("qualifyingDepositUsdMinor", { mode: "number" }),
  qualifyingDepositRate: varchar("qualifyingDepositRate", { length: 64 }),
  qualifyingDepositRateProvider: varchar("qualifyingDepositRateProvider", { length: 120 }),
  qualifyingDepositRateAt: timestamp("qualifyingDepositRateAt"),
  qualifyingDepositReversalOfId: int("qualifyingDepositReversalOfId"),
  entryType: varchar("entryType", { length: 40 }).notNull(),
  reference: varchar("reference", { length: 80 }).notNull(),
  withdrawable: boolean("withdrawable").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  userCurrencyIdx: index("balance_ledger_user_currency_idx").on(table.userId, table.currency, table.id),
  referenceIdx: index("balance_ledger_reference_idx").on(table.reference),
}));

export const opportunityOffers = mysqlTable("opportunity_offers", {
  id: int("id").autoincrement().primaryKey(),
  assignedUserId: int("assignedUserId"),
  assignedPackageId: int("assignedPackageId"),
  assignedPackageSubscriptionId: int("assignedPackageSubscriptionId"),
  generationTemplateId: int("generationTemplateId"),
  generationKey: varchar("generationKey", { length: 180 }),
  companyReferenceId: varchar("companyReferenceId", { length: 32 }),
  companyDisplayName: varchar("companyDisplayName", { length: 240 }),
  companyLogoUrl: varchar("companyLogoUrl", { length: 500 }),
  companyReferenceMetadataJson: longtext("companyReferenceMetadataJson"),
  configuredProfitRateBps: int("configuredProfitRateBps"),
  configuredDurationSeconds: int("configuredDurationSeconds"),
  packagePolicyVersionSnapshot: int("packagePolicyVersionSnapshot"),
  symbol: varchar("symbol", { length: 40 }).notNull(),
  venueFrom: varchar("venueFrom", { length: 80 }).notNull(),
  venueTo: varchar("venueTo", { length: 80 }).notNull(),
  currency: varchar("currency", { length: 12 }).notNull(),
  minimumMinor: bigint("minimumMinor", { mode: "number" }).notNull(),
  expectedRewardBps: int("expectedRewardBps").notNull(),
  durationSeconds: int("durationSeconds").notNull(),
  opensAt: timestamp("opensAt").notNull(),
  closesAt: timestamp("closesAt").notNull(),
  rewardAt: timestamp("rewardAt").notNull(),
  status: mysqlEnum("status", ["scheduled", "open", "closed", "settled", "cancelled"]).default("open").notNull(),
  instrumentId: int("instrumentId"),
  marketSnapshotId: int("marketSnapshotId"),
  marketValueUsd: varchar("marketValueUsd", { length: 64 }),
  sector: varchar("sector", { length: 120 }),
  industry: varchar("industry", { length: 160 }),
  listingStatus: varchar("listingStatus", { length: 40 }),
  marketObservedAt: timestamp("marketObservedAt"),
  simulationSeed: varchar("simulationSeed", { length: 128 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  generationKeyUnique: uniqueIndex("opportunity_offers_generation_key_uq").on(table.generationKey),
  assignedUserStatusIdx: index("opportunity_offers_assigned_user_status_idx").on(table.assignedUserId, table.status, table.closesAt),
  templateIdx: index("opportunity_offers_generation_template_idx").on(table.generationTemplateId, table.createdAt),
}));
export const opportunityGenerationTemplates = mysqlTable("opportunity_generation_templates", {
  id: int("id").autoincrement().primaryKey(),
  templateName: varchar("templateName", { length: 120 }).notNull(),
  companyReferenceId: varchar("companyReferenceId", { length: 32 }).notNull(),
  symbol: varchar("symbol", { length: 40 }).notNull(),
  venueFrom: varchar("venueFrom", { length: 80 }).notNull(),
  venueTo: varchar("venueTo", { length: 80 }).notNull(),
  currency: varchar("currency", { length: 12 }).notNull(),
  minimumMinor: bigint("minimumMinor", { mode: "number" }).notNull(),
  sourceReference: varchar("sourceReference", { length: 160 }).notNull(),
  reviewNotes: text("reviewNotes").notNull(),
  status: mysqlEnum("status", ["draft", "approved", "disabled", "archived"]).default("draft").notNull(),
  version: int("version").default(1).notNull(),
  createdBy: int("createdBy").notNull(),
  updatedBy: int("updatedBy").notNull(),
  approvedBy: int("approvedBy"),
  approvedAt: timestamp("approvedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  statusCompanyIdx: index("opportunity_generation_templates_status_company_idx").on(table.status, table.companyReferenceId),
  companyIdx: index("opportunity_generation_templates_company_idx").on(table.companyReferenceId, table.id),
}));
export const opportunityGenerationBatches = mysqlTable("opportunity_generation_batches", {
  id: varchar("id", { length: 64 }).primaryKey(),
  status: mysqlEnum("status", ["running", "completed", "partial", "failed"]).default("running").notNull(),
  batchSize: int("batchSize").notNull(),
  customersScanned: int("customersScanned").default(0).notNull(),
  opportunitiesGenerated: int("opportunitiesGenerated").default(0).notNull(),
  failures: int("failures").default(0).notNull(),
  failureSummary: longtext("failureSummary"),
  startedAt: timestamp("startedAt").defaultNow().notNull(),
  completedAt: timestamp("completedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  statusStartedIdx: index("opportunity_generation_batches_status_started_idx").on(table.status, table.startedAt),
}));
export const opportunityGenerationAssignments = mysqlTable("opportunity_generation_assignments", {
  id: int("id").autoincrement().primaryKey(),
  generationKey: varchar("generationKey", { length: 180 }).notNull().unique(),
  batchId: varchar("batchId", { length: 64 }).notNull(),
  userId: int("userId").notNull(),
  offerId: int("offerId").notNull().unique(),
  templateId: int("templateId"),
  templateVersion: int("templateVersion"),
  packageId: int("packageId").notNull(),
  packageSubscriptionId: int("packageSubscriptionId").notNull(),
  packageName: varchar("packageName", { length: 80 }).notNull(),
  packagePolicyVersion: int("packagePolicyVersion").notNull(),
  companyReferenceId: varchar("companyReferenceId", { length: 32 }).notNull(),
  configuredProfitRateBps: int("configuredProfitRateBps").notNull(),
  configuredDurationSeconds: int("configuredDurationSeconds").notNull(),
  packageSnapshotJson: longtext("packageSnapshotJson").notNull(),
  status: mysqlEnum("status", ["generated", "delivered", "failed", "expired", "cancelled"]).default("generated").notNull(),
  failureReason: varchar("failureReason", { length: 240 }),
  generatedAt: timestamp("generatedAt").defaultNow().notNull(),
  assignedAt: timestamp("assignedAt"),
  deliveredAt: timestamp("deliveredAt"),
  expiresAt: timestamp("expiresAt").notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  userStatusExpiryIdx: index("opportunity_generation_assignments_user_status_expiry_idx").on(table.userId, table.status, table.expiresAt),
  packageWindowIdx: index("opportunity_generation_assignments_package_window_idx").on(table.packageSubscriptionId, table.generatedAt),
  templateIdx: index("opportunity_generation_assignments_template_idx").on(table.templateId, table.generatedAt),
  batchIdx: index("opportunity_generation_assignments_batch_idx").on(table.batchId, table.generatedAt),
  deliveryGeneratedIdx: index("opportunity_generation_assignments_delivery_generated_idx").on(table.generatedAt, table.id),
  deliveryPackageIdx: index("opportunity_generation_assignments_delivery_package_idx").on(table.packageName, table.generatedAt, table.id),
  deliveryCompanyIdx: index("opportunity_generation_assignments_delivery_company_idx").on(table.companyReferenceId, table.generatedAt, table.id),
}));
export const opportunityDeliveryHistory = mysqlTable("opportunity_delivery_history", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  offerId: int("offerId").notNull(),
  eventKey: varchar("eventKey", { length: 120 }).notNull(),
  eventType: varchar("eventType", { length: 40 }).notNull(),
  observedStatus: varchar("observedStatus", { length: 24 }),
  attemptNumber: int("attemptNumber"),
  errorCode: varchar("errorCode", { length: 80 }),
  occurredAt: timestamp("occurredAt").defaultNow().notNull(),
}, (table) => ({
  eventUnique: uniqueIndex("opportunity_delivery_history_customer_offer_event_uq").on(table.userId, table.offerId, table.eventKey),
  customerOfferTimeIdx: index("opportunity_delivery_history_customer_offer_time_idx").on(table.userId, table.offerId, table.occurredAt, table.id),
  customerTypeOfferTimeIdx: index("opportunity_delivery_history_customer_type_offer_time_idx").on(table.userId, table.eventType, table.offerId, table.occurredAt),
  userReference: foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: "opportunity_delivery_history_user_fk" }).onDelete("cascade"),
  offerReference: foreignKey({ columns: [table.offerId], foreignColumns: [opportunityOffers.id], name: "opportunity_delivery_history_offer_fk" }).onDelete("cascade"),
}));
export const marketInstruments = mysqlTable("market_instruments", {
  id: int("id").autoincrement().primaryKey(),
  symbol: varchar("symbol", { length: 40 }).notNull().unique(),
  name: varchar("name", { length: 240 }).notNull(),
  exchange: varchar("exchange", { length: 80 }),
  country: varchar("country", { length: 80 }),
  sector: varchar("sector", { length: 120 }),
  industry: varchar("industry", { length: 160 }),
  listingStatus: varchar("listingStatus", { length: 40 }).default("active").notNull(),
  source: varchar("source", { length: 80 }).notNull(),
  rawJson: text("rawJson").notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
export const marketSnapshots = mysqlTable("market_snapshots", {
  id: int("id").autoincrement().primaryKey(),
  instrumentId: int("instrumentId").notNull(),
  priceUsd: varchar("priceUsd", { length: 64 }),
  marketValueUsd: varchar("marketValueUsd", { length: 64 }),
  volume: varchar("volume", { length: 64 }),
  netChange: varchar("netChange", { length: 64 }),
  percentChange: varchar("percentChange", { length: 64 }),
  observedAt: timestamp("observedAt").notNull(),
  source: varchar("source", { length: 80 }).notNull(),
  rawJson: text("rawJson").notNull(),
});
export const fxRateSnapshots = mysqlTable("fx_rate_snapshots", {
  id: int("id").autoincrement().primaryKey(),
  baseAsset: varchar("baseAsset", { length: 16 }).notNull(),
  quoteAsset: varchar("quoteAsset", { length: 16 }).notNull(),
  rate: varchar("rate", { length: 64 }).notNull(),
  provider: varchar("provider", { length: 80 }).notNull(),
  sourceDate: varchar("sourceDate", { length: 64 }),
  observedAt: timestamp("observedAt").defaultNow().notNull(),
  rawJson: text("rawJson").notNull(),
});

export const missedOpportunities = mysqlTable("missed_opportunities", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  offerId: int("offerId").notNull(),
  symbol: varchar("symbol", { length: 40 }).notNull(),
  currency: varchar("currency", { length: 12 }).notNull(),
  amountMinor: bigint("amountMinor", { mode: "number" }).notNull(),
  availableMinorAtOpportunity: bigint("availableMinorAtOpportunity", { mode: "number" }).default(0).notNull(),
  shortfallMinor: bigint("shortfallMinor", { mode: "number" }).default(0).notNull(),
  potentialRewardMinor: bigint("potentialRewardMinor", { mode: "number" }).notNull(),
  expectedRewardBps: int("expectedRewardBps").notNull(),
  reason: varchar("reason", { length: 80 }).notNull(),
  status: mysqlEnum("status", ["MISSED", "EXECUTED"]).default("MISSED").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const tradeSettlementReferenceClaims = mysqlTable("trade_settlement_reference_claims", {
  settlementReference: varchar("settlementReference", { length: 160 }).primaryKey(),
  tradeId: int("tradeId").notNull().unique(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const tradeSettlementRecoveryCases = mysqlTable("trade_settlement_recovery_cases", {
  id: int("id").autoincrement().primaryKey(),
  tradeId: int("tradeId").notNull(),
  userId: int("userId").notNull(),
  currency: varchar("currency", { length: 12 }).notNull(),
  settlementReference: varchar("settlementReference", { length: 160 }),
  correctionMode: mysqlEnum("correctionMode", ["ledger_only", "wallet_and_ledger"]).notNull(),
  amountMinor: bigint("amountMinor", { mode: "number" }).notNull(),
  evidenceReference: varchar("evidenceReference", { length: 160 }).notNull(),
  evidenceSummary: text("evidenceSummary").notNull(),
  reason: text("reason").notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 180 }).notNull(),
  status: mysqlEnum("status", ["pending_approval", "approved", "rejected", "resolved"]).default("pending_approval").notNull(),
  proposedBy: int("proposedBy").notNull(),
  approvedBy: int("approvedBy"),
  reviewNote: text("reviewNote"),
  reviewedAt: timestamp("reviewedAt"),
  resolvedBy: int("resolvedBy"),
  resolvedAt: timestamp("resolvedAt"),
  recoveryLedgerReference: varchar("recoveryLedgerReference", { length: 80 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  idempotencyUnique: uniqueIndex("trade_settlement_recovery_idempotency_unique").on(table.idempotencyKey),
  recoveryLedgerReferenceUnique: uniqueIndex("trade_settlement_recovery_ledger_reference_unique").on(table.recoveryLedgerReference),
  statusCreatedIdx: index("trade_settlement_recovery_status_created_idx").on(table.status, table.createdAt, table.id),
  tradeIdx: index("trade_settlement_recovery_trade_idx").on(table.tradeId, table.id),
}));

export const settlementEvidenceRecords = mysqlTable("settlement_evidence_records", {
  id: int("id").autoincrement().primaryKey(),
  tradeId: int("tradeId").notNull(),
  evidenceReference: varchar("evidenceReference", { length: 160 }).notNull(),
  evidenceType: varchar("evidenceType", { length: 40 }).notNull(),
  originalFilename: varchar("originalFilename", { length: 255 }),
  mimeType: varchar("mimeType", { length: 160 }),
  sizeBytes: int("sizeBytes"),
  sha256: varchar("sha256", { length: 64 }),
  storageKey: varchar("storageKey", { length: 512 }),
  submittedBy: int("submittedBy").notNull(),
  submittedAt: timestamp("submittedAt").defaultNow().notNull(),
  verificationStatus: mysqlEnum("verificationStatus", ["submitted", "under_review", "approved", "rejected"]).default("submitted").notNull(),
  verifiedBy: int("verifiedBy"),
  verifiedAt: timestamp("verifiedAt"),
  verificationNotes: text("verificationNotes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  tradeReferenceUnique: uniqueIndex("settlement_evidence_trade_reference_uq").on(table.tradeId, table.evidenceReference),
  tradeStatusIdx: index("settlement_evidence_trade_status_idx").on(table.tradeId, table.verificationStatus, table.id),
  storageKeyUnique: uniqueIndex("settlement_evidence_storage_key_uq").on(table.storageKey),
}));

export const settlementEvidenceAuditEvents = mysqlTable("settlement_evidence_audit_events", {
  id: int("id").autoincrement().primaryKey(),
  evidenceId: int("evidenceId").notNull(),
  tradeId: int("tradeId").notNull(),
  action: varchar("action", { length: 80 }).notNull(),
  fromStatus: varchar("fromStatus", { length: 40 }),
  toStatus: varchar("toStatus", { length: 40 }),
  actorUserId: int("actorUserId").notNull(),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  evidenceHistoryIdx: index("settlement_evidence_audit_evidence_idx").on(table.evidenceId, table.createdAt, table.id),
  tradeHistoryIdx: index("settlement_evidence_audit_trade_idx").on(table.tradeId, table.createdAt, table.id),
}));

export const tradePositions = mysqlTable("trade_positions", {
  id: int("id").autoincrement().primaryKey(),
  publicTradeId: varchar("publicTradeId", { length: 17 }),
  userId: int("userId").notNull(),
  offerId: int("offerId").notNull(),
  packageSubscriptionId: int("packageSubscriptionId"),
  currency: varchar("currency", { length: 12 }).notNull(),
  principalMinor: bigint("principalMinor", { mode: "number" }).notNull(),
  expectedRewardMinor: bigint("expectedRewardMinor", { mode: "number" }).notNull(),
  configuredProfitRateBps: int("configuredProfitRateBps").default(0).notNull(),
  configuredDurationSeconds: int("configuredDurationSeconds").default(0).notNull(),
  packagePolicyVersionSnapshot: int("packagePolicyVersionSnapshot").default(1).notNull(),
  companyReferenceId: varchar("companyReferenceId", { length: 80 }),
  companyDisplayName: varchar("companyDisplayName", { length: 240 }),
  companyLogoUrl: varchar("companyLogoUrl", { length: 512 }),
  companyReferenceMetadataJson: text("companyReferenceMetadataJson"),
  companyReferenceOnly: boolean("companyReferenceOnly").default(true).notNull(),
  walletFundingPlanJson: text("walletFundingPlanJson"),
  instrumentIdSnapshot: int("instrumentIdSnapshot"),
  entryMarketSnapshotId: int("entryMarketSnapshotId"),
  entryPriceUsd: varchar("entryPriceUsd", { length: 64 }),
  exitMarketSnapshotId: int("exitMarketSnapshotId"),
  exitPriceUsd: varchar("exitPriceUsd", { length: 64 }),
  settlementResultSource: varchar("settlementResultSource", { length: 80 }),
  settlementProvider: varchar("settlementProvider", { length: 120 }),
  settlementObservedAt: timestamp("settlementObservedAt"),
  status: mysqlEnum("status", ["pending", "confirmed", "settled", "cancelled"]).default("confirmed").notNull(),
  confirmedAt: timestamp("confirmedAt").defaultNow().notNull(),
  settlesAt: timestamp("settlesAt").notNull(),
  settlementReviewAt: timestamp("settlementReviewAt"),
  creditAt: timestamp("creditAt"),
  settledAt: timestamp("settledAt"),
  lifecycleStage: varchar("lifecycleStage", { length: 48 }).default("Trade Allocated").notNull(),
  settlementStatus: varchar("settlementStatus", { length: 32 }).default("pending").notNull(),
  rewardReservedMinor: bigint("rewardReservedMinor", { mode: "number" }).default(0).notNull(),
  rewardCreditedMinor: bigint("rewardCreditedMinor", { mode: "number" }).default(0).notNull(),
  realizedGrossProfitMinor: bigint("realizedGrossProfitMinor", { mode: "number" }).default(0).notNull(),
  platformFeeMinor: bigint("platformFeeMinor", { mode: "number" }).default(0).notNull(),
  netProfitMinor: bigint("netProfitMinor", { mode: "number" }).default(0).notNull(),
  feePolicyVersion: int("feePolicyVersion").default(1).notNull(),
  platformFeeRateBps: int("platformFeeRateBps").default(1500).notNull(),
  platformFeeRoundingMode: varchar("platformFeeRoundingMode", { length: 20 }).default("half_up").notNull(),
  packageIdSnapshot: int("packageIdSnapshot"),
  packageFeeRateBpsSnapshot: int("packageFeeRateBpsSnapshot"),
  packageFeeRoundingModeSnapshot: varchar("packageFeeRoundingModeSnapshot", { length: 20 }),
  packageFeePolicyVersionSnapshot: int("packageFeePolicyVersionSnapshot"),
  packageFeeEffectiveAtSnapshot: timestamp("packageFeeEffectiveAtSnapshot"),
  settlementOutcome: varchar("settlementOutcome", { length: 32 }).default("legacy_unrecorded").notNull(),
  walletUpdatedAt: timestamp("walletUpdatedAt"),
  completionAt: timestamp("completionAt"),
  transactionReference: varchar("transactionReference", { length: 120 }),
  settlementReference: varchar("settlementReference", { length: 160 }),
  settlementConfirmedAt: timestamp("settlementConfirmedAt"),
  settlementConfirmedBy: int("settlementConfirmedBy"),
  settlementNotes: varchar("settlementNotes", { length: 2000 }),
  policyVersion: int("policyVersion").default(1).notNull(),
}, (table) => ({
  publicTradeIdUnique: uniqueIndex("trade_positions_public_trade_id_uq").on(table.publicTradeId),
  statusSettlementUserCurrencyIdx: index("trade_positions_status_settlement_user_currency_idx").on(table.status, table.settlementStatus, table.userId, table.currency),
  settlementReferenceIdx: index("trade_positions_settlement_reference_idx").on(table.settlementReference),
}));
export const tradePublicIds = mysqlTable("trade_public_ids", {
  publicId: varchar("publicId", { length: 17 }).primaryKey(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export const tradeLifecycleEvents = mysqlTable("trade_lifecycle_events", {
  id: int("id").autoincrement().primaryKey(),
  tradeId: int("tradeId").notNull(),
  userId: int("userId").notNull(),
  eventType: varchar("eventType", { length: 48 }).notNull(),
  stage: varchar("stage", { length: 64 }).notNull(),
  payloadJson: text("payloadJson"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export const tradeRewardReservations = mysqlTable("trade_reward_reservations", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  tradeId: int("tradeId").notNull().unique(),
  packageName: varchar("packageName", { length: 40 }).notNull(),
  windowKey: varchar("windowKey", { length: 40 }).notNull(),
  currency: varchar("currency", { length: 12 }).notNull(),
  reservedMinor: bigint("reservedMinor", { mode: "number" }).notNull(),
  status: mysqlEnum("status", ["reserved", "credited", "released"]).default("reserved").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const assetPrecisions = mysqlTable("asset_precisions", {
  id: int("id").autoincrement().primaryKey(),
  code: varchar("code", { length: 32 }).notNull().unique(),
  scale: int("scale").notNull(),
  minimumUnit: varchar("minimumUnit", { length: 64 }).notNull(),
  roundingMode: mysqlEnum("roundingMode", ["half_up", "down", "up", "half_even"]).default("half_up").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const companies = mysqlTable("companies", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 160 }).notNull(),
  logoUrl: varchar("logoUrl", { length: 512 }),
  status: mysqlEnum("status", ["active", "disabled"]).default("active").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const packages = mysqlTable("packages", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 80 }).notNull().unique(),
  minimumQualifyingBalanceUsdMinor: bigint("minimumQualifyingBalanceUsdMinor", { mode: "number" }).default(10000).notNull(),
  durationMonths: int("durationMonths").default(1).notNull(),
  opportunitiesPerDay: int("opportunitiesPerDay").default(6).notNull(),
  termsVersion: int("termsVersion").default(1).notNull(),
  startsAt: timestamp("startsAt"),
  expiresAt: timestamp("expiresAt"),
  maxPopupsPerDay: int("maxPopupsPerDay").default(0).notNull(),
  maxActiveInvestments: int("maxActiveInvestments").default(0).notNull(),
  enabled: boolean("enabled").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const tradingPackageFeePolicyVersions = mysqlTable("trading_package_fee_policy_versions", {
  packageId: int("packageId").notNull(),
  version: int("version").notNull(),
  feeRateBps: int("feeRateBps").notNull(),
  roundingMode: varchar("roundingMode", { length: 20 }).notNull(),
  effectiveAt: timestamp("effectiveAt").notNull(),
  changedBy: varchar("changedBy", { length: 80 }).notNull(),
  changedAt: timestamp("changedAt").defaultNow().notNull(),
  reason: text("reason").notNull(),
  source: varchar("source", { length: 80 }).notNull(),
}, (table) => ({
  packageVersionPrimary: uniqueIndex("trading_package_fee_policy_version_pk").on(table.packageId, table.version),
  packageEffectiveIndex: index("trading_package_fee_policy_effective_idx").on(table.packageId, table.effectiveAt, table.version),
}));

export const packageEntitlements = mysqlTable("package_entitlements", {
  id: int("id").autoincrement().primaryKey(),
  packageId: int("packageId").notNull(),
  entitlementKey: varchar("entitlementKey", { length: 120 }).notNull(),
  entitlementValue: varchar("entitlementValue", { length: 512 }).notNull(),
});

export const customerPackageSubscriptions = mysqlTable("customer_package_subscriptions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  packageId: int("packageId").notNull(),
  startsAt: timestamp("startsAt").notNull(),
  expiresAt: timestamp("expiresAt"),
  status: mysqlEnum("status", ["active", "expired", "cancelled"]).default("active").notNull(),
  activationKey: varchar("activationKey", { length: 128 }).unique(),
  termsSnapshotJson: text("termsSnapshotJson").default("{}").notNull(),
  qualifyingBalanceUsdMinor: bigint("qualifyingBalanceUsdMinor", { mode: "number" }).default(0).notNull(),
  packageTermsVersion: int("packageTermsVersion").default(1).notNull(),
  activatedAt: timestamp("activatedAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  tradingWorkerStatusUserIdx: index("customer_package_subscriptions_worker_status_user_idx").on(table.status, table.userId, table.startsAt),
}));

export const v5Opportunities = mysqlTable("v5_opportunities", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  tradingTypeId: int("tradingTypeId").notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  practiceMode: mysqlEnum("practiceMode", ["PRACTICE", "SIMULATION", "RESEARCH"]).default("PRACTICE").notNull(),
  currency: varchar("currency", { length: 32 }).notNull(),
  fixedInvestment: varchar("fixedInvestment", { length: 128 }).notNull(),
  grossProfitRate: varchar("grossProfitRate", { length: 128 }).notNull(),
  durationSeconds: int("durationSeconds").notNull(),
  status: mysqlEnum("status", ["DRAFT", "ACTIVE", "PAUSED", "DISABLED", "EXPIRED"]).default("DRAFT").notNull(),
  maxPurchases: int("maxPurchases"),
  currentPurchases: int("currentPurchases").default(0).notNull(),
  eligibilityJson: text("eligibilityJson"),
  startsAt: timestamp("startsAt"),
  expiresAt: timestamp("expiresAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const v5Purchases = mysqlTable("v5_purchases", {
  id: int("id").autoincrement().primaryKey(),
  opportunityId: int("opportunityId").notNull(),
  userId: int("userId").notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 128 }).notNull().unique(),
  status: mysqlEnum("status", ["PENDING", "SUCCESSFUL", "FAILED", "CANCELLED", "EXPIRED"]).default("PENDING").notNull(),
  attemptedAt: timestamp("attemptedAt").defaultNow().notNull(),
  successfulAt: timestamp("successfulAt"),
  failureReason: varchar("failureReason", { length: 255 }),
});

export const v5SuccessfulPurchaseKeys = mysqlTable("v5_successful_purchase_keys", {
  id: int("id").autoincrement().primaryKey(),
  opportunityId: int("opportunityId").notNull(),
  userId: int("userId").notNull(),
  purchaseId: int("purchaseId").notNull(),
});

export const v5Wallets = mysqlTable("v5_wallets", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  assetCode: varchar("assetCode", { length: 32 }).notNull(),
  availableAmount: varchar("availableAmount", { length: 128 }).default("0").notNull(),
  lockedAmount: varchar("lockedAmount", { length: 128 }).default("0").notNull(),
  pendingAmount: varchar("pendingAmount", { length: 128 }).default("0").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const v5WalletLedger = mysqlTable("v5_wallet_ledger", {
  id: int("id").autoincrement().primaryKey(),
  walletId: int("walletId").notNull(),
  entryType: varchar("entryType", { length: 40 }).notNull(),
  amount: varchar("amount", { length: 128 }).notNull(),
  assetCode: varchar("assetCode", { length: 32 }).notNull(),
  referenceType: varchar("referenceType", { length: 80 }).notNull(),
  referenceId: varchar("referenceId", { length: 128 }).notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 128 }).notNull().unique(),
  reversalOfId: int("reversalOfId"),
  precisionSnapshotJson: text("precisionSnapshotJson").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const v5IdempotencyKeys = mysqlTable("v5_idempotency_keys", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId"),
  keyValue: varchar("keyValue", { length: 160 }).notNull().unique(),
  command: varchar("command", { length: 120 }).notNull(),
  resultJson: text("resultJson"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const v5AuditEvents = mysqlTable("v5_audit_events", {
  id: int("id").autoincrement().primaryKey(),
  actorUserId: int("actorUserId"),
  action: varchar("action", { length: 160 }).notNull(),
  entityType: varchar("entityType", { length: 80 }).notNull(),
  entityId: varchar("entityId", { length: 128 }).notNull(),
  reason: text("reason"),
  reference: varchar("reference", { length: 160 }),
  metadataJson: text("metadataJson"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const v5FundingPlans = mysqlTable("v5_funding_plans", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  destinationAsset: varchar("destinationAsset", { length: 32 }).notNull(),
  destinationAmount: varchar("destinationAmount", { length: 128 }).notNull(),
  sourcesJson: text("sourcesJson").notNull(),
  status: mysqlEnum("status", ["QUOTED", "APPROVED", "EXECUTED", "FAILED"]).default("QUOTED").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const v5FxQuotes = mysqlTable("v5_fx_quotes", {
  id: int("id").autoincrement().primaryKey(),
  provider: varchar("provider", { length: 120 }).notNull(),
  fromAsset: varchar("fromAsset", { length: 32 }).notNull(),
  toAsset: varchar("toAsset", { length: 32 }).notNull(),
  sourceAmount: varchar("sourceAmount", { length: 128 }).notNull(),
  destinationAmount: varchar("destinationAmount", { length: 128 }).notNull(),
  rate: varchar("rate", { length: 128 }).notNull(),
  fee: varchar("fee", { length: 128 }).notNull(),
  spread: varchar("spread", { length: 128 }).notNull(),
  quotedAt: timestamp("quotedAt").notNull(),
  validUntil: timestamp("validUntil").notNull(),
  status: mysqlEnum("status", ["QUOTED", "EXECUTED", "EXPIRED", "REJECTED"]).default("QUOTED").notNull(),
  reference: varchar("reference", { length: 160 }).notNull(),
});

export const v5Conversions = mysqlTable("v5_conversions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  quoteId: int("quoteId").notNull(),
  fundingPlanId: int("fundingPlanId").notNull(),
  sourceAsset: varchar("sourceAsset", { length: 32 }).notNull(),
  destinationAsset: varchar("destinationAsset", { length: 32 }).notNull(),
  sourceAmount: varchar("sourceAmount", { length: 128 }).notNull(),
  destinationAmount: varchar("destinationAmount", { length: 128 }).notNull(),
  executionRate: varchar("executionRate", { length: 128 }).notNull(),
  fee: varchar("fee", { length: 128 }).notNull(),
  status: mysqlEnum("status", ["PENDING", "COMPLETED", "FAILED", "REVERSED"]).default("PENDING").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const v5Investments = mysqlTable("v5_investments", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  opportunityId: int("opportunityId").notNull(),
  purchaseId: int("purchaseId").notNull(),
  principalAmount: varchar("principalAmount", { length: 128 }).notNull(),
  assetCode: varchar("assetCode", { length: 32 }).notNull(),
  settlementWalletId: int("settlementWalletId").notNull(),
  settlementAsset: varchar("settlementAsset", { length: 32 }).notNull(),
  status: mysqlEnum("status", ["ACTIVE", "PENDING_SETTLEMENT", "SETTLED_PROFIT", "SETTLED_ZERO", "SETTLED_LOSS", "FAILED_SETTLEMENT", "CANCELLED", "REVERSED"]).default("ACTIVE").notNull(),
  startsAt: timestamp("startsAt").notNull(),
  settlesAt: timestamp("settlesAt").notNull(),
  tradingTypeSnapshot: varchar("tradingTypeSnapshot", { length: 160 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const v5Settlements = mysqlTable("v5_settlements", {
  id: int("id").autoincrement().primaryKey(),
  investmentId: int("investmentId").notNull().unique(),
  status: varchar("status", { length: 40 }).notNull(),
  principalAmount: varchar("principalAmount", { length: 128 }).notNull(),
  grossProfit: varchar("grossProfit", { length: 128 }).notNull(),
  fees: varchar("fees", { length: 128 }).notNull(),
  takeHomeProfit: varchar("takeHomeProfit", { length: 128 }).notNull(),
  totalReturned: varchar("totalReturned", { length: 128 }).notNull(),
  resultReference: varchar("resultReference", { length: 160 }),
  idempotencyKey: varchar("idempotencyKey", { length: 128 }).notNull().unique(),
  settledAt: timestamp("settledAt").defaultNow().notNull(),
});

export const v5Reports = mysqlTable("v5_reports", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  reportingDate: varchar("reportingDate", { length: 10 }).notNull(),
  timezone: varchar("timezone", { length: 80 }).notNull(),
  periodStartUtc: timestamp("periodStartUtc").notNull(),
  periodEndUtc: timestamp("periodEndUtc").notNull(),
  status: mysqlEnum("status", ["GENERATED", "FAILED"]).default("GENERATED").notNull(),
  storageKey: varchar("storageKey", { length: 512 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const v5EmailJobs = mysqlTable("v5_email_jobs", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  reportId: int("reportId").notNull(),
  status: mysqlEnum("status", ["QUEUED", "PROCESSING", "SENT", "FAILED", "RETRYING", "SUPPRESSED"]).notNull(),
  attempts: int("attempts").default(0).notNull(),
  lastError: text("lastError"),
  idempotencyKey: varchar("idempotencyKey", { length: 160 }).notNull().unique(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const customerTimezoneHistory = mysqlTable("customer_timezone_history", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  timezone: varchar("timezone", { length: 80 }).notNull(),
  effectiveFrom: timestamp("effectiveFrom").notNull(),
  effectiveUntil: timestamp("effectiveUntil"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const customerEmailPreferences = mysqlTable("customer_email_preferences", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique(),
  dailyTradingReports: boolean("dailyTradingReports").default(true).notNull(),
  systemAlerts: boolean("systemAlerts").default(true).notNull(),
  transactionAlerts: boolean("transactionAlerts").default(true).notNull(),
  adminMessages: boolean("adminMessages").default(true).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const emailOutbox = mysqlTable("email_outbox", {
  id: int("id").autoincrement().primaryKey(),
  recipient: varchar("recipient", { length: 320 }).notNull(),
  templateKey: varchar("templateKey", { length: 64 }).notNull(),
  encryptedPayload: text("encryptedPayload").notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 190 }).notNull(),
  status: mysqlEnum("status", ["QUEUED", "PROCESSING", "SENT", "RETRYING", "FAILED"]).default("QUEUED").notNull(),
  attempts: int("attempts").default(0).notNull(),
  nextAttemptAt: timestamp("nextAttemptAt").defaultNow().notNull(),
  leaseUntil: timestamp("leaseUntil"),
  lastError: varchar("lastError", { length: 500 }),
  providerMessageId: varchar("providerMessageId", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  sentAt: timestamp("sentAt"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  idempotency: uniqueIndex("email_outbox_idempotency_uq").on(table.idempotencyKey),
  statusDue: index("email_outbox_status_due_idx").on(table.status, table.nextAttemptAt),
  lease: index("email_outbox_lease_idx").on(table.leaseUntil),
}));

export const authEmailTokens = mysqlTable("auth_email_tokens", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  purpose: mysqlEnum("purpose", ["EMAIL_VERIFY", "PASSWORD_RESET"]).notNull(),
  tokenSalt: varchar("tokenSalt", { length: 32 }).notNull(),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  attempts: int("attempts").default(0).notNull(),
  lastRequestedAt: timestamp("lastRequestedAt").defaultNow().notNull(),
  consumedAt: timestamp("consumedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({
  userPurpose: uniqueIndex("auth_email_tokens_user_purpose_uq").on(table.userId, table.purpose),
  expiry: index("auth_email_tokens_expiry_idx").on(table.expiresAt),
}));
export const customerWalletPreferences = mysqlTable("customer_wallet_preferences", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique(),
  tradingCurrency: varchar("tradingCurrency", { length: 32 }).default("USD").notNull(),
  swapCurrency: varchar("swapCurrency", { length: 32 }).default("USD").notNull(),
  autoTopUpEnabled: boolean("autoTopUpEnabled").default(false).notNull(),
  withdrawalWhitelistEnabled: boolean("withdrawalWhitelistEnabled").default(true).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
// Editable personal details that a customer maintains from the Account Preferences page.
// These are display/contact attributes, distinct from KYC verification evidence.
export const customerPersonalDetails = mysqlTable("customer_personal_details", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique(),
  firstName: varchar("firstName", { length: 80 }),
  lastName: varchar("lastName", { length: 80 }),
  gender: varchar("gender", { length: 32 }),
  country: varchar("country", { length: 80 }),
  state: varchar("state", { length: 120 }),
  address: varchar("address", { length: 255 }),
  telephone: varchar("telephone", { length: 40 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
/**
 * Links a customer account to one social sign-in identity (Google / Microsoft
 * OpenID Connect). `users.openId` is unique per account; this table is the
 * durable map from a provider's stable subject (`sub`) to the owning customer,
 * so a second provider — or a later sign-in — resolves to one account instead of
 * creating a duplicate alongside an existing email/password account. A link is
 * only written after the provider asserts the identity, and an existing account
 * is only linked when the provider reports the email as verified.
 */
export const customerSocialIdentities = mysqlTable("customer_social_identities", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  provider: mysqlEnum("provider", ["google", "microsoft"]).notNull(),
  /** The provider's stable subject identifier (`sub`). */
  subject: varchar("subject", { length: 255 }).notNull(),
  /** Email asserted by the provider at link time (audit / display only). */
  email: varchar("email", { length: 320 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  providerSubjectUnique: uniqueIndex("customer_social_identity_provider_subject_idx").on(table.provider, table.subject),
  userIdx: index("customer_social_identity_user_idx").on(table.userId),
}));
export const v5FailedJobs = mysqlTable("v5_failed_jobs", {
  id: int("id").autoincrement().primaryKey(),
  jobType: varchar("jobType", { length: 80 }).notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 160 }).notNull().unique(),
  payloadJson: text("payloadJson").notNull(),
  attempts: int("attempts").default(0).notNull(),
  lastError: text("lastError").notNull(),
  status: mysqlEnum("status", ["FAILED", "RETRYING", "COMPLETED"]).default("FAILED").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const stakeProducts = mysqlTable("stake_products", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 160 }).notNull().unique(),
  category: mysqlEnum("category", ["CORE_STAKING", "LIQUIDITY", "LENDING", "RESTAKING", "YIELD", "RWA"]).notNull(),
  asset: varchar("asset", { length: 32 }).notNull(),
  annualRateBps: int("annualRateBps").notNull(),
  durationDays: int("durationDays").notNull(),
  minMinor: bigint("minMinor", { mode: "number" }).notNull(),
  maxMinor: bigint("maxMinor", { mode: "number" }).notNull(),
  rewardFrequency: mysqlEnum("rewardFrequency", ["DAILY", "WEEKLY", "MONTHLY"]).notNull(),
  lockDays: int("lockDays").notNull(),
  riskLevel: mysqlEnum("riskLevel", ["LOW", "MODERATE", "ELEVATED", "HIGH"]).notNull(),
  status: mysqlEnum("status", ["AVAILABLE", "PAUSED"]).default("AVAILABLE").notNull(),
  supportsCompounding: boolean("supportsCompounding").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const stakePositions = mysqlTable("stake_positions", {
  id: int("id").autoincrement().primaryKey(),
  positionCode: varchar("positionCode", { length: 40 }).notNull().unique(),
  userId: int("userId").notNull(),
  productId: int("productId").notNull(),
  asset: varchar("asset", { length: 32 }).notNull(),
  principalMinor: bigint("principalMinor", { mode: "number" }).notNull(),
  rewardMinor: bigint("rewardMinor", { mode: "number" }).default(0).notNull(),
  rewardCount: int("rewardCount").default(0).notNull(),
  status: mysqlEnum("status", ["PENDING", "PROCESSING", "ACTIVE", "REWARD_ACCRUING", "SETTLING", "COMPLETED", "FAILED", "CANCELLED"]).default("PENDING").notNull(),
  openedAt: timestamp("openedAt").notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  maturityAt: timestamp("maturityAt").notNull(),
  completedAt: timestamp("completedAt"),
  nextRewardAt: timestamp("nextRewardAt"),
  originalLedgerReference: varchar("originalLedgerReference", { length: 160 }).notNull(),
});

export const stakeTransactions = mysqlTable("stake_transactions", {
  id: int("id").autoincrement().primaryKey(),
  transactionCode: varchar("transactionCode", { length: 48 }).notNull().unique(),
  userId: int("userId").notNull(),
  positionId: int("positionId").notNull(),
  type: varchar("type", { length: 48 }).notNull(),
  amountMinor: bigint("amountMinor", { mode: "number" }).notNull(),
  asset: varchar("asset", { length: 32 }).notNull(),
  status: varchar("status", { length: 32 }).notNull(),
  ledgerReference: varchar("ledgerReference", { length: 160 }).notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 160 }).notNull().unique(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  completedAt: timestamp("completedAt"),
});

export const stakeRewards = mysqlTable("stake_rewards", {
  id: int("id").autoincrement().primaryKey(),
  positionId: int("positionId").notNull(),
  userId: int("userId").notNull(),
  amountMinor: bigint("amountMinor", { mode: "number" }).notNull(),
  asset: varchar("asset", { length: 32 }).notNull(),
  status: mysqlEnum("status", ["CALCULATED", "VALIDATED", "APPROVED", "POSTED", "FAILED"]).notNull(),
  calculatedAt: timestamp("calculatedAt").notNull(),
  postedAt: timestamp("postedAt"),
  ledgerReference: varchar("ledgerReference", { length: 160 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const stakeEvents = mysqlTable("stake_events", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  positionId: int("positionId").notNull(),
  eventType: varchar("eventType", { length: 80 }).notNull(),
  previousState: varchar("previousState", { length: 40 }).notNull(),
  newState: varchar("newState", { length: 40 }).notNull(),
  amountMinor: bigint("amountMinor", { mode: "number" }).default(0).notNull(),
  asset: varchar("asset", { length: 32 }).notNull(),
  metadataJson: text("metadataJson"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const transactionConsoleEvents = mysqlTable("transaction_console_events", {
  id: int("id").autoincrement().primaryKey(),
  sessionKey: varchar("sessionKey", { length: 96 }).notNull(),
  userId: int("userId").notNull(),
  eventType: varchar("eventType", { length: 64 }).notNull(),
  status: varchar("status", { length: 32 }).default("COMPLETED").notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  message: text("message").notNull(),
  transactionCode: varchar("transactionCode", { length: 80 }),
  amountMinor: bigint("amountMinor", { mode: "number" }),
  asset: varchar("asset", { length: 32 }),
  metadataJson: text("metadataJson"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const consoleActivityPhrases = mysqlTable("console_activity_phrases", {
  id: int("id").autoincrement().primaryKey(),
  category: varchar("category", { length: 48 }).notNull(),
  phraseTemplate: varchar("phraseTemplate", { length: 500 }).notNull(),
  enabled: boolean("enabled").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});


/** Versioned privacy notice content controlled through the administrator workflow. */
export const privacyPolicyVersions = mysqlTable("privacy_policy_versions", {
  id: int("id").autoincrement().primaryKey(),
  versionLabel: varchar("versionLabel", { length: 40 }).notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  summary: varchar("summary", { length: 700 }).notNull().default(""),
  controllerName: varchar("controllerName", { length: 200 }).notNull().default("Not configured"),
  controllerAddress: varchar("controllerAddress", { length: 500 }).notNull().default(""),
  privacyContact: varchar("privacyContact", { length: 320 }).notNull().default("Use the Privacy Centre request form or authenticated Support Centre"),
  applicableJurisdiction: varchar("applicableJurisdiction", { length: 180 }).notNull().default(""),
  sectionsJson: longtext("sectionsJson").notNull(),
  htmlContent: longtext("htmlContent"),
  status: mysqlEnum("status", ["draft", "published", "archived"]).default("draft").notNull(),
  effectiveAt: timestamp("effectiveAt"),
  publishedAt: timestamp("publishedAt"),
  publishedBy: int("publishedBy"),
  createdBy: int("createdBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  versionLabelUnique: uniqueIndex("privacy_policy_version_label_uq").on(table.versionLabel),
  statusPublishedIndex: index("privacy_policy_status_published_idx").on(table.status, table.publishedAt),
}));

/** Customer-submitted information rights and privacy concerns; not account-closure tickets. */
export const privacyRequests = mysqlTable("privacy_requests", {
  id: int("id").autoincrement().primaryKey(),
  requestReference: varchar("requestReference", { length: 48 }).notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 80 }).notNull(),
  userId: int("userId").notNull(),
  requestType: mysqlEnum("requestType", ["access", "correction", "deletion", "restriction", "objection", "other"]).notNull(),
  subject: varchar("subject", { length: 180 }).notNull(),
  details: text("details"),
  status: mysqlEnum("status", ["submitted", "identity_check", "in_review", "awaiting_customer", "completed", "declined", "cancelled"]).default("submitted").notNull(),
  assignedAdminId: int("assignedAdminId"),
  reviewedBy: int("reviewedBy"),
  reviewedAt: timestamp("reviewedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  requestReferenceUnique: uniqueIndex("privacy_request_reference_uq").on(table.requestReference),
  idempotencyUnique: uniqueIndex("privacy_request_idempotency_uq").on(table.userId, table.idempotencyKey),
  userCreatedIndex: index("privacy_requests_user_created_idx").on(table.userId, table.createdAt, table.id),
  statusCreatedIndex: index("privacy_requests_status_created_idx").on(table.status, table.createdAt),
}));

export const privacyRequestEvents = mysqlTable("privacy_request_events", {
  id: int("id").autoincrement().primaryKey(),
  requestId: int("requestId").notNull(),
  actorType: mysqlEnum("actorType", ["customer", "admin", "system"]).notNull(),
  actorUserId: int("actorUserId"),
  eventType: varchar("eventType", { length: 48 }).notNull(),
  previousStatus: varchar("previousStatus", { length: 32 }),
  newStatus: varchar("newStatus", { length: 32 }),
  customerMessage: text("customerMessage"),
  internalNote: text("internalNote"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  requestCreatedIndex: index("privacy_request_events_request_created_idx").on(table.requestId, table.createdAt, table.id),
}));

export const privacyAuditEvents = mysqlTable("privacy_audit_events", {
  id: int("id").autoincrement().primaryKey(),
  actorUserId: int("actorUserId").notNull(),
  action: varchar("action", { length: 80 }).notNull(),
  entityType: varchar("entityType", { length: 64 }).notNull(),
  entityId: varchar("entityId", { length: 80 }),
  metadataJson: text("metadataJson"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  actorCreatedIndex: index("privacy_audit_actor_created_idx").on(table.actorUserId, table.createdAt, table.id),
  actionCreatedIndex: index("privacy_audit_action_created_idx").on(table.action, table.createdAt),
}));

export const localScheduledJobs = mysqlTable("local_scheduled_jobs", {
  id: int("id").autoincrement().primaryKey(),
  taskUid: varchar("taskUid", { length: 64 }).notNull(),
  ownerUserId: int("ownerUserId"),
  name: varchar("name", { length: 160 }).notNull(),
  cronExpression: varchar("cronExpression", { length: 120 }).notNull(),
  callbackPath: varchar("callbackPath", { length: 512 }).notNull(),
  callbackMethod: mysqlEnum("callbackMethod", ["POST", "PUT"]).default("POST").notNull(),
  callbackPayload: longtext("callbackPayload").notNull(),
  description: varchar("description", { length: 1000 }).default("").notNull(),
  isEnable: boolean("isEnable").default(true).notNull(),
  nextExecutionAt: timestamp("nextExecutionAt"),
  lastExecutedAt: timestamp("lastExecutedAt"),
  lockedUntil: timestamp("lockedUntil"),
  executionCount: int("executionCount").default(0).notNull(),
  lastStatus: varchar("lastStatus", { length: 24 }),
  lastError: varchar("lastError", { length: 1000 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  taskUidUnique: uniqueIndex("local_scheduled_jobs_task_uid_unique").on(table.taskUid),
  dueIndex: index("local_scheduled_jobs_due_idx").on(table.isEnable, table.nextExecutionAt, table.lockedUntil),
  ownerIndex: index("local_scheduled_jobs_owner_idx").on(table.ownerUserId, table.createdAt),
}));
/**
 * Durable last-known status for each background worker in each server process.
 * Staleness is computed at read time; it is not inferred from HTTP health.
 */
export const workerHealthRegistry = mysqlTable("worker_health_registry", {
  id: int("id").autoincrement().primaryKey(),
  workerKey: varchar("workerKey", { length: 80 }).notNull(),
  instanceId: varchar("instanceId", { length: 36 }).notNull(),
  displayName: varchar("displayName", { length: 120 }).notNull(),
  status: mysqlEnum("status", ["running", "healthy", "degraded"]).default("running").notNull(),
  startedAt: timestamp("startedAt"),
  heartbeatAt: timestamp("heartbeatAt").defaultNow().notNull(),
  lastSuccessAt: timestamp("lastSuccessAt"),
  lastFailureAt: timestamp("lastFailureAt"),
  lastDurationMs: int("lastDurationMs"),
  consecutiveFailures: int("consecutiveFailures").default(0).notNull(),
  lastError: varchar("lastError", { length: 1000 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  workerInstanceUnique: uniqueIndex("worker_health_worker_instance_uq").on(table.workerKey, table.instanceId),
  heartbeatIdx: index("worker_health_heartbeat_idx").on(table.heartbeatAt),
  statusHeartbeatIdx: index("worker_health_status_heartbeat_idx").on(table.status, table.heartbeatAt),
}));

/**
 * Per-customer, per-UTC-day opportunity delivery schedule materialised by the
 * administrator "automatic wizard generator". Each row is one random time at
 * which that customer's opportunity generation is due, so a due-now worker can
 * reach every customer inside a day instead of relying on the 30-second
 * round-robin sweep, which cannot cover a million customers in a day. A slot is
 * only a trigger: the unchanged per-customer serialisation gate still decides
 * whether a slot may actually generate, so a slot is deferred (never duplicated)
 * when the customer already has an open opportunity or an unsettled trade.
 */
export const opportunityDeliverySchedule = mysqlTable("opportunity_delivery_schedule", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  dayKey: varchar("dayKey", { length: 10 }).notNull(),
  slotIndex: int("slotIndex").notNull(),
  scheduledAt: timestamp("scheduledAt").notNull(),
  status: mysqlEnum("status", ["pending", "processing", "delivered", "cancelled"]).default("pending").notNull(),
  attempts: int("attempts").default(0).notNull(),
  lastReason: varchar("lastReason", { length: 64 }),
  lockedUntil: timestamp("lockedUntil"),
  deliveredAt: timestamp("deliveredAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  userDaySlotUnique: uniqueIndex("opportunity_delivery_schedule_user_day_slot_uq").on(table.userId, table.dayKey, table.slotIndex),
  dueIndex: index("opportunity_delivery_schedule_due_idx").on(table.status, table.scheduledAt, table.id),
  dayStatusIndex: index("opportunity_delivery_schedule_day_status_idx").on(table.dayKey, table.status),
}));


/**
 * Durable queue for qualifying administrator wallet credits. Jobs are inserted
 * in the same transaction as their ledger entry, so worker restarts cannot lose
 * a tier-assignment trigger.
 */
export const tradingTierQualificationJobs = mysqlTable("trading_tier_qualification_jobs", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  sourceLedgerId: int("sourceLedgerId").notNull(),
  status: mysqlEnum("status", ["pending", "processing", "completed", "dead"]).default("pending").notNull(),
  attempts: int("attempts").default(0).notNull(),
  availableAt: timestamp("availableAt").defaultNow().notNull(),
  lockedAt: timestamp("lockedAt"),
  lastError: varchar("lastError", { length: 1000 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  sourceLedgerUnique: uniqueIndex("trading_tier_qualification_jobs_source_ledger_uq").on(table.sourceLedgerId),
  statusAvailableIdx: index("trading_tier_qualification_jobs_status_available_idx").on(table.status, table.availableAt, table.id),
  userStatusIdx: index("trading_tier_qualification_jobs_user_status_idx").on(table.userId, table.status),
}));

/**
 * Request-level idempotency for admin wallet adjustments. The key reservation,
 * wallet/ledger mutation, audit event, qualification outbox, and response snapshot
 * commit in one transaction.
 */
export const adminWalletAdjustmentIdempotency = mysqlTable("admin_wallet_adjustment_idempotency", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  adminId: int("adminId").notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 160 }).notNull(),
  requestHash: varchar("requestHash", { length: 64 }).notNull(),
  responseJson: longtext("responseJson"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  keyUnique: uniqueIndex("admin_wallet_adjustment_key_uq").on(table.idempotencyKey),
  createdAtIdx: index("admin_wallet_adjustment_created_idx").on(table.createdAt),
}));

/**
 * Trusted-device registry. One row per device (a stable server-derived
 * fingerprint) that has signed into a customer workspace. The customer portal's
 * Trusted Devices page lists these rows and lets the customer rename or block a
 * device; the admin portal can see every device blocked across customers and
 * restore access.
 *
 * Browsers cannot expose a hardware MAC address, so `deviceKey` is a
 * pseudonymous, server-derived fingerprint that differentiates one device from
 * another for the same account.
 */
export const trustedDevices = mysqlTable("trusted_devices", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  /** Stable pseudonymous device ID (server hash of the client fingerprint + account). */
  deviceKey: varchar("deviceKey", { length: 96 }).notNull(),
  /** Customer-editable friendly device name. */
  deviceName: varchar("deviceName", { length: 120 }).notNull().default("Unknown device"),
  deviceType: varchar("deviceType", { length: 32 }).notNull().default("unknown"),
  platform: varchar("platform", { length: 64 }),
  browser: varchar("browser", { length: 64 }),
  /** Operating system name and version (e.g. "Android" / "14"). */
  osName: varchar("osName", { length: 48 }),
  osVersion: varchar("osVersion", { length: 32 }),
  /** Concrete device model and vendor where the browser exposes it (e.g. "SM-G991B" / "Samsung"). */
  model: varchar("model", { length: 64 }),
  vendor: varchar("vendor", { length: 48 }),
  architecture: varchar("architecture", { length: 24 }),
  /** Screen size as WIDTHxHEIGHT. */
  screen: varchar("screen", { length: 24 }),
  /** GPU renderer string (via WebGL) — a strong per-machine signal. */
  gpuRenderer: varchar("gpuRenderer", { length: 160 }),
  cpuCores: int("cpuCores"),
  deviceMemoryGb: int("deviceMemoryGb"),
  /** Persisted random client id kept in the browser (private/storage-blocked contexts leave it null). */
  clientId: varchar("clientId", { length: 64 }),
  /** Stable, device-level display ID (HWID analogue) derived from the fingerprint, not the account. */
  hardwareId: varchar("hardwareId", { length: 32 }),
  userAgent: text("userAgent"),
  firstIpAddress: varchar("firstIpAddress", { length: 128 }),
  lastIpAddress: varchar("lastIpAddress", { length: 128 }),
  countryCode: varchar("countryCode", { length: 8 }),
  status: mysqlEnum("status", ["trusted", "pending", "blocked"]).default("trusted").notNull(),
  blockedBy: mysqlEnum("blockedBy", ["customer", "admin"]),
  blockedReason: varchar("blockedReason", { length: 255 }),
  blockedAt: timestamp("blockedAt"),
  restoredAt: timestamp("restoredAt"),
  loginCount: int("loginCount").default(0).notNull(),
  firstSeenAt: timestamp("firstSeenAt").defaultNow().notNull(),
  lastSeenAt: timestamp("lastSeenAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  userDeviceUnique: uniqueIndex("trusted_devices_user_key_uq").on(table.userId, table.deviceKey),
  userStatusIdx: index("trusted_devices_user_status_idx").on(table.userId, table.status),
  statusIdx: index("trusted_devices_status_idx").on(table.status, table.lastSeenAt),
}));

export type TrustedDevice = typeof trustedDevices.$inferSelect;

/**
 * Append-only during the customer activity retention window. The retention
 * worker permanently clears event details after 30 days; the customer security
 * timeline and admin device oversight queue only need recent activity.
 */
export const deviceAccessEvents = mysqlTable("device_access_events", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  deviceKey: varchar("deviceKey", { length: 96 }),
  deviceName: varchar("deviceName", { length: 120 }),
  action: varchar("action", { length: 40 }).notNull(),
  actorRole: varchar("actorRole", { length: 16 }).notNull().default("customer"),
  actorId: int("actorId"),
  detail: varchar("detail", { length: 500 }),
  ipAddress: varchar("ipAddress", { length: 128 }),
  userAgent: text("userAgent"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  userCreatedIdx: index("device_access_events_user_created_idx").on(table.userId, table.createdAt),
  deviceIdx: index("device_access_events_device_idx").on(table.deviceKey),
  retentionIdx: index("device_access_events_retention_idx").on(table.createdAt),
}));

export type DeviceAccessEvent = typeof deviceAccessEvents.$inferSelect;

/**
 * Customer API v1 — access governance.
 *
 * These tables only govern access, webhook delivery and audit. They never hold
 * money: every amount an API caller sees is read from the existing wallet /
 * ledger / trade tables. The plaintext key secret is never stored — only a
 * SHA-256 hash — and it is shown to the customer exactly once at creation.
 */
export const apiKeys = mysqlTable("api_keys", {
  id: int("id").autoincrement().primaryKey(),
  /** Owning customer. Every query is scoped to this account. */
  userId: int("userId").notNull(),
  /** Human label chosen by the customer. */
  name: varchar("name", { length: 64 }).notNull(),
  /** Public, indexable prefix, e.g. `ak_live_9f3c1a7b2d4e6f80`. */
  keyPrefix: varchar("keyPrefix", { length: 40 }).notNull(),
  /** SHA-256 (hex) of the secret half of the key. */
  secretHash: varchar("secretHash", { length: 64 }).notNull(),
  /** Granted scopes, validated server-side against the fixed allowlist. */
  scopes: json("scopes").notNull(),
  environment: mysqlEnum("environment", ["live", "test"]).default("live").notNull(),
  /** Optional CIDR/IP allowlist; null means any source. */
  ipAllowlist: json("ipAllowlist"),
  /** Optional per-key override of the platform default request rate. */
  rateLimitPerMinute: int("rateLimitPerMinute"),
  status: mysqlEnum("status", ["active", "revoked"]).default("active").notNull(),
  lastUsedAt: timestamp("lastUsedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  revokedAt: timestamp("revokedAt"),
  revokedReason: varchar("revokedReason", { length: 255 }),
}, (table) => ({
  prefixUnique: uniqueIndex("api_keys_prefix_unique").on(table.keyPrefix),
  userStatusIdx: index("api_keys_user_status_idx").on(table.userId, table.status),
}));

export type ApiKey = typeof apiKeys.$inferSelect;
export type InsertApiKey = typeof apiKeys.$inferInsert;

export const apiWebhookEndpoints = mysqlTable("api_webhook_endpoints", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  url: varchar("url", { length: 512 }).notNull(),
  /** Signing secret, encrypted at rest (never returned after creation). */
  secretEncrypted: varchar("secretEncrypted", { length: 512 }).notNull(),
  subscribedEvents: json("subscribedEvents").notNull(),
  description: varchar("description", { length: 128 }),
  status: mysqlEnum("status", ["active", "paused", "disabled"]).default("active").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  userStatusIdx: index("api_webhook_endpoints_user_status_idx").on(table.userId, table.status),
}));

export type ApiWebhookEndpoint = typeof apiWebhookEndpoints.$inferSelect;

export const apiWebhookDeliveries = mysqlTable("api_webhook_deliveries", {
  id: int("id").autoincrement().primaryKey(),
  endpointId: int("endpointId").notNull(),
  /** Idempotent event id (uuid) — at-least-once, deduped per endpoint. */
  eventId: varchar("eventId", { length: 36 }).notNull(),
  eventType: varchar("eventType", { length: 64 }).notNull(),
  payload: json("payload").notNull(),
  status: mysqlEnum("status", ["pending", "delivered", "failed", "dead"]).default("pending").notNull(),
  attempts: int("attempts").default(0).notNull(),
  lastAttemptAt: timestamp("lastAttemptAt"),
  responseStatus: int("responseStatus"),
  nextAttemptAt: timestamp("nextAttemptAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  endpointEventUnique: uniqueIndex("api_webhook_deliveries_endpoint_event_unique").on(table.endpointId, table.eventId),
  retryIdx: index("api_webhook_deliveries_retry_idx").on(table.status, table.nextAttemptAt),
}));

export type ApiWebhookDelivery = typeof apiWebhookDeliveries.$inferSelect;

export const apiIdempotencyKeys = mysqlTable("api_idempotency_keys", {
  id: int("id").autoincrement().primaryKey(),
  apiKeyId: int("apiKeyId").notNull(),
  idemKey: varchar("idemKey", { length: 160 }).notNull(),
  /** SHA-256 of method + path + body, to detect a key reused with a different request. */
  requestHash: varchar("requestHash", { length: 64 }).notNull(),
  response: json("response"),
  status: mysqlEnum("status", ["in_progress", "completed"]).default("in_progress").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
}, (table) => ({
  keyUnique: uniqueIndex("api_idempotency_keys_key_unique").on(table.apiKeyId, table.idemKey),
  expiryIdx: index("api_idempotency_keys_expiry_idx").on(table.expiresAt),
}));

export type ApiIdempotencyKey = typeof apiIdempotencyKeys.$inferSelect;

export const apiRequestLog = mysqlTable("api_request_log", {
  id: int("id").autoincrement().primaryKey(),
  /** Null when authentication failed before a key could be resolved. */
  apiKeyId: int("apiKeyId"),
  requestId: varchar("requestId", { length: 36 }).notNull(),
  method: varchar("method", { length: 8 }).notNull(),
  path: varchar("path", { length: 255 }).notNull(),
  status: int("status").notNull(),
  latencyMs: int("latencyMs").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  keyCreatedIdx: index("api_request_log_key_created_idx").on(table.apiKeyId, table.createdAt),
  requestIdx: index("api_request_log_request_idx").on(table.requestId),
}));

export type ApiRequestLog = typeof apiRequestLog.$inferSelect;

/**
 * Per-customer API access policy. A missing row means "platform default":
 * access enabled, platform rate limit, and the full read-scope ceiling. A row
 * lets administrators turn a customer's API access off or narrow its ceiling.
 */
export const customerApiSettings = mysqlTable("customer_api_settings", {
  userId: int("userId").primaryKey(),
  apiEnabled: boolean("apiEnabled").default(true).notNull(),
  /** Platform-default requests/minute for this customer's keys (null = global default). */
  defaultRateLimitPerMinute: int("defaultRateLimitPerMinute"),
  /** Optional ceiling of scopes any of this customer's keys may hold (null = all read scopes). */
  allowedScopes: json("allowedScopes"),
  /** Last administrator to change this policy. */
  updatedBy: int("updatedBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
});

export type CustomerApiSettings = typeof customerApiSettings.$inferSelect;

/**
 * Tender Bid — ingested procurement sources.
 *
 * One row per external tender source (a national government procurement portal
 * or a supranational/private aggregator such as EU TED or the World Bank). Rows
 * are seeded from the code registry in `server/modules/tender/source-registry.ts`
 * and are administrator-controlled at runtime: a source is only polled when
 * `enabled` is true, and the ingestion worker records `lastSyncAt`/`lastStatus`/
 * `lastError` for health. `adapter` selects the provider implementation so a
 * source can be an API, an open-data file, or a scraper without changing the
 * rest of the system.
 */
export const tenderSources = mysqlTable("tender_sources", {
  id: int("id").autoincrement().primaryKey(),
  /** Stable registry key, e.g. "sam_gov". */
  key: varchar("key", { length: 64 }).notNull(),
  label: varchar("label", { length: 160 }).notNull(),
  /** ISO 3166-1 alpha-2; empty for supranational sources. */
  countryCode: varchar("countryCode", { length: 8 }).notNull().default(""),
  kind: mysqlEnum("kind", ["government", "private"]).notNull(),
  /** Provider implementation name, e.g. "sam_gov". */
  adapter: varchar("adapter", { length: 64 }).notNull(),
  /** Adapter-specific configuration (never secrets; keys come from secret storage). */
  configJson: json("configJson"),
  /** Administrator-controlled; disabled until explicitly enabled. */
  enabled: boolean("enabled").default(false).notNull(),
  /** Polling cadence; defaults to once a week so providers are not fetched continuously. */
  expectedIntervalMs: int("expectedIntervalMs").default(604800000).notNull(),
  lastSyncAt: timestamp("lastSyncAt"),
  lastStatus: varchar("lastStatus", { length: 32 }),
  lastError: varchar("lastError", { length: 500 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  keyUnique: uniqueIndex("tender_sources_key_uq").on(table.key),
  countryIdx: index("tender_sources_country_idx").on(table.countryCode),
  enabledIdx: index("tender_sources_enabled_idx").on(table.enabled),
}));

export type TenderSource = typeof tenderSources.$inferSelect;
export type InsertTenderSource = typeof tenderSources.$inferInsert;

/**
 * Tender Bid — normalised tenders.
 *
 * One row per tender per source, unique on (sourceId, externalId). Money is
 * integer USD minor units; the native amount and currency are kept alongside the
 * FX-converted USD value and the FX snapshot it came from. `qualificationPctBps`
 * is the administrator-configured percentage applied to the USD contract value;
 * `qualificationOverridden` marks a per-tender administrator override that
 * ingestion must never overwrite. Every field can be corrected by an
 * administrator (see `tender_field_history`) and the correction is reflected on
 * the customer side immediately.
 */
export const tenders = mysqlTable("tenders", {
  id: int("id").autoincrement().primaryKey(),
  sourceId: int("sourceId").notNull(),
  externalId: varchar("externalId", { length: 191 }).notNull(),
  /** Groups the same tender seen via multiple sources so it can be shown once. */
  dedupeGroup: varchar("dedupeGroup", { length: 64 }),
  countryCode: varchar("countryCode", { length: 8 }).notNull(),
  title: varchar("title", { length: 500 }).notNull(),
  buyer: varchar("buyer", { length: 300 }),
  buyerType: varchar("buyerType", { length: 80 }),
  industry: varchar("industry", { length: 120 }),
  tenderType: varchar("tenderType", { length: 80 }),
  procedure: varchar("procedure", { length: 120 }),
  contractAmountMinor: bigint("contractAmountMinor", { mode: "number" }),
  contractCurrency: varchar("contractCurrency", { length: 12 }),
  contractAmountUsdMinor: bigint("contractAmountUsdMinor", { mode: "number" }),
  fxSnapshotId: int("fxSnapshotId"),
  qualificationPctBps: int("qualificationPctBps"),
  qualificationAmountUsdMinor: bigint("qualificationAmountUsdMinor", { mode: "number" }),
  qualificationOverridden: boolean("qualificationOverridden").default(false).notNull(),
  /** Bidding opens. */
  bidOpenAt: timestamp("bidOpenAt"),
  /** Bidding expires. */
  bidCloseAt: timestamp("bidCloseAt"),
  /** Expected payment date. */
  payoutAt: timestamp("payoutAt"),
  /**
   * Expected payout terms — when the contract is expected to be paid to the
   * contractor (e.g. "Upon Mobilization"). Sources rarely state this, so the
   * administrator Auto Wizard fills it for tenders that arrive without one.
   */
  payoutTerms: varchar("payoutTerms", { length: 120 }),
  publishedAt: timestamp("publishedAt"),
  summary: varchar("summary", { length: 1000 }),
  /** Long-form description; shown in the per-tender pop-up. */
  descriptionText: longtext("descriptionText"),
  documentsJson: json("documentsJson"),
  sourceUrl: varchar("sourceUrl", { length: 768 }).notNull(),
  status: mysqlEnum("status", ["upcoming", "open", "closing", "closed", "awarded"]).default("upcoming").notNull(),
  /**
   * Administrator corrections (Stage 5). Maps each overridden field to the
   * source-derived value captured when it was first overridden. Ingestion reads
   * the keys and leaves those fields untouched, so an override survives
   * re-ingestion; the captured value lets an administrator revert a field to
   * its source value.
   */
  overridesJson: json("overridesJson"),
  lastSyncedAt: timestamp("lastSyncedAt"),
  rawJson: longtext("rawJson"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  sourceExternalUnique: uniqueIndex("tenders_source_external_uq").on(table.sourceId, table.externalId),
  countryStatusIdx: index("tenders_country_status_idx").on(table.countryCode, table.status),
  statusCloseIdx: index("tenders_status_close_idx").on(table.status, table.bidCloseAt),
  dedupeIdx: index("tenders_dedupe_idx").on(table.dedupeGroup),
  // Desk read paths. The customer desk orders by `publishedAt DESC, id DESC`
  // (the full volume pass and the instant head), the per-country coverage pass
  // partitions on `countryCode` ordered by the same key, and the administrator
  // correction desk orders by `lastSyncedAt DESC, id DESC`. These covering
  // indexes turn each of those into an index scan instead of a filesort over the
  // whole table, so the first rows return immediately even at the 76,000-row cap.
  publishedIdIdx: index("tenders_published_id_idx").on(table.publishedAt, table.id),
  countryPublishedIdIdx: index("tenders_country_published_id_idx").on(table.countryCode, table.publishedAt, table.id),
  lastSyncedIdIdx: index("tenders_last_synced_id_idx").on(table.lastSyncedAt, table.id),
}));

export type Tender = typeof tenders.$inferSelect;
export type InsertTender = typeof tenders.$inferInsert;

/**
 * Tender Bid — administrator correction audit trail.
 *
 * One row per field changed through the administrator Tender corrections menu:
 * the old and new value, the acting administrator, and an optional note. This is
 * an append-only audit record; historical rows are never edited.
 */
export const tenderFieldHistory = mysqlTable("tender_field_history", {
  id: int("id").autoincrement().primaryKey(),
  tenderId: int("tenderId").notNull(),
  adminUserId: int("adminUserId").notNull(),
  field: varchar("field", { length: 64 }).notNull(),
  oldValue: text("oldValue"),
  newValue: text("newValue"),
  note: varchar("note", { length: 500 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  tenderCreatedIdx: index("tender_field_history_tender_created_idx").on(table.tenderId, table.createdAt),
}));

export type TenderFieldHistory = typeof tenderFieldHistory.$inferSelect;

/**
 * Tender Bid — customer bids.
 *
 * `qualificationAmountUsdMinor` is the snapshot of the qualification amount at
 * bid time; `chargeAmountUsdMinor` and `chargeLedgerId` record the administrator's
 * manual charge once applied. `idempotencyKey` prevents duplicate bids on retries
 * or concurrent clicks, and (userId, tenderId) allows at most one bid per
 * customer per tender.
 */
export const tenderBids = mysqlTable("tender_bids", {
  id: int("id").autoincrement().primaryKey(),
  tenderId: int("tenderId").notNull(),
  userId: int("userId").notNull(),
  status: mysqlEnum("status", ["placed", "charge_pending", "charged", "won", "lost", "cancelled"]).default("placed").notNull(),
  qualificationAmountUsdMinor: bigint("qualificationAmountUsdMinor", { mode: "number" }).notNull(),
  chargeAmountUsdMinor: bigint("chargeAmountUsdMinor", { mode: "number" }),
  /** The classified manual-adjustment ledger entry that applied the charge. */
  chargeLedgerId: int("chargeLedgerId"),
  idempotencyKey: varchar("idempotencyKey", { length: 160 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  userTenderUnique: uniqueIndex("tender_bids_user_tender_uq").on(table.userId, table.tenderId),
  idempotencyUnique: uniqueIndex("tender_bids_idempotency_uq").on(table.idempotencyKey),
  tenderStatusIdx: index("tender_bids_tender_status_idx").on(table.tenderId, table.status),
}));

export type TenderBid = typeof tenderBids.$inferSelect;
export type InsertTenderBid = typeof tenderBids.$inferInsert;

/**
 * Tender Bid — per-bid audit trail.
 *
 * Append-only events describing the lifecycle of a bid (placed, charge applied,
 * declined, outcome recorded). `payloadJson` carries the event-specific detail so
 * the history is self-describing.
 */
export const tenderBidEvents = mysqlTable("tender_bid_events", {
  id: int("id").autoincrement().primaryKey(),
  bidId: int("bidId").notNull(),
  type: varchar("type", { length: 48 }).notNull(),
  payloadJson: json("payloadJson"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  bidCreatedIdx: index("tender_bid_events_bid_created_idx").on(table.bidId, table.createdAt),
}));

export type TenderBidEvent = typeof tenderBidEvents.$inferSelect;

/**
 * Tender Bid — documents a customer attaches to their own bid.
 *
 * A customer may attach supporting documents (a proposal report, company
 * licence, company bank statement or anything else) to a bid they have placed.
 * The documents are optional and may be uploaded at any time — before or after
 * the bid is reviewed — so a customer who does not have one to hand can still
 * commit and add it later. Only PDF files are accepted (enforced by magic bytes,
 * not just the declared type), stored in the private `tender-bid-documents`
 * namespace and readable only by the owning customer and administrators.
 */
export const tenderBidDocuments = mysqlTable("tender_bid_documents", {
  id: int("id").autoincrement().primaryKey(),
  bidId: int("bidId").notNull(),
  tenderId: int("tenderId").notNull(),
  userId: int("userId").notNull(),
  /** proposal | company_license | bank_statement | other */
  documentType: varchar("documentType", { length: 40 }).notNull(),
  fileName: varchar("fileName", { length: 255 }).notNull(),
  mimeType: varchar("mimeType", { length: 160 }).notNull(),
  sizeBytes: int("sizeBytes").notNull(),
  storageKey: varchar("storageKey", { length: 512 }).notNull(),
  /** SHA-256 of the stored bytes, computed server-side at registration time. */
  sha256: varchar("sha256", { length: 64 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  bidCreatedIdx: index("tender_bid_documents_bid_created_idx").on(table.bidId, table.createdAt),
  storageKeyUnique: uniqueIndex("tender_bid_documents_storage_uq").on(table.storageKey),
}));

export type TenderBidDocument = typeof tenderBidDocuments.$inferSelect;
export type InsertTenderBidDocument = typeof tenderBidDocuments.$inferInsert;

/**
 * Admin-managed promotional banners rotated in the customer rail. Up to 100
 * rows are stored; the rotation policy (on/off, pool size, interval) lives in
 * the `customer.promotionalBanners` app setting.
 */
export const promotionalBanners = mysqlTable("promotional_banners", {
  id: int("id").autoincrement().primaryKey(),
  title: varchar("title", { length: 160 }).notNull(),
  description: text("description").notNull(),
  /** HTTPS URL, hosted asset path, or inline base64 data image. */
  imageUrl: longtext("imageUrl").notNull(),
  linkUrl: varchar("linkUrl", { length: 500 }).notNull().default(""),
  ctaLabel: varchar("ctaLabel", { length: 60 }).notNull().default(""),
  displayOrder: int("displayOrder").notNull().default(0),
  isActive: boolean("isActive").notNull().default(true),
  createdBy: int("createdBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type PromotionalBannerRow = typeof promotionalBanners.$inferSelect;
export type InsertPromotionalBannerRow = typeof promotionalBanners.$inferInsert;

/**
 * Admin-minted bonus campaigns surfaced on the customer rail. Each row is one
 * professional promo code a customer can redeem; a universal code serves every
 * customer under a per-customer limit, a single-use code is consumed by the
 * first claim. `valueType` selects a fixed credit amount or a capped percentage
 * of an administrator-defined base, and `expiresAt` bounds the campaign.
 */
export const bonusCampaigns = mysqlTable("bonus_campaigns", {
  id: int("id").autoincrement().primaryKey(),
  code: varchar("code", { length: 40 }).notNull().unique(),
  name: varchar("name", { length: 160 }).notNull(),
  description: text("description").notNull(),
  bonusType: varchar("bonusType", { length: 40 }).notNull(),
  redemptionScope: varchar("redemptionScope", { length: 20 }).notNull(),
  valueType: varchar("valueType", { length: 20 }).notNull(),
  currency: varchar("currency", { length: 12 }).notNull().default("USD"),
  valueMinor: bigint("valueMinor", { mode: "number" }),
  valuePercentBps: int("valuePercentBps"),
  percentageBaseMinor: bigint("percentageBaseMinor", { mode: "number" }),
  maxCreditMinor: bigint("maxCreditMinor", { mode: "number" }),
  creditBucket: varchar("creditBucket", { length: 20 }).notNull().default("promotional"),
  minBalanceMinor: bigint("minBalanceMinor", { mode: "number" }),
  perCustomerLimit: int("perCustomerLimit").notNull().default(1),
  maxRedemptions: int("maxRedemptions"),
  usedCount: int("usedCount").notNull().default(0),
  startsAt: timestamp("startsAt"),
  expiresAt: timestamp("expiresAt"),
  isActive: boolean("isActive").notNull().default(true),
  bannerText: varchar("bannerText", { length: 300 }).notNull().default(""),
  batchId: varchar("batchId", { length: 40 }),
  batchLabel: varchar("batchLabel", { length: 120 }),
  createdBy: int("createdBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  typeIdx: index("bonus_campaigns_type_idx").on(table.bonusType, table.isActive),
  batchIdx: index("bonus_campaigns_batch_idx").on(table.batchId),
  expiryIdx: index("bonus_campaigns_expiry_idx").on(table.expiresAt),
}));

export type BonusCampaignRow = typeof bonusCampaigns.$inferSelect;
export type InsertBonusCampaignRow = typeof bonusCampaigns.$inferInsert;

/**
 * Append-only record of every bonus redemption. Each row links the customer, the
 * campaign code and the wallet-ledger entry the credit produced, and carries the
 * idempotency key that makes a retried redemption safe.
 */
export const bonusRedemptions = mysqlTable("bonus_redemptions", {
  id: int("id").autoincrement().primaryKey(),
  campaignId: int("campaignId").notNull(),
  code: varchar("code", { length: 40 }).notNull(),
  userId: int("userId").notNull(),
  currency: varchar("currency", { length: 12 }).notNull(),
  creditedMinor: bigint("creditedMinor", { mode: "number" }).notNull(),
  valueType: varchar("valueType", { length: 20 }).notNull(),
  creditBucket: varchar("creditBucket", { length: 20 }).notNull(),
  ledgerId: int("ledgerId"),
  idempotencyKey: varchar("idempotencyKey", { length: 160 }).notNull().unique(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  campaignUserIdx: index("bonus_redemptions_campaign_user_idx").on(table.campaignId, table.userId),
  userCreatedIdx: index("bonus_redemptions_user_created_idx").on(table.userId, table.createdAt),
}));

export type BonusRedemptionRow = typeof bonusRedemptions.$inferSelect;
export type InsertBonusRedemptionRow = typeof bonusRedemptions.$inferInsert;

/**
 * Administrator "Publish" command centre.
 *
 * `contentPages` holds the identity, customer-drawer placement (collection),
 * tree structure (parentId/sortOrder) and high-level status of every
 * customer-facing information page and sub-page. `contentPageVersions` holds
 * the immutable, versioned body of a page (typed blocks, theme and optional raw
 * HTML); exactly one version per page may be `published`, with one mutable
 * `draft`. `contentAuditEvents` is the append-only administrator audit trail.
 */
export const contentPages = mysqlTable("content_pages", {
  id: int("id").autoincrement().primaryKey(),
  /** Customer-drawer collection the page belongs to (whitepaper, roadmap, ...). */
  collection: varchar("collection", { length: 40 }).notNull(),
  /** URL-safe key, unique within a collection. */
  slug: varchar("slug", { length: 96 }).notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  /** Parent page for a sub-page, or null for a collection top-level page. */
  parentId: int("parentId"),
  sortOrder: int("sortOrder").notNull().default(0),
  /** Optional lucide icon name shown in the customer sub-page navigation. */
  icon: varchar("icon", { length: 40 }).notNull().default(""),
  showInMenu: boolean("showInMenu").notNull().default(true),
  status: mysqlEnum("status", ["draft", "published"]).notNull().default("draft"),
  /** Version row currently served to customers when the page is published. */
  currentVersionId: int("currentVersionId"),
  createdBy: int("createdBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  collectionSlugUnique: uniqueIndex("content_pages_collection_slug_unique").on(table.collection, table.slug),
  collectionOrderIdx: index("content_pages_collection_order_idx").on(table.collection, table.parentId, table.sortOrder),
}));

export type ContentPageRow = typeof contentPages.$inferSelect;
export type InsertContentPageRow = typeof contentPages.$inferInsert;

export const contentPageVersions = mysqlTable("content_page_versions", {
  id: int("id").autoincrement().primaryKey(),
  pageId: int("pageId").notNull(),
  versionLabel: varchar("versionLabel", { length: 40 }).notNull(),
  status: mysqlEnum("status", ["draft", "published", "archived"]).notNull().default("draft"),
  title: varchar("title", { length: 200 }).notNull(),
  summary: text("summary"),
  /** JSON array of typed content blocks (the page builder). */
  blocksJson: longtext("blocksJson").notNull(),
  /** JSON page theme (colours, font, width). */
  themeJson: text("themeJson").notNull(),
  /** Optional raw HTML override; when present it replaces the rendered blocks. */
  htmlContent: longtext("htmlContent"),
  seoTitle: varchar("seoTitle", { length: 200 }).notNull().default(""),
  seoDescription: text("seoDescription"),
  createdBy: int("createdBy"),
  publishedBy: int("publishedBy"),
  publishedAt: timestamp("publishedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  pageStatusIdx: index("content_page_versions_page_status_idx").on(table.pageId, table.status),
}));

export type ContentPageVersionRow = typeof contentPageVersions.$inferSelect;
export type InsertContentPageVersionRow = typeof contentPageVersions.$inferInsert;

export const contentAuditEvents = mysqlTable("content_audit_events", {
  id: int("id").autoincrement().primaryKey(),
  actorUserId: int("actorUserId"),
  action: varchar("action", { length: 80 }).notNull(),
  collection: varchar("collection", { length: 40 }),
  pageId: int("pageId"),
  entityId: varchar("entityId", { length: 80 }),
  metadataJson: text("metadataJson"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  actionIdx: index("content_audit_events_action_idx").on(table.collection, table.createdAt),
}));

export type ContentAuditEventRow = typeof contentAuditEvents.$inferSelect;
export type InsertContentAuditEventRow = typeof contentAuditEvents.$inferInsert;

/**
 * Administrator "Edit Content → Customer UI" search/replace rules.
 *
 * Each rule names a piece of customer-facing copy to find on a rendered customer
 * page and the text that replaces it. `scopeType` is `section` (the rule only
 * applies while its customer page is open) or `global` (applies on every page).
 * The customer portal applies enabled rules to the live DOM at runtime; this
 * table is the durable, auditable store the admin console writes to.
 */
export const customerUiOverrides = mysqlTable("customer_ui_overrides", {
  id: int("id").autoincrement().primaryKey(),
  scopeType: mysqlEnum("scopeType", ["section", "global"]).notNull().default("section"),
  /** Customer page id the rule is scoped to, or null for a global rule. */
  section: varchar("section", { length: 64 }),
  searchText: varchar("searchText", { length: 400 }).notNull(),
  replaceText: varchar("replaceText", { length: 400 }).notNull(),
  matchMode: mysqlEnum("matchMode", ["contains", "exact"]).notNull().default("contains"),
  enabled: boolean("enabled").notNull().default(true),
  createdBy: int("createdBy"),
  updatedBy: int("updatedBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  scopeIdx: index("customer_ui_overrides_scope_idx").on(table.scopeType, table.section, table.enabled),
}));

export type CustomerUiOverrideRow = typeof customerUiOverrides.$inferSelect;
export type InsertCustomerUiOverrideRow = typeof customerUiOverrides.$inferInsert;

/**
 * Bounded, de-identified catalogue of the static copy each customer page renders.
 *
 * The customer portal reports the distinct interface strings it displays per page
 * (numbers, e-mail addresses, URLs and currency values are filtered out by
 * shared/customer-ui-strings.ts), so the administrator's "Edit Content → Customer
 * UI" editor can list the exact strings on a page and target one precisely
 * instead of guessing a substring. No customer identity or balance is stored.
 */
export const customerUiStrings = mysqlTable("customer_ui_strings", {
  id: int("id").autoincrement().primaryKey(),
  /** Customer page id this string was observed on. */
  section: varchar("section", { length: 64 }).notNull(),
  stringText: varchar("stringText", { length: 120 }).notNull(),
  seenCount: int("seenCount").notNull().default(1),
  firstSeenAt: timestamp("firstSeenAt").defaultNow().notNull(),
  lastSeenAt: timestamp("lastSeenAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  sectionTextUnique: uniqueIndex("customer_ui_strings_section_text").on(table.section, table.stringText),
}));

export type CustomerUiStringRow = typeof customerUiStrings.$inferSelect;
export type InsertCustomerUiStringRow = typeof customerUiStrings.$inferInsert;

/**
 * Administrator "Theme Colors" overrides.
 *
 * Each row recolours one slot of one theme: for token scope it is a semantic
 * design token (e.g. `text`, `surface`); for region scope it is a colour slot
 * inside a named page region (Stage 2). Overrides are scoped to the customer
 * portal at runtime and to a single theme, so switching themes switches the whole
 * colour set. A row is stored ONLY when it differs from the shipped default;
 * "restoring" deletes the row so the shipped stylesheet value applies again.
 */
export const v5ThemeColorOverrides = mysqlTable("v5_theme_color_overrides", {
  id: int("id").autoincrement().primaryKey(),
  /** Theme id the override belongs to (see shared/theme-color-tokens.ts). */
  theme: varchar("theme", { length: 40 }).notNull(),
  scopeType: mysqlEnum("scopeType", ["token", "region"]).notNull().default("token"),
  /** Token key for token scope; empty string otherwise. */
  tokenKey: varchar("tokenKey", { length: 40 }).notNull().default(""),
  /** Region key for region scope; empty string otherwise (Stage 2). */
  regionKey: varchar("regionKey", { length: 60 }).notNull().default(""),
  /** Colour slot inside a region; empty string otherwise (Stage 2). */
  slot: varchar("slot", { length: 40 }).notNull().default(""),
  /** Validated colour value (hex / rgb / hsl). */
  colorValue: varchar("colorValue", { length: 64 }).notNull(),
  enabled: boolean("enabled").notNull().default(true),
  createdBy: int("createdBy"),
  updatedBy: int("updatedBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  targetUnique: uniqueIndex("v5_theme_color_overrides_target").on(table.theme, table.scopeType, table.tokenKey, table.regionKey, table.slot),
  themeScopeIdx: index("v5_theme_color_overrides_theme_idx").on(table.theme, table.scopeType, table.enabled),
}));

export type V5ThemeColorOverrideRow = typeof v5ThemeColorOverrides.$inferSelect;
export type InsertV5ThemeColorOverrideRow = typeof v5ThemeColorOverrides.$inferInsert;

/**
 * Crypto deposits (BTC / ETH / USDT).
 *
 * `cryptoDepositAddresses` holds one permanent, non-expiring deposit address per
 * customer per chain, derived from the platform's watch-only public key (xpub);
 * no private key or seed is stored. `cryptoDepositDerivationCounters` allocates
 * the next derivation index per chain atomically. `cryptoDeposits` records every
 * detected on-chain payment, its confirmations and the administrator's manual
 * credit outcome — a detected payment never auto-credits. `cryptoDepositAuditEvents`
 * is the append-only administrator audit trail.
 */
export const cryptoDepositAddresses = mysqlTable("crypto_deposit_addresses", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  /** Chain code: BTC, ETH or USDT. */
  chain: varchar("chain", { length: 8 }).notNull(),
  /** HD derivation index this address was generated from. */
  derivationIndex: int("derivationIndex").notNull(),
  address: varchar("address", { length: 120 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  userChainUnique: uniqueIndex("crypto_deposit_addresses_user_chain").on(table.userId, table.chain),
  chainAddressUnique: uniqueIndex("crypto_deposit_addresses_chain_address").on(table.chain, table.address),
  chainIndexIdx: index("crypto_deposit_addresses_chain_index").on(table.chain, table.derivationIndex),
}));

export type CryptoDepositAddressRow = typeof cryptoDepositAddresses.$inferSelect;
export type InsertCryptoDepositAddressRow = typeof cryptoDepositAddresses.$inferInsert;

export const cryptoDepositDerivationCounters = mysqlTable("crypto_deposit_derivation_counters", {
  chain: varchar("chain", { length: 8 }).primaryKey(),
  nextIndex: int("nextIndex").notNull().default(0),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type CryptoDepositDerivationCounterRow = typeof cryptoDepositDerivationCounters.$inferSelect;

export const cryptoDeposits = mysqlTable("crypto_deposits", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  chain: varchar("chain", { length: 8 }).notNull(),
  address: varchar("address", { length: 120 }).notNull(),
  /** On-chain transaction hash (self-contained idempotency key with chain + logIndex). */
  txHash: varchar("txHash", { length: 80 }).notNull(),
  /** ERC-20 transfer log index within the transaction; 0 for native coins. */
  logIndex: int("logIndex").notNull().default(0),
  /** Amount received, in the chain's minor units. */
  amountMinor: bigint("amountMinor", { mode: "number" }).notNull(),
  confirmations: int("confirmations").notNull().default(0),
  requiredConfirmations: int("requiredConfirmations").notNull().default(0),
  blockNumber: bigint("blockNumber", { mode: "number" }),
  fromAddress: varchar("fromAddress", { length: 120 }),
  tokenContract: varchar("tokenContract", { length: 80 }),
  /** detected → confirmed → credited | dismissed. */
  status: varchar("status", { length: 16 }).notNull().default("detected"),
  detectedAt: timestamp("detectedAt").defaultNow().notNull(),
  confirmedAt: timestamp("confirmedAt"),
  creditedAt: timestamp("creditedAt"),
  creditedBy: int("creditedBy"),
  /** The wallet-ledger entry created by the administrator's manual credit. */
  creditedLedgerId: int("creditedLedgerId"),
  creditedUsdMinor: bigint("creditedUsdMinor", { mode: "number" }),
  dismissedAt: timestamp("dismissedAt"),
  dismissedBy: int("dismissedBy"),
  note: varchar("note", { length: 500 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  chainTxLogUnique: uniqueIndex("crypto_deposits_chain_tx_log").on(table.chain, table.txHash, table.logIndex),
  statusIdx: index("crypto_deposits_status_idx").on(table.status, table.id),
  userIdx: index("crypto_deposits_user_idx").on(table.userId, table.id),
  addressIdx: index("crypto_deposits_address_idx").on(table.chain, table.address, table.id),
}));

export type CryptoDepositRow = typeof cryptoDeposits.$inferSelect;
export type InsertCryptoDepositRow = typeof cryptoDeposits.$inferInsert;

export const cryptoDepositAuditEvents = mysqlTable("crypto_deposit_audit_events", {
  id: int("id").autoincrement().primaryKey(),
  depositId: int("depositId"),
  userId: int("userId"),
  actorType: varchar("actorType", { length: 16 }).notNull(),
  actorId: int("actorId"),
  event: varchar("event", { length: 40 }).notNull(),
  detail: varchar("detail", { length: 1000 }),
  metadataJson: text("metadataJson"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  depositIdx: index("crypto_deposit_audit_events_deposit").on(table.depositId, table.id),
  eventIdx: index("crypto_deposit_audit_events_event").on(table.event, table.id),
}));

export type CryptoDepositAuditEventRow = typeof cryptoDepositAuditEvents.$inferSelect;
export type InsertCryptoDepositAuditEventRow = typeof cryptoDepositAuditEvents.$inferInsert;

/**
 * Customer-owned external wallets (BANK / CRYPTO / EWALLET).
 *
 * A row is a read-only reference to an account the customer controls. Nothing
 * here grants custody: no route moves money from a linked wallet and no
 * administrator can withdraw from it. An administrator only reviews the link
 * (status transitions) and may optionally flag it. One slot per type per
 * customer is enforced by the unique index.
 */
export const customerExternalWallets = mysqlTable("customer_external_wallets", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  /** BANK, CRYPTO or EWALLET. */
  walletType: varchar("walletType", { length: 16 }).notNull(),
  label: varchar("label", { length: 80 }).notNull(),
  /** Address / account number / handle. */
  identifier: varchar("identifier", { length: 160 }).notNull(),
  /** Network code for crypto wallets; null otherwise. */
  network: varchar("network", { length: 24 }),
  /** Bank name / payment provider; optional. */
  provider: varchar("provider", { length: 80 }),
  /** Account or wallet owner name; optional. */
  holderName: varchar("holderName", { length: 120 }),
  /** pending_verification → verified | rejected | locked. */
  status: varchar("status", { length: 24 }).notNull().default("pending_verification"),
  flagged: boolean("flagged").notNull().default(false),
  flagReason: varchar("flagReason", { length: 500 }),
  reviewNote: varchar("reviewNote", { length: 500 }),
  verifiedAt: timestamp("verifiedAt"),
  verifiedBy: int("verifiedBy"),
  lockedAt: timestamp("lockedAt"),
  lockedBy: int("lockedBy"),
  rejectedAt: timestamp("rejectedAt"),
  rejectedBy: int("rejectedBy"),
  removedAt: timestamp("removedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  userTypeUnique: uniqueIndex("customer_external_wallets_user_type").on(table.userId, table.walletType),
  statusIdx: index("customer_external_wallets_status_idx").on(table.status, table.id),
  userIdx: index("customer_external_wallets_user_idx").on(table.userId, table.id),
}));

export type CustomerExternalWalletRow = typeof customerExternalWallets.$inferSelect;
export type InsertCustomerExternalWalletRow = typeof customerExternalWallets.$inferInsert;

export const externalWalletAuditEvents = mysqlTable("external_wallet_audit_events", {
  id: int("id").autoincrement().primaryKey(),
  walletId: int("walletId"),
  userId: int("userId"),
  actorType: varchar("actorType", { length: 16 }).notNull(),
  actorId: int("actorId"),
  event: varchar("event", { length: 40 }).notNull(),
  detail: varchar("detail", { length: 1000 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  walletIdx: index("external_wallet_audit_events_wallet").on(table.walletId, table.id),
  eventIdx: index("external_wallet_audit_events_event").on(table.event, table.id),
}));

export type ExternalWalletAuditEventRow = typeof externalWalletAuditEvents.$inferSelect;
export type InsertExternalWalletAuditEventRow = typeof externalWalletAuditEvents.$inferInsert;
