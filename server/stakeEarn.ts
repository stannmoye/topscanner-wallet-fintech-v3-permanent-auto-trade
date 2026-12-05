import crypto from "node:crypto";
import mysql from "mysql2/promise";
import { getSharedMysqlPool } from "./_core/mysql";
import {
  getStakeEarnSettings,
  ensureStakeProductsSchema,
  referralCodeToUserId,
  __testReferralCode,
  __testVolumeTierBonus,
  __testEffectiveRateBps,
  __testBoostActive,
  __testStakeAchievements,
  type StakeEarnSettings,
} from "./stakeEarnAdmin";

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

/** Lock-loyalty bonus (bps) for a product, based on its configured lock period. */
function lockBonusFor(lockDays: number, settings: StakeEarnSettings): number {
  if (!(Number(settings.lockBonusBps) > 0)) return 0;
  return Number(lockDays) >= Number(settings.lockBonusMinDays) ? Number(settings.lockBonusBps) : 0;
}

/** Compose the effective rate (bps) the engine stores on a new position. */
function effectiveRateFor(product: { annualRateBps: number; lockDays: number }, amountMinor: number, settings: StakeEarnSettings) {
  const boostBps = __testBoostActive(settings, Date.now()) ? Number(settings.boostRateBps) : 0;
  const tierBonusBps = __testVolumeTierBonus(amountMinor, settings.volumeTiers);
  const lockBonusBps = lockBonusFor(Number(product.lockDays), settings);
  return {
    rateBps: __testEffectiveRateBps(Number(product.annualRateBps), { boostBps, tierBonusBps, lockBonusBps }),
    breakdown: { boostBps, tierBonusBps, lockBonusBps },
  };
}

const SAFE_SETTINGS_KEYS: Array<keyof StakeEarnSettings> = [
  "enabled", "defaultCompounding", "maxActivePositionsPerCustomer", "minAllocationMinor", "announcement",
  "earlyExitPenaltyBps", "boostRateBps", "boostDurationDays", "boostEndsAt", "referralCommissionBps",
  "referralProgramEnabled", "autoCompoundEligible", "gracePeriodDays", "featuredProductIds",
  "lockBonusBps", "lockBonusMinDays", "volumeTiers", "topUpEnabled", "goalsEnabled",
  "achievementsEnabled", "maturityDefaultAction",
];

/** Never leak administrator-only internals to the customer client. */
function customerVisibleSettings(settings: StakeEarnSettings) {
  const safe: Record<string, unknown> = {};
  for (const key of SAFE_SETTINGS_KEYS) safe[key] = settings[key];
  return safe;
}

async function postDueRewards(conn: Db, userId: number) {
  const [positions] = await conn.query<any[]>(`SELECT p.*, COALESCE(p.effectiveRateBps, sp.annualRateBps) AS annualRateBps, sp.rewardFrequency, sp.name AS productName
    FROM stake_positions p JOIN stake_products sp ON sp.id=p.productId
    WHERE p.userId=? AND p.status IN ('ACTIVE','REWARD_ACCRUING') AND p.nextRewardAt IS NOT NULL AND p.nextRewardAt<=NOW() FOR UPDATE`, [userId]);
  for (const position of positions) {
    const compounding = position.compounding === 1 || position.compounding === true;
    const periods = Math.max(1, Math.floor((Date.now() - new Date(position.nextRewardAt).getTime()) / (position.rewardFrequency === "DAILY" ? 86400000 : position.rewardFrequency === "WEEKLY" ? 604800000 : 2592000000)) + 1);
    const reward = Math.max(0, Math.floor(Number(position.principalMinor) * Number(position.annualRateBps) * ((position.rewardFrequency === "DAILY" ? periods : periods * (position.rewardFrequency === "WEEKLY" ? 7 : 30))) / (10000 * 365)) - Number(position.rewardMinor));
    if (!reward) continue;
    const reference = `stake-reward:${position.id}:${position.rewardCount + 1}`;
    const [existing] = await conn.query<any[]>(`SELECT id FROM balance_ledger WHERE reference=? LIMIT 1`, [reference]);
    if (!existing.length) {
      await conn.execute(`INSERT INTO balance_ledger (userId,currency,amountMinor,entryType,reference,withdrawable) VALUES (?,?,?,?,?,false)`, [userId, position.asset, reward, compounding ? "stake_reward_compounded" : "stake_reward", reference]);
      if (compounding) {
        // Auto-compound keeps the reward inside the stake: it is re-locked into the principal, not spendable.
        await conn.execute(`UPDATE customer_balances SET lockedMinor=lockedMinor+?, earnedMinor=earnedMinor+?, updatedAt=NOW() WHERE userId=? AND currency=?`, [reward, reward, userId, position.asset]);
      } else {
        await conn.execute(`UPDATE customer_balances SET availableMinor=availableMinor+?, earnedMinor=earnedMinor+?, updatedAt=NOW() WHERE userId=? AND currency=?`, [reward, reward, userId, position.asset]);
      }
      await conn.execute(`INSERT INTO stake_rewards (positionId,userId,amountMinor,asset,status,calculatedAt,postedAt,ledgerReference) VALUES (?,?,?,?, 'POSTED', NOW(), NOW(), ?)`, [position.id, userId, reward, position.asset, reference]);
      await conn.execute(`INSERT INTO stake_events (userId,positionId,eventType,previousState,newState,amountMinor,asset,metadataJson) VALUES (?,?,?,?,?,?,?,?)`, [userId, position.id, compounding ? "reward.compounded" : "reward.posted", "REWARD_ACCRUING", "REWARD_ACCRUING", reward, position.asset, JSON.stringify({ ledgerReference: reference, compounded: compounding })]);
      // Keep the notice atomic with the committed ledger reward and make retries idempotent per recipient.
      await conn.execute(`INSERT INTO customer_notifications (userId,title,body,eventKey,category,priority) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE eventKey=VALUES(eventKey)`, [
        userId,
        compounding ? "Stake & Earn reward compounded" : "Stake & Earn reward credited",
        compounding
          ? `A ${reward} minor-unit reward was compounded back into your ${position.asset} stake principal.`
          : `A ${reward} minor-unit reward was posted to your ${position.asset} wallet.`,
        `u${userId}:stake-reward:${position.id}:${position.rewardCount + 1}`,
        "ledger_credit",
        "normal",
      ]);
    }
    if (compounding) {
      await conn.execute(`UPDATE stake_positions SET principalMinor=principalMinor+?, rewardMinor=rewardMinor+?, rewardCount=rewardCount+1, status='REWARD_ACCRUING', nextRewardAt=?, updatedAt=NOW() WHERE id=?`, [reward, reward, nextRewardAt(new Date(position.nextRewardAt), position.rewardFrequency), position.id]);
    } else {
      await conn.execute(`UPDATE stake_positions SET rewardMinor=rewardMinor+?, rewardCount=rewardCount+1, status='REWARD_ACCRUING', nextRewardAt=?, updatedAt=NOW() WHERE id=?`, [reward, nextRewardAt(new Date(position.nextRewardAt), position.rewardFrequency), position.id]);
    }
  }
}

async function settleDuePositions(conn: Db, userId: number) {
  const [positions] = await conn.query<any[]>(`SELECT p.*, sp.status AS productStatus, sp.rewardFrequency, sp.annualRateBps, sp.durationDays, sp.lockDays
    FROM stake_positions p JOIN stake_products sp ON sp.id=p.productId
    WHERE p.userId=? AND p.status IN ('ACTIVE','REWARD_ACCRUING','SETTLING') AND p.maturityAt<=NOW() FOR UPDATE`, [userId]);
  for (const p of positions) {
    const reference = `stake-settlement:${p.id}`;
    const [existing] = await conn.query<any[]>(`SELECT id FROM balance_ledger WHERE reference=? LIMIT 1`, [reference]);
    if (existing.length) continue;
    const rollover = String(p.maturityAction || "SETTLE").toUpperCase() === "ROLLOVER" && String(p.productStatus) === "AVAILABLE";
    if (rollover) {
      // Auto-renew: the principal stays locked and is moved into a fresh term of the same product.
      const now = new Date();
      const maturity = new Date(now.getTime() + Number(p.durationDays) * 86400000);
      const positionCode = `STK-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      const rollRef = `stake-rollover:${p.id}`;
      await conn.execute(`INSERT INTO balance_ledger (userId,currency,amountMinor,entryType,reference,withdrawable) VALUES (?,?,?,?,?,false)`, [userId, p.asset, Number(p.principalMinor), "stake_rollover", rollRef]);
      await conn.execute(`INSERT INTO stake_positions (positionCode,userId,productId,asset,principalMinor,rewardMinor,status,openedAt,updatedAt,maturityAt,nextRewardAt,originalLedgerReference,compounding,maturityAction,effectiveRateBps) VALUES (?,?,?,?,?,0,'ACTIVE',NOW(),NOW(),?,?,?,?,?,?)`,
        [positionCode, userId, p.productId, p.asset, p.principalMinor, maturity, nextRewardAt(now, p.rewardFrequency), rollRef, p.compounding ? 1 : 0, "ROLLOVER", Number(p.effectiveRateBps) || Number(p.annualRateBps)]);
      await conn.execute(`UPDATE stake_positions SET status='COMPLETED', completedAt=NOW(), updatedAt=NOW() WHERE id=?`, [p.id]);
      await conn.execute(`INSERT INTO stake_events (userId,positionId,eventType,previousState,newState,amountMinor,asset,metadataJson) VALUES (?,?,?,?,?,?,?,?)`, [userId, p.id, "position.rolled_over", p.status, "ROLLOVER", p.principalMinor, p.asset, JSON.stringify({ ledgerReference: rollRef, rolloverPositionCode: positionCode })]);
      await conn.execute(`INSERT INTO customer_notifications (userId,title,body,eventKey,category,priority) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE eventKey=VALUES(eventKey)`, [
        userId,
        "Stake & Earn position rolled over",
        `Your Stake & Earn position ${p.positionCode} matured and rolled into a new ${Number(p.durationDays)}-day term (${positionCode}). Principal stayed locked.`,
        `u${userId}:stake-rollover:${p.id}`,
        "ledger_credit",
        "normal",
      ]);
      continue;
    }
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
      const [allProducts] = await conn.query<any[]>(`SELECT * FROM stake_products ORDER BY FIELD(category,'CORE_STAKING','LIQUIDITY','LENDING','RESTAKING','YIELD','RWA'), id`);
      const [activeByProduct] = await conn.query<any[]>(`SELECT productId, COALESCE(SUM(principalMinor),0) activeMinor, COUNT(*) activeCount FROM stake_positions WHERE status IN ${ACTIVE_POSITION_STATES} GROUP BY productId`);
      const activeMap = new Map<number, { activeMinor: number; activeCount: number }>(
        activeByProduct.map((row) => [Number(row.productId), { activeMinor: Number(row.activeMinor || 0), activeCount: Number(row.activeCount || 0) }]),
      );
      // Administrators pin featured products and cap product capacity. Each
      // product carries a live effective-rate preview composed from the base
      // rate plus any active boost, volume-tier and lock-loyalty bonuses.
      const featuredIds = new Set(settings.featuredProductIds);
      const decorate = (p: any) => {
        const active = activeMap.get(Number(p.id)) || { activeMinor: 0, activeCount: 0 };
        const capacityMinor = Number(p.capacityMinor || 0);
        const remainingMinor = capacityMinor > 0 ? Math.max(0, capacityMinor - active.activeMinor) : null;
        const soldOut = capacityMinor > 0 && remainingMinor === 0;
        const previewAmount = Math.max(Number(p.minMinor), Number(settings.minAllocationMinor));
        const rate = effectiveRateFor(p, previewAmount, settings);
        return {
          ...p,
          featured: featuredIds.has(Number(p.id)),
          capacityMinor,
          activeMinor: active.activeMinor,
          activeCount: active.activeCount,
          remainingMinor,
          soldOut,
          supportsCompounding: p.supportsCompounding === 1 || p.supportsCompounding === true,
          effectiveRateBps: rate.rateBps,
          effectiveRateBreakdown: rate.breakdown,
        };
      };
      const orderedProducts = allProducts
        .filter((p) => p.status === "AVAILABLE")
        .map(decorate)
        .sort((a, b) => Number(b.featured) - Number(a.featured));
      const comingSoon = allProducts.filter((p) => p.status === "PAUSED").map(decorate);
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
      // Savings goals with live progress against the customer's open positions.
      const [goalRows] = await conn.query<any[]>(`SELECT * FROM stake_goals WHERE userId=? AND status IN ('ACTIVE','ACHIEVED') ORDER BY id DESC`, [userId]);
      const progressByProduct = positions
        .filter((p) => !["COMPLETED", "CANCELLED"].includes(String(p.status)))
        .reduce((map: Record<number, number>, p) => { map[Number(p.productId)] = (map[Number(p.productId)] || 0) + Number(p.principalMinor); return map; }, {});
      const goals = goalRows.map((g) => ({
        id: Number(g.id),
        label: String(g.label),
        targetMinor: Number(g.targetMinor),
        productId: Number(g.productId),
        asset: String(g.asset),
        status: String(g.status),
        progressMinor: progressByProduct[Number(g.productId)] || 0,
      }));
      // Referral programme: this customer's deterministic code plus the
      // commission earned when referred customers open positions.
      const [referralRows] = await conn.query<any[]>(`SELECT * FROM stake_referrals WHERE referrerUserId=? ORDER BY id DESC LIMIT 50`, [userId]);
      const referrals = {
        code: __testReferralCode(userId),
        programEnabled: Boolean(settings.referralProgramEnabled),
        commissionBps: Number(settings.referralCommissionBps || 0),
        count: referralRows.length,
        commissionMinor: referralRows.reduce((n, r) => n + Number(r.commissionMinor || 0), 0),
        entries: referralRows.map((r) => ({ id: Number(r.id), positionId: Number(r.positionId), principalMinor: Number(r.principalMinor), commissionMinor: Number(r.commissionMinor), asset: String(r.asset), createdAt: new Date(r.createdAt).toISOString() })),
      };
      const [waitlistRows] = await conn.query<any[]>(`SELECT w.*, sp.name productName, sp.category, sp.asset FROM stake_waitlist w JOIN stake_products sp ON sp.id=w.productId WHERE w.userId=? AND w.status='WAITING' ORDER BY w.id DESC`, [userId]);
      const waitlist = waitlistRows.map((w) => ({ id: Number(w.id), productId: Number(w.productId), productName: String(w.productName), category: String(w.category), asset: String(w.asset), status: String(w.status) }));
      const allocatedMinor = positions.filter(p => p.status !== "COMPLETED" && p.status !== "CANCELLED").reduce((n,p)=>n+Number(p.principalMinor),0);
      const activePositions = positions.filter(p=>["ACTIVE","REWARD_ACCRUING","PROCESSING","PENDING"].includes(p.status)).length;
      const completedPositions = positions.filter(p=>p.status === "COMPLETED").length;
      const achievements = settings.achievementsEnabled
        ? __testStakeAchievements({
            total: positions.length,
            active: activePositions,
            completed: completedPositions,
            categories: new Set(positions.map((p) => String(p.category))).size,
            principalMinor: allocatedMinor,
            maxPrincipalMinor: positions.reduce((n, p) => Math.max(n, Number(p.principalMinor)), 0),
            referrals: referralRows.length,
            rollovers: events.filter((e) => e.eventType === "position.rolled_over").length,
          })
        : [];
      await conn.commit();
      return {
        products: orderedProducts,
        comingSoon,
        positions,
        rewards,
        events,
        balances,
        goals,
        referrals,
        achievements,
        waitlist,
        settings: customerVisibleSettings(settings),
        deskEnabled: settings.enabled,
        summary: { allocatedMinor, rewardsMinor: Number(ledger[0]?.rewards || 0), activePositions, completedPositions },
      };
    } catch (e) { await conn.rollback(); throw e; }
  });
}

export async function allocateStake(userId: number, input: { productId: number; amountMinor: number; idempotencyKey: string; compounding?: boolean; maturityAction?: "SETTLE" | "ROLLOVER"; referralCode?: string }) {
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
      // Enforce the administrator-configured capacity cap (0 = unlimited).
      const capacityMinor = Number((product as any).capacityMinor || 0);
      if (capacityMinor > 0) {
        const [[used]] = await conn.query<any[]>(`SELECT COALESCE(SUM(principalMinor),0) usedMinor FROM stake_positions WHERE productId=? AND status IN ${ACTIVE_POSITION_STATES}`, [product.id]);
        if (Number(used?.usedMinor || 0) + input.amountMinor > capacityMinor) throw new Error("This product has reached its configured capacity");
      }
      const [[activeCount]] = await conn.query<any[]>(`SELECT COUNT(*) total FROM stake_positions WHERE userId=? AND status IN ${ACTIVE_POSITION_STATES}`, [userId]);
      if (Number(activeCount?.total || 0) >= settings.maxActivePositionsPerCustomer) throw new Error(`You have reached the maximum of ${settings.maxActivePositionsPerCustomer} active positions`);
      const [balanceRows] = await conn.query<any[]>(`SELECT * FROM customer_balances WHERE userId=? AND currency=? FOR UPDATE`, [userId, product.asset]);
      const balance = balanceRows[0];
      if (!balance || Number(balance.availableMinor) < input.amountMinor) throw new Error("Insufficient available wallet balance");
      const compounding = Boolean(input.compounding) && (product.supportsCompounding === true || (product as any).supportsCompounding === 1);
      const maturityAction: "SETTLE" | "ROLLOVER" = input.maturityAction === "ROLLOVER" ? "ROLLOVER" : settings.maturityDefaultAction === "ROLLOVER" && input.maturityAction !== "SETTLE" ? "ROLLOVER" : "SETTLE";
      const { rateBps, breakdown } = effectiveRateFor(product, input.amountMinor, settings);
      const now = new Date(); const maturity = new Date(now.getTime() + product.durationDays * 86400000); const positionCode = `STK-${crypto.randomBytes(4).toString("hex").toUpperCase()}`; const reference = `stake-allocation:${positionCode}`;
      await conn.execute(`INSERT INTO balance_ledger (userId,currency,amountMinor,entryType,reference,withdrawable) VALUES (?,?,?,?,?,false)`, [userId, product.asset, -input.amountMinor, "stake_allocation", reference]);
      await conn.execute(`UPDATE customer_balances SET availableMinor=availableMinor-?, lockedMinor=lockedMinor+?, updatedAt=NOW() WHERE id=?`, [input.amountMinor, input.amountMinor, balance.id]);
      const [positionResult] = await conn.execute<any>(`INSERT INTO stake_positions (positionCode,userId,productId,asset,principalMinor,rewardMinor,status,openedAt,updatedAt,maturityAt,nextRewardAt,originalLedgerReference,compounding,maturityAction,effectiveRateBps) VALUES (?,?,?,?,?,0,'ACTIVE',NOW(),NOW(),?,?,?,?,?,?)`, [positionCode, userId, product.id, product.asset, input.amountMinor, maturity, nextRewardAt(now, product.rewardFrequency), reference, compounding ? 1 : 0, maturityAction, rateBps]);
      const positionId = Number(positionResult.insertId);
      await conn.execute(`INSERT INTO stake_transactions (transactionCode,userId,positionId,type,amountMinor,asset,status,ledgerReference,idempotencyKey) VALUES (?,?,?,?,?,?, 'COMPLETED', ?, ?)`, [`TX-${crypto.randomBytes(5).toString("hex").toUpperCase()}`, userId, positionId, "STAKE_ALLOCATION", input.amountMinor, product.asset, reference, key]);
      await conn.execute(`INSERT INTO stake_events (userId,positionId,eventType,previousState,newState,amountMinor,asset,metadataJson) VALUES (?,?,?,?,?,?,?,?)`, [userId, positionId, "position.created", "PENDING", "ACTIVE", input.amountMinor, product.asset, JSON.stringify({ ledgerReference: reference, productId: product.id, effectiveRateBps: rateBps, compounding, maturityAction, breakdown })]);
      // Referral programme: pay the referrer a commission on the referred
      // customer's principal, once per position (UNIQUE positionId).
      let referralCommissionMinor = 0;
      if (settings.referralProgramEnabled && Number(settings.referralCommissionBps) > 0 && input.referralCode) {
        const referrerId = referralCodeToUserId(input.referralCode);
        if (referrerId && referrerId !== userId) {
          referralCommissionMinor = Math.floor(input.amountMinor * Number(settings.referralCommissionBps) / 10000);
          const referralRef = `stake-referral:${positionId}`;
          await conn.execute(`INSERT INTO stake_referrals (referrerUserId,referredUserId,positionId,principalMinor,commissionMinor,asset,ledgerReference) VALUES (?,?,?,?,?,?,?)`, [referrerId, userId, positionId, input.amountMinor, referralCommissionMinor, product.asset, referralRef]);
          if (referralCommissionMinor > 0) {
            await conn.execute(`INSERT INTO balance_ledger (userId,currency,amountMinor,entryType,reference,withdrawable) VALUES (?,?,?,?,?,true)`, [referrerId, product.asset, referralCommissionMinor, "stake_referral_commission", referralRef]);
            const [credited] = await conn.execute<any>(`UPDATE customer_balances SET availableMinor=availableMinor+?, earnedMinor=earnedMinor+?, updatedAt=NOW() WHERE userId=? AND currency=?`, [referralCommissionMinor, referralCommissionMinor, referrerId, product.asset]);
            if (!credited.affectedRows) await conn.execute(`INSERT INTO customer_balances (userId,currency,availableMinor,lockedMinor,promotionalMinor,earnedMinor) VALUES (?,?,?,0,0,?)`, [referrerId, product.asset, referralCommissionMinor, referralCommissionMinor]);
            await conn.execute(`INSERT INTO customer_notifications (userId,title,body,eventKey,category,priority) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE eventKey=VALUES(eventKey)`, [referrerId, "Stake & Earn referral commission", `A referred customer opened a ${product.name} position. ${referralCommissionMinor} minor units of ${product.asset} commission were credited to your wallet.`, `u${referrerId}:stake-referral:${positionId}`, "ledger_credit", "normal"]);
          }
        }
      }
      // Persist the debit notification in the same transaction as the ledger and position.
      // Recipient-scoped event keys make retries safe without hiding another customer's event.
      await conn.execute(`INSERT INTO customer_notifications (userId,title,body,eventKey,category,priority) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE eventKey=VALUES(eventKey)`, [
        userId,
        "Stake & Earn allocation confirmed",
        `Your ${product.name} allocation is active at an effective ${(rateBps / 100).toFixed(2)}% APY. Funds were reserved through the wallet ledger.`,
        `u${userId}:stake-allocation:${positionCode}`,
        "ledger_debit",
        "normal",
      ]);
      const result = { positionId, positionCode, status: "ACTIVE", asset: product.asset, principalMinor: input.amountMinor, maturityAt: maturity.toISOString(), ledgerReference: reference, effectiveRateBps: rateBps, compounding, maturityAction, referralCommissionMinor };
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

/**
 * Add principal to an existing open position ("top-up"). The whole position is
 * re-rated at the new total so volume-tier bonuses apply to the combined
 * principal. Every movement is ledger-backed and idempotent.
 */
export async function topUpStake(userId: number, input: { positionId: number; amountMinor: number; idempotencyKey: string }) {
  const settings = await getStakeEarnSettings();
  if (!settings.topUpEnabled) throw new Error("Position top-ups are disabled by the administrator");
  return withConnection(async conn => {
    const key = idempotencyKey(input.idempotencyKey, userId);
    await conn.beginTransaction();
    try {
      const [prior] = await conn.query<any[]>(`SELECT resultJson FROM v5_idempotency_keys WHERE userId=? AND keyValue=? LIMIT 1 FOR UPDATE`, [userId, key]);
      if (prior.length) { await conn.commit(); return JSON.parse(prior[0].resultJson); }
      const [rows] = await conn.query<any[]>(`SELECT * FROM stake_positions WHERE id=? AND userId=? FOR UPDATE`, [input.positionId, userId]);
      const p = rows[0];
      if (!p || !["ACTIVE", "REWARD_ACCRUING"].includes(String(p.status))) throw new Error("This position cannot be topped up");
      const [productRows] = await conn.query<any[]>(`SELECT * FROM stake_products WHERE id=? LIMIT 1`, [p.productId]);
      const product = productRows[0];
      if (!product) throw new Error("Stake product not found");
      if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) throw new Error("Enter a positive top-up amount");
      const newPrincipal = Number(p.principalMinor) + input.amountMinor;
      if (Number(product.maxMinor) > 0 && newPrincipal > Number(product.maxMinor)) throw new Error("The topped-up total would exceed this product's maximum");
      const capacityMinor = Number((product as any).capacityMinor || 0);
      if (capacityMinor > 0) {
        const [[used]] = await conn.query<any[]>(`SELECT COALESCE(SUM(principalMinor),0) usedMinor FROM stake_positions WHERE productId=? AND status IN ${ACTIVE_POSITION_STATES}`, [product.id]);
        if (Number(used?.usedMinor || 0) + input.amountMinor > capacityMinor) throw new Error("This product has reached its configured capacity");
      }
      const [balanceRows] = await conn.query<any[]>(`SELECT * FROM customer_balances WHERE userId=? AND currency=? FOR UPDATE`, [userId, p.asset]);
      const balance = balanceRows[0];
      if (!balance || Number(balance.availableMinor) < input.amountMinor) throw new Error("Insufficient available wallet balance");
      const { rateBps } = effectiveRateFor(product, newPrincipal, settings);
      const reference = `stake-topup:${p.id}:${key.slice(-12)}`;
      await conn.execute(`INSERT INTO balance_ledger (userId,currency,amountMinor,entryType,reference,withdrawable) VALUES (?,?,?,?,?,false)`, [userId, p.asset, -input.amountMinor, "stake_topup", reference]);
      await conn.execute(`UPDATE customer_balances SET availableMinor=availableMinor-?, lockedMinor=lockedMinor+?, updatedAt=NOW() WHERE id=?`, [input.amountMinor, input.amountMinor, balance.id]);
      await conn.execute(`UPDATE stake_positions SET principalMinor=principalMinor+?, effectiveRateBps=?, updatedAt=NOW() WHERE id=?`, [input.amountMinor, rateBps, p.id]);
      await conn.execute(`INSERT INTO stake_transactions (transactionCode,userId,positionId,type,amountMinor,asset,status,ledgerReference,idempotencyKey) VALUES (?,?,?,?,?,?, 'COMPLETED', ?, ?)`, [`TX-${crypto.randomBytes(5).toString("hex").toUpperCase()}`, userId, p.id, "STAKE_TOPUP", input.amountMinor, p.asset, reference, key]);
      await conn.execute(`INSERT INTO stake_events (userId,positionId,eventType,previousState,newState,amountMinor,asset,metadataJson) VALUES (?,?,?,?,?,?,?,?)`, [userId, p.id, "position.topped_up", p.status, p.status, input.amountMinor, p.asset, JSON.stringify({ ledgerReference: reference, effectiveRateBps: rateBps, newPrincipalMinor: newPrincipal })]);
      await conn.execute(`INSERT INTO customer_notifications (userId,title,body,eventKey,category,priority) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE eventKey=VALUES(eventKey)`, [userId, "Stake & Earn top-up confirmed", `Position ${p.positionCode} was topped up by ${input.amountMinor} minor units of ${p.asset} and now earns ${(rateBps / 100).toFixed(2)}% APY.`, `u${userId}:stake-topup:${p.id}:${key.slice(-12)}`, "ledger_debit", "normal"]);
      const result = { positionId: p.id, status: p.status, addedMinor: input.amountMinor, principalMinor: newPrincipal, effectiveRateBps: rateBps, ledgerReference: reference };
      await conn.execute(`INSERT INTO v5_idempotency_keys (userId,keyValue,command,resultJson) VALUES (?,?,?,?)`, [userId, key, "stake.topUp", JSON.stringify(result)]);
      await conn.commit(); return result;
    } catch (e) { await conn.rollback(); throw e; }
  });
}

/** Change what happens to principal when a specific position matures. */
export async function setPositionMaturityAction(userId: number, positionId: number, maturityAction: "SETTLE" | "ROLLOVER") {
  if (maturityAction !== "SETTLE" && maturityAction !== "ROLLOVER") throw new Error("Maturity action must be SETTLE or ROLLOVER");
  return withConnection(async conn => {
    const [rows] = await conn.query<any[]>(`SELECT * FROM stake_positions WHERE id=? AND userId=? FOR UPDATE`, [positionId, userId]);
    const p = rows[0];
    if (!p) throw new Error("Position not found");
    if (!["ACTIVE", "REWARD_ACCRUING"].includes(String(p.status))) throw new Error("Only open positions can change their maturity action");
    await conn.execute(`UPDATE stake_positions SET maturityAction=?, updatedAt=NOW() WHERE id=?`, [maturityAction, positionId]);
    await conn.execute(`INSERT INTO stake_events (userId,positionId,eventType,previousState,newState,amountMinor,asset,metadataJson) VALUES (?,?,?,?,?,?,?,?)`, [userId, positionId, "position.maturity_action", String(p.status), String(p.status), 0, p.asset, JSON.stringify({ maturityAction })]);
    return { positionId, maturityAction };
  });
}

/** Create a savings goal targeting a specific product. */
export async function createStakeGoal(userId: number, input: { label: string; targetMinor: number; productId: number }) {
  const settings = await getStakeEarnSettings();
  if (!settings.goalsEnabled) throw new Error("Savings goals are disabled by the administrator");
  const label = String(input.label || "").trim().slice(0, 120);
  if (label.length < 2) throw new Error("Enter a goal name of at least 2 characters");
  if (!Number.isSafeInteger(input.targetMinor) || input.targetMinor <= 0) throw new Error("Enter a positive target amount");
  return withConnection(async conn => {
    const [productRows] = await conn.query<any[]>(`SELECT * FROM stake_products WHERE id=? LIMIT 1`, [input.productId]);
    const product = productRows[0];
    if (!product) throw new Error("Choose a valid stake product");
    const [result] = await conn.execute<any>(`INSERT INTO stake_goals (userId,label,targetMinor,productId,asset,status) VALUES (?,?,?,?,?, 'ACTIVE')`, [userId, label, input.targetMinor, product.id, product.asset]);
    return { id: Number(result.insertId), label, targetMinor: input.targetMinor, productId: Number(product.id), asset: String(product.asset), status: "ACTIVE", progressMinor: 0 };
  });
}

/** Archive (soft-delete) one of the customer's savings goals. */
export async function deleteStakeGoal(userId: number, goalId: number) {
  return withConnection(async conn => {
    const [result] = await conn.execute<any>(`UPDATE stake_goals SET status='ARCHIVED', updatedAt=NOW() WHERE id=? AND userId=?`, [goalId, userId]);
    if (!result.affectedRows) throw new Error("Goal not found");
    return { goalId, archived: true };
  });
}

/** Join the waitlist for a paused or sold-out product. */
export async function joinStakeWaitlist(userId: number, productId: number) {
  return withConnection(async conn => {
    const [productRows] = await conn.query<any[]>(`SELECT * FROM stake_products WHERE id=? LIMIT 1`, [productId]);
    if (!productRows[0]) throw new Error("Stake product not found");
    await conn.execute(`INSERT INTO stake_waitlist (productId,userId,status) VALUES (?,?, 'WAITING') ON DUPLICATE KEY UPDATE status='WAITING', updatedAt=NOW()`, [productId, userId]);
    return { productId, status: "WAITING" };
  });
}

/** Leave the waitlist for a product. */
export async function leaveStakeWaitlist(userId: number, productId: number) {
  return withConnection(async conn => {
    await conn.execute(`UPDATE stake_waitlist SET status='CANCELLED', updatedAt=NOW() WHERE productId=? AND userId=?`, [productId, userId]);
    return { productId, status: "CANCELLED" };
  });
}

export function projectStake(input: { amountMinor: number; annualRateBps: number; durationDays: number; compounding?: boolean }) {
  if (!Number.isFinite(input.amountMinor) || input.amountMinor <= 0) throw new Error("Amount must be positive");
  const reward = rewardFor(Math.floor(input.amountMinor), Math.max(0, input.annualRateBps), Math.max(1, input.durationDays));
  return { projectedRewardMinor: reward, projectedEndingMinor: Math.floor(input.amountMinor) + reward, estimatedFeesMinor: 0, isProjection: true };
}

export function __testRewardFor(principal: number, rateBps: number, days: number) { return rewardFor(principal, rateBps, days); }
