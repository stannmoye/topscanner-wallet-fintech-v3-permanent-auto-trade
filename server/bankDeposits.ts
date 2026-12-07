// Bank-transfer deposits (USD / EUR / GBP).
//
// Customers deposit by domestic or international bank transfer. The platform
// never touches a card network or a third-party payment provider: the customer
// sends money from their own bank account to the platform's receiving account,
// quoting the unique deposit reference that is auto-generated for their account.
//
// Everything here is additive and idempotent, mirroring the customer
// withdrawal-PIN pattern: the tables are provisioned by a memoized
// `CREATE TABLE IF NOT EXISTS` helper (so they also exist on hosts that run only
// the guarded main migrations) and are accessed through the shared raw pool.
//
// This module stores intent and reconciles it. It moves no funds itself; a
// confirmed deposit is credited only through the authoritative
// `adjustCustomerBalance` ledger path, atomically and idempotently.

import crypto from "node:crypto";
import { getAppSetting, setAppSetting, getRawDbPool, adjustCustomerBalance, createNotification, listCurrencies } from "./db";
import { isAllowedAttachmentRequest, type AttachmentPolicy, type AttachmentRequest } from "./_core/attachmentPolicy";
import {
  BANK_DEPOSIT_CURRENCIES,
  DEFAULT_BANK_DEPOSIT_APPROVAL_THRESHOLDS,
  DEFAULT_BANK_DEPOSIT_EXPIRY_HOURS,
  DEFAULT_BANK_DEPOSIT_LIMITS,
  DEFAULT_BANK_DEPOSIT_PRESETS,
  DEFAULT_BANK_DEPOSIT_SLA_HOURS,
  DEFAULT_BANK_DEPOSIT_VELOCITY,
  DEFAULT_DEPOSIT_REFERENCE_VALIDITY_DAYS,
  DEPOSIT_PROOF_ALLOWED_MIME_TYPES,
  DEPOSIT_PROOF_MAX_MB,
  normalizeBankDepositCurrency,
  resolveBankDepositDetails,
  type BankDepositCurrency,
  type BankDepositDetails,
  type BankDepositDetailsOverride,
} from "../shared/bank-deposits";

const ADMIN_LIST_MAX_ROWS = 500;

export const BANK_DEPOSIT_DETAILS_SETTING_KEY = "bankdeposit.details";
export const BANK_DEPOSIT_LIMITS_SETTING_KEY = "bankdeposit.limits";
export const BANK_DEPOSIT_REFERENCE_VALIDITY_SETTING_KEY = "bankdeposit.referenceValidityDays";
export const BANK_DEPOSIT_AVAILABILITY_SETTING_KEY = "bankdeposit.availability";
export const BANK_DEPOSIT_VELOCITY_SETTING_KEY = "bankdeposit.velocity";
export const BANK_DEPOSIT_PRESETS_SETTING_KEY = "bankdeposit.presets";
export const BANK_DEPOSIT_SLA_SETTING_KEY = "bankdeposit.slaHours";
export const BANK_DEPOSIT_EXPIRY_SETTING_KEY = "bankdeposit.expiryHours";
export const BANK_DEPOSIT_APPROVAL_SETTING_KEY = "bankdeposit.approvalThresholds";

export type BankDepositStatus = "submitted" | "processing" | "awaiting_approval" | "credited" | "declined" | "cancelled";
export const BANK_DEPOSIT_STATUSES: BankDepositStatus[] = ["submitted", "processing", "awaiting_approval", "credited", "declined", "cancelled"];

/** Statuses that still count against a customer's velocity caps and the review SLA. */
const OPEN_DEPOSIT_STATUSES = "('submitted','processing','awaiting_approval')";

export type BankDepositLimits = { minimumMinor: number; maximumMinor: number };

// ---------------------------------------------------------------------------
// Additive schema
// ---------------------------------------------------------------------------
const CREATE_REFERENCE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS bank_deposit_references (
  userId int NOT NULL,
  currency varchar(8) NOT NULL,
  reference varchar(64) NOT NULL,
  rotatedCount int NOT NULL DEFAULT 0,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (userId, currency),
  UNIQUE KEY bank_deposit_references_reference (reference)
) ENGINE=InnoDB`;

const CREATE_REFERENCE_HISTORY_TABLE_SQL = `CREATE TABLE IF NOT EXISTS bank_deposit_reference_history (
  id int NOT NULL AUTO_INCREMENT,
  userId int NOT NULL,
  currency varchar(8) NOT NULL,
  reference varchar(64) NOT NULL,
  reason varchar(32) NOT NULL DEFAULT 'generated',
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY bank_deposit_reference_history_user (userId, id)
) ENGINE=InnoDB`;

const CREATE_DEPOSITS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS bank_transfer_deposits (
  id int NOT NULL AUTO_INCREMENT,
  userId int NOT NULL,
  depositReference varchar(64) NOT NULL,
  idempotencyKey varchar(160) NOT NULL,
  currency varchar(8) NOT NULL,
  amountMinor bigint NOT NULL,
  senderName varchar(160) NULL,
  customerReference varchar(120) NOT NULL,
  proofNote varchar(500) NULL,
  proofStorageKey varchar(320) NULL,
  proofFileName varchar(200) NULL,
  proofMimeType varchar(120) NULL,
  proofSizeBytes bigint NULL,
  proofSha256 char(64) NULL,
  proofUploadedAt timestamp NULL,
  disputed tinyint(1) NOT NULL DEFAULT 0,
  disputeNote varchar(1000) NULL,
  disputedAt timestamp NULL,
  approvalRequestedBy int NULL,
  approvalRequestedAt timestamp NULL,
  status varchar(24) NOT NULL DEFAULT 'submitted',
  externalReference varchar(160) NULL,
  resolutionNote varchar(1000) NULL,
  resolvedBy int NULL,
  resolvedAt timestamp NULL,
  ledgerId int NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY bank_transfer_deposits_ref (depositReference),
  UNIQUE KEY bank_transfer_deposits_idem (idempotencyKey),
  KEY bank_transfer_deposits_user (userId, id),
  KEY bank_transfer_deposits_status (status, id)
) ENGINE=InnoDB`;

// Append-only audit trail: every status change and proof/dispute event with its
// actor. This is what backs the timeline both portals render.
const CREATE_EVENTS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS bank_deposit_events (
  id int NOT NULL AUTO_INCREMENT,
  depositId int NOT NULL,
  actorType varchar(16) NOT NULL,
  actorId int NULL,
  event varchar(40) NOT NULL,
  detail varchar(1000) NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY bank_deposit_events_deposit (depositId, id)
) ENGINE=InnoDB`;

// Columns added after the first release. `CREATE TABLE IF NOT EXISTS` cannot add
// a column to an existing table, so each is added separately and a
// "duplicate column" error is swallowed so the ensure step stays idempotent.
const DEPOSIT_COLUMN_MIGRATIONS: Array<{ column: string; ddl: string }> = [
  { column: "proofStorageKey", ddl: "ALTER TABLE bank_transfer_deposits ADD COLUMN proofStorageKey varchar(320) NULL" },
  { column: "proofFileName", ddl: "ALTER TABLE bank_transfer_deposits ADD COLUMN proofFileName varchar(200) NULL" },
  { column: "proofMimeType", ddl: "ALTER TABLE bank_transfer_deposits ADD COLUMN proofMimeType varchar(120) NULL" },
  { column: "proofSizeBytes", ddl: "ALTER TABLE bank_transfer_deposits ADD COLUMN proofSizeBytes bigint NULL" },
  { column: "proofSha256", ddl: "ALTER TABLE bank_transfer_deposits ADD COLUMN proofSha256 char(64) NULL" },
  { column: "proofUploadedAt", ddl: "ALTER TABLE bank_transfer_deposits ADD COLUMN proofUploadedAt timestamp NULL" },
  { column: "disputed", ddl: "ALTER TABLE bank_transfer_deposits ADD COLUMN disputed tinyint(1) NOT NULL DEFAULT 0" },
  { column: "disputeNote", ddl: "ALTER TABLE bank_transfer_deposits ADD COLUMN disputeNote varchar(1000) NULL" },
  { column: "disputedAt", ddl: "ALTER TABLE bank_transfer_deposits ADD COLUMN disputedAt timestamp NULL" },
  { column: "approvalRequestedBy", ddl: "ALTER TABLE bank_transfer_deposits ADD COLUMN approvalRequestedBy int NULL" },
  { column: "approvalRequestedAt", ddl: "ALTER TABLE bank_transfer_deposits ADD COLUMN approvalRequestedAt timestamp NULL" },
];

let bankDepositSchemaReady: Promise<void> | null = null;

/** Idempotently ensure the additive deposit tables exist (memoized). */
export function ensureBankDepositSchema(): Promise<void> {
  if (bankDepositSchemaReady) return bankDepositSchemaReady;
  bankDepositSchemaReady = (async () => {
    try {
      if (!process.env.DATABASE_URL) return;
      const pool = await getRawDbPool();
      if (!pool) return;
      await pool.query(CREATE_REFERENCE_TABLE_SQL);
      await pool.query(CREATE_REFERENCE_HISTORY_TABLE_SQL);
      await pool.query(CREATE_DEPOSITS_TABLE_SQL);
      await pool.query(CREATE_EVENTS_TABLE_SQL);
      for (const migration of DEPOSIT_COLUMN_MIGRATIONS) {
        try {
          await pool.query(migration.ddl);
        } catch (error) {
          // 1060 = ER_DUP_FIELDNAME. Any other failure means the column is truly
          // missing and the caller must not proceed on a half-built schema.
          if ((error as { errno?: number } | null)?.errno !== 1060) throw error;
        }
      }
      console.log("[BankDeposits] Ensured bank-transfer deposit schema.");
    } catch (error) {
      bankDepositSchemaReady = null;
      console.error("[BankDeposits] Failed to ensure schema:", error instanceof Error ? error.message : "UnknownError");
    }
  })();
  return bankDepositSchemaReady;
}

async function requirePool() {
  await ensureBankDepositSchema();
  const pool = await getRawDbPool();
  if (!pool) throw new Error("Database is not available");
  return pool;
}

function asTimestamp(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

// ---------------------------------------------------------------------------
// Reference generation
// ---------------------------------------------------------------------------
const REFERENCE_ALPHABET = "0123456789";

/** Generate a candidate account-style deposit reference, e.g. WBUSD0048291370. */
function buildReferenceCandidate(currency: BankDepositCurrency): string {
  let digits = "";
  for (let index = 0; index < 10; index += 1) {
    digits += REFERENCE_ALPHABET[crypto.randomInt(0, REFERENCE_ALPHABET.length)];
  }
  return `WB${currency}${digits}`;
}

function isDuplicateKeyError(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === "ER_DUP_ENTRY" || code === "ER_DUP_KEY";
}

async function insertUniqueReferenceSeed(userId: number, currency: BankDepositCurrency): Promise<string> {
  const pool = await requirePool();
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const candidate = buildReferenceCandidate(currency);
    try {
      await pool.query(
        "INSERT INTO bank_deposit_references (userId, currency, reference, rotatedCount) VALUES (?, ?, ?, 0)",
        [userId, currency, candidate],
      );
      return candidate;
    } catch (error) {
      if (isDuplicateKeyError(error)) continue;
      throw error;
    }
  }
  throw new Error("A unique deposit reference could not be generated. Please try again.");
}

type ReferenceRow = { reference: string; rotatedCount: number; createdAt: string | null; updatedAt: string | null };

async function readReferenceRow(userId: number, currency: BankDepositCurrency): Promise<ReferenceRow | null> {
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>(
    "SELECT reference, rotatedCount, createdAt, updatedAt FROM bank_deposit_references WHERE userId = ? AND currency = ? LIMIT 1",
    [userId, currency],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    reference: String(row.reference ?? ""),
    rotatedCount: Number(row.rotatedCount ?? 0),
    createdAt: asTimestamp(row.createdAt),
    updatedAt: asTimestamp(row.updatedAt),
  };
}

async function recordReferenceHistory(userId: number, currency: BankDepositCurrency, reference: string, reason: string) {
  const pool = await requirePool();
  await pool.query(
    "INSERT INTO bank_deposit_reference_history (userId, currency, reference, reason) VALUES (?, ?, ?, ?)",
    [userId, currency, reference, reason],
  );
}

/** Return the customer's auto-generated deposit reference for a currency, creating it on first use. */
export async function getOrCreateDepositReference(userId: number, currencyInput: string): Promise<ReferenceRow> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("A valid customer account is required.");
  const currency = normalizeBankDepositCurrency(currencyInput);
  const existing = await readReferenceRow(userId, currency);
  if (existing) return existing;
  const reference = await insertUniqueReferenceSeed(userId, currency);
  await recordReferenceHistory(userId, currency, reference, "generated");
  const row = await readReferenceRow(userId, currency);
  return row ?? { reference, rotatedCount: 0, createdAt: null, updatedAt: null };
}

/** Rotate a customer's deposit reference. The previous reference stops matching new deposits. */
export async function regenerateDepositReference(userId: number, currencyInput: string): Promise<ReferenceRow> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("A valid customer account is required.");
  const currency = normalizeBankDepositCurrency(currencyInput);
  await getOrCreateDepositReference(userId, currency);
  const pool = await requirePool();
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const candidate = buildReferenceCandidate(currency);
    try {
      const [result] = await pool.query<any>(
        "UPDATE bank_deposit_references SET reference = ?, rotatedCount = rotatedCount + 1, updatedAt = CURRENT_TIMESTAMP WHERE userId = ? AND currency = ?",
        [candidate, userId, currency],
      );
      if (Number((result as any)?.affectedRows ?? 0) < 1) throw new Error("Your deposit reference could not be updated.");
      await recordReferenceHistory(userId, currency, candidate, "regenerated");
      const row = await readReferenceRow(userId, currency);
      if (!row) throw new Error("Your deposit reference could not be confirmed after rotation.");
      return row;
    } catch (error) {
      if (isDuplicateKeyError(error)) continue;
      throw error;
    }
  }
  throw new Error("A unique deposit reference could not be generated. Please try again.");
}

/** Every active deposit reference the customer holds, one per enabled currency. */
export async function listCustomerDepositReferences(userId: number) {
  const entries = await Promise.all(
    BANK_DEPOSIT_CURRENCIES.map(async (currency) => {
      const row = await getOrCreateDepositReference(userId, currency);
      return { currency, ...row };
    }),
  );
  return entries;
}

/** Rotation audit trail for a customer's deposit references, newest first. */
export async function listDepositReferenceHistory(userId: number, limit = 20) {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("A valid customer account is required.");
  const pool = await requirePool();
  const bounded = Math.max(1, Math.min(100, Math.floor(limit)));
  const [rows] = await pool.query<any[]>(
    `SELECT id, currency, reference, reason, createdAt FROM bank_deposit_reference_history WHERE userId = ? ORDER BY id DESC LIMIT ${bounded}`,
    [userId],
  );
  return (rows as any[]).map((row) => ({
    id: Number(row.id),
    currency: String(row.currency ?? ""),
    reference: String(row.reference ?? ""),
    reason: String(row.reason ?? "generated"),
    createdAt: asTimestamp(row.createdAt),
  }));
}

// ---------------------------------------------------------------------------
// Admin-configured banking details, limits and reference validity
// ---------------------------------------------------------------------------
type DetailsOverrideMap = Partial<Record<BankDepositCurrency, BankDepositDetailsOverride>>;
type LimitsMap = Partial<Record<BankDepositCurrency, BankDepositLimits>>;

function parseJsonSetting<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function readBankDepositDetailsOverrides(): Promise<DetailsOverrideMap> {
  const raw = await getAppSetting(BANK_DEPOSIT_DETAILS_SETTING_KEY);
  const parsed = parseJsonSetting<DetailsOverrideMap>(raw, {});
  const safe: DetailsOverrideMap = {};
  for (const currency of BANK_DEPOSIT_CURRENCIES) {
    const entry = parsed[currency];
    if (entry && typeof entry === "object") safe[currency] = entry;
  }
  return safe;
}

export async function readBankDepositLimits(): Promise<Record<BankDepositCurrency, BankDepositLimits>> {
  const raw = await getAppSetting(BANK_DEPOSIT_LIMITS_SETTING_KEY);
  const parsed = parseJsonSetting<LimitsMap>(raw, {});
  const resolved = {} as Record<BankDepositCurrency, BankDepositLimits>;
  for (const currency of BANK_DEPOSIT_CURRENCIES) {
    const entry = parsed[currency];
    const fallback = DEFAULT_BANK_DEPOSIT_LIMITS[currency];
    const minimumMinor = Number.isSafeInteger(entry?.minimumMinor) && Number(entry!.minimumMinor) > 0 ? Number(entry!.minimumMinor) : fallback.minimumMinor;
    const maximumMinor = Number.isSafeInteger(entry?.maximumMinor) && Number(entry!.maximumMinor) >= minimumMinor ? Number(entry!.maximumMinor) : fallback.maximumMinor;
    resolved[currency] = { minimumMinor, maximumMinor };
  }
  return resolved;
}

export async function readDepositReferenceValidityDays(): Promise<number> {
  const raw = await getAppSetting(BANK_DEPOSIT_REFERENCE_VALIDITY_SETTING_KEY);
  const parsed = Number(raw);
  if (Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 3650) return parsed;
  return DEFAULT_DEPOSIT_REFERENCE_VALIDITY_DAYS;
}

export type BankDepositAvailability = { enabled: boolean; note: string };

/** Per-currency deposit availability. Defaults to enabled for every currency. */
export async function readBankDepositAvailability(): Promise<Record<BankDepositCurrency, BankDepositAvailability>> {
  const raw = await getAppSetting(BANK_DEPOSIT_AVAILABILITY_SETTING_KEY);
  const parsed = parseJsonSetting<Partial<Record<BankDepositCurrency, BankDepositAvailability>>>(raw, {});
  const resolved = {} as Record<BankDepositCurrency, BankDepositAvailability>;
  for (const currency of BANK_DEPOSIT_CURRENCIES) {
    const entry = parsed[currency];
    resolved[currency] = {
      enabled: entry?.enabled === false ? false : true,
      note: typeof entry?.note === "string" ? entry.note.trim().slice(0, 300) : "",
    };
  }
  return resolved;
}

/**
 * Per-customer velocity caps. A cap of 0 disables that window's check for the
 * currency (the administrator is intentionally allowing unlimited throughput).
 */
export async function readBankDepositVelocity(): Promise<Record<BankDepositCurrency, { dailyMinor: number; monthlyMinor: number }>> {
  const raw = await getAppSetting(BANK_DEPOSIT_VELOCITY_SETTING_KEY);
  const parsed = parseJsonSetting<Partial<Record<BankDepositCurrency, { dailyMinor?: number; monthlyMinor?: number }>>>(raw, {});
  const resolved = {} as Record<BankDepositCurrency, { dailyMinor: number; monthlyMinor: number }>;
  for (const currency of BANK_DEPOSIT_CURRENCIES) {
    const fallback = DEFAULT_BANK_DEPOSIT_VELOCITY[currency];
    const entry = parsed[currency];
    const dailyMinor = Number.isSafeInteger(entry?.dailyMinor) && Number(entry!.dailyMinor) >= 0 ? Number(entry!.dailyMinor) : fallback.dailyMinor;
    const monthlyMinor = Number.isSafeInteger(entry?.monthlyMinor) && Number(entry!.monthlyMinor) >= dailyMinor ? Number(entry!.monthlyMinor) : fallback.monthlyMinor;
    resolved[currency] = { dailyMinor, monthlyMinor };
  }
  return resolved;
}

/** One-tap quick-amount chips. An empty list means the feature is hidden. */
export async function readBankDepositPresets(): Promise<Record<BankDepositCurrency, number[]>> {
  const raw = await getAppSetting(BANK_DEPOSIT_PRESETS_SETTING_KEY);
  const parsed = parseJsonSetting<Partial<Record<BankDepositCurrency, number[]>>>(raw, {});
  const resolved = {} as Record<BankDepositCurrency, number[]>;
  for (const currency of BANK_DEPOSIT_CURRENCIES) {
    const entry = parsed[currency];
    if (Array.isArray(entry)) {
      resolved[currency] = entry
        .map((value) => Number(value))
        .filter((value) => Number.isSafeInteger(value) && value > 0)
        .slice(0, 8);
    } else {
      resolved[currency] = [...DEFAULT_BANK_DEPOSIT_PRESETS[currency]];
    }
  }
  return resolved;
}

/** Hours a deposit may await review before the admin queue flags it overdue. */
export async function readBankDepositSlaHours(): Promise<number> {
  const raw = await getAppSetting(BANK_DEPOSIT_SLA_SETTING_KEY);
  const parsed = Number(raw);
  if (Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 720) return parsed;
  return DEFAULT_BANK_DEPOSIT_SLA_HOURS;
}

/** Hours an unconfirmed deposit may stay open before the sweep auto-cancels it. 0 disables the sweep. */
export async function readBankDepositExpiryHours(): Promise<number> {
  const raw = await getAppSetting(BANK_DEPOSIT_EXPIRY_SETTING_KEY);
  const parsed = Number(raw);
  if (Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 8760) return parsed;
  return DEFAULT_BANK_DEPOSIT_EXPIRY_HOURS;
}

/** Per-currency maker–checker thresholds (minor units). 0 disables dual approval. */
export async function readBankDepositApprovalThresholds(): Promise<Record<BankDepositCurrency, number>> {
  const raw = await getAppSetting(BANK_DEPOSIT_APPROVAL_SETTING_KEY);
  const parsed = parseJsonSetting<Partial<Record<BankDepositCurrency, number>>>(raw, {});
  const resolved = {} as Record<BankDepositCurrency, number>;
  for (const currency of BANK_DEPOSIT_CURRENCIES) {
    const value = Number(parsed[currency]);
    resolved[currency] = Number.isSafeInteger(value) && value > 0 ? value : DEFAULT_BANK_DEPOSIT_APPROVAL_THRESHOLDS[currency];
  }
  return resolved;
}

// ---------------------------------------------------------------------------
// Proof-of-payment upload policy + storage-key ownership
// ---------------------------------------------------------------------------
/** Upload policy for proof-of-payment files (screenshots and PDF receipts only). */
export function depositProofUploadPolicy(): AttachmentPolicy {
  return { maxAttachmentMb: DEPOSIT_PROOF_MAX_MB, allowedMimeTypes: [...DEPOSIT_PROOF_ALLOWED_MIME_TYPES] };
}

/** True when a proof upload's declared metadata passes the proof policy. */
export function isAllowedDepositProofUpload(request: AttachmentRequest): boolean {
  return isAllowedAttachmentRequest(request, depositProofUploadPolicy());
}

/**
 * A proof storage key is scoped to the uploading customer: `bank-deposit-proofs/<userId>/<48hex>-<name>`.
 * When `userId` is supplied the key must belong to that customer.
 */
export function isValidDepositProofStorageKey(value: unknown, userId?: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^bank-deposit-proofs\/([1-9][0-9]*)\/([a-f0-9]{48})-([A-Za-z0-9._-]{1,120})$/.exec(value);
  if (!match) return false;
  if (userId === undefined) return true;
  const owner = Number(match[1]);
  return Number.isSafeInteger(Number(userId)) && Number(userId) === owner;
}

/** Read-side authorization for a stored proof: its owning customer, or an admin. */
export async function getDepositProofAccess(storageKey: string): Promise<{ userId: number } | null> {
  if (!isValidDepositProofStorageKey(storageKey)) return null;
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>(
    "SELECT userId, proofStorageKey FROM bank_transfer_deposits WHERE proofStorageKey = ? LIMIT 1",
    [storageKey],
  );
  const row = (rows as any[])[0];
  if (!row) return null;
  return { userId: Number(row.userId) };
}

// ---------------------------------------------------------------------------
// Audit-trail events
// ---------------------------------------------------------------------------
async function recordDepositEvent(depositId: number, actorType: "customer" | "admin" | "system", actorId: number | null, event: string, detail?: string | null) {
  try {
    const pool = await requirePool();
    await pool.query(
      "INSERT INTO bank_deposit_events (depositId, actorType, actorId, event, detail) VALUES (?, ?, ?, ?, ?)",
      [depositId, actorType, actorId, event, detail ? String(detail).slice(0, 1000) : null],
    );
  } catch (error) {
    // The audit trail is best-effort: a failure to record an event must never
    // roll back the deposit operation that triggered it.
    console.error("[BankDeposits] Audit event could not be recorded:", error instanceof Error ? error.name : "UnknownError");
  }
}

/** The audit trail for one deposit, oldest first. `userId` scopes it to the owner. */
export async function listDepositEvents(depositId: number, userId?: number) {
  if (!Number.isSafeInteger(depositId) || depositId <= 0) throw new Error("A valid deposit is required.");
  const pool = await requirePool();
  if (userId !== undefined) {
    const [owner] = await pool.query<any[]>("SELECT id FROM bank_transfer_deposits WHERE id = ? AND userId = ? LIMIT 1", [depositId, userId]);
    if (!(owner as any[])[0]) throw new Error("Deposit was not found.");
  }
  const [rows] = await pool.query<any[]>(
    "SELECT id, actorType, actorId, event, detail, createdAt FROM bank_deposit_events WHERE depositId = ? ORDER BY id ASC LIMIT 200",
    [depositId],
  );
  return (rows as any[]).map((row) => ({
    id: Number(row.id),
    actorType: String(row.actorType ?? "system"),
    actorId: row.actorId == null ? null : Number(row.actorId),
    event: String(row.event ?? ""),
    detail: row.detail == null ? null : String(row.detail),
    createdAt: asTimestamp(row.createdAt),
  }));
}

/** Deposited-so-far totals for one customer and currency, for the velocity check. */
async function readVelocityUsage(userId: number, currency: BankDepositCurrency): Promise<{ todayMinor: number; monthMinor: number }> {
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>(
    `SELECT
       COALESCE(SUM(CASE WHEN createdAt >= CURDATE() THEN amountMinor ELSE 0 END), 0) AS todayMinor,
       COALESCE(SUM(CASE WHEN createdAt >= DATE_FORMAT(CURDATE(), '%Y-%m-01') THEN amountMinor ELSE 0 END), 0) AS monthMinor
     FROM bank_transfer_deposits
     WHERE userId = ? AND currency = ? AND status IN ('submitted','processing','awaiting_approval','credited')`,
    [userId, currency],
  );
  return { todayMinor: Number(rows[0]?.todayMinor ?? 0), monthMinor: Number(rows[0]?.monthMinor ?? 0) };
}

function referenceExpiry(referenceUpdatedAt: string | null, validityDays: number): string | null {
  if (!referenceUpdatedAt) return null;
  const base = new Date(referenceUpdatedAt);
  if (!Number.isFinite(base.getTime())) return null;
  return new Date(base.getTime() + validityDays * 86_400_000).toISOString();
}

/** Everything a customer sees for one deposit currency: details, reference, limits, expiry. */
export async function getCustomerBankDepositInstructions(userId: number, currencyInput: string) {
  const currency = normalizeBankDepositCurrency(currencyInput);
  const overrides = await readBankDepositDetailsOverrides();
  const limits = await readBankDepositLimits();
  const validityDays = await readDepositReferenceValidityDays();
  const availability = await readBankDepositAvailability();
  const velocity = await readBankDepositVelocity();
  const presets = await readBankDepositPresets();
  const reference = await getOrCreateDepositReference(userId, currency);
  const usage = await readVelocityUsage(userId, currency);
  const details: BankDepositDetails = resolveBankDepositDetails(currency, overrides[currency]);
  return {
    currency,
    details,
    limits: limits[currency],
    reference: reference.reference,
    referenceUpdatedAt: reference.updatedAt,
    referenceExpiresAt: referenceExpiry(reference.updatedAt, validityDays),
    referenceValidityDays: validityDays,
    rotatedCount: reference.rotatedCount,
    available: availability[currency].enabled,
    disabledNote: availability[currency].note,
    velocity: { ...velocity[currency], usedTodayMinor: usage.todayMinor, usedMonthMinor: usage.monthMinor },
    presets: presets[currency],
  };
}

/** Admin view: the merged details for every deposit currency plus limits and validity. */
export async function getAdminBankDepositSettings() {
  const overrides = await readBankDepositDetailsOverrides();
  const limits = await readBankDepositLimits();
  const validityDays = await readDepositReferenceValidityDays();
  const availability = await readBankDepositAvailability();
  const velocity = await readBankDepositVelocity();
  const presets = await readBankDepositPresets();
  const slaHours = await readBankDepositSlaHours();
  const expiryHours = await readBankDepositExpiryHours();
  const approvalThresholds = await readBankDepositApprovalThresholds();
  const currencies = BANK_DEPOSIT_CURRENCIES.map((currency) => ({
    currency,
    details: resolveBankDepositDetails(currency, overrides[currency]),
    limits: limits[currency],
    customized: Boolean(overrides[currency]),
    availability: availability[currency],
    velocity: velocity[currency],
    presets: presets[currency],
    approvalThresholdMinor: approvalThresholds[currency],
  }));
  return { currencies, referenceValidityDays: validityDays, slaHours, expiryHours };
}

export type SaveBankDepositSettingsInput = {
  currency: string;
  details: BankDepositDetailsOverride;
  limits: BankDepositLimits;
  referenceValidityDays?: number;
  availability?: BankDepositAvailability;
  velocity?: { dailyMinor: number; monthlyMinor: number };
  presets?: number[];
};

function sanitizeDetailsOverride(input: BankDepositDetailsOverride): BankDepositDetailsOverride {
  const trim = (value: unknown) => (typeof value === "string" ? value.replace(/\r\n/g, "\n").trim().slice(0, 2000) : undefined);
  const list = (value: unknown): string[] | undefined => {
    if (value === undefined) return undefined;
    const entries = Array.isArray(value) ? value : String(value).split("\n");
    return entries.map((entry) => String(entry ?? "").replace(/\r\n/g, "\n").trim().slice(0, 500)).filter(Boolean).slice(0, 30);
  };
  return {
    accountName: trim(input.accountName),
    bankName: trim(input.bankName),
    bankCountry: trim(input.bankCountry),
    bankAddress: trim(input.bankAddress),
    accountNumber: trim(input.accountNumber),
    iban: trim(input.iban),
    swiftBic: trim(input.swiftBic),
    routingNumber: trim(input.routingNumber),
    sortCode: trim(input.sortCode),
    network: trim(input.network),
    instructions: list(input.instructions),
    notes: list(input.notes),
  };
}

/** Persist administrator banking details and limits for one deposit currency. */
export async function saveBankDepositSettings(adminId: number, input: SaveBankDepositSettingsInput) {
  const currency = normalizeBankDepositCurrency(input.currency);
  if (!Number.isSafeInteger(adminId) || adminId <= 0) throw new Error("A valid administrator account is required.");
  const minimumMinor = Number(input.limits?.minimumMinor);
  const maximumMinor = Number(input.limits?.maximumMinor);
  if (!Number.isSafeInteger(minimumMinor) || minimumMinor <= 0) throw new Error("The minimum deposit must be a positive amount.");
  if (!Number.isSafeInteger(maximumMinor) || maximumMinor < minimumMinor) throw new Error("The maximum deposit must be at least the minimum deposit.");

  const overrides = await readBankDepositDetailsOverrides();
  overrides[currency] = sanitizeDetailsOverride(input.details ?? {});
  const limits = await readBankDepositLimits();
  limits[currency] = { minimumMinor, maximumMinor };

  await setAppSetting(BANK_DEPOSIT_DETAILS_SETTING_KEY, JSON.stringify(overrides), adminId);
  await setAppSetting(BANK_DEPOSIT_LIMITS_SETTING_KEY, JSON.stringify(limits), adminId);
  if (input.referenceValidityDays !== undefined) {
    const days = Number(input.referenceValidityDays);
    if (!Number.isSafeInteger(days) || days < 1 || days > 3650) throw new Error("Reference validity must be between 1 and 3650 days.");
    await setAppSetting(BANK_DEPOSIT_REFERENCE_VALIDITY_SETTING_KEY, String(days), adminId);
  }
  if (input.availability !== undefined) {
    const availability = await readBankDepositAvailability();
    availability[currency] = {
      enabled: input.availability.enabled !== false,
      note: String(input.availability.note ?? "").trim().slice(0, 300),
    };
    await setAppSetting(BANK_DEPOSIT_AVAILABILITY_SETTING_KEY, JSON.stringify(availability), adminId);
  }
  if (input.velocity !== undefined) {
    const dailyMinor = Number(input.velocity.dailyMinor);
    const monthlyMinor = Number(input.velocity.monthlyMinor);
    if (!Number.isSafeInteger(dailyMinor) || dailyMinor < 0) throw new Error("The daily deposit cap must not be negative.");
    if (!Number.isSafeInteger(monthlyMinor) || monthlyMinor < dailyMinor) throw new Error("The monthly deposit cap must be at least the daily cap.");
    const velocity = await readBankDepositVelocity();
    velocity[currency] = { dailyMinor, monthlyMinor };
    await setAppSetting(BANK_DEPOSIT_VELOCITY_SETTING_KEY, JSON.stringify(velocity), adminId);
  }
  if (input.presets !== undefined) {
    const presets = (Array.isArray(input.presets) ? input.presets : [])
      .map((value) => Number(value))
      .filter((value) => Number.isSafeInteger(value) && value > 0)
      .slice(0, 8);
    const stored = await readBankDepositPresets();
    stored[currency] = presets;
    await setAppSetting(BANK_DEPOSIT_PRESETS_SETTING_KEY, JSON.stringify(stored), adminId);
  }
  return getAdminBankDepositSettings();
}

/** Store the review SLA (hours) used to flag overdue deposits in the admin queue. */
export async function saveBankDepositSlaHours(adminId: number, hours: number) {
  if (!Number.isSafeInteger(adminId) || adminId <= 0) throw new Error("A valid administrator account is required.");
  const parsed = Number(hours);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 720) throw new Error("The review SLA must be between 1 and 720 hours.");
  await setAppSetting(BANK_DEPOSIT_SLA_SETTING_KEY, String(parsed), adminId);
  return getAdminBankDepositSettings();
}

export type SaveBankDepositPolicyInput = {
  slaHours?: number;
  expiryHours?: number;
  referenceValidityDays?: number;
  approvalThresholds?: Partial<Record<BankDepositCurrency, number>>;
};

/** Store the deposit policy: review SLA, expiry window, reference validity and per-currency dual-approval thresholds. */
export async function saveBankDepositPolicy(adminId: number, input: SaveBankDepositPolicyInput) {
  if (!Number.isSafeInteger(adminId) || adminId <= 0) throw new Error("A valid administrator account is required.");
  if (input.slaHours !== undefined) {
    const hours = Number(input.slaHours);
    if (!Number.isSafeInteger(hours) || hours < 1 || hours > 720) throw new Error("The review SLA must be between 1 and 720 hours.");
    await setAppSetting(BANK_DEPOSIT_SLA_SETTING_KEY, String(hours), adminId);
  }
  if (input.expiryHours !== undefined) {
    const hours = Number(input.expiryHours);
    if (!Number.isSafeInteger(hours) || hours < 0 || hours > 8760) throw new Error("The expiry window must be between 0 and 8760 hours.");
    await setAppSetting(BANK_DEPOSIT_EXPIRY_SETTING_KEY, String(hours), adminId);
  }
  if (input.referenceValidityDays !== undefined) {
    const days = Number(input.referenceValidityDays);
    if (!Number.isSafeInteger(days) || days < 1 || days > 3650) throw new Error("Reference validity must be between 1 and 3650 days.");
    await setAppSetting(BANK_DEPOSIT_REFERENCE_VALIDITY_SETTING_KEY, String(days), adminId);
  }
  if (input.approvalThresholds !== undefined) {
    const stored = await readBankDepositApprovalThresholds();
    for (const currency of BANK_DEPOSIT_CURRENCIES) {
      if (input.approvalThresholds[currency] === undefined) continue;
      const value = Number(input.approvalThresholds[currency]);
      if (!Number.isSafeInteger(value) || value < 0) throw new Error("Approval thresholds must not be negative.");
      stored[currency] = value;
    }
    await setAppSetting(BANK_DEPOSIT_APPROVAL_SETTING_KEY, JSON.stringify(stored), adminId);
  }
  return getAdminBankDepositSettings();
}

// ---------------------------------------------------------------------------
// Customer deposit lifecycle
// ---------------------------------------------------------------------------
export type CustomerBankDepositRow = {
  id: number;
  depositReference: string;
  currency: string;
  amountMinor: number;
  senderName: string | null;
  customerReference: string;
  proofNote: string | null;
  proofStorageKey: string | null;
  proofFileName: string | null;
  proofMimeType: string | null;
  proofSizeBytes: number | null;
  proofUploadedAt: string | null;
  disputed: boolean;
  disputeNote: string | null;
  approvalRequestedBy: number | null;
  status: BankDepositStatus;
  externalReference: string | null;
  resolutionNote: string | null;
  resolvedAt: string | null;
  ledgerId: number | null;
  createdAt: string | null;
  updatedAt: string | null;
};

function mapDepositRow(row: any): CustomerBankDepositRow {
  return {
    id: Number(row.id),
    depositReference: String(row.depositReference ?? ""),
    currency: String(row.currency ?? ""),
    amountMinor: Number(row.amountMinor ?? 0),
    senderName: row.senderName == null ? null : String(row.senderName),
    customerReference: String(row.customerReference ?? ""),
    proofNote: row.proofNote == null ? null : String(row.proofNote),
    proofStorageKey: row.proofStorageKey == null ? null : String(row.proofStorageKey),
    proofFileName: row.proofFileName == null ? null : String(row.proofFileName),
    proofMimeType: row.proofMimeType == null ? null : String(row.proofMimeType),
    proofSizeBytes: row.proofSizeBytes == null ? null : Number(row.proofSizeBytes),
    proofUploadedAt: asTimestamp(row.proofUploadedAt),
    disputed: Number(row.disputed ?? 0) === 1 || row.disputed === true,
    disputeNote: row.disputeNote == null ? null : String(row.disputeNote),
    approvalRequestedBy: row.approvalRequestedBy == null ? null : Number(row.approvalRequestedBy),
    status: String(row.status ?? "submitted") as BankDepositStatus,
    externalReference: row.externalReference == null ? null : String(row.externalReference),
    resolutionNote: row.resolutionNote == null ? null : String(row.resolutionNote),
    resolvedAt: asTimestamp(row.resolvedAt),
    ledgerId: row.ledgerId == null ? null : Number(row.ledgerId),
    createdAt: asTimestamp(row.createdAt),
    updatedAt: asTimestamp(row.updatedAt),
  };
}

export type BankDepositProofInput = {
  storageKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256?: string;
};

export type CreateBankDepositInput = {
  currency: string;
  amountMinor: number;
  customerReference: string;
  senderName?: string;
  proofNote?: string;
  proof?: BankDepositProofInput | null;
  idempotencyKey: string;
};

/** Validate and normalize a proof upload's metadata against the proof policy + ownership. */
function normalizeProofInput(userId: number, input: BankDepositProofInput | null | undefined) {
  if (!input) return null;
  const storageKey = String(input.storageKey ?? "");
  if (!isValidDepositProofStorageKey(storageKey, userId)) throw new Error("The proof upload could not be verified against your account.");
  const fileName = String(input.fileName ?? "").replace(/\r?\n/g, " ").trim().slice(0, 200) || "proof";
  const mimeType = String(input.mimeType ?? "").trim().slice(0, 120) || "application/octet-stream";
  const sizeBytes = Number(input.sizeBytes);
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) throw new Error("The proof upload is empty.");
  const sha256 = /^[a-f0-9]{64}$/i.test(String(input.sha256 ?? "")) ? String(input.sha256).toLowerCase() : null;
  return { storageKey, fileName, mimeType, sizeBytes, sha256 };
}

/**
 * Record a customer's intent to deposit by bank transfer. No funds move here: the
 * row is a reconciliation record the administrator matches against the bank.
 * The customer's unique reference is snapshotted so a later rotation cannot
 * silently re-point an in-flight deposit.
 */
export async function createCustomerBankDeposit(userId: number, input: CreateBankDepositInput) {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("A valid customer account is required.");
  const currency = normalizeBankDepositCurrency(input.currency);
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) throw new Error("Deposit amount must be a positive amount.");
  const availability = await readBankDepositAvailability();
  if (!availability[currency].enabled) {
    throw new Error(availability[currency].note || `${currency} deposits are temporarily unavailable. Please try again later.`);
  }
  const limits = await readBankDepositLimits();
  const limit = limits[currency];
  if (input.amountMinor < limit.minimumMinor) throw new Error(`The minimum ${currency} deposit is ${(limit.minimumMinor / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`);
  if (input.amountMinor > limit.maximumMinor) throw new Error(`The maximum ${currency} deposit is ${(limit.maximumMinor / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`);
  const idempotencyKey = String(input.idempotencyKey ?? "").trim();
  if (!/^[A-Za-z0-9._:-]{8,160}$/.test(idempotencyKey)) throw new Error("A valid deposit idempotency key is required.");
  const customerReference = String(input.customerReference ?? "").trim();
  if (customerReference.length < 4 || customerReference.length > 120) throw new Error("Enter the bank transfer reference from your own bank (4–120 characters).");
  const senderName = String(input.senderName ?? "").trim().slice(0, 160);
  const proofNote = String(input.proofNote ?? "").trim().slice(0, 500);
  const proof = normalizeProofInput(userId, input.proof);

  const pool = await requirePool();

  // Idempotent replay: return the row recorded for this key unchanged.
  const [existing] = await pool.query<any[]>(
    "SELECT * FROM bank_transfer_deposits WHERE idempotencyKey = ? LIMIT 1",
    [idempotencyKey],
  );
  if (existing[0]) {
    const row = mapDepositRow(existing[0]);
    if (row.currency !== currency || row.amountMinor !== input.amountMinor) {
      throw new Error("This deposit idempotency key was already used for a different deposit.");
    }
    return { deposit: row, idempotentReplay: true as const };
  }

  // Velocity caps (fail closed): a deposit that would breach either the daily or
  // the monthly cap for this currency is refused rather than queued.
  const velocity = await readBankDepositVelocity();
  const cap = velocity[currency];
  if (cap.dailyMinor > 0 || cap.monthlyMinor > 0) {
    const usage = await readVelocityUsage(userId, currency);
    if (cap.dailyMinor > 0 && usage.todayMinor + input.amountMinor > cap.dailyMinor) {
      throw new Error(`This ${currency} deposit would exceed your daily deposit limit. Please deposit a smaller amount or try again tomorrow.`);
    }
    if (cap.monthlyMinor > 0 && usage.monthMinor + input.amountMinor > cap.monthlyMinor) {
      throw new Error(`This ${currency} deposit would exceed your monthly deposit limit. Please deposit a smaller amount or try again later.`);
    }
  }

  const reference = await getOrCreateDepositReference(userId, currency);
  const depositReference = `dep-${crypto.randomUUID()}`;
  try {
    await pool.query(
      `INSERT INTO bank_transfer_deposits
         (userId, depositReference, idempotencyKey, currency, amountMinor, senderName, customerReference, proofNote,
          proofStorageKey, proofFileName, proofMimeType, proofSizeBytes, proofSha256, proofUploadedAt, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted')`,
      [
        userId, depositReference, idempotencyKey, currency, input.amountMinor, senderName || null, customerReference, proofNote || null,
        proof?.storageKey ?? null, proof?.fileName ?? null, proof?.mimeType ?? null, proof?.sizeBytes ?? null, proof?.sha256 ?? null, proof ? new Date() : null,
      ],
    );
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const [replayed] = await pool.query<any[]>(
        "SELECT * FROM bank_transfer_deposits WHERE idempotencyKey = ? LIMIT 1",
        [idempotencyKey],
      );
      if (replayed[0]) return { deposit: mapDepositRow(replayed[0]), idempotentReplay: true as const };
    }
    throw error;
  }

  const [rows] = await pool.query<any[]>(
    "SELECT * FROM bank_transfer_deposits WHERE depositReference = ? LIMIT 1",
    [depositReference],
  );
  const deposit = mapDepositRow(rows[0]);

  await recordDepositEvent(deposit.id, "customer", userId, "submitted", `Deposit recorded quoting reference ${reference.reference}.`);
  if (proof) {
    await recordDepositEvent(deposit.id, "customer", userId, "proof_uploaded", `Proof of payment attached: ${proof.fileName}.`);
  }

  try {
    await createNotification(
      userId,
      "Deposit received for review",
      `We logged your ${currency} bank-transfer deposit of ${(input.amountMinor / 100).toFixed(2)} ${currency} (reference ${reference.reference}). It will be credited to your ${currency} wallet once the receiving bank confirms the funds.`,
      { eventKey: `bank-deposit:${depositReference}:submitted`, category: "deposit", priority: "normal", emailEventKey: "deposit_received", emailValues: { amount: (input.amountMinor / 100).toFixed(2), currency, reference: reference.reference } },
    );
  } catch (error) {
    console.error("[BankDeposits] Deposit acknowledgement notification failed after persistence:", error instanceof Error ? error.name : "UnknownError");
  }

  return { deposit, idempotentReplay: false as const };
}

export async function listCustomerBankDeposits(userId: number, input: { cursor?: string; pageSize?: number; currency?: string } = {}) {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("A valid customer account is required.");
  const pool = await requirePool();
  const pageSize = Math.max(1, Math.min(100, Math.floor(Number(input.pageSize) || 25)));
  const cursorId = Number(input.cursor);
  const hasCursor = Number.isSafeInteger(cursorId) && cursorId > 0;
  // A deposit page shows only its own currency's history, so the customer never
  // sees another currency's deposits mixed into their statements.
  const currency = (BANK_DEPOSIT_CURRENCIES as readonly string[]).includes(String(input.currency ?? "").toUpperCase())
    ? String(input.currency).toUpperCase()
    : null;
  const clauses = ["userId = ?"];
  const params: any[] = [userId];
  if (currency) {
    clauses.push("currency = ?");
    params.push(currency);
  }
  if (hasCursor) {
    clauses.push("id < ?");
    params.push(cursorId);
  }
  const [rows] = await pool.query<any[]>(
    `SELECT * FROM bank_transfer_deposits WHERE ${clauses.join(" AND ")} ORDER BY id DESC LIMIT ${pageSize + 1}`,
    params,
  );
  const list = (rows as any[]).map(mapDepositRow);
  const hasMore = list.length > pageSize;
  const items = hasMore ? list.slice(0, pageSize) : list;
  return { items, hasMore, nextCursor: hasMore ? String(items[items.length - 1]?.id ?? "") : null };
}

/** Customer cancellation: only a deposit still awaiting review may be withdrawn. */
export async function cancelCustomerBankDeposit(userId: number, depositId: number) {
  if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(depositId) || depositId <= 0) {
    throw new Error("A valid deposit is required.");
  }
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>(
    "SELECT * FROM bank_transfer_deposits WHERE id = ? AND userId = ? LIMIT 1",
    [depositId, userId],
  );
  const deposit = rows[0] ? mapDepositRow(rows[0]) : null;
  if (!deposit) throw new Error("Deposit was not found.");
  if (deposit.status !== "submitted" && deposit.status !== "processing" && deposit.status !== "awaiting_approval") {
    throw new Error("Only a deposit that is still awaiting review can be cancelled.");
  }
  await pool.query(
    "UPDATE bank_transfer_deposits SET status = 'cancelled', resolutionNote = ?, resolvedAt = CURRENT_TIMESTAMP WHERE id = ? AND userId = ?",
    ["Cancelled by the customer before review.", depositId, userId],
  );
  await recordDepositEvent(depositId, "customer", userId, "cancelled", "Cancelled by the customer before review.");
  const [updated] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? LIMIT 1", [depositId]);
  return mapDepositRow(updated[0]);
}

/** Attach (or replace) a proof of payment on a deposit the customer still owns and that is still open. */
export async function attachCustomerDepositProof(userId: number, depositId: number, input: BankDepositProofInput) {
  if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(depositId) || depositId <= 0) {
    throw new Error("A valid deposit is required.");
  }
  const proof = normalizeProofInput(userId, input);
  if (!proof) throw new Error("Select a file to upload as proof of payment.");
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? AND userId = ? LIMIT 1", [depositId, userId]);
  const deposit = rows[0] ? mapDepositRow(rows[0]) : null;
  if (!deposit) throw new Error("Deposit was not found.");
  if (deposit.status !== "submitted" && deposit.status !== "processing") {
    throw new Error("Proof can only be attached while the deposit is still awaiting review.");
  }
  await pool.query(
    `UPDATE bank_transfer_deposits
        SET proofStorageKey = ?, proofFileName = ?, proofMimeType = ?, proofSizeBytes = ?, proofSha256 = ?, proofUploadedAt = CURRENT_TIMESTAMP
      WHERE id = ? AND userId = ?`,
    [proof.storageKey, proof.fileName, proof.mimeType, proof.sizeBytes, proof.sha256, depositId, userId],
  );
  await recordDepositEvent(depositId, "customer", userId, "proof_uploaded", `Proof of payment attached: ${proof.fileName}.`);
  const [updated] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? LIMIT 1", [depositId]);
  return mapDepositRow(updated[0]);
}

/** Remove the proof of payment from an open deposit the customer owns. */
export async function removeCustomerDepositProof(userId: number, depositId: number) {
  if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(depositId) || depositId <= 0) {
    throw new Error("A valid deposit is required.");
  }
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? AND userId = ? LIMIT 1", [depositId, userId]);
  const deposit = rows[0] ? mapDepositRow(rows[0]) : null;
  if (!deposit) throw new Error("Deposit was not found.");
  if (deposit.status !== "submitted" && deposit.status !== "processing") {
    throw new Error("Proof can only be changed while the deposit is still awaiting review.");
  }
  await pool.query(
    "UPDATE bank_transfer_deposits SET proofStorageKey = NULL, proofFileName = NULL, proofMimeType = NULL, proofSizeBytes = NULL, proofSha256 = NULL, proofUploadedAt = NULL WHERE id = ? AND userId = ?",
    [depositId, userId],
  );
  await recordDepositEvent(depositId, "customer", userId, "proof_removed", "Proof of payment removed.");
  const [updated] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? LIMIT 1", [depositId]);
  return mapDepositRow(updated[0]);
}

/**
 * Customer-reported discrepancy: "I sent the money but it has not been credited".
 * This flags the deposit for the reconciliation desk and notifies the admins; it
 * never moves funds and never changes the deposit status by itself.
 */
export async function reportDepositDiscrepancy(userId: number, depositId: number, note: string) {
  if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(depositId) || depositId <= 0) {
    throw new Error("A valid deposit is required.");
  }
  const detail = String(note ?? "").trim();
  if (detail.length < 10 || detail.length > 1000) throw new Error("Describe what happened (10–1000 characters) so we can investigate.");
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? AND userId = ? LIMIT 1", [depositId, userId]);
  const deposit = rows[0] ? mapDepositRow(rows[0]) : null;
  if (!deposit) throw new Error("Deposit was not found.");
  if (deposit.status === "cancelled") throw new Error("A cancelled deposit cannot be disputed.");
  await pool.query(
    "UPDATE bank_transfer_deposits SET disputed = 1, disputeNote = ?, disputedAt = CURRENT_TIMESTAMP WHERE id = ? AND userId = ?",
    [detail, depositId, userId],
  );
  await recordDepositEvent(depositId, "customer", userId, "dispute_reported", detail);
  const [updated] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? LIMIT 1", [depositId]);
  return mapDepositRow(updated[0]);
}

// ---------------------------------------------------------------------------
// Administrator review & reconciliation
// ---------------------------------------------------------------------------
export async function listAdminBankDeposits(input: { cursor?: string; pageSize?: number; status?: string } = {}) {
  const pool = await requirePool();
  const pageSize = Math.max(1, Math.min(100, Math.floor(Number(input.pageSize) || 25)));
  const cursorId = Number(input.cursor);
  const hasCursor = Number.isSafeInteger(cursorId) && cursorId > 0;
  const status = input.status && BANK_DEPOSIT_STATUSES.includes(input.status as BankDepositStatus) ? input.status : null;
  const clauses: string[] = [];
  const params: any[] = [];
  if (hasCursor) { clauses.push("d.id < ?"); params.push(cursorId); }
  if (status) { clauses.push("d.status = ?"); params.push(status); }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const [rows] = await pool.query<any[]>(
    `SELECT d.*, u.name AS customerName, u.email AS customerEmail
       FROM bank_transfer_deposits d
       LEFT JOIN users u ON u.id = d.userId
       ${where}
      ORDER BY d.id DESC LIMIT ${pageSize + 1}`,
    params,
  );
  const mapped = (rows as any[]).map((row) => ({
    ...mapDepositRow(row),
    userId: Number(row.userId),
    customerName: row.customerName ?? null,
    customerEmail: row.customerEmail ?? null,
  }));
  const hasMore = mapped.length > pageSize;
  const items = hasMore ? mapped.slice(0, pageSize) : mapped;
  const sharedReferences = await findSharedOpenReferences(items.map((item) => item.customerReference));
  const sharedAmounts = await findSharedOpenAmounts(items);
  const slaHours = await readBankDepositSlaHours();
  const approvalThresholds = await readBankDepositApprovalThresholds();
  const slaMs = slaHours * 3_600_000;
  const nowMs = Date.now();
  return {
    items: items.map((item) => {
      const createdAtMs = item.createdAt ? new Date(item.createdAt).getTime() : NaN;
      const open = item.status === "submitted" || item.status === "processing" || item.status === "awaiting_approval";
      const overdue = open && Number.isFinite(createdAtMs) && nowMs - createdAtMs > slaMs;
      const threshold = approvalThresholds[item.currency as BankDepositCurrency] ?? 0;
      const requiresSecondApproval = item.status === "awaiting_approval" || (open && threshold > 0 && item.amountMinor >= threshold);
      return {
        ...item,
        duplicateReference: sharedReferences.has(item.customerReference),
        possibleDuplicateAmount: sharedAmounts.has(`${item.currency}:${item.amountMinor}`),
        overdue,
        hasProof: Boolean(item.proofStorageKey),
        requiresSecondApproval,
      };
    }),
    hasMore,
    nextCursor: hasMore ? String(items[items.length - 1]?.id ?? "") : null,
    slaHours,
  };
}

/**
 * Reconciliation aid: a bank reference that appears on more than one still-open
 * deposit is almost always a customer reuse or a copy/paste error, and needs a
 * human check before either record is credited.
 */
async function findSharedOpenReferences(customerReferences: string[]): Promise<Set<string>> {
  const unique = [...new Set(customerReferences.filter((value) => value && value.trim().length > 0))];
  if (!unique.length) return new Set();
  const pool = await requirePool();
  const placeholders = unique.map(() => "?").join(", ");
  const [rows] = await pool.query<any[]>(
    `SELECT customerReference, COUNT(*) AS c
       FROM bank_transfer_deposits
      WHERE status IN ${OPEN_DEPOSIT_STATUSES} AND customerReference IN (${placeholders})
      GROUP BY customerReference HAVING c > 1`,
    unique,
  );
  return new Set((rows as any[]).map((row) => String(row.customerReference)));
}

/**
 * Reconciliation aid: two or more still-open deposits sharing the same currency
 * and exact amount are a common sign of a double submission and need a human
 * check before either is credited. Returns `currency:amountMinor` keys.
 */
async function findSharedOpenAmounts(items: Array<{ currency: string; amountMinor: number }>): Promise<Set<string>> {
  const keys = [...new Set(items.filter((item) => item.currency && item.amountMinor > 0).map((item) => `${item.currency}:${item.amountMinor}`))];
  if (!keys.length) return new Set();
  const pool = await requirePool();
  const currencies = [...new Set(items.map((item) => item.currency))];
  const amounts = [...new Set(items.map((item) => item.amountMinor))];
  const currencyPlaceholders = currencies.map(() => "?").join(", ");
  const amountPlaceholders = amounts.map(() => "?").join(", ");
  const [rows] = await pool.query<any[]>(
    `SELECT currency, amountMinor, COUNT(*) AS c
       FROM bank_transfer_deposits
      WHERE status IN ${OPEN_DEPOSIT_STATUSES}
        AND currency IN (${currencyPlaceholders})
        AND amountMinor IN (${amountPlaceholders})
      GROUP BY currency, amountMinor HAVING c > 1`,
    [...currencies, ...amounts],
  );
  return new Set((rows as any[]).map((row) => `${String(row.currency)}:${Number(row.amountMinor)}`));
}

export type ResolveBankDepositInput = {
  depositId: number;
  action: "processing" | "credited" | "declined" | "approved" | "rejected";
  amountMinor?: number;
  externalReference?: string;
  note: string;
};

/**
 * Administrator decision on a deposit.
 *
 * A first-step credit whose amount is at or above the currency's maker–checker
 * threshold is NOT credited straight away: it is parked in `awaiting_approval`
 * and must be completed by a *different* administrator (`approved`/`rejected`).
 * A single compromised or mistaken account therefore cannot move a large
 * deposit on its own.
 */
export async function resolveCustomerBankDeposit(adminId: number, input: ResolveBankDepositInput) {
  if (!Number.isSafeInteger(adminId) || adminId <= 0) throw new Error("A valid administrator account is required.");
  if (!Number.isSafeInteger(input.depositId) || input.depositId <= 0) throw new Error("A valid deposit is required.");
  const note = String(input.note ?? "").trim();
  if (note.length < 3 || note.length > 1000) throw new Error("A clear administrator note is required.");
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? LIMIT 1", [input.depositId]);
  const deposit = rows[0] ? mapDepositRow(rows[0]) : null;
  if (!deposit) throw new Error("Deposit was not found.");
  const rawUserId = Number(rows[0].userId);
  if (deposit.status === "credited") throw new Error("A credited deposit cannot be changed.");
  if (deposit.status === "cancelled") throw new Error("A cancelled deposit cannot be changed.");

  const isSecondStep = input.action === "approved" || input.action === "rejected";
  // Maker–checker separation of duties: the second step must be taken by a
  // different administrator than the one who requested it.
  if (isSecondStep && adminId === deposit.approvalRequestedBy) {
    throw new Error("A different administrator must complete the second approval.");
  }

  if (input.action === "processing") {
    if (deposit.status === "awaiting_approval") throw new Error("This deposit is awaiting a second approval.");
    await pool.query(
      "UPDATE bank_transfer_deposits SET status = 'processing', resolutionNote = ?, resolvedBy = ?, resolvedAt = CURRENT_TIMESTAMP WHERE id = ?",
      [note, adminId, input.depositId],
    );
    await recordDepositEvent(input.depositId, "admin", adminId, "processing", note);
    const [updated] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? LIMIT 1", [input.depositId]);
    return { deposit: mapDepositRow(updated[0]), ledgerId: null, awaitingApproval: false as const };
  }

  if (input.action === "declined" || input.action === "rejected") {
    if (input.action === "rejected" && deposit.status !== "awaiting_approval") {
      throw new Error("This deposit is not awaiting a second approval.");
    }
    await pool.query(
      "UPDATE bank_transfer_deposits SET status = 'declined', resolutionNote = ?, resolvedBy = ?, resolvedAt = CURRENT_TIMESTAMP WHERE id = ?",
      [note, adminId, input.depositId],
    );
    await recordDepositEvent(input.depositId, "admin", adminId, input.action === "rejected" ? "rejected" : "declined", note);
    try {
      await createNotification(
        rawUserId,
        "Deposit not completed",
        `Your ${deposit.currency} deposit (reference ${deposit.depositReference}) could not be completed. ${note}`,
        { eventKey: `bank-deposit:${deposit.depositReference}:declined`, category: "deposit", priority: "normal", emailEventKey: "deposit_declined", emailValues: { reference: deposit.depositReference, currency: deposit.currency, reason: note, amount: (deposit.amountMinor / 100).toFixed(2) } },
      );
    } catch (error) {
      console.error("[BankDeposits] Decline notification failed after persistence:", error instanceof Error ? error.name : "UnknownError");
    }
    const [updated] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? LIMIT 1", [input.depositId]);
    return { deposit: mapDepositRow(updated[0]), ledgerId: null, awaitingApproval: false as const };
  }

  // Credit path: action "credited" as the first step, or "approved" as the second.
  // The confirmed amount defaults to the requested amount, but an administrator
  // may reconcile a short or over payment.
  const creditedMinor = Number.isSafeInteger(input.amountMinor) && Number(input.amountMinor) > 0 ? Number(input.amountMinor) : deposit.amountMinor;
  const externalReference = String(input.externalReference ?? "").trim().slice(0, 160) || null;

  if (input.action === "credited") {
    if (deposit.status === "awaiting_approval") throw new Error("This deposit is already awaiting a second approval.");
    const thresholds = await readBankDepositApprovalThresholds();
    const threshold = thresholds[deposit.currency as BankDepositCurrency] ?? 0;
    if (threshold > 0 && creditedMinor >= threshold) {
      await pool.query(
        `UPDATE bank_transfer_deposits
            SET status = 'awaiting_approval', amountMinor = ?, externalReference = ?, resolutionNote = ?,
                approvalRequestedBy = ?, approvalRequestedAt = CURRENT_TIMESTAMP, resolvedBy = ?, resolvedAt = CURRENT_TIMESTAMP
          WHERE id = ?`,
        [creditedMinor, externalReference, note, adminId, adminId, input.depositId],
      );
      await recordDepositEvent(input.depositId, "admin", adminId, "approval_requested", note);
      try {
        const [admins] = await pool.query<any[]>("SELECT id FROM users WHERE role = 'admin' AND id <> ?", [adminId]);
        for (const admin of admins as any[]) {
          await createNotification(
            Number(admin.id),
            "Deposit awaiting your approval",
            `A ${deposit.currency} deposit of ${(creditedMinor / 100).toFixed(2)} ${deposit.currency} (reference ${deposit.depositReference}) is held for a second approval.`,
            { eventKey: `bank-deposit:${deposit.depositReference}:approval:${adminId}`, category: "deposit", priority: "high" },
          );
        }
      } catch (error) {
        console.error("[BankDeposits] Approval-request notification failed:", error instanceof Error ? error.name : "UnknownError");
      }
      const [updated] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? LIMIT 1", [input.depositId]);
      return { deposit: mapDepositRow(updated[0]), ledgerId: null, awaitingApproval: true as const };
    }
  }

  if (input.action === "approved" && deposit.status !== "awaiting_approval") {
    throw new Error("This deposit is not awaiting a second approval.");
  }

  const ledgerResult = await adjustCustomerBalance(adminId, {
    userId: rawUserId,
    currency: deposit.currency,
    amountMinor: creditedMinor,
    mode: "credit",
    creditClassification: "qualifying_deposit",
    reason: `Bank-transfer deposit ${deposit.depositReference} confirmed. ${note}`,
    idempotencyKey: `bank-deposit:${deposit.depositReference}`,
  });

  await pool.query(
    `UPDATE bank_transfer_deposits
        SET status = 'credited', amountMinor = ?, externalReference = ?, resolutionNote = ?, resolvedBy = ?, resolvedAt = CURRENT_TIMESTAMP, ledgerId = ?
      WHERE id = ?`,
    [creditedMinor, externalReference, note, adminId, Number((ledgerResult as any)?.ledgerId ?? 0) || null, input.depositId],
  );

  if (input.action === "approved") await recordDepositEvent(input.depositId, "admin", adminId, "approved", note);
  await recordDepositEvent(input.depositId, "admin", adminId, "credited", note);

  try {
    await createNotification(
      rawUserId,
      "Deposit credited",
      `Your ${deposit.currency} bank-transfer deposit of ${(creditedMinor / 100).toFixed(2)} ${deposit.currency} (reference ${deposit.depositReference}) was confirmed and credited to your ${deposit.currency} wallet.`,
      { eventKey: `bank-deposit:${deposit.depositReference}:credited`, category: "deposit", priority: "high", emailEventKey: "deposit_credited", emailValues: { amount: (creditedMinor / 100).toFixed(2), currency: deposit.currency, reference: deposit.depositReference } },
    );
  } catch (error) {
    console.error("[BankDeposits] Credit notification failed after ledger commit:", error instanceof Error ? error.name : "UnknownError");
  }

  const [updated] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? LIMIT 1", [input.depositId]);
  return { deposit: mapDepositRow(updated[0]), ledgerId: Number((ledgerResult as any)?.ledgerId ?? 0) || null, awaitingApproval: false as const };
}

/**
 * Resolve a customer-reported discrepancy. Recording the finding is the only
 * effect: if the funds were genuinely received the administrator still credits
 * the deposit through the normal `resolveCustomerBankDeposit` path, and if not
 * the record is left open or declined. Never edits the ledger.
 */
export async function resolveDepositDispute(adminId: number, depositId: number, note: string) {
  if (!Number.isSafeInteger(adminId) || adminId <= 0) throw new Error("A valid administrator account is required.");
  if (!Number.isSafeInteger(depositId) || depositId <= 0) throw new Error("A valid deposit is required.");
  const detail = String(note ?? "").trim();
  if (detail.length < 3 || detail.length > 1000) throw new Error("A clear resolution note is required.");
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? LIMIT 1", [depositId]);
  const deposit = rows[0] ? mapDepositRow(rows[0]) : null;
  if (!deposit) throw new Error("Deposit was not found.");
  if (!deposit.disputed) throw new Error("This deposit has no open discrepancy to resolve.");
  await pool.query(
    "UPDATE bank_transfer_deposits SET disputed = 0, disputeNote = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?",
    [detail, depositId],
  );
  await recordDepositEvent(depositId, "admin", adminId, "dispute_resolved", detail);
  const [updated] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? LIMIT 1", [depositId]);
  return mapDepositRow(updated[0]);
}

/**
 * Auto-expiry sweep: cancel deposits that have sat unconfirmed past the
 * admin-configured window. Runs best-effort and returns how many rows closed so
 * the scheduler can log it. 0 hours disables the sweep.
 */
export async function sweepExpiredBankDeposits(): Promise<number> {
  const expiryHours = await readBankDepositExpiryHours();
  if (expiryHours <= 0) return 0;
  const pool = await requirePool();
  const [openRows] = await pool.query<any[]>(
    `SELECT id FROM bank_transfer_deposits
      WHERE status IN ('submitted','processing')
        AND createdAt < (NOW() - INTERVAL ? HOUR)
      LIMIT 500`,
    [expiryHours],
  );
  const ids = (openRows as any[]).map((row) => Number(row.id)).filter((id) => Number.isSafeInteger(id) && id > 0);
  if (!ids.length) return 0;
  const placeholders = ids.map(() => "?").join(", ");
  await pool.query(
    `UPDATE bank_transfer_deposits
        SET status = 'cancelled', resolutionNote = ?, resolvedAt = CURRENT_TIMESTAMP
      WHERE id IN (${placeholders})`,
    [`Auto-cancelled after ${expiryHours} hours without confirmation.`, ...ids],
  );
  for (const id of ids) {
    await recordDepositEvent(id, "system", null, "expired", `Auto-cancelled after ${expiryHours} hours without confirmation.`);
  }
  return ids.length;
}

/** Operational analytics for the deposit desk: per-currency counts and USD totals. */
export async function getBankDepositAnalytics() {
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>(
    `SELECT currency, status, COUNT(*) AS count, COALESCE(SUM(amountMinor), 0) AS totalMinor
       FROM bank_transfer_deposits GROUP BY currency, status`,
  );
  const currencies = await listCurrencies();
  const rateFor = (code: string) => {
    const entry = (currencies as any[]).find((item) => String(item.code).toUpperCase() === code.toUpperCase());
    const scale = Number(entry?.scale ?? 2);
    const usdRate = Number(entry?.usdRate ?? 0);
    return { scale, usdRate: Number.isFinite(usdRate) ? usdRate : 0 };
  };
  const byCurrency: Record<string, { currency: string; pending: number; pendingUsd: number; awaitingApproval: number; credited: number; creditedUsd: number; declined: number; cancelled: number; disputed: number; count: number }> = {};
  let creditedUsdTotal = 0;
  let pendingUsdTotal = 0;
  let pendingCount = 0;
  for (const currency of BANK_DEPOSIT_CURRENCIES) {
    byCurrency[currency] = { currency, pending: 0, pendingUsd: 0, awaitingApproval: 0, credited: 0, creditedUsd: 0, declined: 0, cancelled: 0, disputed: 0, count: 0 };
  }
  for (const row of rows as any[]) {
    const code = String(row.currency ?? "").toUpperCase();
    if (!byCurrency[code]) byCurrency[code] = { currency: code, pending: 0, pendingUsd: 0, awaitingApproval: 0, credited: 0, creditedUsd: 0, declined: 0, cancelled: 0, disputed: 0, count: 0 };
    const bucket = byCurrency[code];
    const count = Number(row.count ?? 0);
    const totalMinor = Number(row.totalMinor ?? 0);
    const { scale, usdRate } = rateFor(code);
    const usd = (totalMinor / 10 ** scale) * usdRate;
    bucket.count += count;
    if (row.status === "credited") { bucket.credited += count; bucket.creditedUsd += usd; creditedUsdTotal += usd; }
    else if (row.status === "declined") bucket.declined += count;
    else if (row.status === "cancelled") bucket.cancelled += count;
    else {
      // submitted, processing and awaiting_approval all count as pending, but the
      // dual-approval queue is surfaced separately so the desk can clear it.
      bucket.pending += count; bucket.pendingUsd += usd; pendingUsdTotal += usd; pendingCount += count;
      if (row.status === "awaiting_approval") bucket.awaitingApproval += count;
    }
  }
  // How many still-open deposits have breached the review SLA, are awaiting a
  // second approval, or carry an unresolved customer discrepancy.
  const slaHours = await readBankDepositSlaHours();
  const [overdueRows] = await pool.query<any[]>(
    `SELECT COUNT(*) AS c FROM bank_transfer_deposits
      WHERE status IN ('submitted','processing','awaiting_approval') AND createdAt < (NOW() - INTERVAL ? HOUR)`,
    [slaHours],
  );
  const [awaitingRows] = await pool.query<any[]>(
    "SELECT COUNT(*) AS c FROM bank_transfer_deposits WHERE status = 'awaiting_approval'",
  );
  const [disputedRows] = await pool.query<any[]>(
    "SELECT COUNT(*) AS c FROM bank_transfer_deposits WHERE disputed = 1",
  );
  return {
    currencies: BANK_DEPOSIT_CURRENCIES.map((currency) => byCurrency[currency]),
    creditedUsdTotal,
    pendingUsdTotal,
    pendingCount,
    overdueCount: Number(overdueRows[0]?.c ?? 0),
    awaitingApprovalCount: Number(awaitingRows[0]?.c ?? 0),
    disputedCount: Number(disputedRows[0]?.c ?? 0),
    slaHours,
  };
}

/** Exported for contract tests. */
export const __internal = {
  buildReferenceCandidate,
  CREATE_REFERENCE_TABLE_SQL,
  CREATE_REFERENCE_HISTORY_TABLE_SQL,
  CREATE_DEPOSITS_TABLE_SQL,
  CREATE_EVENTS_TABLE_SQL,
  DEPOSIT_COLUMN_MIGRATIONS,
};
