// Linked external wallets (customer-owned).
//
// A customer links up to three EXTERNAL wallets they own — one bank account, one
// crypto wallet and one payment-app / e-wallet — so they can reference an account
// they control. This module is deliberately custody-free and move-free:
//
//   * Linking records a read-only reference (address / account / handle).
//   * No route here can move money, and no administrator can withdraw from a
//     customer's linked wallet. There is no sweep, no transfer and no balance
//     control. An administrator may only REVIEW: verify, reject, lock, flag.
//   * Every customer and administrator action is written to an append-only audit
//     trail.
//
// Everything is additive and idempotent, mirroring `server/cryptoDeposits.ts`:
// the tables are provisioned by a memoized `CREATE TABLE IF NOT EXISTS` helper
// (so they also exist on hosts that run only the guarded main migrations) and are
// accessed through the shared raw pool.

import { createNotification, getAppSetting, getRawDbPool, setAppSetting } from "./db";
import {
  EXTERNAL_WALLET_MAX_PER_CUSTOMER,
  EXTERNAL_WALLET_TYPE_META,
  EXTERNAL_WALLET_TYPES,
  isValidExternalWalletIdentifier,
  normalizeExternalWalletIdentifier,
  normalizeExternalWalletType,
  type ExternalWalletStatus,
  type ExternalWalletType,
  type ExternalWalletTypeMeta,
} from "@shared/external-wallets";

type ExternalWalletPool = Awaited<ReturnType<typeof requirePool>>;

// ---------------------------------------------------------------------------
// Administrator settings (stored via getAppSetting/setAppSetting)
// ---------------------------------------------------------------------------

/** JSON map of wallet type → boolean: which types customers may link. */
export const EXTERNAL_WALLET_TYPES_ENABLED_KEY = "externalwallet.typesEnabled";

// ---------------------------------------------------------------------------
// Additive schema
// ---------------------------------------------------------------------------

const CREATE_WALLETS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS customer_external_wallets (
  id int NOT NULL AUTO_INCREMENT,
  userId int NOT NULL,
  walletType varchar(16) NOT NULL,
  label varchar(80) NOT NULL,
  identifier varchar(160) NOT NULL,
  network varchar(24) NULL,
  provider varchar(80) NULL,
  holderName varchar(120) NULL,
  status varchar(24) NOT NULL DEFAULT 'pending_verification',
  flagged tinyint(1) NOT NULL DEFAULT 0,
  flagReason varchar(500) NULL,
  reviewNote varchar(500) NULL,
  verifiedAt timestamp NULL,
  verifiedBy int NULL,
  lockedAt timestamp NULL,
  lockedBy int NULL,
  rejectedAt timestamp NULL,
  rejectedBy int NULL,
  removedAt timestamp NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY customer_external_wallets_user_type (userId, walletType),
  KEY customer_external_wallets_status_idx (status, id),
  KEY customer_external_wallets_user_idx (userId, id)
) ENGINE=InnoDB`;

const CREATE_AUDIT_TABLE_SQL = `CREATE TABLE IF NOT EXISTS external_wallet_audit_events (
  id int NOT NULL AUTO_INCREMENT,
  walletId int NULL,
  userId int NULL,
  actorType varchar(16) NOT NULL,
  actorId int NULL,
  event varchar(40) NOT NULL,
  detail varchar(1000) NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY external_wallet_audit_events_wallet (walletId, id),
  KEY external_wallet_audit_events_event (event, id)
) ENGINE=InnoDB`;

let externalWalletSchemaReady: Promise<void> | null = null;

/** Idempotently ensure the additive external-wallet tables exist (memoized). */
export function ensureExternalWalletSchema(): Promise<void> {
  if (externalWalletSchemaReady) return externalWalletSchemaReady;
  externalWalletSchemaReady = (async () => {
    try {
      if (!process.env.DATABASE_URL) return;
      const pool = await getRawDbPool();
      if (!pool) return;
      await pool.query(CREATE_WALLETS_TABLE_SQL);
      await pool.query(CREATE_AUDIT_TABLE_SQL);
      console.log("[ExternalWallets] Ensured external wallet schema.");
    } catch (error) {
      externalWalletSchemaReady = null;
      console.error("[ExternalWallets] Failed to ensure schema:", error instanceof Error ? error.message : "UnknownError");
    }
  })();
  return externalWalletSchemaReady;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

async function requirePool() {
  await ensureExternalWalletSchema();
  const pool = await getRawDbPool();
  if (!pool) throw new Error("Database is not available");
  return pool;
}

function asTimestamp(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function requireAdminId(adminId: number): number {
  if (!Number.isSafeInteger(adminId) || adminId <= 0) throw new Error("A valid administrator account is required.");
  return adminId;
}

function requireCustomerId(userId: number): number {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("A valid customer account is required.");
  return userId;
}

function clean(value: unknown, max: number): string | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  return text.slice(0, max);
}

/**
 * Best-effort audit event. A failure to record an event must never roll back the
 * wallet operation that triggered it, so this never throws.
 */
async function recordExternalWalletEvent(
  walletId: number | null,
  userId: number | null,
  actorType: "customer" | "admin" | "system",
  actorId: number | null,
  event: string,
  detail?: string | null,
): Promise<void> {
  try {
    const pool = await requirePool();
    await pool.query(
      "INSERT INTO external_wallet_audit_events (walletId, userId, actorType, actorId, event, detail) VALUES (?, ?, ?, ?, ?, ?)",
      [walletId, userId, actorType, actorId, event, detail ? String(detail).slice(0, 1000) : null],
    );
  } catch (error) {
    console.error("[ExternalWallets] Audit event could not be recorded:", error instanceof Error ? error.name : "UnknownError");
  }
}

// ---------------------------------------------------------------------------
// Row mapping
// ---------------------------------------------------------------------------

export type ExternalWalletRow = {
  id: number;
  userId: number;
  walletType: ExternalWalletType;
  label: string;
  identifier: string;
  network: string | null;
  provider: string | null;
  holderName: string | null;
  status: ExternalWalletStatus;
  flagged: boolean;
  flagReason: string | null;
  reviewNote: string | null;
  verifiedAt: string | null;
  lockedAt: string | null;
  rejectedAt: string | null;
  removedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

function mapWalletRow(row: any): ExternalWalletRow {
  return {
    id: Number(row.id),
    userId: Number(row.userId),
    walletType: String(row.walletType ?? "BANK") as ExternalWalletType,
    label: String(row.label ?? ""),
    identifier: String(row.identifier ?? ""),
    network: row.network == null ? null : String(row.network),
    provider: row.provider == null ? null : String(row.provider),
    holderName: row.holderName == null ? null : String(row.holderName),
    status: String(row.status ?? "pending_verification") as ExternalWalletStatus,
    flagged: Number(row.flagged ?? 0) === 1,
    flagReason: row.flagReason == null ? null : String(row.flagReason),
    reviewNote: row.reviewNote == null ? null : String(row.reviewNote),
    verifiedAt: asTimestamp(row.verifiedAt),
    lockedAt: asTimestamp(row.lockedAt),
    rejectedAt: asTimestamp(row.rejectedAt),
    removedAt: asTimestamp(row.removedAt),
    createdAt: asTimestamp(row.createdAt),
    updatedAt: asTimestamp(row.updatedAt),
  };
}

// ---------------------------------------------------------------------------
// Administrator settings — which of the three types are open to customers.
// ---------------------------------------------------------------------------

export type ExternalWalletTypeSetting = ExternalWalletTypeMeta & { enabled: boolean };
export type ExternalWalletSettings = { types: ExternalWalletTypeSetting[] };

/** The merged settings (persisted enable flags over the shared-model defaults). */
export async function getExternalWalletSettings(): Promise<ExternalWalletSettings> {
  const raw = await getAppSetting(EXTERNAL_WALLET_TYPES_ENABLED_KEY);
  let enabled: Partial<Record<ExternalWalletType, boolean>> = {};
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) enabled = parsed;
    } catch {
      enabled = {};
    }
  }
  const types: ExternalWalletTypeSetting[] = EXTERNAL_WALLET_TYPES.map((type) => ({
    ...EXTERNAL_WALLET_TYPE_META[type],
    // Linking is open by default; an administrator can pause any type.
    enabled: enabled[type] === undefined ? true : enabled[type] === true,
  }));
  return { types };
}

export type SaveExternalWalletSettingsInput = {
  types?: Partial<Record<ExternalWalletType, { enabled?: boolean }>>;
};

/** Validate and persist the admin-owned enable flags. */
export async function saveExternalWalletSettings(adminId: number, input: SaveExternalWalletSettingsInput) {
  requireAdminId(adminId);
  const current = await getExternalWalletSettings();
  const enabled: Partial<Record<ExternalWalletType, boolean>> = {};
  for (const entry of current.types) {
    const patch = input.types?.[entry.type];
    enabled[entry.type] = patch && patch.enabled !== undefined ? patch.enabled === true : entry.enabled;
  }
  await setAppSetting(EXTERNAL_WALLET_TYPES_ENABLED_KEY, JSON.stringify(enabled), adminId);
  await recordExternalWalletEvent(null, null, "admin", adminId, "updated", "External wallet type availability updated.");
  return getExternalWalletSettings();
}

// ---------------------------------------------------------------------------
// Customer: link, list, relabel, remove
// ---------------------------------------------------------------------------

export type LinkExternalWalletInput = {
  walletType: string;
  label?: string;
  identifier: string;
  network?: string;
  provider?: string;
  holderName?: string;
};

function defaultLabel(type: ExternalWalletType, network: string | null, provider: string | null): string {
  const meta = EXTERNAL_WALLET_TYPE_META[type];
  if (type === "CRYPTO" && network) return `${meta.shortLabel} · ${network}`;
  if (provider) return `${meta.shortLabel} · ${provider}`;
  return meta.label;
}

/**
 * Link (or re-link) one external wallet for a customer.
 *
 * Each type has a single slot: `UNIQUE(userId, walletType)` means a customer can
 * never end up with two wallets of the same type. A previously rejected or
 * removed slot is re-opened in place. The new link always starts
 * `pending_verification`; nothing here grants any money-moving ability.
 */
export async function linkExternalWallet(userId: number, input: LinkExternalWalletInput): Promise<ExternalWalletRow> {
  requireCustomerId(userId);
  const type = normalizeExternalWalletType(input.walletType);
  const meta = EXTERNAL_WALLET_TYPE_META[type];

  const settings = await getExternalWalletSettings();
  const typeSetting = settings.types.find((entry) => entry.type === type);
  if (typeSetting && !typeSetting.enabled) {
    throw new Error(`Linking a ${meta.label.toLowerCase()} is currently paused. Please try again later.`);
  }

  // Crypto requires and validates a network; other types ignore it.
  let network: string | null = null;
  if (meta.requiresNetwork) {
    network = String(input.network ?? "").trim().toUpperCase();
    if (!meta.networks.some((entry) => entry.code === network)) {
      throw new Error(`Choose a supported ${meta.label.toLowerCase()} network.`);
    }
  }

  const identifierRaw = String(input.identifier ?? "").trim();
  if (!isValidExternalWalletIdentifier(type, identifierRaw, network)) {
    throw new Error(`That is not a valid ${meta.identifierLabel.toLowerCase()}.`);
  }
  const identifier = normalizeExternalWalletIdentifier(type, identifierRaw, network);

  const provider = meta.providerLabel ? clean(input.provider, 80) : null;
  const holderName = clean(input.holderName, 120);
  const label = clean(input.label, 80) || defaultLabel(type, network, provider);

  const pool = await requirePool();

  const [existingRows] = await pool.query<any[]>(
    "SELECT * FROM customer_external_wallets WHERE userId = ? AND walletType = ? LIMIT 1",
    [userId, type],
  );
  const existing = (existingRows as any[])[0];

  if (existing && existing.removedAt == null) {
    throw new Error(`You have already linked a ${meta.label.toLowerCase()}. Remove it first to link a different one.`);
  }

  if (existing) {
    // Re-open a rejected or removed slot in place (keeps the UNIQUE constraint).
    await pool.query(
      `UPDATE customer_external_wallets
          SET label = ?, identifier = ?, network = ?, provider = ?, holderName = ?,
              status = 'pending_verification', flagged = 0, flagReason = NULL, reviewNote = NULL,
              verifiedAt = NULL, verifiedBy = NULL, lockedAt = NULL, lockedBy = NULL,
              rejectedAt = NULL, rejectedBy = NULL, removedAt = NULL
        WHERE id = ?`,
      [label, identifier, network, provider, holderName, Number(existing.id)],
    );
    await recordExternalWalletEvent(Number(existing.id), userId, "customer", userId, "relinked", `${meta.label} re-linked.`);
    const [rows] = await pool.query<any[]>("SELECT * FROM customer_external_wallets WHERE id = ? LIMIT 1", [Number(existing.id)]);
    const [refreshed] = (rows as any[]) ?? [];
    const mapped = mapWalletRow(refreshed ?? {});
    await notifyAdminsOfNewLink(userId, mapped);
    return mapped;
  }

  const [activeRows] = await pool.query<any[]>(
    "SELECT COUNT(*) AS count FROM customer_external_wallets WHERE userId = ? AND removedAt IS NULL",
    [userId],
  );
  const activeCount = Number((activeRows as any[])[0]?.count ?? 0);
  if (activeCount >= EXTERNAL_WALLET_MAX_PER_CUSTOMER) {
    throw new Error(`You can link up to ${EXTERNAL_WALLET_MAX_PER_CUSTOMER} external wallets. Remove one first.`);
  }

  const [result] = await pool.query<any>(
    `INSERT INTO customer_external_wallets
        (userId, walletType, label, identifier, network, provider, holderName, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_verification')`,
    [userId, type, label, identifier, network, provider, holderName],
  );
  const insertId = Number((result as any)?.insertId ?? 0);
  await recordExternalWalletEvent(insertId || null, userId, "customer", userId, "linked", `${meta.label} linked.`);
  const [rows] = await pool.query<any[]>("SELECT * FROM customer_external_wallets WHERE id = ? LIMIT 1", [insertId]);
  const mapped = mapWalletRow((rows as any[])[0]);
  await notifyAdminsOfNewLink(userId, mapped);
  return mapped;
}

async function notifyAdminsOfNewLink(userId: number, wallet: ExternalWalletRow): Promise<void> {
  try {
    const pool = await requirePool();
    const meta = EXTERNAL_WALLET_TYPE_META[wallet.walletType];
    const [admins] = await pool.query<any[]>("SELECT id FROM users WHERE role = 'admin' LIMIT 200");
    for (const admin of admins as any[]) {
      await createNotification(
        Number(admin.id),
        `${meta.label} linked`,
        `A customer linked a ${meta.label.toLowerCase()} that is waiting for review in Linked Wallets.`,
        { eventKey: `external-wallet:${wallet.id}:linked`, category: "account", priority: "normal" },
      );
    }
  } catch (error) {
    console.error("[ExternalWallets] Admin link notification failed:", error instanceof Error ? error.name : "UnknownError");
  }
}

/** The customer's own linked wallets (removed ones excluded), plus catalogue. */
export async function listCustomerExternalWallets(userId: number) {
  requireCustomerId(userId);
  const settings = await getExternalWalletSettings();
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>(
    "SELECT * FROM customer_external_wallets WHERE userId = ? AND removedAt IS NULL ORDER BY walletType ASC",
    [userId],
  );
  const wallets = (rows as any[]).map(mapWalletRow);
  return {
    max: EXTERNAL_WALLET_MAX_PER_CUSTOMER,
    types: settings.types,
    wallets,
  };
}

/** Rename a wallet's display label. Cannot touch a locked or rejected wallet. */
export async function updateExternalWalletLabel(userId: number, walletId: number, labelInput: string) {
  requireCustomerId(userId);
  const label = clean(labelInput, 80);
  if (!label) throw new Error("A wallet label is required.");
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>(
    "SELECT * FROM customer_external_wallets WHERE id = ? AND userId = ? AND removedAt IS NULL LIMIT 1",
    [walletId, userId],
  );
  const current = (rows as any[])[0];
  if (!current) throw new Error("Wallet was not found.");
  const wallet = mapWalletRow(current);
  if (wallet.status === "locked") throw new Error("A locked wallet cannot be edited. Ask an administrator to unlock it.");
  if (wallet.status === "rejected") throw new Error("A rejected wallet cannot be edited. Remove it and link again.");
  await pool.query("UPDATE customer_external_wallets SET label = ? WHERE id = ? AND userId = ?", [label, walletId, userId]);
  await recordExternalWalletEvent(walletId, userId, "customer", userId, "updated", `Label changed to "${label}".`);
  const [updated] = await pool.query<any[]>("SELECT * FROM customer_external_wallets WHERE id = ? LIMIT 1", [walletId]);
  return mapWalletRow((updated as any[])[0]);
}

/** Customer removes a linked wallet (soft delete). A locked wallet cannot be removed. */
export async function removeExternalWallet(userId: number, walletId: number) {
  requireCustomerId(userId);
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>(
    "SELECT * FROM customer_external_wallets WHERE id = ? AND userId = ? AND removedAt IS NULL LIMIT 1",
    [walletId, userId],
  );
  const current = (rows as any[])[0];
  if (!current) throw new Error("Wallet was not found.");
  const wallet = mapWalletRow(current);
  if (wallet.status === "locked") throw new Error("A locked wallet cannot be removed. Ask an administrator to unlock it.");
  await pool.query("UPDATE customer_external_wallets SET removedAt = CURRENT_TIMESTAMP WHERE id = ? AND userId = ?", [walletId, userId]);
  await recordExternalWalletEvent(walletId, userId, "customer", userId, "removed", "Wallet removed by the customer.");
  return { success: true as const };
}

/** The append-only audit trail for one wallet, oldest first. */
export async function listExternalWalletEvents(walletId: number, userId?: number) {
  if (!Number.isSafeInteger(walletId) || walletId <= 0) throw new Error("A valid wallet is required.");
  const pool = await requirePool();
  if (userId !== undefined) {
    const [owner] = await pool.query<any[]>("SELECT id FROM customer_external_wallets WHERE id = ? AND userId = ? LIMIT 1", [walletId, userId]);
    if (!(owner as any[])[0]) throw new Error("Wallet was not found.");
  }
  const [rows] = await pool.query<any[]>(
    "SELECT id, actorType, actorId, event, detail, createdAt FROM external_wallet_audit_events WHERE walletId = ? ORDER BY id ASC LIMIT 200",
    [walletId],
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

// ---------------------------------------------------------------------------
// Administrator: review queue and oversight
// ---------------------------------------------------------------------------

export type ListAdminExternalWalletsInput = {
  cursor?: string;
  pageSize?: number;
  status?: string;
  walletType?: string;
  userId?: number;
  flaggedOnly?: boolean;
};

/** The review queue. Filters by status, type and customer; newest first. */
export async function listAdminExternalWallets(input: ListAdminExternalWalletsInput = {}) {
  const pool = await requirePool();
  const pageSize = Math.max(1, Math.min(100, Math.floor(Number(input.pageSize) || 25)));
  const cursorId = Number(input.cursor);
  const hasCursor = Number.isSafeInteger(cursorId) && cursorId > 0;
  const clauses = ["w.removedAt IS NULL"];
  const params: any[] = [];
  if (hasCursor) {
    clauses.push("w.id < ?");
    params.push(cursorId);
  }
  if (input.status && ["pending_verification", "verified", "rejected", "locked"].includes(input.status)) {
    clauses.push("w.status = ?");
    params.push(input.status);
  }
  if (input.walletType && (EXTERNAL_WALLET_TYPES as readonly string[]).includes(String(input.walletType).toUpperCase())) {
    clauses.push("w.walletType = ?");
    params.push(String(input.walletType).toUpperCase());
  }
  if (Number.isSafeInteger(Number(input.userId)) && Number(input.userId) > 0) {
    clauses.push("w.userId = ?");
    params.push(Number(input.userId));
  }
  if (input.flaggedOnly) clauses.push("w.flagged = 1");
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const [rows] = await pool.query<any[]>(
    `SELECT w.*, u.name AS customerName, u.email AS customerEmail
       FROM customer_external_wallets w
       LEFT JOIN users u ON u.id = w.userId
       ${where}
      ORDER BY w.id DESC LIMIT ${pageSize + 1}`,
    params,
  );
  const mapped = (rows as any[]).map((row) => ({
    ...mapWalletRow(row),
    customerName: row.customerName == null ? null : String(row.customerName),
    customerEmail: row.customerEmail == null ? null : String(row.customerEmail),
  }));
  const hasMore = mapped.length > pageSize;
  const items = hasMore ? mapped.slice(0, pageSize) : mapped;
  const settings = await getExternalWalletSettings();
  return {
    items,
    hasMore,
    nextCursor: hasMore ? String(items[items.length - 1]?.id ?? "") : null,
    types: settings.types,
  };
}

export type ReviewExternalWalletAction = "verify" | "reject" | "lock" | "unlock" | "flag" | "unflag" | "note";
export type ReviewExternalWalletInput = { walletId: number; action: ReviewExternalWalletAction; note?: string };

/**
 * Administrator review. This is the ONLY administrator action on a linked
 * wallet, and none of its actions move money or change a customer balance:
 *   verify | reject | lock | unlock | flag | unflag | note
 * Every action is audited; the customer is notified on a status change.
 */
export async function reviewExternalWallet(adminId: number, input: ReviewExternalWalletInput) {
  requireAdminId(adminId);
  if (!Number.isSafeInteger(input.walletId) || input.walletId <= 0) throw new Error("A valid wallet is required.");
  const action = input.action;
  if (!["verify", "reject", "lock", "unlock", "flag", "unflag", "note"].includes(action)) {
    throw new Error("Unsupported review action.");
  }
  const requiresNote = action === "reject" || action === "lock" || action === "flag" || action === "note";
  const note = clean(input.note, 500);
  if (requiresNote && (!note || note.length < 3)) throw new Error("A clear administrator note (3–500 characters) is required for this action.");
  if (action === "unflag" && !note) {
    // unflag does not require a note.
  }

  const pool = await requirePool();
  const [rows] = await pool.query<any[]>(
    "SELECT * FROM customer_external_wallets WHERE id = ? AND removedAt IS NULL LIMIT 1",
    [input.walletId],
  );
  const current = (rows as any[])[0];
  if (!current) throw new Error("Wallet was not found.");
  const wallet = mapWalletRow(current);
  const meta = EXTERNAL_WALLET_TYPE_META[wallet.walletType];

  let status: ExternalWalletStatus = wallet.status;
  let flagged = wallet.flagged;
  let flagReason = wallet.flagReason;
  let reviewNote = wallet.reviewNote;
  let event = "updated";
  let detail = note;

  switch (action) {
    case "verify": {
      if (wallet.status === "rejected") throw new Error("A rejected wallet cannot be verified. Ask the customer to link it again.");
      if (wallet.status === "locked") throw new Error("Unlock the wallet before verifying it.");
      status = "verified";
      event = "verified";
      detail = note || "Ownership verified by an administrator.";
      break;
    }
    case "reject": {
      status = "rejected";
      event = "rejected";
      reviewNote = note;
      break;
    }
    case "lock": {
      if (wallet.status === "rejected") throw new Error("A rejected wallet cannot be locked.");
      status = "locked";
      event = "locked";
      reviewNote = note;
      break;
    }
    case "unlock": {
      if (wallet.status !== "locked") throw new Error("Only a locked wallet can be unlocked.");
      status = wallet.verifiedAt ? "verified" : "pending_verification";
      event = "unlocked";
      detail = note || "Wallet unlocked by an administrator.";
      break;
    }
    case "flag": {
      flagged = true;
      flagReason = note;
      event = "flagged";
      break;
    }
    case "unflag": {
      flagged = false;
      flagReason = null;
      event = "unflagged";
      detail = note || "Flag cleared.";
      break;
    }
    case "note":
    default: {
      reviewNote = note;
      event = "review_note";
      break;
    }
  }

  const sets: string[] = [];
  const params: any[] = [];
  if (status !== wallet.status) {
    sets.push("status = ?");
    params.push(status);
    if (status === "verified") { sets.push("verifiedAt = CURRENT_TIMESTAMP", "verifiedBy = ?"); params.push(adminId); }
    if (status === "locked") { sets.push("lockedAt = CURRENT_TIMESTAMP", "lockedBy = ?"); params.push(adminId); }
    if (status === "rejected") { sets.push("rejectedAt = CURRENT_TIMESTAMP", "rejectedBy = ?"); params.push(adminId); }
  }
  if (flagged !== wallet.flagged) {
    sets.push("flagged = ?");
    params.push(flagged ? 1 : 0);
    sets.push("flagReason = ?");
    params.push(flagReason);
  }
  if (reviewNote !== wallet.reviewNote) {
    sets.push("reviewNote = ?");
    params.push(reviewNote);
  }
  if (sets.length) {
    params.push(input.walletId);
    await pool.query(`UPDATE customer_external_wallets SET ${sets.join(", ")} WHERE id = ?`, params);
  }
  await recordExternalWalletEvent(input.walletId, wallet.userId, "admin", adminId, event, detail);

  if (status !== wallet.status) {
    try {
      const label = meta.label.toLowerCase();
      const messages: Record<string, string> = {
        verified: `Your linked ${label} was verified by our team.`,
        rejected: `Your linked ${label} was not accepted. Please review the details and link again.`,
        locked: `Your linked ${label} was locked. Contact support for assistance.`,
        pending_verification: `Your linked ${label} was unlocked and is awaiting review.`,
      };
      await createNotification(wallet.userId, `Linked wallet ${status === "verified" ? "verified" : status}`, messages[status] ?? `Your linked ${label} was updated.`, {
        eventKey: `external-wallet:${input.walletId}:${event}`,
        category: "account",
        priority: "normal",
        ...(status === "verified" ? { emailEventKey: "external_wallet_verified", emailValues: { message: messages.verified } } : {}),
      });
    } catch (error) {
      console.error("[ExternalWallets] Customer review notification failed:", error instanceof Error ? error.name : "UnknownError");
    }
  }

  const [updated] = await pool.query<any[]>("SELECT * FROM customer_external_wallets WHERE id = ? LIMIT 1", [input.walletId]);
  return mapWalletRow((updated as any[])[0]);
}

/** Counts by type and status for the Linked Wallets desk header. */
export async function getExternalWalletAnalytics() {
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>(
    "SELECT walletType, status, COUNT(*) AS count FROM customer_external_wallets WHERE removedAt IS NULL GROUP BY walletType, status",
  );
  const byType: Record<string, { type: ExternalWalletType; label: string; enabled: boolean; pending: number; verified: number; rejected: number; locked: number; count: number }> = {};
  const settings = await getExternalWalletSettings();
  for (const entry of settings.types) {
    byType[entry.type] = { type: entry.type, label: entry.label, enabled: entry.enabled, pending: 0, verified: 0, rejected: 0, locked: 0, count: 0 };
  }
  let pendingCount = 0;
  let verifiedCount = 0;
  let lockedCount = 0;
  for (const row of rows as any[]) {
    const type = String(row.walletType ?? "BANK") as ExternalWalletType;
    const bucket = byType[type] ?? (byType[type] = { type, label: EXTERNAL_WALLET_TYPE_META[type]?.label ?? type, enabled: false, pending: 0, verified: 0, rejected: 0, locked: 0, count: 0 });
    const count = Number(row.count ?? 0);
    bucket.count += count;
    if (row.status === "pending_verification") { bucket.pending += count; pendingCount += count; }
    else if (row.status === "verified") { bucket.verified += count; verifiedCount += count; }
    else if (row.status === "rejected") { bucket.rejected += count; }
    else if (row.status === "locked") { bucket.locked += count; lockedCount += count; }
  }
  const [flaggedRows] = await pool.query<any[]>(
    "SELECT COUNT(*) AS count FROM customer_external_wallets WHERE removedAt IS NULL AND flagged = 1",
  );
  return {
    types: settings.types.map((entry) => byType[entry.type]),
    pendingCount,
    verifiedCount,
    lockedCount,
    flaggedCount: Number((flaggedRows as any[])[0]?.count ?? 0),
  };
}

/** Exported for contract tests. */
export const __internal = {
  CREATE_WALLETS_TABLE_SQL,
  CREATE_AUDIT_TABLE_SQL,
  mapWalletRow,
};
