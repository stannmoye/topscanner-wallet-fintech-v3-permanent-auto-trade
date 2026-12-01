import { z } from "zod";
import {
  BONUS_CAMPAIGN_TYPES,
  BONUS_CREDIT_BUCKETS,
  BONUS_REDEMPTION_SCOPES,
  BONUS_SETTINGS_KEY,
  BONUS_TYPE_CATALOGUE,
  BONUS_VALUE_TYPES,
  DEFAULT_BONUS_SETTINGS,
  MAX_BONUS_CAMPAIGNS,
  MAX_BULK_BONUS_BATCH,
  bonusRemainingRedemptions,
  computeBonusCreditMinor,
  evaluateBonusEligibility,
  generateBonusCode,
  normalizeBonusCampaignInput,
  normalizeBonusSettings,
  resolveBonusCampaignStatus,
  validateBonusCampaignInput,
  validateBonusSettings,
  type BonusCampaign,
  type BonusCampaignType,
  type BonusCreditBucket,
  type BonusFeed,
  type BonusOffer,
  type BonusRedemptionRecord,
  type BonusRedemptionScope,
  type BonusSettings,
  type BonusValueType,
} from "../shared/bonuses";
import {
  bonusCodeExists,
  bulkSaveBonusCampaigns,
  deleteBonusCampaignById,
  findBonusCampaignByCode,
  getAppSetting,
  getCustomerFundedBalanceMinor,
  listBonusCampaigns,
  listBonusRedemptions,
  listCustomerBonusRedemptions,
  redeemBonusCampaign,
  saveBonusCampaign,
  setAppSetting,
  type BonusCampaignRecord,
  type BonusCampaignWrite,
} from "./db";

const campaignTypeSchema = z.enum(BONUS_CAMPAIGN_TYPES as unknown as [BonusCampaignType, ...BonusCampaignType[]]);
const redemptionScopeSchema = z.enum(BONUS_REDEMPTION_SCOPES as unknown as [BonusRedemptionScope, ...BonusRedemptionScope[]]);
const valueTypeSchema = z.enum(BONUS_VALUE_TYPES as unknown as [BonusValueType, ...BonusValueType[]]);
const creditBucketSchema = z.enum(BONUS_CREDIT_BUCKETS as unknown as [BonusCreditBucket, ...BonusCreditBucket[]]);

const optionalMinor = z.number().int().nonnegative().nullable().optional();

export const bonusSettingsInput = z.object({
  enabled: z.boolean(),
  headline: z.string().trim().min(1).max(120),
  subheading: z.string().trim().max(240).optional().default(""),
  revealCodes: z.boolean().optional().default(true),
}).strict();

const campaignSpecShape = {
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(600).optional().default(""),
  bonusType: campaignTypeSchema,
  redemptionScope: redemptionScopeSchema.optional(),
  valueType: valueTypeSchema,
  currency: z.string().trim().min(1).max(12).optional().default("USD"),
  valueMinor: optionalMinor,
  valuePercentBps: optionalMinor,
  percentageBaseMinor: optionalMinor,
  maxCreditMinor: optionalMinor,
  creditBucket: creditBucketSchema.optional(),
  minBalanceMinor: optionalMinor,
  perCustomerLimit: z.number().int().min(1).max(1_000_000).optional(),
  maxRedemptions: z.number().int().min(1).max(10_000_000).nullable().optional(),
  startsAt: z.string().trim().max(40).nullable().optional(),
  expiresAt: z.string().trim().max(40).nullable().optional(),
  isActive: z.boolean().optional(),
  bannerText: z.string().trim().max(300).optional().default(""),
};

export const bonusCampaignInput = z.object({
  id: z.number().int().positive().optional(),
  code: z.string().trim().max(40).optional().default(""),
  ...campaignSpecShape,
}).strict();

export const bonusBulkInput = z.object({
  count: z.number().int().min(1).max(MAX_BULK_BONUS_BATCH),
  batchLabel: z.string().trim().max(120).optional().default(""),
  ...campaignSpecShape,
}).strict();

export const bonusRedeemInput = z.object({
  code: z.string().trim().min(1).max(40),
  idempotencyKey: z.string().trim().min(8).max(160),
}).strict();

export type BonusAdminState = {
  settings: BonusSettings;
  campaigns: BonusCampaign[];
  redemptions: Array<BonusRedemptionRecord & { customerName?: string | null; customerEmail?: string | null }>;
  summary: {
    totalCampaigns: number;
    activeCampaigns: number;
    expiredCampaigns: number;
    totalRedemptions: number;
    totalCreditedMinor: number;
    byType: Array<{ type: BonusCampaignType; count: number }>;
  };
  typeCatalogue: typeof BONUS_TYPE_CATALOGUE;
  maxCampaigns: number;
  maxBulkBatch: number;
};

async function readBonusSettings(): Promise<BonusSettings> {
  const raw = await getAppSetting(BONUS_SETTINGS_KEY);
  if (!raw) return normalizeBonusSettings(DEFAULT_BONUS_SETTINGS);
  try {
    return normalizeBonusSettings(JSON.parse(raw));
  } catch {
    // A malformed policy row must never break the customer rail or the admin console.
    return normalizeBonusSettings(DEFAULT_BONUS_SETTINGS);
  }
}

function toCampaignType(value: string): BonusCampaignType {
  return (BONUS_CAMPAIGN_TYPES as readonly string[]).includes(value) ? (value as BonusCampaignType) : "universal";
}

/** Widen a database row into the shared contract, clamping every enum field. */
function toBonusCampaign(row: BonusCampaignRecord): BonusCampaign {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    bonusType: toCampaignType(row.bonusType),
    redemptionScope: (BONUS_REDEMPTION_SCOPES as readonly string[]).includes(row.redemptionScope)
      ? (row.redemptionScope as BonusRedemptionScope)
      : "universal",
    valueType: (BONUS_VALUE_TYPES as readonly string[]).includes(row.valueType)
      ? (row.valueType as BonusValueType)
      : "credit",
    currency: row.currency,
    valueMinor: row.valueMinor,
    valuePercentBps: row.valuePercentBps,
    percentageBaseMinor: row.percentageBaseMinor,
    maxCreditMinor: row.maxCreditMinor,
    creditBucket: (BONUS_CREDIT_BUCKETS as readonly string[]).includes(row.creditBucket)
      ? (row.creditBucket as BonusCreditBucket)
      : "promotional",
    minBalanceMinor: row.minBalanceMinor,
    perCustomerLimit: row.perCustomerLimit,
    maxRedemptions: row.maxRedemptions,
    usedCount: row.usedCount,
    startsAt: row.startsAt,
    expiresAt: row.expiresAt,
    isActive: row.isActive,
    bannerText: row.bannerText,
    batchId: row.batchId,
    batchLabel: row.batchLabel,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toRedemptionRecord(row: {
  id: number; campaignId: number; code: string; userId: number; currency: string;
  creditedMinor: number; valueType: string; creditBucket: string; createdAt: string | null;
  customerName?: string | null; customerEmail?: string | null;
}): BonusRedemptionRecord & { customerName?: string | null; customerEmail?: string | null } {
  return {
    id: row.id,
    campaignId: row.campaignId,
    code: row.code,
    userId: row.userId,
    currency: row.currency,
    creditedMinor: row.creditedMinor,
    valueType: (BONUS_VALUE_TYPES as readonly string[]).includes(row.valueType) ? (row.valueType as BonusValueType) : "credit",
    creditBucket: (BONUS_CREDIT_BUCKETS as readonly string[]).includes(row.creditBucket) ? (row.creditBucket as BonusCreditBucket) : "promotional",
    createdAt: row.createdAt,
    customerName: row.customerName ?? null,
    customerEmail: row.customerEmail ?? null,
  };
}

export async function getAdminBonusState(): Promise<BonusAdminState> {
  const [settings, rawCampaigns, redemptions] = await Promise.all([
    readBonusSettings(),
    listBonusCampaigns(),
    listBonusRedemptions(300),
  ]);
  const campaigns = rawCampaigns.map(toBonusCampaign);
  const now = Date.now();
  let activeCampaigns = 0;
  let expiredCampaigns = 0;
  const typeCounts = new Map<BonusCampaignType, number>();
  for (const campaign of campaigns) {
    typeCounts.set(campaign.bonusType, (typeCounts.get(campaign.bonusType) ?? 0) + 1);
    const status = resolveBonusCampaignStatus(campaign, now);
    if (status === "active") activeCampaigns += 1;
    else if (status === "expired") expiredCampaigns += 1;
  }
  const totalCreditedMinor = redemptions.reduce((sum, row) => sum + Number(row.creditedMinor || 0), 0);
  return {
    settings,
    campaigns,
    redemptions: redemptions.map(toRedemptionRecord),
    summary: {
      totalCampaigns: campaigns.length,
      activeCampaigns,
      expiredCampaigns,
      totalRedemptions: redemptions.length,
      totalCreditedMinor,
      byType: (BONUS_CAMPAIGN_TYPES as readonly BonusCampaignType[]).map((type) => ({ type, count: typeCounts.get(type) ?? 0 })),
    },
    typeCatalogue: BONUS_TYPE_CATALOGUE,
    maxCampaigns: MAX_BONUS_CAMPAIGNS,
    maxBulkBatch: MAX_BULK_BONUS_BATCH,
  };
}

export async function saveAdminBonusSettings(updatedBy: number, value: unknown): Promise<BonusSettings> {
  const parsed = bonusSettingsInput.parse(value);
  const settings = normalizeBonusSettings(parsed);
  const errors = validateBonusSettings(settings);
  if (errors.length) throw new Error(errors[0]);
  await setAppSetting(BONUS_SETTINGS_KEY, JSON.stringify(settings), updatedBy);
  return settings;
}

/** Generate one unused, professional promo code for the given type. */
export async function previewAdminBonusCode(value: unknown): Promise<{ code: string }> {
  const type = campaignTypeSchema.parse((value as { bonusType?: unknown })?.bonusType);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = generateBonusCode(type, attempt > 4 ? 1 : 0);
    if (!(await bonusCodeExists(code))) return { code };
  }
  return { code: generateBonusCode(type, 2) };
}

async function resolveUniqueCode(type: BonusCampaignType, taken: Set<string>): Promise<string> {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const code = generateBonusCode(type, attempt > 7 ? 1 : 0);
    if (!taken.has(code) && !(await bonusCodeExists(code))) return code;
  }
  // Extremely unlikely fallback: widen the entropy so a code is always minted.
  return generateBonusCode(type, 2) + "-" + Date.now().toString(36).toUpperCase().slice(-3);
}

export async function saveAdminBonusCampaign(updatedBy: number, value: unknown): Promise<BonusCampaignRecord> {
  const parsed = bonusCampaignInput.parse(value);
  const normalized = normalizeBonusCampaignInput(parsed);
  const errors = validateBonusCampaignInput(normalized);
  if (errors.length) throw new Error(errors[0]);
  if (!normalized.id) {
    const existing = await listBonusCampaigns();
    if (existing.length >= MAX_BONUS_CAMPAIGNS) {
      throw new Error(`You can store up to ${MAX_BONUS_CAMPAIGNS} bonus codes. Delete one before adding another.`);
    }
  }
  // An administrator may type a code or ask the server to mint one.
  let code = normalized.code;
  if (!code) code = await resolveUniqueCode(normalized.bonusType, new Set());
  else if (!normalized.id && await bonusCodeExists(code)) throw new Error("That promo code is already in use. Pick another or clear it to auto-generate one.");
  const write: BonusCampaignWrite = {
    id: normalized.id,
    code,
    name: normalized.name,
    description: normalized.description,
    bonusType: normalized.bonusType,
    redemptionScope: normalized.redemptionScope,
    valueType: normalized.valueType,
    currency: normalized.currency,
    valueMinor: normalized.valueMinor,
    valuePercentBps: normalized.valuePercentBps,
    percentageBaseMinor: normalized.percentageBaseMinor,
    maxCreditMinor: normalized.maxCreditMinor,
    creditBucket: normalized.creditBucket,
    minBalanceMinor: normalized.minBalanceMinor,
    perCustomerLimit: normalized.perCustomerLimit,
    maxRedemptions: normalized.maxRedemptions,
    startsAt: normalized.startsAt,
    expiresAt: normalized.expiresAt,
    isActive: normalized.isActive,
    bannerText: normalized.bannerText,
  };
  return saveBonusCampaign({ ...write, updatedBy });
}

export async function removeAdminBonusCampaign(id: number): Promise<{ id: number; deleted: boolean }> {
  const deleted = await deleteBonusCampaignById(id);
  if (!deleted) throw new Error("That bonus no longer exists. Refresh and try again.");
  return { id, deleted };
}

/** Mint many distinct promo codes for one campaign spec in a single audited batch. */
export async function generateAdminBulkBonuses(updatedBy: number, value: unknown): Promise<{ batchId: string; batchLabel: string; count: number; codes: string[] }> {
  const parsed = bonusBulkInput.parse(value);
  const normalized = normalizeBonusCampaignInput({ ...parsed, code: "TEMP" });
  const errors = validateBonusCampaignInput(normalized);
  if (errors.length) throw new Error(errors[0]);
  const existing = await listBonusCampaigns();
  if (existing.length + parsed.count > MAX_BONUS_CAMPAIGNS) {
    throw new Error(`That batch would exceed the ${MAX_BONUS_CAMPAIGNS}-code storage limit. Reduce the batch size or delete existing codes.`);
  }
  const taken = new Set<string>();
  const rows: BonusCampaignWrite[] = [];
  for (let index = 0; index < parsed.count; index += 1) {
    const code = await resolveUniqueCode(normalized.bonusType, taken);
    taken.add(code);
    rows.push({
      code,
      name: normalized.name,
      description: normalized.description,
      bonusType: normalized.bonusType,
      // A bulk run is a stack of independent codes; each is claimed once unless the admin opts into a universal code.
      redemptionScope: parsed.redemptionScope ?? "single_use",
      valueType: normalized.valueType,
      currency: normalized.currency,
      valueMinor: normalized.valueMinor,
      valuePercentBps: normalized.valuePercentBps,
      percentageBaseMinor: normalized.percentageBaseMinor,
      maxCreditMinor: normalized.maxCreditMinor,
      creditBucket: normalized.creditBucket,
      minBalanceMinor: normalized.minBalanceMinor,
      perCustomerLimit: normalized.perCustomerLimit,
      maxRedemptions: parsed.maxRedemptions ?? 1,
      startsAt: normalized.startsAt,
      expiresAt: normalized.expiresAt,
      isActive: normalized.isActive,
      bannerText: normalized.bannerText,
    });
  }
  const batchId = `batch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const batchLabel = parsed.batchLabel || normalized.name;
  const created = await bulkSaveBonusCampaigns(
    rows.map((row) => ({ ...row, batchId, batchLabel })),
    updatedBy,
  );
  return { batchId, batchLabel, count: created.length, codes: created.map((row) => row.code) };
}

export async function getCustomerBonuses(userId: number): Promise<BonusFeed> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("A valid customer account is required.");
  const settings = await readBonusSettings();
  const redemptions = (await listCustomerBonusRedemptions(userId)).map(toRedemptionRecord);
  const credited = new Map<string, number>();
  for (const row of redemptions) {
    credited.set(row.currency, (credited.get(row.currency) ?? 0) + Number(row.creditedMinor || 0));
  }
  const creditedThisCustomer = Array.from(credited.entries()).map(([currency, amountMinor]) => ({ currency, amountMinor }));
  if (!settings.enabled) {
    return { ...settings, offers: [], redemptions, creditedThisCustomer };
  }
  const campaigns = (await listBonusCampaigns()).map(toBonusCampaign);
  const now = Date.now();
  const candidates = campaigns.filter((campaign) => {
    const status = resolveBonusCampaignStatus(campaign, now);
    return status === "active" || status === "scheduled";
  });
  const currencies = Array.from(new Set(candidates.map((campaign) => campaign.currency)));
  const balanceByCurrency = new Map<string, number>();
  for (const currency of currencies) {
    balanceByCurrency.set(currency, await getCustomerFundedBalanceMinor(userId, currency));
  }
  const redeemedByCampaign = new Map<number, number>();
  for (const row of redemptions) {
    redeemedByCampaign.set(row.campaignId, (redeemedByCampaign.get(row.campaignId) ?? 0) + 1);
  }
  const offers: BonusOffer[] = candidates.map((campaign) => {
    const type = toCampaignType(campaign.bonusType);
    const creditMinor = computeBonusCreditMinor({
      valueType: campaign.valueType as BonusValueType,
      valueMinor: campaign.valueMinor,
      valuePercentBps: campaign.valuePercentBps,
      percentageBaseMinor: campaign.percentageBaseMinor,
      maxCreditMinor: campaign.maxCreditMinor,
    }) ?? 0;
    const redeemedByCustomer = redeemedByCampaign.get(campaign.id) ?? 0;
    const eligibility = evaluateBonusEligibility({
      campaign: {
        isActive: campaign.isActive,
        startsAt: campaign.startsAt,
        expiresAt: campaign.expiresAt,
        maxRedemptions: campaign.maxRedemptions,
        usedCount: campaign.usedCount,
        perCustomerLimit: campaign.perCustomerLimit,
        minBalanceMinor: campaign.minBalanceMinor,
        currency: campaign.currency,
      },
      customerRedeemedCount: redeemedByCustomer,
      customerBalanceMinor: balanceByCurrency.get(campaign.currency) ?? 0,
      nowMilliseconds: now,
    });
    return {
      id: campaign.id,
      code: campaign.code,
      name: campaign.name,
      description: campaign.description,
      bonusType: type,
      valueType: campaign.valueType as BonusValueType,
      currency: campaign.currency,
      creditMinor,
      creditBucket: campaign.creditBucket as BonusCreditBucket,
      minBalanceMinor: campaign.minBalanceMinor ?? 0,
      perCustomerLimit: campaign.perCustomerLimit,
      remainingRedemptions: bonusRemainingRedemptions(campaign),
      expiresAt: campaign.expiresAt,
      bannerText: campaign.bannerText,
      redeemedByCustomer,
      redeemable: eligibility.redeemable,
      blockedReason: eligibility.blockedReason,
    };
  });
  offers.sort((a, b) => {
    if (a.redeemable !== b.redeemable) return a.redeemable ? -1 : 1;
    const aExpiry = a.expiresAt ? new Date(a.expiresAt).getTime() : Number.POSITIVE_INFINITY;
    const bExpiry = b.expiresAt ? new Date(b.expiresAt).getTime() : Number.POSITIVE_INFINITY;
    return aExpiry - bExpiry;
  });
  return { ...settings, offers, redemptions, creditedThisCustomer };
}

export async function redeemCustomerBonus(
  userId: number,
  value: unknown,
): Promise<{ success: true; code: string; currency: string; creditedMinor: number; creditBucket: string; idempotentReplay?: boolean }> {
  const parsed = bonusRedeemInput.parse(value);
  const campaign = await findBonusCampaignByCode(parsed.code);
  if (!campaign) throw new Error("That promo code is not valid.");
  const creditMinor = computeBonusCreditMinor({
    valueType: campaign.valueType as BonusValueType,
    valueMinor: campaign.valueMinor,
    valuePercentBps: campaign.valuePercentBps,
    percentageBaseMinor: campaign.percentageBaseMinor,
    maxCreditMinor: campaign.maxCreditMinor,
  });
  if (!creditMinor) throw new Error("This bonus is misconfigured and cannot be redeemed. Contact support.");
  const result = await redeemBonusCampaign({
    userId,
    code: campaign.code,
    idempotencyKey: parsed.idempotencyKey,
    campaignId: campaign.id,
    creditMinor,
  });
  return {
    success: true,
    code: result.code,
    currency: result.currency,
    creditedMinor: result.creditedMinor,
    creditBucket: result.creditBucket,
    idempotentReplay: result.idempotentReplay,
  };
}
