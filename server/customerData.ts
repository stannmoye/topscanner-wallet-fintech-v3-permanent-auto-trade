/**
 * Administrator "Edit Content → Customer Database" service.
 *
 * The administrator finds a customer by e-mail and edits their *safe* records —
 * profile, account controls and preferences — one field at a time. What may be
 * edited and how it is validated is the shared allow-list in
 * shared/customer-data-fields.ts; this module maps a field to its stored record,
 * enforces optimistic concurrency (expectedVersion), requires confirmation for
 * sensitive fields, and records an old → new audit row for every change.
 *
 * Money never moves here. Wallet balances, the ledger and settled trades are not
 * editable from this surface; those keep moving only through the audited
 * credit/debit ledger paths.
 */
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { kycProfiles, users, v5AuditEvents } from "../drizzle/schema";
import {
  CUSTOMER_DATA_FIELDS,
  customerDataField,
  normalizeCustomerDataFieldValue,
  type CustomerDataFieldDef,
  type CustomerDataStore,
} from "../shared/customer-data-fields";
import {
  ensureCustomerControls,
  getCustomerPersonalDetails,
  getCustomerWalletPreferences,
  listBalances,
  listCustomerWalletLedger,
  listTradesPage,
  updateCustomerControls,
  updateCustomerPersonalDetails,
  updateCustomerWalletPreferences,
  getDb,
} from "./db";
import { listTrustedDevices } from "./trusted-devices";
import { listApiKeys } from "./customer-api/keys";

function toIso(value: unknown): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Customer database editing is temporarily unavailable." });
  return db;
}

function normalizeEmail(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function serializeFieldValue(def: CustomerDataFieldDef, raw: unknown): string | boolean | string[] {
  if (def.kind === "stringList") {
    if (Array.isArray(raw)) return raw.map((item) => String(item));
    const text = String(raw ?? "");
    return text ? text.split(/[\n,]/).map((item) => item.trim()).filter(Boolean) : [];
  }
  if (def.kind === "boolean") return Boolean(raw);
  return raw === null || raw === undefined ? "" : String(raw);
}

type StoreRow = Record<string, unknown>;

/** Load the three editable records for a customer (creating defaults as needed). */
async function loadStoreRows(userId: number): Promise<Record<CustomerDataStore, StoreRow>> {
  const [profile, controls, preferences] = await Promise.all([
    getCustomerPersonalDetails(userId),
    ensureCustomerControls(userId),
    getCustomerWalletPreferences(userId),
  ]);
  return {
    profile: profile as unknown as StoreRow,
    controls: controls as unknown as StoreRow,
    preferences: preferences as unknown as StoreRow,
  };
}

export interface CustomerDataFieldView {
  key: string;
  label: string;
  group: CustomerDataFieldDef["group"];
  kind: CustomerDataFieldDef["kind"];
  store: CustomerDataStore;
  options?: string[];
  sensitive: boolean;
  help?: string;
  value: string | boolean | string[];
}

export interface CustomerDataRecord {
  customer: { id: number; name: string; email: string; createdAt: string };
  /** Optimistic-concurrency token per stored record. */
  versions: Record<CustomerDataStore, string>;
  fields: CustomerDataFieldView[];
}

/** The safe record set for one customer, found by e-mail. Null when not found. */
export async function findCustomerDataByEmail(email: unknown): Promise<CustomerDataRecord | null> {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  const db = await requireDb();
  const user = (await db
    .select({ id: users.id, name: users.name, email: users.email, role: users.role, createdAt: users.createdAt })
    .from(users)
    .where(eq(users.email, normalized))
    .limit(1))[0];
  if (!user || user.role !== "user") return null;
  const rows = await loadStoreRows(user.id);
  const versions: Record<CustomerDataStore, string> = {
    profile: toIso(rows.profile.updatedAt),
    controls: toIso(rows.controls.updatedAt),
    preferences: toIso(rows.preferences.updatedAt),
  };
  const fields: CustomerDataFieldView[] = CUSTOMER_DATA_FIELDS.map((def) => ({
    key: def.key,
    label: def.label,
    group: def.group,
    kind: def.kind,
    store: def.store,
    options: def.options ? [...def.options] : undefined,
    sensitive: Boolean(def.sensitive),
    help: def.help,
    value: serializeFieldValue(def, rows[def.store][def.column]),
  }));
  return {
    customer: { id: user.id, name: user.name ?? "", email: user.email ?? normalized, createdAt: toIso(user.createdAt) },
    versions,
    fields,
  };
}

export interface UpdateCustomerDataInput {
  email: unknown;
  field: unknown;
  value: unknown;
  reason: string;
  expectedVersion?: unknown;
  confirm?: boolean;
}

export interface UpdateCustomerDataResult {
  field: string;
  value: string | boolean | string[];
  version: string;
}

/**
 * Apply one field change to a customer's safe records, audited with old → new.
 */
export async function updateCustomerDataField(adminId: number, input: UpdateCustomerDataInput): Promise<UpdateCustomerDataResult> {
  const def = customerDataField(String(input.field ?? ""));
  if (!def) throw new TRPCError({ code: "BAD_REQUEST", message: "That field is not editable from the customer database editor." });
  const normalized = normalizeCustomerDataFieldValue(def, input.value);
  if (!normalized.ok) throw new TRPCError({ code: "BAD_REQUEST", message: normalized.error });
  if (def.sensitive && input.confirm !== true) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `${def.label} is a sensitive change. Confirm it before saving.` });
  }
  const email = normalizeEmail(input.email);
  if (!email) throw new TRPCError({ code: "BAD_REQUEST", message: "A customer e-mail is required." });
  const db = await requireDb();
  const user = (await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(eq(users.email, email))
    .limit(1))[0];
  if (!user || user.role !== "user") throw new TRPCError({ code: "NOT_FOUND", message: "No customer exists with that e-mail." });

  const rows = await loadStoreRows(user.id);
  const currentVersion = toIso(rows[def.store].updatedAt);
  const expected = input.expectedVersion === undefined || input.expectedVersion === null ? "" : String(input.expectedVersion);
  if (expected && expected !== currentVersion) {
    throw new TRPCError({ code: "CONFLICT", message: "This customer's records changed since you loaded them. Reload the customer and try again." });
  }

  const previousValue = serializeFieldValue(def, rows[def.store][def.column]);
  const payload: Record<string, unknown> = { [def.column]: normalized.value };
  if (def.store === "profile") {
    await updateCustomerPersonalDetails(user.id, payload as Parameters<typeof updateCustomerPersonalDetails>[1]);
  } else if (def.store === "controls") {
    await updateCustomerControls(adminId, { userId: user.id, ...payload } as Parameters<typeof updateCustomerControls>[1]);
  } else {
    await updateCustomerWalletPreferences(user.id, payload as Parameters<typeof updateCustomerWalletPreferences>[1]);
  }

  await recordAudit(adminId, user.id, def, previousValue, normalized.value, input.reason);

  const refreshed = await loadStoreRows(user.id);
  return {
    field: def.key,
    value: serializeFieldValue(def, refreshed[def.store][def.column]),
    version: toIso(refreshed[def.store].updatedAt),
  };
}

async function recordAudit(
  adminId: number,
  userId: number,
  def: CustomerDataFieldDef,
  previous: unknown,
  next: unknown,
  reason: string,
): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    await db.insert(v5AuditEvents).values({
      actorUserId: adminId,
      action: "content.customer_record.updated",
      entityType: "customer_record",
      entityId: String(userId),
      reason: reason.slice(0, 500),
      reference: `customer-record:${userId}`,
      metadataJson: JSON.stringify({ field: def.key, store: def.store, previous, next }),
    });
  } catch {
    // Audit is best-effort; it must not fail the administrative action.
  }
}

// ---------------------------------------------------------------------------
// Read-only visibility across the rest of the customer's records.
//
// Stage 4 broadens the editor's coverage to the whole customer database *for
// viewing* — KYC profile, wallets, ledger, trades, devices/sessions and API
// access — while keeping strict rails: nothing here is an editable money field.
// Each list is bounded so opening a customer never materialises their history.
// ---------------------------------------------------------------------------

export interface CustomerRecordsView {
  customer: { id: number; name: string; email: string; createdAt: string };
  kyc: { overallStatus: string; currentLevel: string; riskLevel: string; grandfathered: boolean; updatedAt: string } | null;
  balances: { currency: string; availableMinor: number; lockedMinor: number; promotionalMinor: number; earnedMinor: number }[];
  ledger: { id: number; currency: string; amountMinor: number; entryType: string; createdAt: string }[];
  trades: { id: number; stage: string; status: string; creditedRewardMinor: number | null; transactionReference: string | null; completionAt: string | null }[];
  devices: { id: number; deviceName: string; deviceType: string; platform: string | null; browser: string | null; status: string; lastSeenAt: string; deviceIdShort: string }[];
  apiKeys: { id: number; name: string; keyPrefix: string; environment: string; status: string; lastUsedAt: string | null; createdAt: string }[];
}

const RECORDS_LEDGER_LIMIT = 20;
const RECORDS_TRADES_LIMIT = 20;
const RECORDS_DEVICE_LIMIT = 50;
const RECORDS_API_KEY_LIMIT = 50;

/** A bounded, read-only view of a customer's records beyond the editable fields. */
export async function getCustomerRecords(email: unknown): Promise<CustomerRecordsView | null> {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  const db = await requireDb();
  const user = (await db
    .select({ id: users.id, name: users.name, email: users.email, role: users.role, createdAt: users.createdAt })
    .from(users)
    .where(eq(users.email, normalized))
    .limit(1))[0];
  if (!user || user.role !== "user") return null;

  const [kycRow, balancesRaw, ledgerRaw, tradesPage, devicesRaw, apiKeysRaw] = await Promise.all([
    db.select().from(kycProfiles).where(eq(kycProfiles.userId, user.id)).limit(1),
    listBalances(user.id),
    listCustomerWalletLedger(user.id, RECORDS_LEDGER_LIMIT),
    listTradesPage(user.id, { limit: RECORDS_TRADES_LIMIT }),
    listTrustedDevices(user.id),
    listApiKeys(user.id),
  ]);
  const kyc = kycRow[0];

  return {
    customer: { id: user.id, name: user.name ?? "", email: user.email ?? normalized, createdAt: toIso(user.createdAt) },
    kyc: kyc
      ? {
          overallStatus: kyc.overallStatus,
          currentLevel: kyc.currentLevel,
          riskLevel: kyc.riskLevel,
          grandfathered: Boolean(kyc.grandfathered),
          updatedAt: toIso(kyc.updatedAt),
        }
      : null,
    balances: balancesRaw.map((row) => ({
      currency: row.currency,
      availableMinor: Number(row.availableMinor ?? 0),
      lockedMinor: Number(row.lockedMinor ?? 0),
      promotionalMinor: Number(row.promotionalMinor ?? 0),
      earnedMinor: Number(row.earnedMinor ?? 0),
    })),
    ledger: ledgerRaw.map((row) => ({
      id: row.id,
      currency: row.currency,
      amountMinor: Number(row.amountMinor ?? 0),
      entryType: row.entryType,
      createdAt: toIso(row.createdAt),
    })),
    trades: tradesPage.items.slice(0, RECORDS_TRADES_LIMIT).map((row) => ({
      id: Number(row.id),
      stage: String(row.stage ?? ""),
      status: String(row.status ?? ""),
      creditedRewardMinor: row.creditedRewardMinor === null || row.creditedRewardMinor === undefined ? null : Number(row.creditedRewardMinor),
      transactionReference: row.transactionReference ?? null,
      completionAt: toIso(row.completionAt) || null,
    })),
    devices: devicesRaw.devices.slice(0, RECORDS_DEVICE_LIMIT).map((row) => ({
      id: row.id,
      deviceName: row.deviceName,
      deviceType: row.deviceType,
      platform: row.platform ?? null,
      browser: row.browser ?? null,
      status: row.status,
      lastSeenAt: toIso(row.lastSeenAt),
      deviceIdShort: row.deviceIdShort,
    })),
    apiKeys: apiKeysRaw.slice(0, RECORDS_API_KEY_LIMIT).map((row) => ({
      id: row.id,
      name: row.name,
      keyPrefix: row.keyPrefix,
      environment: row.environment,
      status: row.status,
      lastUsedAt: row.lastUsedAt,
      createdAt: row.createdAt,
    })),
  };
}
