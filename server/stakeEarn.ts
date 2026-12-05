import crypto from "node:crypto";
import mysql from "mysql2/promise";
import { getSharedMysqlPool } from "./_core/mysql";
import { getStakeEarnSettings, type StakeEarnSettings } from "./stakeEarnAdmin";

type Db = mysql.PoolConnection;

/** Position states that count as an open, capital-committed stake. */
const ACTIVE_POSITION_STATES = "('PENDING','PROCESSING','ACTIVE','REWARD_ACCRUING','SETTLING')";
type StakeProduct = {
  id: number;
  name: string;
  category: "CORE_STAKING" | "LIQUIDITY" | "LENDING" | "RESTAKING" | "YIELD" | "RWA";
  asset: string;
  annualRateBps: number;
  durationDays: number;
  minMinor: number;
  maxMinor: number;
  rewardFrequency: "DAILY" | "WEEKLY" | "MONTHLY";
  lockDays: number;
  riskLevel: "LOW" | "MODERATE" | "ELEVATED" | "HIGH";
  status: "AVAILABLE" | "PAUSED";
  supportsCompounding: boolean;
};

const productSeed = [
  ["Core Staking", "CORE_STAKING", "USD", 620, 30, 10000, 100000000, "DAILY", 30, "MODERATE", 1],
  ["Liquidity Provision", "LIQUIDITY", "USD", 940, 30, 25000, 100000000, "WEEKLY", 7, "ELEVATED", 0],
  ["Stablecoin Lending", "LENDING", "USD", 840, 90, 50000, 100000000, "MONTHLY", 30, "MODERATE", 1],
  ["Restaking Vault", "RESTAKING", "USD", 1120, 180, 100000, 100000000, "DAILY", 30, "ELEVATED", 1],
  ["Yield Strategy", "YIELD", "USD", 780, 60, 10000, 100000000, "WEEKLY", 14, "MODERATE", 1],
  ["Real-World Asset Yield", "RWA", "USD", 560, 90, 100000, 100000000, "MONTHLY", 30, "LOW", 0],
] as const;

async function withConnection<T>(fn: (conn: Db) => Promise<T>) {
  const conn = await getSharedMysqlPool().getConnection();
  try { return await fn(conn); } finally { conn.release(); }
}

async function ensureProducts(conn: Db) {
  // Seed the starter catalogue only when the desk is empty. Once an
  // administrator has published, edited, paused or deleted products, the
  // catalogue is administrator-owned and is never overridden or resurrected by
  // a customer dashboard read.
  const [[{ total }]] = await conn.query<any[]>(`SELECT COUNT(*) AS total FROM stake_products`);
  if (Number(total || 0) > 0) return;
  for (const p of productSeed) {
    await conn.execute(`INSERT INTO stake_products (name, category, asset, annualRateBps, durationDays, minMinor, maxMinor, rewardFrequency, lockDays, riskLevel, status, supportsCompounding)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', ?)
      ON DUPLICATE KEY UPDATE id=id`, p);
  }
}

function idempotencyKey(input: string | undefined, userId: number) {
  const value = String(input || "").trim();
  if (!/^[A-Za-z0-9._:-]{8,160}$/.test(value)) throw new Error("A valid idempotency key is required");
  return `stake:${userId}:${crypto.createHash("sha256").update(value).digest("hex")}`;
}

function rewardFor(principal: number, annualRateBps: number, durationDays: number) {
  return Math.floor(principal * annualRateBps * durationDays / (10000 * 365));
}

function nextRewardAt(from: Date, frequency: string) {
  const days = frequency === "DAILY" ? 1 : frequency === "WEEKLY" ? 7 : 30;
  return new Date(from.getTime() + days * 86400000);
}

/**
 * Integer minor-unit early-exit penalty, waived while the position is still
 * inside the administrator-configured grace period. Pure so the customer desk
 * can preview the exact figure the server will charge.
 */
export function __testEarlyExitPenaltyMinor(principalMinor: number, earlyExitPenaltyBps: number, gracePeriodDays: number, ageDays: number) {
  if (!Number.isFinite(principalMinor) || principalMinor <= 0) return 0;
  if (earlyExitPenaltyBps <= 0) return 0;
  if (ageDays < gracePeriodDays) return 0;
  return Math.floor(principalMinor * earlyExitPenaltyBps / 10000);
}

function earlyExitPenaltyMinor(principalMinor: number, settings: StakeEarnSettings, ageDays: number) {
  return __testEarlyExitPenaltyMinor(principalMinor, settings.earlyExitPenaltyBps, settings.gracePeriodDays, ageDays);
}

const SAFE_SETTINGS_KEYS: Array<keyof StakeEarnSettings> = [
  "enabled", "defaultCompounding", "maxActivePositionsPerCustomer", "minAllocationMinor", "announcement",
  "earlyExitPenaltyBps", "boostRateBps", "boostDurationDays", "referralCommissionBps",
  "autoCompoundEligible", "gracePeriodDays", "featuredProductIds",
];

/** Never leak administrator-only internals to the customer client. */
function customerVisibleSettings(settings: StakeEarnSettings) {
  const safe: Record<string, unknown> = {};
  for (const key of SAFE_SETTINGS_KEYS) safe[key] = settings[key];
  return safe;
}

async function postDueRewards(conn: Db, userId: number) {
  const [positions] = await conn.query<any[]>(`SELECT p.*, sp.annualRateBps, sp.rewardFrequency, sp.name AS productName
    FROM stake_positions p JOIN stake_products sp ON sp.id=p.productId
    WHERE p.userId=? AND p.status IN ('ACTIVE','REWARD_ACCRUING') AND p.nextRewardAt IS NOT NULL AND p.nextRewardAt<=NOW() FOR UPDATE`, [userId]);
  for (const position of positions) {
    const periods = Math.max(1, Math.floor((Date.now() - new Date(position.nextRewardAt).getTime()) / (position.rewardFrequency === "DAILY" ? 86400000 : position.rewardFrequency === "WEEKLY" ? 604800000 : 2592000000)) + 1);
    const reward = Math.max(0, Math.floor(Number(position.principalMinor) * Number(position.annualRateBps) * ((position.rewardFrequency === "DAILY" ? periods : periods * (position.rewardFrequency === "WEEKLY" ? 7 : 30))) / (10000 * 365)) - Number(position.rewardMinor));
    if (!reward) continue;
    const reference = `stake-reward:${position.id}:${position.rewardCount + 1}`;
    const [existing] = await conn.query<any[]>(`SELECT id FROM balance_ledger WHERE reference=? LIMIT 1`, [reference]);
    if (!existing.length) {
      await conn.execute(`INSERT INTO balance_ledger (userId,currency,amountMinor,entryType,reference,withdrawable) VALUES (?,?,?,?,?,false)`, [userId, position.asset, reward, "stake_reward", reference]);
      await conn.execute(`UPDATE customer_balances SET availableMinor=availableMinor+?, earnedMinor=earnedMinor+?, updatedAt=NOW() WHERE userId=? AND currency=?`, [reward, reward, userId, position.asset]);
      await conn.execute(`INSERT INTO stake_rewards (positionId,userId,amountMinor,asset,status,calculatedAt,postedAt,ledgerReference) VALUES (?,?,?,?, 'POSTED', NOW(), NOW(), ?)`, [position.id, userId, reward, position.asset, reference]);
      await conn.execute(`INSERT INTO stake_events (userId,positionId,eventType,previousState,newState,amountMinor,asset,metadataJson) VALUES (?,?,?,?,?,?,?,?)`, [userId, position.id, "reward.posted", "REWARD_ACCRUING", "REWARD_ACCRUING", reward, position.asset, JSON.stringify({ ledgerReference: reference })]);
      // Keep the notice atomic with the committed ledger reward and make retries idempotent per recipient.
      await conn.execute(`INSERT INTO customer_notifications (userId,title,body,eventKey,category,priority) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE eventKey=VALUES(eventKey)`, [
        userId,
        "Stake & Earn reward credited",
        `A ${reward} minor-unit reward was posted to your ${position.asset} wallet.`,
        `u${userId}:stake-reward:${position.id}:${position.rewardCount + 1}`,
        "ledger_credit",
        "normal",
      ]);
    }
    await conn.execute(`UPDATE stake_positions SET rewardMinor=rewardMinor+?, rewardCount=rewardCount+1, status='REWARD_ACCRUING', nextRewardAt=?, updatedAt=NOW() WHERE id=?`, [reward, nextRewardAt(new Date(position.nextRewardAt), position.rewardFrequency), position.id]);
  }
}

async function settleDuePositions(conn: Db, userId: number) {
  const [positions] = await conn.query<any[]>(`SELECT * FROM stake_positions WHERE userId=? AND status IN ('ACTIVE','REWARD_ACCRUING','SETTLING') AND maturityAt<=NOW() FOR UPDATE`, [userId]);
  for (const p of positions) {
    const reference = `stake-settlement:${p.id}`;
    const [existing] = await conn.query<any[]>(`SELECT id FROM balance_ledger WHERE reference=? LIMIT 1`, [reference]);
    if (existing.length) continue;
    await conn.execute(`INSERT INTO balance_ledger (userId,currency,amountMinor,entryType,reference,withdrawable) VALUES (?,?,?,?,?,false)`, [userId, p.asset, p.principalMinor, "stake_principal_release", reference]);
    await conn.execute(`UPDATE customer_balances SET availableMinor=availableMinor+?, lockedMinor=GREATEST(lockedMinor-?,0), updatedAt=NOW() WHERE userId=? AND currency=?`, [p.principalMinor, p.principalMinor, userId, p.asset]);
    await conn.execute(`UPDATE stake_positions SET status='COMPLETED', completedAt=NOW(), updatedAt=NOW() WHERE id=?`, [p.id]);
    await conn.execute(`INSERT INTO stake_events (userId,positionId,eventType,previousState,newState,amountMinor,asset,metadataJson) VALUES (?,?,?,?,?,?,?,?)`, [userId, p.id, "position.completed", p.status, "COMPLETED", p.principalMinor, p.asset, JSON.stringify({ ledgerReference: reference })]);
      // The principal-release notice shares the settlement transaction and stable position event key.
      await conn.execute(`INSERT INTO customer_notifications (userId,title,body,eventKey,category,priority) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE eventKey=VALUES(eventKey)`, [
        userId,
        "Stake & Earn principal released",
        `Your Stake & Earn position ${p.positionCode} matured and principal was released to your wallet.`,
        `u${userId}:stake-settlement:${p.id}`,
        "ledger_credit",
        "normal",
      ]);
  }
}

export async function getStakeDashboard(userId: number) {
  const settings = await getStakeEarnSettings();
  return withConnection(async conn => {
    await conn.beginTransaction();
    try {
      await ensureProducts(conn);
      await postDueRewards(conn, userId);
      await settleDuePositions(conn, userId);
      const [products] = await conn.query<any[]>(`SELECT * FROM stake_products WHERE status='AVAILABLE' ORDER BY FIELD(category,'CORE_STAKING','LIQUIDITY','LENDING','RESTAKING','YIELD','RWA'), id`);
      // Administrators pin featured products; surface those first for the customer.
      const featuredIds = new Set(settings.featuredProductIds);
      const orderedProducts = [...products]
        .map((p) => ({ ...p, featured: featuredIds.has(Number(p.id)) }))
        .sort((a, b) => Number(b.featured) - Number(a.featured));
      const [positions] = await conn.query<any[]>(`SELECT p.*, sp.name productName, sp.category, sp.rewardFrequency, sp.annualRateBps, sp.lockDays FROM stake_positions p JOIN stake_products sp ON sp.id=p.productId WHERE p.userId=? ORDER BY p.openedAt DESC`, [userId]);
      const [rewards] = await conn.query<any[]>(`SELECT r.*, p.positionCode FROM stake_rewards r JOIN stake_positions p ON p.id=r.positionId WHERE r.userId=? ORDER BY r.postedAt DESC LIMIT 50`, [userId]);
      const [events] = await conn.query<any[]>(`SELECT e.*, p.positionCode FROM stake_events e LEFT JOIN stake_positions p ON p.id=e.positionId WHERE e.userId=? ORDER BY e.createdAt DESC LIMIT 50`, [userId]);
      // Read the currency registry and the customer's balances separately and
      // merge them in code. `customer_balances` inherits the database default
      // collation while `currency_registry` is pinned to utf8mb4_unicode_ci, so
      // joining them on currency=code fails with "Illegal mix of collations" on
      // databases whose default differs — mirroring the platform wallet reader.
      const [currencyRows] = await conn.query<any[]>(`SELECT code, symbol, scale, name currencyName FROM currency_registry WHERE enabled=true ORDER BY id`);
      const [balanceRows] = await conn.query<any[]>(`SELECT currency, COALESCE(availableMinor,0) availableMinor, COALESCE(lockedMinor,0) lockedMinor, COALESCE(promotionalMinor,0) promotionalMinor, COALESCE(earnedMinor,0) earnedMinor FROM customer_balances WHERE userId=?`, [userId]);
      const balanceByCode = new Map<string, any>(balanceRows.map((row) => [String(row.currency).toUpperCase(), row]));
      const balances = currencyRows.map((currency) => {
        const code = String(currency.code).toUpperCase();
        const balance = balanceByCode.get(code);
        return {
          currency: code,
          symbol: currency.symbol,
          scale: currency.scale,
          currencyName: currency.currencyName,
          availableMinor: Number(balance?.availableMinor || 0),
          lockedMinor: Number(balance?.lockedMinor || 0),
          promotionalMinor: Number(balance?.promotionalMinor || 0),
          earnedMinor: Number(balance?.earnedMinor || 0),
        };
      });
      const [ledger] = await conn.query<any[]>(`SELECT COALESCE(SUM(CASE WHEN entryType='stake_reward' THEN amountMinor ELSE 0 END),0) rewards, COALESCE(SUM(CASE WHEN entryType IN ('stake_allocation','stake_principal_release') THEN -amountMinor ELSE 0 END),0) allocated FROM balance_ledger WHERE userId=?`, [userId]);
      await conn.commit();
      const allocatedMinor = positions.filter(p => p.status !== "COMPLETED" && p.status !== "CANCELLED").reduce((n,p)=>n+Number(p.principalMinor),0);
      return {
        products: orderedProducts,
        positions,
        rewards,
        events,
        balances,
        settings: customerVisibleSettings(settings),
        deskEnabled: settings.enabled,
        summary: { allocatedMinor, rewardsMinor: Number(ledger[0]?.rewards || 0), activePositions: positions.filter(p=>["ACTIVE","REWARD_ACCRUING","PROCESSING","PENDING"].includes(p.status)).length, completedPositions: positions.filter(p=>p.status === "COMPLETED").length },
      };
    } catch (e) { await conn.rollback(); throw e; }
  });
}

export async function allocateStake(userId: number, input: { productId: number; amountMinor: number; idempotencyKey: string }) {
  const settings = await getStakeEarnSettings();
  if (!settings.enabled) throw new Error("Stake & Earn is temporarily paused by the administrator");
  return withConnection(async conn => {
    const key = idempotencyKey(input.idempotencyKey, userId);
    await conn.beginTransaction();
    try {
      const [prior] = await conn.query<any[]>(`SELECT resultJson FROM v5_idempotency_keys WHERE userId=? AND keyValue=? LIMIT 1 FOR UPDATE`, [userId, key]);
      if (prior.length) { await conn.commit(); return JSON.parse(prior[0].resultJson); }
      const [productRows] = await conn.query<any[]>(`SELECT * FROM stake_products WHERE id=? AND status='AVAILABLE' FOR UPDATE`, [input.productId]);
      const product = productRows[0] as StakeProduct | undefined;
      if (!product) throw new Error("Stake product is not available");
      // The desk-level minimum can raise (never lower) a product's own minimum.
      const effectiveMin = Math.max(product.minMinor, settings.minAllocationMinor);
      if (!Number.isInteger(input.amountMinor) || input.amountMinor < effectiveMin || input.amountMinor > product.maxMinor) throw new Error("Allocation amount is outside this product's limits");
      const [[activeCount]] = await conn.query<any[]>(`SELECT COUNT(*) total FROM stake_positions WHERE userId=? AND status IN ${ACTIVE_POSITION_STATES}`, [userId]);
      if (Number(activeCount?.total || 0) >= settings.maxActivePositionsPerCustomer) throw new Error(`You have reached the maximum of ${settings.maxActivePositionsPerCustomer} active positions`);
      const [balanceRows] = await conn.query<any[]>(`SELECT * FROM customer_balances WHERE userId=? AND currency=? FOR UPDATE`, [userId, product.asset]);
      const balance = balanceRows[0];
      if (!balance || Number(balance.availableMinor) < input.amountMinor) throw new Error("Insufficient available wallet balance");
      const now = new Date(); const maturity = new Date(now.getTime() + product.durationDays * 86400000); const positionCode = `STK-${crypto.randomBytes(4).toString("hex").toUpperCase()}`; const reference = `stake-allocation:${positionCode}`;
      await conn.execute(`INSERT INTO balance_ledger (userId,currency,amountMinor,entryType,reference,withdrawable) VALUES (?,?,?,?,?,false)`, [userId, product.asset, -input.amountMinor, "stake_allocation", reference]);
      await conn.execute(`UPDATE customer_balances SET availableMinor=availableMinor-?, lockedMinor=lockedMinor+?, updatedAt=NOW() WHERE id=?`, [input.amountMinor, input.amountMinor, balance.id]);
      const [positionResult] = await conn.execute<any>(`INSERT INTO stake_positions (positionCode,userId,productId,asset,principalMinor,rewardMinor,status,openedAt,updatedAt,maturityAt,nextRewardAt,originalLedgerReference) VALUES (?,?,?,?,?,0,'ACTIVE',NOW(),NOW(),?,?,?)`, [positionCode, userId, product.id, product.asset, input.amountMinor, maturity, nextRewardAt(now, product.rewardFrequency), reference]);
      const positionId = Number(positionResult.insertId);
      await conn.execute(`INSERT INTO stake_transactions (transactionCode,userId,positionId,type,amountMinor,asset,status,ledgerReference,idempotencyKey) VALUES (?,?,?,?,?,?, 'COMPLETED', ?, ?)`, [`TX-${crypto.randomBytes(5).toString("hex").toUpperCase()}`, userId, positionId, "STAKE_ALLOCATION", input.amountMinor, product.asset, reference, key]);
      await conn.execute(`INSERT INTO stake_events (userId,positionId,eventType,previousState,newState,amountMinor,asset,metadataJson) VALUES (?,?,?,?,?,?,?,?)`, [userId, positionId, "position.created", "PENDING", "ACTIVE", input.amountMinor, product.asset, JSON.stringify({ ledgerReference: reference, productId: product.id })]);
      // Persist the debit notification in the same transaction as the ledger and position.
      // Recipient-scoped event keys make retries safe without hiding another customer's event.
      await conn.execute(`INSERT INTO customer_notifications (userId,title,body,eventKey,category,priority) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE eventKey=VALUES(eventKey)`, [
        userId,
        "Stake & Earn allocation confirmed",
        `Your ${product.name} allocation is active. Funds were reserved through the wallet ledger.`,
        `u${userId}:stake-allocation:${positionCode}`,
        "ledger_debit",
        "normal",
      ]);
      const result = { positionId, positionCode, status: "ACTIVE", asset: product.asset, principalMinor: input.amountMinor, maturityAt: maturity.toISOString(), ledgerReference: reference };
      await conn.execute(`INSERT INTO v5_idempotency_keys (userId,keyValue,command,resultJson) VALUES (?,?,?,?)`, [userId, key, "stake.allocate", JSON.stringify(result)]);
      await conn.commit(); return result;
    } catch (e) { await conn.rollback(); throw e; }
  });
}

export async function cancelStake(userId: number, positionId: number, requestKey: string) {
  const settings = await getStakeEarnSettings();
  return withConnection(async conn => {
    const key = idempotencyKey(requestKey, userId); await conn.beginTransaction();
    try {
      const [prior] = await conn.query<any[]>(`SELECT resultJson FROM v5_idempotency_keys WHERE userId=? AND keyValue=? LIMIT 1 FOR UPDATE`, [userId, key]);
      if (prior.length) { await conn.commit(); return JSON.parse(prior[0].resultJson); }
      const [rows] = await conn.query<any[]>(`SELECT * FROM stake_positions WHERE id=? AND userId=? FOR UPDATE`, [positionId, userId]); const p=rows[0];
      if (!p || !["ACTIVE","REWARD_ACCRUING"].includes(p.status)) throw new Error("This position cannot be cancelled");
      if (new Date(p.maturityAt).getTime() - Date.now() < 0) throw new Error("Matured positions must be settled");
      // Early exit is free inside the administrator grace period; afterwards the
      // configured penalty is withheld from the released principal.
      const ageDays = (Date.now() - new Date(p.openedAt).getTime()) / 86400000;
      const principalMinor = Number(p.principalMinor);
      const penaltyMinor = earlyExitPenaltyMinor(principalMinor, settings, ageDays);
      const releasedMinor = principalMinor - penaltyMinor;
      const reference=`stake-cancellation:${p.id}`;
      await conn.execute(`INSERT INTO balance_ledger (userId,currency,amountMinor,entryType,reference,withdrawable) VALUES (?,?,?,?,?,false)`, [userId,p.asset,releasedMinor,"stake_cancellation_release",reference]);
      if (penaltyMinor > 0) {
        await conn.execute(`INSERT INTO balance_ledger (userId,currency,amountMinor,entryType,reference,withdrawable) VALUES (?,?,?,?,?,false)`, [userId,p.asset,-penaltyMinor,"stake_early_exit_penalty",`${reference}:penalty`]);
      }
      await conn.execute(`UPDATE customer_balances SET availableMinor=availableMinor+?, lockedMinor=GREATEST(lockedMinor-?,0), updatedAt=NOW() WHERE userId=? AND currency=?`, [releasedMinor,principalMinor,userId,p.asset]);
      await conn.execute(`UPDATE stake_positions SET status='CANCELLED', completedAt=NOW(), updatedAt=NOW() WHERE id=?`, [p.id]);
      await conn.execute(`INSERT INTO stake_events (userId,positionId,eventType,previousState,newState,amountMinor,asset,metadataJson) VALUES (?,?,?,?,?,?,?,?)`, [userId,p.id,"position.cancelled",p.status,"CANCELLED",releasedMinor,p.asset,JSON.stringify({ledgerReference:reference,penaltyMinor})]);
      // Keep the release notice atomic with the cancellation ledger entry.
      await conn.execute(`INSERT INTO customer_notifications (userId,title,body,eventKey,category,priority) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE eventKey=VALUES(eventKey)`, [
        userId,
        "Stake & Earn principal released",
        penaltyMinor > 0
          ? `Position ${p.id} was cancelled. ${releasedMinor} minor units of ${p.asset} principal were returned to your available wallet balance after a ${penaltyMinor} minor-unit early-exit penalty.`
          : `Position ${p.id} was cancelled and ${releasedMinor} minor units of ${p.asset} principal were returned to your available wallet balance.`,
        `u${userId}:stake-cancellation:${p.id}`,
        "ledger_credit",
        "normal",
      ]);
      const result={positionId:p.id,status:"CANCELLED",ledgerReference:reference,releasedMinor,penaltyMinor}; await conn.execute(`INSERT INTO v5_idempotency_keys (userId,keyValue,command,resultJson) VALUES (?,?,?,?)`,[userId,key,"stake.cancel",JSON.stringify(result)]); await conn.commit(); return result;
    } catch(e){await conn.rollback();throw e;}
  });
}

export function projectStake(input: { amountMinor: number; annualRateBps: number; durationDays: number; compounding?: boolean }) {
  if (!Number.isFinite(input.amountMinor) || input.amountMinor <= 0) throw new Error("Amount must be positive");
  const reward = rewardFor(Math.floor(input.amountMinor), Math.max(0, input.annualRateBps), Math.max(1, input.durationDays));
  return { projectedRewardMinor: reward, projectedEndingMinor: Math.floor(input.amountMinor) + reward, estimatedFeesMinor: 0, isProjection: true };
}

export function __testRewardFor(principal: number, rateBps: number, days: number) { return rewardFor(principal, rateBps, days); }
