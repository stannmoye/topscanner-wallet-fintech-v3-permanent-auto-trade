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
import {
  BANK_DEPOSIT_CURRENCIES,
  DEFAULT_BANK_DEPOSIT_LIMITS,
  DEFAULT_BANK_DEPOSIT_PRESETS,
  DEFAULT_BANK_DEPOSIT_SLA_HOURS,
  DEFAULT_BANK_DEPOSIT_VELOCITY,
  DEFAULT_DEPOSIT_REFERENCE_VALIDITY_DAYS,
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

export type BankDepositStatus = "submitted" | "processing" | "credited" | "declined" | "cancelled";
export const BANK_DEPOSIT_STATUSES: BankDepositStatus[] = ["submitted", "processing", "credited", "declined", "cancelled"];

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

/** Deposited-so-far totals for one customer and currency, for the velocity check. */
async function readVelocityUsage(userId: number, currency: BankDepositCurrency): Promise<{ todayMinor: number; monthMinor: number }> {
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>(
    `SELECT
       COALESCE(SUM(CASE WHEN createdAt >= CURDATE() THEN amountMinor ELSE 0 END), 0) AS todayMinor,
       COALESCE(SUM(CASE WHEN createdAt >= DATE_FORMAT(CURDATE(), '%Y-%m-01') THEN amountMinor ELSE 0 END), 0) AS monthMinor
     FROM bank_transfer_deposits
     WHERE userId = ? AND currency = ? AND status IN ('submitted','processing','credited')`,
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
  const currencies = BANK_DEPOSIT_CURRENCIES.map((currency) => ({
    currency,
    details: resolveBankDepositDetails(currency, overrides[currency]),
    limits: limits[currency],
    customized: Boolean(overrides[currency]),
    availability: availability[currency],
    velocity: velocity[currency],
    presets: presets[currency],
  }));
  return { currencies, referenceValidityDays: validityDays, slaHours };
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
    status: String(row.status ?? "submitted") as BankDepositStatus,
    externalReference: row.externalReference == null ? null : String(row.externalReference),
    resolutionNote: row.resolutionNote == null ? null : String(row.resolutionNote),
    resolvedAt: asTimestamp(row.resolvedAt),
    ledgerId: row.ledgerId == null ? null : Number(row.ledgerId),
    createdAt: asTimestamp(row.createdAt),
    updatedAt: asTimestamp(row.updatedAt),
  };
}

export type CreateBankDepositInput = {
  currency: string;
  amountMinor: number;
  customerReference: string;
  senderName?: string;
  proofNote?: string;
  idempotencyKey: string;
};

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
         (userId, depositReference, idempotencyKey, currency, amountMinor, senderName, customerReference, proofNote, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'submitted')`,
      [userId, depositReference, idempotencyKey, currency, input.amountMinor, senderName || null, customerReference, proofNote || null],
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

  try {
    await createNotification(
      userId,
      "Deposit received for review",
      `We logged your ${currency} bank-transfer deposit of ${(input.amountMinor / 100).toFixed(2)} ${currency} (reference ${reference.reference}). It will be credited to your ${currency} wallet once the receiving bank confirms the funds.`,
      { eventKey: `bank-deposit:${depositReference}:submitted`, category: "deposit", priority: "normal" },
    );
  } catch (error) {
    console.error("[BankDeposits] Deposit acknowledgement notification failed after persistence:", error instanceof Error ? error.name : "UnknownError");
  }

  return { deposit, idempotentReplay: false as const };
}

export async function listCustomerBankDeposits(userId: number, input: { cursor?: string; pageSize?: number } = {}) {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("A valid customer account is required.");
  const pool = await requirePool();
  const pageSize = Math.max(1, Math.min(100, Math.floor(Number(input.pageSize) || 25)));
  const cursorId = Number(input.cursor);
  const hasCursor = Number.isSafeInteger(cursorId) && cursorId > 0;
  const [rows] = await pool.query<any[]>(
    hasCursor
      ? `SELECT * FROM bank_transfer_deposits WHERE userId = ? AND id < ? ORDER BY id DESC LIMIT ${pageSize + 1}`
      : `SELECT * FROM bank_transfer_deposits WHERE userId = ? ORDER BY id DESC LIMIT ${pageSize + 1}`,
    hasCursor ? [userId, cursorId] : [userId],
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
  if (deposit.status !== "submitted" && deposit.status !== "processing") {
    throw new Error("Only a deposit that is still awaiting review can be cancelled.");
  }
  await pool.query(
    "UPDATE bank_transfer_deposits SET status = 'cancelled', resolutionNote = ?, resolvedAt = CURRENT_TIMESTAMP WHERE id = ? AND userId = ?",
    ["Cancelled by the customer before review.", depositId, userId],
  );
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
  const slaMs = slaHours * 3_600_000;
  const nowMs = Date.now();
  return {
    items: items.map((item) => {
      const createdAtMs = item.createdAt ? new Date(item.createdAt).getTime() : NaN;
      const open = item.status === "submitted" || item.status === "processing";
      const overdue = open && Number.isFinite(createdAtMs) && nowMs - createdAtMs > slaMs;
      return {
        ...item,
        duplicateReference: sharedReferences.has(item.customerReference),
        possibleDuplicateAmount: sharedAmounts.has(`${item.currency}:${item.amountMinor}`),
        overdue,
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
      WHERE status IN ('submitted','processing') AND customerReference IN (${placeholders})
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
      WHERE status IN ('submitted','processing')
        AND currency IN (${currencyPlaceholders})
        AND amountMinor IN (${amountPlaceholders})
      GROUP BY currency, amountMinor HAVING c > 1`,
    [...currencies, ...amounts],
  );
  return new Set((rows as any[]).map((row) => `${String(row.currency)}:${Number(row.amountMinor)}`));
}

export type ResolveBankDepositInput = {
  depositId: number;
  action: "processing" | "credited" | "declined";
  amountMinor?: number;
  externalReference?: string;
  note: string;
};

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
  if (deposit.status === "credited" && input.action !== "credited") throw new Error("A credited deposit cannot be changed.");
  if (deposit.status === "cancelled" && input.action === "credited") throw new Error("A cancelled deposit cannot be credited.");

  if (input.action === "processing") {
    await pool.query(
      "UPDATE bank_transfer_deposits SET status = 'processing', resolutionNote = ?, resolvedBy = ?, resolvedAt = CURRENT_TIMESTAMP WHERE id = ?",
      [note, adminId, input.depositId],
    );
    const [updated] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? LIMIT 1", [input.depositId]);
    return { deposit: mapDepositRow(updated[0]), ledgerId: null };
  }

  if (input.action === "declined") {
    await pool.query(
      "UPDATE bank_transfer_deposits SET status = 'declined', resolutionNote = ?, resolvedBy = ?, resolvedAt = CURRENT_TIMESTAMP WHERE id = ?",
      [note, adminId, input.depositId],
    );
    try {
      await createNotification(
        rawUserId,
        "Deposit not completed",
        `Your ${deposit.currency} deposit (reference ${deposit.depositReference}) could not be completed. ${note}`,
        { eventKey: `bank-deposit:${deposit.depositReference}:declined`, category: "deposit", priority: "normal" },
      );
    } catch (error) {
      console.error("[BankDeposits] Decline notification failed after persistence:", error instanceof Error ? error.name : "UnknownError");
    }
    const [updated] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? LIMIT 1", [input.depositId]);
    return { deposit: mapDepositRow(updated[0]), ledgerId: null };
  }

  // Credit path: the confirmed amount defaults to the requested amount, but an
  // administrator may reconcile a short or over payment.
  const creditedMinor = Number.isSafeInteger(input.amountMinor) && Number(input.amountMinor) > 0 ? Number(input.amountMinor) : deposit.amountMinor;
  const externalReference = String(input.externalReference ?? "").trim().slice(0, 160) || null;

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

  try {
    await createNotification(
      rawUserId,
      "Deposit credited",
      `Your ${deposit.currency} bank-transfer deposit of ${(creditedMinor / 100).toFixed(2)} ${deposit.currency} (reference ${deposit.depositReference}) was confirmed and credited to your ${deposit.currency} wallet.`,
      { eventKey: `bank-deposit:${deposit.depositReference}:credited`, category: "deposit", priority: "high" },
    );
  } catch (error) {
    console.error("[BankDeposits] Credit notification failed after ledger commit:", error instanceof Error ? error.name : "UnknownError");
  }

  const [updated] = await pool.query<any[]>("SELECT * FROM bank_transfer_deposits WHERE id = ? LIMIT 1", [input.depositId]);
  return { deposit: mapDepositRow(updated[0]), ledgerId: Number((ledgerResult as any)?.ledgerId ?? 0) || null };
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
  const byCurrency: Record<string, { currency: string; pending: number; pendingUsd: number; credited: number; creditedUsd: number; declined: number; cancelled: number; count: number }> = {};
  let creditedUsdTotal = 0;
  let pendingUsdTotal = 0;
  let pendingCount = 0;
  for (const currency of BANK_DEPOSIT_CURRENCIES) {
    byCurrency[currency] = { currency, pending: 0, pendingUsd: 0, credited: 0, creditedUsd: 0, declined: 0, cancelled: 0, count: 0 };
  }
  for (const row of rows as any[]) {
    const code = String(row.currency ?? "").toUpperCase();
    if (!byCurrency[code]) byCurrency[code] = { currency: code, pending: 0, pendingUsd: 0, credited: 0, creditedUsd: 0, declined: 0, cancelled: 0, count: 0 };
    const bucket = byCurrency[code];
    const count = Number(row.count ?? 0);
    const totalMinor = Number(row.totalMinor ?? 0);
    const { scale, usdRate } = rateFor(code);
    const usd = (totalMinor / 10 ** scale) * usdRate;
    bucket.count += count;
    if (row.status === "credited") { bucket.credited += count; bucket.creditedUsd += usd; creditedUsdTotal += usd; }
    else if (row.status === "declined") bucket.declined += count;
    else if (row.status === "cancelled") bucket.cancelled += count;
    else { bucket.pending += count; bucket.pendingUsd += usd; pendingUsdTotal += usd; pendingCount += count; }
  }
  // How many still-open deposits have breached the review SLA.
  const slaHours = await readBankDepositSlaHours();
  const [overdueRows] = await pool.query<any[]>(
    `SELECT COUNT(*) AS c FROM bank_transfer_deposits
      WHERE status IN ('submitted','processing') AND createdAt < (NOW() - INTERVAL ? HOUR)`,
    [slaHours],
  );
  return {
    currencies: BANK_DEPOSIT_CURRENCIES.map((currency) => byCurrency[currency]),
    creditedUsdTotal,
    pendingUsdTotal,
    pendingCount,
    overdueCount: Number(overdueRows[0]?.c ?? 0),
    slaHours,
  };
}

/** Exported for contract tests. */
export const __internal = {
  buildReferenceCandidate,
  CREATE_REFERENCE_TABLE_SQL,
  CREATE_REFERENCE_HISTORY_TABLE_SQL,
  CREATE_DEPOSITS_TABLE_SQL,
};
