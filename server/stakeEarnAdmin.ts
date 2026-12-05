import crypto from "node:crypto";
import mysql from "mysql2/promise";
import { getSharedMysqlPool } from "./_core/mysql";
import { getAppSetting, setAppSetting } from "./db";

/**
 * Administrator-side Stake & Earn management.
 *
 * This module owns the publishing lifecycle of stake products (create, edit,
 * publish/pause, delete) and the operational oversight of customer positions,
 * rewards and the audit trail. It reuses the existing `stake_products`,
 * `stake_positions`, `stake_rewards` and `stake_events` tables so the customer
 * portal keeps reading the exact same records.
 *
 * Everything an administrator publishes is validated and audited. Financial
 * values are integer minor units; rates are integer basis points. No value is
 * hard-coded at runtime beyond safe validation bounds.
 */

type Db = mysql.PoolConnection;

export const STAKE_CATEGORIES = ["CORE_STAKING", "LIQUIDITY", "LENDING", "RESTAKING", "YIELD", "RWA"] as const;
export const STAKE_FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY"] as const;
export const STAKE_RISK_LEVELS = ["LOW", "MODERATE", "ELEVATED", "HIGH"] as const;
export const STAKE_PRODUCT_STATUSES = ["AVAILABLE", "PAUSED"] as const;

export type StakeCategory = (typeof STAKE_CATEGORIES)[number];
export type StakeFrequency = (typeof STAKE_FREQUENCIES)[number];
export type StakeRiskLevel = (typeof STAKE_RISK_LEVELS)[number];
export type StakeProductStatus = (typeof STAKE_PRODUCT_STATUSES)[number];

export type AdminStakeProductInput = {
  name: string;
  category: StakeCategory;
  asset: string;
  annualRateBps: number;
  durationDays: number;
  minMinor: number;
  maxMinor: number;
  rewardFrequency: StakeFrequency;
  lockDays: number;
  riskLevel: StakeRiskLevel;
  supportsCompounding?: boolean;
  capacityMinor?: number;
  status?: StakeProductStatus;
  reason?: string | null;
};

export type AdminStakeProductRow = {
  id: number;
  name: string;
  category: StakeCategory;
  asset: string;
  annualRateBps: number;
  durationDays: number;
  minMinor: number;
  maxMinor: number;
  rewardFrequency: StakeFrequency;
  lockDays: number;
  riskLevel: StakeRiskLevel;
  status: StakeProductStatus;
  supportsCompounding: boolean;
  capacityMinor: number;
  positionsTotal: number;
  positionsActive: number;
  principalActiveMinor: number;
  rewardsPostedMinor: number;
  createdAt: string;
  updatedAt: string;
};

/** One volume band whose bonus (bps) applies once the allocation reaches it. */
export type StakeVolumeTier = { minMinor: number; bonusBps: number };
/** What happens to principal when a position matures. */
export type StakeMaturityAction = "SETTLE" | "ROLLOVER";

/** Global, administrator-controlled Stake & Earn settings (stored as JSON). */
export type StakeEarnSettings = {
  enabled: boolean;
  defaultCompounding: boolean;
  maxActivePositionsPerCustomer: number;
  minAllocationMinor: number;
  announcement: string;
  earlyExitPenaltyBps: number;
  boostRateBps: number;
  boostDurationDays: number;
  boostEndsAt: string;
  referralCommissionBps: number;
  referralProgramEnabled: boolean;
  autoCompoundEligible: boolean;
  gracePeriodDays: number;
  featuredProductIds: number[];
  lockBonusBps: number;
  lockBonusMinDays: number;
  volumeTiers: StakeVolumeTier[];
  topUpEnabled: boolean;
  goalsEnabled: boolean;
  achievementsEnabled: boolean;
  maturityDefaultAction: StakeMaturityAction;
};

export const STAKE_SETTINGS_KEY = "stake.earn.settings";

export const DEFAULT_STAKE_SETTINGS: StakeEarnSettings = {
  enabled: true,
  defaultCompounding: false,
  maxActivePositionsPerCustomer: 25,
  minAllocationMinor: 100,
  announcement: "",
  earlyExitPenaltyBps: 0,
  boostRateBps: 0,
  boostDurationDays: 0,
  boostEndsAt: "",
  referralCommissionBps: 0,
  referralProgramEnabled: false,
  autoCompoundEligible: true,
  gracePeriodDays: 3,
  featuredProductIds: [],
  lockBonusBps: 0,
  lockBonusMinDays: 0,
  volumeTiers: [],
  topUpEnabled: true,
  goalsEnabled: true,
  achievementsEnabled: true,
  maturityDefaultAction: "SETTLE",
};

/* ------------------------------------------------------------------------- *
 * Pure, side-effect-free helpers shared by the engine, the admin console and
 * the contract tests. Kept here so the customer desk and the administrator see
 * exactly the same rate composition and referral codes.
 * ------------------------------------------------------------------------- */

/** Highest qualifying volume-tier bonus (bps) for an allocation amount. */
export function __testVolumeTierBonus(amountMinor: number, tiers: StakeVolumeTier[]): number {
  let bonus = 0;
  for (const tier of tiers || []) {
    if (!tier) continue;
    const min = Number(tier.minMinor);
    const bps = Number(tier.bonusBps);
    if (!Number.isFinite(min) || !Number.isFinite(bps)) continue;
    if (amountMinor >= min && bps > bonus) bonus = bps;
  }
  return bonus;
}

/** Compose the effective annual rate (bps) from base + every active bonus. */
export function __testEffectiveRateBps(baseBps: number, parts: { boostBps?: number; tierBonusBps?: number; lockBonusBps?: number }): number {
  const base = Number.isFinite(Number(baseBps)) ? Math.trunc(Number(baseBps)) : 0;
  return Math.max(0, base + Math.trunc(Number(parts.boostBps) || 0) + Math.trunc(Number(parts.tierBonusBps) || 0) + Math.trunc(Number(parts.lockBonusBps) || 0));
}

/** True while a limited-time boost campaign is configured and not yet expired. */
export function __testBoostActive(settings: Pick<StakeEarnSettings, "boostRateBps" | "boostEndsAt">, now: number): boolean {
  if (!(Number(settings.boostRateBps) > 0)) return false;
  if (!settings.boostEndsAt) return true;
  const ends = Date.parse(settings.boostEndsAt);
  return Number.isFinite(ends) ? now < ends : true;
}

const REFERRAL_MOD = 36n ** 6n; // six base-36 characters
const REFERRAL_K = 2654435761n % REFERRAL_MOD;

function modInverse(a: bigint, m: bigint): bigint {
  let [oldR, r] = [a, m];
  let [oldS, s] = [1n, 0n];
  while (r !== 0n) {
    const q = oldR / r;
    [oldR, r] = [r, oldR - q * r];
    [oldS, s] = [s, oldS - q * s];
  }
  return ((oldS % m) + m) % m;
}

/** Deterministic, non-sequential customer referral code. */
export function __testReferralCode(userId: number): string {
  const id = Math.abs(Math.trunc(Number(userId) || 0));
  const n = (BigInt(id) * 2654435761n) % REFERRAL_MOD;
  return `STK${n.toString(36).toUpperCase().padStart(6, "0")}`;
}

/** Decode a referral code back to the referrer's user id, or null when invalid. */
export function referralCodeToUserId(code: string): number | null {
  const match = /^STK([0-9A-Z]{1,6})$/.exec(String(code || "").trim().toUpperCase());
  if (!match) return null;
  const token = match[1];
  const n = BigInt(parseInt(token, 36));
  if (n <= 0n) return null;
  const inv = modInverse(REFERRAL_K, REFERRAL_MOD);
  const id = (n * inv) % REFERRAL_MOD;
  if (id <= 0n) return null;
  const asNumber = Number(id);
  if (!Number.isSafeInteger(asNumber)) return null;
  return __testReferralCode(asNumber) === `STK${token}` ? asNumber : null;
}

export type StakeAchievement = { code: string; label: string; detail: string };

/** Derive the customer's achievement badges from their position history. */
export function __testStakeAchievements(summary: { total: number; active: number; completed: number; categories: number; principalMinor: number; maxPrincipalMinor: number; referrals: number; rollovers: number }): StakeAchievement[] {
  const badges: StakeAchievement[] = [];
  if (summary.total > 0) badges.push({ code: "FIRST_STAKE", label: "First Stake", detail: "Opened your first Stake & Earn position." });
  if (summary.categories >= 3) badges.push({ code: "DIVERSIFIED", label: "Diversified", detail: "Allocated across three or more stake categories." });
  if (summary.maxPrincipalMinor >= 1_000_000) badges.push({ code: "HIGH_ROLLER", label: "High Roller", detail: "Held a single position of 10,000.00 or more." });
  if (summary.completed >= 1) badges.push({ code: "COMPLETER", label: "Matured", detail: "Completed at least one full term." });
  if (summary.rollovers >= 1) badges.push({ code: "COMPOUNDER", label: "Compounder", detail: "Rolled a matured position into a new term." });
  if (summary.referrals >= 1) badges.push({ code: "CONNECTOR", label: "Connector", detail: "Referred another customer to Stake & Earn." });
  if (summary.principalMinor >= 5_000_000) badges.push({ code: "PORTFOLIO_BUILDER", label: "Portfolio Builder", detail: "Committed 50,000.00 or more across open positions." });
  return badges;
}

const CREATE_STAKE_PRODUCTS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS \`stake_products\` (
  \`id\` int AUTO_INCREMENT NOT NULL,
  \`name\` varchar(160) NOT NULL,
  \`category\` enum('CORE_STAKING','LIQUIDITY','LENDING','RESTAKING','YIELD','RWA') NOT NULL,
  \`asset\` varchar(32) NOT NULL,
  \`annualRateBps\` int NOT NULL,
  \`durationDays\` int NOT NULL,
  \`minMinor\` bigint NOT NULL,
  \`maxMinor\` bigint NOT NULL,
  \`rewardFrequency\` enum('DAILY','WEEKLY','MONTHLY') NOT NULL,
  \`lockDays\` int NOT NULL,
  \`riskLevel\` enum('LOW','MODERATE','ELEVATED','HIGH') NOT NULL,
  \`status\` enum('AVAILABLE','PAUSED') NOT NULL DEFAULT 'AVAILABLE',
  \`supportsCompounding\` boolean NOT NULL DEFAULT false,
  \`capacityMinor\` bigint NOT NULL DEFAULT 0,
  \`createdAt\` timestamp NOT NULL DEFAULT (now()),
  \`updatedAt\` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT \`stake_products_id\` PRIMARY KEY(\`id\`),
  CONSTRAINT \`stake_products_name_unique\` UNIQUE(\`name\`)
);`;

/* New tables that back the advanced Stake & Earn features. All are additive. */
const CREATE_STAKE_REFERRALS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS \`stake_referrals\` (
  \`id\` int AUTO_INCREMENT NOT NULL,
  \`referrerUserId\` int NOT NULL,
  \`referredUserId\` int NOT NULL,
  \`positionId\` int NOT NULL,
  \`principalMinor\` bigint NOT NULL,
  \`commissionMinor\` bigint NOT NULL,
  \`asset\` varchar(32) NOT NULL,
  \`ledgerReference\` varchar(160) NOT NULL,
  \`createdAt\` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT \`stake_referrals_id\` PRIMARY KEY(\`id\`),
  CONSTRAINT \`stake_referrals_position_unique\` UNIQUE(\`positionId\`)
);`;

const CREATE_STAKE_GOALS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS \`stake_goals\` (
  \`id\` int AUTO_INCREMENT NOT NULL,
  \`userId\` int NOT NULL,
  \`label\` varchar(120) NOT NULL,
  \`targetMinor\` bigint NOT NULL,
  \`productId\` int NOT NULL,
  \`asset\` varchar(32) NOT NULL,
  \`status\` enum('ACTIVE','ACHIEVED','ARCHIVED') NOT NULL DEFAULT 'ACTIVE',
  \`createdAt\` timestamp NOT NULL DEFAULT (now()),
  \`updatedAt\` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT \`stake_goals_id\` PRIMARY KEY(\`id\`)
);`;

const CREATE_STAKE_WAITLIST_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS \`stake_waitlist\` (
  \`id\` int AUTO_INCREMENT NOT NULL,
  \`productId\` int NOT NULL,
  \`userId\` int NOT NULL,
  \`status\` enum('WAITING','NOTIFIED','CONVERTED','CANCELLED') NOT NULL DEFAULT 'WAITING',
  \`createdAt\` timestamp NOT NULL DEFAULT (now()),
  \`updatedAt\` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT \`stake_waitlist_id\` PRIMARY KEY(\`id\`),
  CONSTRAINT \`stake_waitlist_unique\` UNIQUE(\`productId\`,\`userId\`)
);`;

async function withConnection<T>(fn: (conn: Db) => Promise<T>) {
  const conn = await getSharedMysqlPool().getConnection();
  try { return await fn(conn); } finally { conn.release(); }
}

let schemaReady: Promise<void> | null = null;

/** Add a column only when the table exists and the column does not. */
async function ensureColumn(conn: Db, table: string, column: string, ddl: string) {
  const [[existing]] = await conn.query<any[]>(
    `SELECT COUNT(*) total FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?`,
    [table, column],
  );
  if (Number(existing?.total || 0) > 0) return;
  const [[tableExists]] = await conn.query<any[]>(
    `SELECT COUNT(*) total FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?`,
    [table],
  );
  if (Number(tableExists?.total || 0) === 0) return;
  await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN ${ddl}`);
}

/**
 * Idempotently ensure the Stake & Earn schema exists (memoized): the product
 * catalogue, the additive feature tables, and the columns the advanced features
 * read/write. Every step is guarded so it is safe to run on an existing deploys.
 */
export function ensureStakeProductsSchema(): Promise<void> {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    try {
      if (!process.env.DATABASE_URL) return;
      await withConnection(async (conn) => {
        await conn.query(CREATE_STAKE_PRODUCTS_TABLE_SQL);
        await conn.query(CREATE_STAKE_REFERRALS_TABLE_SQL);
        await conn.query(CREATE_STAKE_GOALS_TABLE_SQL);
        await conn.query(CREATE_STAKE_WAITLIST_TABLE_SQL);
        await ensureColumn(conn, "stake_products", "capacityMinor", "`capacityMinor` bigint NOT NULL DEFAULT 0");
        await ensureColumn(conn, "stake_positions", "compounding", "`compounding` boolean NOT NULL DEFAULT false");
        await ensureColumn(conn, "stake_positions", "maturityAction", "`maturityAction` varchar(16) NOT NULL DEFAULT 'SETTLE'");
        await ensureColumn(conn, "stake_positions", "effectiveRateBps", "`effectiveRateBps` int NULL");
      });
    } catch (error) {
      schemaReady = null;
      console.error("[StakeEarnAdmin] Failed to ensure schema:", error instanceof Error ? error.message : "UnknownError");
    }
  })();
  return schemaReady;
}

function text(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

function integer(value: unknown): number {
  return Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : NaN;
}

/**
 * Validate and normalize administrator input. Fails closed: any missing or
 * out-of-range value throws before anything is written.
 */
function normalizeInput(input: AdminStakeProductInput) {
  const name = text(input.name, 160);
  if (name.length < 3) throw new Error("Enter a product name of at least 3 characters");

  if (!(STAKE_CATEGORIES as readonly string[]).includes(String(input.category))) throw new Error("Select a valid stake category");
  if (!(STAKE_FREQUENCIES as readonly string[]).includes(String(input.rewardFrequency))) throw new Error("Select a valid reward frequency");
  if (!(STAKE_RISK_LEVELS as readonly string[]).includes(String(input.riskLevel))) throw new Error("Select a valid risk level");

  const asset = text(input.asset, 32).toUpperCase();
  if (!/^[A-Z0-9]{2,12}$/.test(asset)) throw new Error("Enter a valid wallet/asset code (2–12 letters or digits)");

  const annualRateBps = integer(input.annualRateBps);
  if (!Number.isInteger(annualRateBps) || annualRateBps < 0 || annualRateBps > 100000) throw new Error("Enter an annual rate between 0% and 1000%");

  const durationDays = integer(input.durationDays);
  if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650) throw new Error("Enter a duration between 1 and 3650 days");

  const minMinor = integer(input.minMinor);
  if (!Number.isSafeInteger(minMinor) || minMinor < 100) throw new Error("Set a minimum allocation of at least 1.00 in minor units");

  const maxMinor = integer(input.maxMinor);
  if (!Number.isSafeInteger(maxMinor) || maxMinor < minMinor) throw new Error("Set a maximum allocation greater than or equal to the minimum");

  const lockDays = integer(input.lockDays ?? 0);
  if (!Number.isInteger(lockDays) || lockDays < 0 || lockDays > durationDays) throw new Error("Set a lock period between 0 and the product duration");

  const status: StakeProductStatus = input.status === "PAUSED" ? "PAUSED" : "AVAILABLE";

  const capacityMinor = integer(input.capacityMinor ?? 0);
  if (!Number.isSafeInteger(capacityMinor) || capacityMinor < 0) throw new Error("Set a product capacity of 0 (unlimited) or a positive minor-unit amount");

  return {
    name,
    category: input.category,
    asset,
    annualRateBps,
    durationDays,
    minMinor,
    maxMinor,
    rewardFrequency: input.rewardFrequency,
    lockDays,
    riskLevel: input.riskLevel,
    status,
    supportsCompounding: Boolean(input.supportsCompounding),
    capacityMinor,
  };
}

async function recordAudit(conn: Db, actorUserId: number, action: string, entityId: string, reason: string | null | undefined, metadata: unknown) {
  await conn.execute(
    `INSERT INTO v5_audit_events (actorUserId,action,entityType,entityId,reason,reference,metadataJson) VALUES (?,?,?,?,?,?,?)`,
    [actorUserId, action, "stake_product", entityId, text(reason, 500) || null, `stake-product:${entityId}`, JSON.stringify(metadata ?? {})],
  );
}

function rowToProduct(row: any): AdminStakeProductRow {
  return {
    id: Number(row.id),
    name: String(row.name),
    category: row.category as StakeCategory,
    asset: String(row.asset),
    annualRateBps: Number(row.annualRateBps),
    durationDays: Number(row.durationDays),
    minMinor: Number(row.minMinor),
    maxMinor: Number(row.maxMinor),
    rewardFrequency: row.rewardFrequency as StakeFrequency,
    lockDays: Number(row.lockDays),
    riskLevel: row.riskLevel as StakeRiskLevel,
    status: row.status as StakeProductStatus,
    supportsCompounding: row.supportsCompounding === 1 || row.supportsCompounding === true,
    capacityMinor: Number(row.capacityMinor || 0),
    positionsTotal: Number(row.positionsTotal || 0),
    positionsActive: Number(row.positionsActive || 0),
    principalActiveMinor: Number(row.principalActiveMinor || 0),
    rewardsPostedMinor: Number(row.rewardsPostedMinor || 0),
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

/** List every stake product with its position/reward aggregates, newest first. */
export async function listAdminStakeProducts(): Promise<AdminStakeProductRow[]> {
  await ensureStakeProductsSchema();
  return withConnection(async (conn) => {
    const [rows] = await conn.query<any[]>(`
      SELECT sp.*,
        COALESCE(p.positionsTotal, 0) AS positionsTotal,
        COALESCE(p.positionsActive, 0) AS positionsActive,
        COALESCE(p.principalActiveMinor, 0) AS principalActiveMinor,
        COALESCE(r.rewardsPostedMinor, 0) AS rewardsPostedMinor
      FROM stake_products sp
      LEFT JOIN (
        SELECT productId,
          COUNT(*) AS positionsTotal,
          SUM(CASE WHEN status IN ('PENDING','PROCESSING','ACTIVE','REWARD_ACCRUING','SETTLING') THEN 1 ELSE 0 END) AS positionsActive,
          SUM(CASE WHEN status IN ('PENDING','PROCESSING','ACTIVE','REWARD_ACCRUING','SETTLING') THEN principalMinor ELSE 0 END) AS principalActiveMinor
        FROM stake_positions GROUP BY productId
      ) p ON p.productId = sp.id
      LEFT JOIN (
        SELECT sp2.productId, SUM(sr.amountMinor) AS rewardsPostedMinor
        FROM stake_rewards sr JOIN stake_positions sp2 ON sp2.id = sr.positionId
        WHERE sr.status = 'POSTED' GROUP BY sp2.productId
      ) r ON r.productId = sp.id
      ORDER BY FIELD(sp.status,'AVAILABLE','PAUSED'), sp.id DESC
    `);
    return rows.map(rowToProduct);
  });
}

export async function getAdminStakeOverview() {
  await ensureStakeProductsSchema();
  return withConnection(async (conn) => {
    const [[products]] = await conn.query<any[]>(`SELECT COUNT(*) total, SUM(CASE WHEN status='AVAILABLE' THEN 1 ELSE 0 END) available, SUM(CASE WHEN status='PAUSED' THEN 1 ELSE 0 END) paused FROM stake_products`);
    const [[positions]] = await conn.query<any[]>(`SELECT COUNT(*) total, SUM(CASE WHEN status IN ('PENDING','PROCESSING','ACTIVE','REWARD_ACCRUING','SETTLING') THEN 1 ELSE 0 END) active, SUM(CASE WHEN status='COMPLETED' THEN 1 ELSE 0 END) completed, SUM(CASE WHEN status='CANCELLED' THEN 1 ELSE 0 END) cancelled, COALESCE(SUM(CASE WHEN status NOT IN ('COMPLETED','CANCELLED') THEN principalMinor ELSE 0 END),0) allocatedMinor FROM stake_positions`);
    const [[rewards]] = await conn.query<any[]>(`SELECT COUNT(*) posted, COALESCE(SUM(amountMinor),0) rewardsMinor FROM stake_rewards WHERE status='POSTED'`);
    const [byCategory] = await conn.query<any[]>(`SELECT sp.category, COUNT(p.id) positions, COALESCE(SUM(p.principalMinor),0) principalMinor FROM stake_positions p JOIN stake_products sp ON sp.id=p.productId WHERE p.status NOT IN ('COMPLETED','CANCELLED') GROUP BY sp.category ORDER BY principalMinor DESC`);
    return {
      products: { total: Number(products?.total || 0), available: Number(products?.available || 0), paused: Number(products?.paused || 0) },
      positions: { total: Number(positions?.total || 0), active: Number(positions?.active || 0), completed: Number(positions?.completed || 0), cancelled: Number(positions?.cancelled || 0), allocatedMinor: Number(positions?.allocatedMinor || 0) },
      rewards: { posted: Number(rewards?.posted || 0), rewardsMinor: Number(rewards?.rewardsMinor || 0) },
      byCategory: byCategory.map((row) => ({ category: String(row.category), positions: Number(row.positions || 0), principalMinor: Number(row.principalMinor || 0) })),
    };
  });
}

export async function createAdminStakeProduct(actorUserId: number, input: AdminStakeProductInput): Promise<AdminStakeProductRow> {
  await ensureStakeProductsSchema();
  const value = normalizeInput(input);
  return withConnection(async (conn) => {
    const [duplicate] = await conn.query<any[]>(`SELECT id FROM stake_products WHERE name=? LIMIT 1`, [value.name]);
    if (duplicate.length) throw new Error("A stake product with this name already exists");
    const [result] = await conn.execute<any>(
      `INSERT INTO stake_products (name,category,asset,annualRateBps,durationDays,minMinor,maxMinor,rewardFrequency,lockDays,riskLevel,status,supportsCompounding,capacityMinor)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [value.name, value.category, value.asset, value.annualRateBps, value.durationDays, value.minMinor, value.maxMinor, value.rewardFrequency, value.lockDays, value.riskLevel, value.status, value.supportsCompounding ? 1 : 0, value.capacityMinor],
    );
    const id = Number(result.insertId);
    await recordAudit(conn, actorUserId, "stake_product_created", String(id), input.reason, { ...value });
    return getProductOrThrow(conn, id);
  });
}

export async function updateAdminStakeProduct(actorUserId: number, productId: number, input: AdminStakeProductInput): Promise<AdminStakeProductRow> {
  await ensureStakeProductsSchema();
  const value = normalizeInput(input);
  return withConnection(async (conn) => {
    const existing = await getProductRow(conn, productId);
    if (!existing) throw new Error("Stake product not found");
    const [duplicate] = await conn.query<any[]>(`SELECT id FROM stake_products WHERE name=? AND id<>? LIMIT 1`, [value.name, productId]);
    if (duplicate.length) throw new Error("Another stake product already uses this name");
    await conn.execute(
      `UPDATE stake_products SET name=?, category=?, asset=?, annualRateBps=?, durationDays=?, minMinor=?, maxMinor=?, rewardFrequency=?, lockDays=?, riskLevel=?, status=?, supportsCompounding=?, capacityMinor=?, updatedAt=NOW() WHERE id=?`,
      [value.name, value.category, value.asset, value.annualRateBps, value.durationDays, value.minMinor, value.maxMinor, value.rewardFrequency, value.lockDays, value.riskLevel, value.status, value.supportsCompounding ? 1 : 0, value.capacityMinor, productId],
    );
    await recordAudit(conn, actorUserId, "stake_product_updated", String(productId), input.reason, { before: { name: existing.name, annualRateBps: Number(existing.annualRateBps), status: existing.status }, after: value });
    return getProductOrThrow(conn, productId);
  });
}

export async function setAdminStakeProductStatus(actorUserId: number, productId: number, status: StakeProductStatus, reason?: string | null): Promise<AdminStakeProductRow> {
  await ensureStakeProductsSchema();
  if (!(STAKE_PRODUCT_STATUSES as readonly string[]).includes(status)) throw new Error("Unsupported product status");
  return withConnection(async (conn) => {
    const existing = await getProductRow(conn, productId);
    if (!existing) throw new Error("Stake product not found");
    await conn.execute(`UPDATE stake_products SET status=?, updatedAt=NOW() WHERE id=?`, [status, productId]);
    await recordAudit(conn, actorUserId, status === "AVAILABLE" ? "stake_product_published" : "stake_product_paused", String(productId), reason, { status });
    return getProductOrThrow(conn, productId);
  });
}

export async function deleteAdminStakeProduct(actorUserId: number, productId: number, reason?: string | null): Promise<{ productId: number; deleted: boolean }> {
  await ensureStakeProductsSchema();
  return withConnection(async (conn) => {
    const existing = await getProductRow(conn, productId);
    if (!existing) throw new Error("Stake product not found");
    const [[count]] = await conn.query<any[]>(`SELECT COUNT(*) total FROM stake_positions WHERE productId=?`, [productId]);
    if (Number(count?.total || 0) > 0) throw new Error("This product has customer positions and cannot be deleted. Pause it instead.");
    await conn.execute(`DELETE FROM stake_products WHERE id=?`, [productId]);
    await recordAudit(conn, actorUserId, "stake_product_deleted", String(productId), reason, { name: existing.name });
    return { productId, deleted: true };
  });
}

/** Oversight list of customer positions joined to the owning customer and product. */
export async function listAdminStakePositions(filter: { status?: string; search?: string; limit?: number; cursor?: number }) {
  await ensureStakeProductsSchema();
  const limit = Math.min(200, Math.max(1, Math.trunc(Number(filter.limit) || 100)));
  const search = text(filter.search, 120);
  const status = text(filter.status, 40).toUpperCase();
  const cursor = Number.isFinite(Number(filter.cursor)) ? Math.trunc(Number(filter.cursor)) : 0;
  return withConnection(async (conn) => {
    const where: string[] = [];
    const params: any[] = [];
    if (status && status !== "ALL") { where.push("p.status=?"); params.push(status); }
    if (cursor > 0) { where.push("p.id<?"); params.push(cursor); }
    if (search) { where.push("(p.positionCode LIKE ? OR sp.name LIKE ? OR u.email LIKE ? OR u.name LIKE ?)"); const like = `%${search}%`; params.push(like, like, like, like); }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const [rows] = await conn.query<any[]>(`
      SELECT p.*, sp.name AS productName, sp.category, sp.annualRateBps, sp.rewardFrequency, u.name AS customerName, u.email AS customerEmail
      FROM stake_positions p
      JOIN stake_products sp ON sp.id=p.productId
      LEFT JOIN users u ON u.id=p.userId
      ${clause}
      ORDER BY p.id DESC LIMIT ?
    `, [...params, limit]);
    const [[totals]] = await conn.query<any[]>(`SELECT COUNT(*) total FROM stake_positions`);
    return {
      positions: rows.map((row) => ({
        id: Number(row.id),
        positionCode: String(row.positionCode),
        userId: Number(row.userId),
        customerName: row.customerName ? String(row.customerName) : null,
        customerEmail: row.customerEmail ? String(row.customerEmail) : null,
        productId: Number(row.productId),
        productName: String(row.productName),
        category: String(row.category),
        asset: String(row.asset),
        principalMinor: Number(row.principalMinor),
        rewardMinor: Number(row.rewardMinor),
        rewardCount: Number(row.rewardCount || 0),
        annualRateBps: Number(row.annualRateBps),
        rewardFrequency: String(row.rewardFrequency),
        status: String(row.status),
        openedAt: new Date(row.openedAt).toISOString(),
        maturityAt: new Date(row.maturityAt).toISOString(),
        completedAt: row.completedAt ? new Date(row.completedAt).toISOString() : null,
      })),
      nextCursor: rows.length === limit ? Number(rows[rows.length - 1].id) : null,
      total: Number(totals?.total || 0),
    };
  });
}

/** Referral commissions earned across the desk, newest first. */
export async function listAdminStakeReferrals(limit = 100) {
  await ensureStakeProductsSchema();
  const take = Math.min(200, Math.max(1, Math.trunc(Number(limit) || 100)));
  return withConnection(async (conn) => {
    const [rows] = await conn.query<any[]>(`
      SELECT r.*, ru.email AS referrerEmail, du.email AS referredEmail
      FROM stake_referrals r
      LEFT JOIN users ru ON ru.id=r.referrerUserId
      LEFT JOIN users du ON du.id=r.referredUserId
      ORDER BY r.id DESC LIMIT ?
    `, [take]);
    const [[totals]] = await conn.query<any[]>(`SELECT COUNT(*) total, COALESCE(SUM(commissionMinor),0) commissionMinor FROM stake_referrals`);
    return {
      referrals: rows.map((row) => ({
        id: Number(row.id),
        referrerUserId: Number(row.referrerUserId),
        referredUserId: Number(row.referredUserId),
        referrerEmail: row.referrerEmail ? String(row.referrerEmail) : null,
        referredEmail: row.referredEmail ? String(row.referredEmail) : null,
        positionId: Number(row.positionId),
        principalMinor: Number(row.principalMinor),
        commissionMinor: Number(row.commissionMinor),
        asset: String(row.asset),
        createdAt: new Date(row.createdAt).toISOString(),
      })),
      total: Number(totals?.total || 0),
      commissionMinor: Number(totals?.commissionMinor || 0),
    };
  });
}

/** Customers waiting on paused or sold-out products, newest first. */
export async function listAdminStakeWaitlist(limit = 100) {
  await ensureStakeProductsSchema();
  const take = Math.min(200, Math.max(1, Math.trunc(Number(limit) || 100)));
  return withConnection(async (conn) => {
    const [rows] = await conn.query<any[]>(`
      SELECT w.*, sp.name AS productName, u.email AS customerEmail, u.name AS customerName
      FROM stake_waitlist w
      JOIN stake_products sp ON sp.id=w.productId
      LEFT JOIN users u ON u.id=w.userId
      WHERE w.status='WAITING'
      ORDER BY w.id DESC LIMIT ?
    `, [take]);
    return rows.map((row) => ({
      id: Number(row.id),
      productId: Number(row.productId),
      productName: String(row.productName),
      userId: Number(row.userId),
      customerEmail: row.customerEmail ? String(row.customerEmail) : null,
      customerName: row.customerName ? String(row.customerName) : null,
      status: String(row.status),
      createdAt: new Date(row.createdAt).toISOString(),
    }));
  });
}

export async function listAdminStakeAudit(limit = 50) {
  await ensureStakeProductsSchema();
  const take = Math.min(200, Math.max(1, Math.trunc(Number(limit) || 50)));
  return withConnection(async (conn) => {
    const [rows] = await conn.query<any[]>(`
      SELECT a.id, a.actorUserId, a.action, a.entityId, a.reason, a.metadataJson, a.createdAt, u.email AS actorEmail
      FROM v5_audit_events a LEFT JOIN users u ON u.id=a.actorUserId
      WHERE a.entityType='stake_product'
      ORDER BY a.id DESC LIMIT ?
    `, [take]);
    return rows.map((row) => ({
      id: Number(row.id),
      actorUserId: row.actorUserId === null ? null : Number(row.actorUserId),
      actorEmail: row.actorEmail ? String(row.actorEmail) : null,
      action: String(row.action),
      entityId: String(row.entityId),
      reason: row.reason ? String(row.reason) : null,
      metadata: (() => { try { return JSON.parse(String(row.metadataJson || "{}")); } catch { return {}; } })(),
      createdAt: new Date(row.createdAt).toISOString(),
    }));
  });
}

export async function getStakeEarnSettings(): Promise<StakeEarnSettings> {
  const raw = await getAppSetting(STAKE_SETTINGS_KEY, "{}");
  try {
    const parsed = JSON.parse(raw || "{}");
    return { ...DEFAULT_STAKE_SETTINGS, ...(parsed && typeof parsed === "object" ? parsed : {}) };
  } catch {
    return { ...DEFAULT_STAKE_SETTINGS };
  }
}

export async function updateStakeEarnSettings(actorUserId: number, patch: Partial<StakeEarnSettings>): Promise<StakeEarnSettings> {
  const current = await getStakeEarnSettings();
  const next: StakeEarnSettings = { ...current };
  if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
  if (typeof patch.defaultCompounding === "boolean") next.defaultCompounding = patch.defaultCompounding;
  if (typeof patch.autoCompoundEligible === "boolean") next.autoCompoundEligible = patch.autoCompoundEligible;
  if (patch.maxActivePositionsPerCustomer !== undefined) {
    const value = integer(patch.maxActivePositionsPerCustomer);
    if (!Number.isInteger(value) || value < 1 || value > 1000) throw new Error("Maximum active positions must be between 1 and 1000");
    next.maxActivePositionsPerCustomer = value;
  }
  if (patch.minAllocationMinor !== undefined) {
    const value = integer(patch.minAllocationMinor);
    if (!Number.isSafeInteger(value) || value < 0) throw new Error("Minimum allocation must be a non-negative minor-unit amount");
    next.minAllocationMinor = value;
  }
  if (patch.announcement !== undefined) next.announcement = text(patch.announcement, 400);
  if (patch.earlyExitPenaltyBps !== undefined) {
    const value = integer(patch.earlyExitPenaltyBps);
    if (!Number.isInteger(value) || value < 0 || value > 10000) throw new Error("Early-exit penalty must be between 0% and 100%");
    next.earlyExitPenaltyBps = value;
  }
  if (patch.boostRateBps !== undefined) {
    const value = integer(patch.boostRateBps);
    if (!Number.isInteger(value) || value < 0 || value > 100000) throw new Error("Boost rate must be between 0% and 1000%");
    next.boostRateBps = value;
  }
  if (patch.boostDurationDays !== undefined) {
    const value = integer(patch.boostDurationDays);
    if (!Number.isInteger(value) || value < 0 || value > 3650) throw new Error("Boost duration must be between 0 and 3650 days");
    next.boostDurationDays = value;
  }
  if (patch.referralCommissionBps !== undefined) {
    const value = integer(patch.referralCommissionBps);
    if (!Number.isInteger(value) || value < 0 || value > 10000) throw new Error("Referral commission must be between 0% and 100%");
    next.referralCommissionBps = value;
  }
  if (patch.gracePeriodDays !== undefined) {
    const value = integer(patch.gracePeriodDays);
    if (!Number.isInteger(value) || value < 0 || value > 365) throw new Error("Grace period must be between 0 and 365 days");
    next.gracePeriodDays = value;
  }
  if (Array.isArray(patch.featuredProductIds)) {
    next.featuredProductIds = patch.featuredProductIds
      .map((value) => integer(value))
      .filter((value) => Number.isInteger(value) && value > 0)
      .slice(0, 12);
  }
  if (patch.boostEndsAt !== undefined) {
    const value = text(patch.boostEndsAt, 40);
    if (value && Number.isNaN(Date.parse(value))) throw new Error("Boost end must be a valid date/time or left blank");
    next.boostEndsAt = value;
  }
  if (typeof patch.referralProgramEnabled === "boolean") next.referralProgramEnabled = patch.referralProgramEnabled;
  if (patch.lockBonusBps !== undefined) {
    const value = integer(patch.lockBonusBps);
    if (!Number.isInteger(value) || value < 0 || value > 100000) throw new Error("Lock bonus rate must be between 0% and 1000%");
    next.lockBonusBps = value;
  }
  if (patch.lockBonusMinDays !== undefined) {
    const value = integer(patch.lockBonusMinDays);
    if (!Number.isInteger(value) || value < 0 || value > 3650) throw new Error("Lock-bonus minimum days must be between 0 and 3650");
    next.lockBonusMinDays = value;
  }
  if (Array.isArray(patch.volumeTiers)) {
    next.volumeTiers = patch.volumeTiers
      .map((tier) => ({ minMinor: integer((tier as any)?.minMinor), bonusBps: integer((tier as any)?.bonusBps) }))
      .filter((tier) => Number.isSafeInteger(tier.minMinor) && tier.minMinor >= 0 && Number.isInteger(tier.bonusBps) && tier.bonusBps >= 0 && tier.bonusBps <= 100000)
      .sort((a, b) => a.minMinor - b.minMinor)
      .slice(0, 20);
  }
  if (typeof patch.topUpEnabled === "boolean") next.topUpEnabled = patch.topUpEnabled;
  if (typeof patch.goalsEnabled === "boolean") next.goalsEnabled = patch.goalsEnabled;
  if (typeof patch.achievementsEnabled === "boolean") next.achievementsEnabled = patch.achievementsEnabled;
  if (patch.maturityDefaultAction !== undefined) {
    if (patch.maturityDefaultAction !== "SETTLE" && patch.maturityDefaultAction !== "ROLLOVER") throw new Error("Maturity action must be SETTLE or ROLLOVER");
    next.maturityDefaultAction = patch.maturityDefaultAction;
  }
  await setAppSetting(STAKE_SETTINGS_KEY, JSON.stringify(next), actorUserId);
  return next;
}

/** Generate a fresh, non-guessable reference for a customer support request. */
export function newStakeReference(): string {
  return `STK-REF-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
}

async function getProductRow(conn: Db, productId: number) {
  const [rows] = await conn.query<any[]>(`SELECT * FROM stake_products WHERE id=? LIMIT 1`, [productId]);
  return rows[0];
}

async function getProductOrThrow(conn: Db, productId: number): Promise<AdminStakeProductRow> {
  const [rows] = await conn.query<any[]>(`
    SELECT sp.*,
      COALESCE(p.positionsTotal, 0) AS positionsTotal,
      COALESCE(p.positionsActive, 0) AS positionsActive,
      COALESCE(p.principalActiveMinor, 0) AS principalActiveMinor,
      COALESCE(r.rewardsPostedMinor, 0) AS rewardsPostedMinor
    FROM stake_products sp
    LEFT JOIN (
      SELECT productId, COUNT(*) AS positionsTotal,
        SUM(CASE WHEN status IN ('PENDING','PROCESSING','ACTIVE','REWARD_ACCRUING','SETTLING') THEN 1 ELSE 0 END) AS positionsActive,
        SUM(CASE WHEN status IN ('PENDING','PROCESSING','ACTIVE','REWARD_ACCRUING','SETTLING') THEN principalMinor ELSE 0 END) AS principalActiveMinor
      FROM stake_positions GROUP BY productId
    ) p ON p.productId = sp.id
    LEFT JOIN (
      SELECT sp2.productId, SUM(sr.amountMinor) AS rewardsPostedMinor
      FROM stake_rewards sr JOIN stake_positions sp2 ON sp2.id = sr.positionId
      WHERE sr.status = 'POSTED' GROUP BY sp2.productId
    ) r ON r.productId = sp.id
    WHERE sp.id=? LIMIT 1
  `, [productId]);
  const row = rows[0];
  if (!row) throw new Error("Stake product not found");
  return rowToProduct(row);
}
