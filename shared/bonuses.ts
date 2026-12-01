// Shared contract for the customer-portal Bonus & Promo Code programme.
//
// Administrators mint bonus campaigns from the admin portal: each campaign is a
// professional-looking promo code a customer can redeem on the banner area of
// the customer rail. A campaign may be usable by every customer (universal) or
// exactly once (single use); it may grant a fixed credit amount or a percentage
// of an administrator-defined base; it may carry an expiry; and it may be minted
// in bulk.
//
// This module owns the normalisation, validation, code generation and the
// reward/eligibility arithmetic so the admin console, the server and the
// customer rail all agree on the exact same rules. It is deliberately free of
// any Node or database import so it can run in the browser too.

export const MAX_BONUS_CAMPAIGNS = 5000;
/** How many codes a single bulk-generation run may mint at once. */
export const MAX_BULK_BONUS_BATCH = 500;
export const MIN_BONUS_PERCENT_BPS = 1;
/** 10,000 basis points = 100%. */
export const MAX_BONUS_PERCENT_BPS = 10_000;
export const MAX_BONUS_CODE_LENGTH = 40;
export const MAX_BONUS_NAME_LENGTH = 160;
export const MAX_BONUS_DESCRIPTION_LENGTH = 600;
export const MAX_BONUS_BANNER_TEXT_LENGTH = 300;

/**
 * The campaign catalogue. `universal` and `single_use` are the two redemption
 * scopes the programme was asked for; the other nine are the distinct bonus
 * products this build ships with — the last seven are the new bonus ideas added
 * by this design (deposit match, referral, loyalty tier, milestone, cashback,
 * flash drop and seasonal campaigns).
 */
export const BONUS_CAMPAIGN_TYPES = [
  "universal",
  "single_use",
  "welcome",
  "voucher",
  "deposit_match",
  "referral",
  "loyalty_tier",
  "milestone",
  "cashback",
  "flash_drop",
  "seasonal",
] as const;

export type BonusCampaignType = (typeof BONUS_CAMPAIGN_TYPES)[number];

export type BonusCampaignTypeMeta = {
  label: string;
  detail: string;
  /** Short, professional prefix baked into generated codes for this type. */
  codePrefix: string;
  /** True for the seven brand-new bonus ideas contributed by this design. */
  newIdea: boolean;
  /** Default redemption scope for this type. */
  defaultScope: BonusRedemptionScope;
};

export const BONUS_TYPE_CATALOGUE: Record<BonusCampaignType, BonusCampaignTypeMeta> = {
  universal: { label: "Universal bonus", detail: "Every customer can redeem the same code, subject to a per-customer limit.", codePrefix: "WISE", newIdea: false, defaultScope: "universal" },
  single_use: { label: "Single-use bonus", detail: "The code can be redeemed only once, by the first customer who claims it.", codePrefix: "ONCE", newIdea: false, defaultScope: "single_use" },
  welcome: { label: "Welcome bonus", detail: "Onboarding reward for newly funded customers.", codePrefix: "HELLO", newIdea: false, defaultScope: "universal" },
  voucher: { label: "Gift voucher", detail: "A shareable gift code that can be handed to a customer.", codePrefix: "GIFT", newIdea: false, defaultScope: "single_use" },
  deposit_match: { label: "Deposit match", detail: "Matches a customer's funded balance — the code unlocks once the wallet holds the required minimum.", codePrefix: "MATCH", newIdea: true, defaultScope: "universal" },
  referral: { label: "Referral bonus", detail: "Rewards a referring customer once their invitee joins.", codePrefix: "REFER", newIdea: true, defaultScope: "universal" },
  loyalty_tier: { label: "Loyalty tier bonus", detail: "Reserved for customers whose funded balance has reached the configured tier threshold.", codePrefix: "LOYAL", newIdea: true, defaultScope: "universal" },
  milestone: { label: "Milestone reward", detail: "Acknowledges a completed account milestone.", codePrefix: "MILEST", newIdea: true, defaultScope: "single_use" },
  cashback: { label: "Trading cashback", detail: "Returns a share of trading activity back to the customer as credit.", codePrefix: "CASH", newIdea: true, defaultScope: "universal" },
  flash_drop: { label: "Flash drop", detail: "A limited-quantity, time-boxed drop that creates urgency.", codePrefix: "FLASH", newIdea: true, defaultScope: "single_use" },
  seasonal: { label: "Seasonal campaign", detail: "A themed holiday or seasonal promotion with its own scheduling window.", codePrefix: "SEASON", newIdea: true, defaultScope: "universal" },
};

export const BONUS_REDEMPTION_SCOPES = ["universal", "single_use"] as const;
export type BonusRedemptionScope = (typeof BONUS_REDEMPTION_SCOPES)[number];

export const BONUS_VALUE_TYPES = ["credit", "percentage"] as const;
export type BonusValueType = (typeof BONUS_VALUE_TYPES)[number];

/** Where a redeemed bonus lands: a non-withdrawable promotional bucket or the withdrawable balance. */
export const BONUS_CREDIT_BUCKETS = ["promotional", "available"] as const;
export type BonusCreditBucket = (typeof BONUS_CREDIT_BUCKETS)[number];

export type BonusCampaign = {
  id: number;
  code: string;
  name: string;
  description: string;
  bonusType: BonusCampaignType;
  redemptionScope: BonusRedemptionScope;
  valueType: BonusValueType;
  currency: string;
  valueMinor: number | null;
  valuePercentBps: number | null;
  percentageBaseMinor: number | null;
  maxCreditMinor: number | null;
  creditBucket: BonusCreditBucket;
  minBalanceMinor: number | null;
  perCustomerLimit: number;
  maxRedemptions: number | null;
  usedCount: number;
  startsAt: string | null;
  expiresAt: string | null;
  isActive: boolean;
  bannerText: string;
  batchId: string | null;
  batchLabel: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

/** The trimmed shape the customer portal is allowed to receive for one offer. */
export type BonusOffer = {
  id: number;
  code: string;
  name: string;
  description: string;
  bonusType: BonusCampaignType;
  valueType: BonusValueType;
  currency: string;
  /** The credit this code grants for a customer, in minor units, already capped. */
  creditMinor: number;
  creditBucket: BonusCreditBucket;
  minBalanceMinor: number;
  perCustomerLimit: number;
  /** Remaining global claims when the campaign is capped, otherwise null. */
  remainingRedemptions: number | null;
  expiresAt: string | null;
  bannerText: string;
  /** How many times the signed-in customer has already redeemed this code. */
  redeemedByCustomer: number;
  /** True when the customer may redeem this code right now. */
  redeemable: boolean;
  /** Why the code cannot be redeemed, if it cannot. */
  blockedReason: string | null;
};

export type BonusRedemptionRecord = {
  id: number;
  campaignId: number;
  code: string;
  userId: number;
  currency: string;
  creditedMinor: number;
  valueType: BonusValueType;
  creditBucket: BonusCreditBucket;
  createdAt: string | null;
  /** Customer display name, joined for the admin redemption ledger. */
  customerName?: string | null;
  customerEmail?: string | null;
};

export type BonusProgrammeSummary = {
  totalCampaigns: number;
  activeCampaigns: number;
  expiredCampaigns: number;
  totalRedemptions: number;
  totalCreditedMinor: number;
  byType: Array<{ type: BonusCampaignType; count: number }>;
};

// ---------------------------------------------------------------------------
// Promo-code generation
// ---------------------------------------------------------------------------

// A 32-character alphabet with the easily-confused glyphs (I, O, 0, 1) removed,
// so a code read aloud or typed from a screenshot stays unambiguous.
const BONUS_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function secureRandomIndexes(count: number): number[] {
  const bytes = new Uint8Array(count);
  const globalCrypto = globalThis.crypto;
  if (globalCrypto && typeof globalCrypto.getRandomValues === "function") {
    globalCrypto.getRandomValues(bytes);
    return Array.from(bytes, (value) => value % BONUS_CODE_ALPHABET.length);
  }
  // Deterministic-free fallback: only reached in a non-browser, non-Node test
  // shim. It still avoids ever returning a fixed code.
  return Array.from({ length: count }, () => Math.floor(Math.random() * BONUS_CODE_ALPHABET.length));
}

/**
 * A professional-looking promo code such as `GIFT-7K2Q-9XMP`: a type prefix
 * followed by two groups of four unambiguous characters. `extra` widens the
 * entropy when the caller wants an even rarer code.
 */
export function generateBonusCode(type: BonusCampaignType, extra = 0): string {
  const prefix = BONUS_TYPE_CATALOGUE[type]?.codePrefix ?? "WISE";
  const groupCount = 2 + Math.max(0, Math.min(2, Math.trunc(extra)));
  const groupLength = 4;
  const total = groupCount * groupLength;
  const indexes = secureRandomIndexes(total);
  const groups: string[] = [];
  for (let group = 0; group < groupCount; group += 1) {
    let chunk = "";
    for (let index = 0; index < groupLength; index += 1) {
      chunk += BONUS_CODE_ALPHABET[indexes[group * groupLength + index]];
    }
    groups.push(chunk);
  }
  return `${prefix}-${groups.join("-")}`;
}

/** Promote any free-text entry into the canonical upper-case, dash-grouped code. */
export function normalizeBonusCodeInput(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "-")
    .replace(/[^A-Z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, MAX_BONUS_CODE_LENGTH);
}

export function isValidBonusCodeFormat(value: string): boolean {
  return /^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(value) && value.length >= 4 && value.length <= MAX_BONUS_CODE_LENGTH;
}

// ---------------------------------------------------------------------------
// Normalisation + validation
// ---------------------------------------------------------------------------

function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, Math.round(numeric)));
}

function optionalNonNegativeInteger(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return null;
  const rounded = Math.round(numeric);
  return rounded < 0 ? null : rounded;
}

function optionalTimestamp(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(date.getTime())) return null;
  return date.toISOString();
}

export type NormalizedBonusCampaignInput = {
  id?: number;
  code: string;
  name: string;
  description: string;
  bonusType: BonusCampaignType;
  redemptionScope: BonusRedemptionScope;
  valueType: BonusValueType;
  currency: string;
  valueMinor: number | null;
  valuePercentBps: number | null;
  percentageBaseMinor: number | null;
  maxCreditMinor: number | null;
  creditBucket: BonusCreditBucket;
  minBalanceMinor: number | null;
  perCustomerLimit: number;
  maxRedemptions: number | null;
  startsAt: string | null;
  expiresAt: string | null;
  isActive: boolean;
  bannerText: string;
};

export function normalizeBonusCampaignInput(input: unknown): NormalizedBonusCampaignInput {
  const source = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const rawId = Number(source.id);
  const bonusType = BONUS_CAMPAIGN_TYPES.includes(source.bonusType as BonusCampaignType)
    ? (source.bonusType as BonusCampaignType)
    : "universal";
  const valueType = BONUS_VALUE_TYPES.includes(source.valueType as BonusValueType)
    ? (source.valueType as BonusValueType)
    : "credit";
  const redemptionScope = BONUS_REDEMPTION_SCOPES.includes(source.redemptionScope as BonusRedemptionScope)
    ? (source.redemptionScope as BonusRedemptionScope)
    : BONUS_TYPE_CATALOGUE[bonusType].defaultScope;
  const creditBucket = BONUS_CREDIT_BUCKETS.includes(source.creditBucket as BonusCreditBucket)
    ? (source.creditBucket as BonusCreditBucket)
    : "promotional";
  const maxRedemptionsRaw = optionalNonNegativeInteger(source.maxRedemptions);
  return {
    id: Number.isInteger(rawId) && rawId > 0 ? rawId : undefined,
    code: normalizeBonusCodeInput(source.code),
    name: String(source.name ?? "").trim().slice(0, MAX_BONUS_NAME_LENGTH),
    description: String(source.description ?? "").trim().slice(0, MAX_BONUS_DESCRIPTION_LENGTH),
    bonusType,
    redemptionScope: redemptionScope === "single_use" ? "single_use" : redemptionScope,
    valueType,
    currency: String(source.currency ?? "USD").trim().toUpperCase().slice(0, 12) || "USD",
    valueMinor: optionalNonNegativeInteger(source.valueMinor),
    valuePercentBps: valueType === "percentage" ? optionalNonNegativeInteger(source.valuePercentBps) : null,
    percentageBaseMinor: optionalNonNegativeInteger(source.percentageBaseMinor),
    maxCreditMinor: optionalNonNegativeInteger(source.maxCreditMinor),
    creditBucket,
    minBalanceMinor: optionalNonNegativeInteger(source.minBalanceMinor),
    perCustomerLimit: clampInteger(source.perCustomerLimit, 1, 1_000_000, 1),
    maxRedemptions: redemptionScope === "single_use" ? 1 : maxRedemptionsRaw,
    startsAt: optionalTimestamp(source.startsAt),
    expiresAt: optionalTimestamp(source.expiresAt),
    isActive: source.isActive === false ? false : true,
    bannerText: String(source.bannerText ?? "").trim().slice(0, MAX_BONUS_BANNER_TEXT_LENGTH),
  };
}

export function validateBonusCampaignInput(input: NormalizedBonusCampaignInput): string[] {
  const errors: string[] = [];
  if (!input.name) errors.push("Give the bonus a name.");
  if (!input.code) errors.push("Provide or generate a promo code.");
  else if (!isValidBonusCodeFormat(input.code)) errors.push("Promo codes may contain letters, numbers and dashes only, and must be at least 4 characters.");
  if (input.valueType === "credit") {
    if (!Number.isSafeInteger(input.valueMinor) || (input.valueMinor ?? 0) <= 0) {
      errors.push("Enter a positive credit amount for a fixed-credit bonus.");
    }
  } else {
    if (!Number.isSafeInteger(input.valuePercentBps) || (input.valuePercentBps ?? 0) < MIN_BONUS_PERCENT_BPS || (input.valuePercentBps ?? 0) > MAX_BONUS_PERCENT_BPS) {
      errors.push(`Enter a percentage between ${MIN_BONUS_PERCENT_BPS / 100}% and ${MAX_BONUS_PERCENT_BPS / 100}%.`);
    }
    if (!Number.isSafeInteger(input.percentageBaseMinor) || (input.percentageBaseMinor ?? 0) <= 0) {
      errors.push("Set the reference amount the percentage applies to.");
    }
  }
  if (input.startsAt && input.expiresAt && new Date(input.expiresAt).getTime() <= new Date(input.startsAt).getTime()) {
    errors.push("The expiry must be later than the start date.");
  }
  if (input.maxRedemptions !== null && input.maxRedemptions < 1) {
    errors.push("A capped bonus must allow at least one redemption.");
  }
  if (input.perCustomerLimit < 1) errors.push("The per-customer limit must be at least one.");
  return errors;
}

// ---------------------------------------------------------------------------
// Reward + eligibility arithmetic
// ---------------------------------------------------------------------------

/**
 * The credit a single redemption grants, in minor units. A fixed-credit bonus
 * returns its amount; a percentage bonus returns a bounded fraction of its
 * administrator-defined base, never exceeding the configured cap.
 */
export function computeBonusCreditMinor(input: {
  valueType: BonusValueType;
  valueMinor: number | null;
  valuePercentBps: number | null;
  percentageBaseMinor: number | null;
  maxCreditMinor: number | null;
}): number | null {
  if (input.valueType === "credit") {
    const amount = input.valueMinor ?? 0;
    if (!Number.isSafeInteger(amount) || amount <= 0) return null;
    return amount;
  }
  const bps = input.valuePercentBps ?? 0;
  const base = input.percentageBaseMinor ?? 0;
  if (!Number.isSafeInteger(bps) || bps < MIN_BONUS_PERCENT_BPS || bps > MAX_BONUS_PERCENT_BPS) return null;
  if (!Number.isSafeInteger(base) || base <= 0) return null;
  let credit = Math.round((base * bps) / 10_000);
  if (!Number.isSafeInteger(credit) || credit <= 0) return null;
  if (input.maxCreditMinor !== null && input.maxCreditMinor > 0) {
    credit = Math.min(credit, input.maxCreditMinor);
  }
  return credit > 0 ? credit : null;
}

export type BonusCampaignStatus = "inactive" | "scheduled" | "active" | "expired" | "exhausted";

/** The live state of a campaign derived from the wall clock and its claim count. */
export function resolveBonusCampaignStatus(
  campaign: Pick<BonusCampaign, "isActive" | "startsAt" | "expiresAt" | "maxRedemptions" | "usedCount">,
  nowMilliseconds: number = Date.now(),
): BonusCampaignStatus {
  if (!campaign.isActive) return "inactive";
  if (campaign.startsAt && nowMilliseconds < new Date(campaign.startsAt).getTime()) return "scheduled";
  if (campaign.expiresAt && nowMilliseconds >= new Date(campaign.expiresAt).getTime()) return "expired";
  if (campaign.maxRedemptions !== null && campaign.usedCount >= campaign.maxRedemptions) return "exhausted";
  return "active";
}

export function bonusRemainingRedemptions(
  campaign: Pick<BonusCampaign, "maxRedemptions" | "usedCount">,
): number | null {
  if (campaign.maxRedemptions === null) return null;
  return Math.max(0, campaign.maxRedemptions - campaign.usedCount);
}

/**
 * Whether a customer may redeem a campaign right now, and if not, the
 * customer-facing reason. Balance gating reads the customer's funded balance in
 * the campaign currency; every other rule is derived from the campaign itself.
 */
export function evaluateBonusEligibility(input: {
  campaign: Pick<BonusCampaign, "isActive" | "startsAt" | "expiresAt" | "maxRedemptions" | "usedCount" | "perCustomerLimit" | "minBalanceMinor" | "currency">;
  customerRedeemedCount: number;
  customerBalanceMinor: number;
  nowMilliseconds?: number;
}): { redeemable: boolean; blockedReason: string | null } {
  const now = input.nowMilliseconds ?? Date.now();
  const campaign = input.campaign;
  if (!campaign.isActive) return { redeemable: false, blockedReason: "This bonus is currently paused." };
  if (campaign.startsAt && now < new Date(campaign.startsAt).getTime()) {
    return { redeemable: false, blockedReason: "This bonus has not opened yet." };
  }
  if (campaign.expiresAt && now >= new Date(campaign.expiresAt).getTime()) {
    return { redeemable: false, blockedReason: "This bonus has expired." };
  }
  if (campaign.maxRedemptions !== null && campaign.usedCount >= campaign.maxRedemptions) {
    return { redeemable: false, blockedReason: "This bonus has been fully claimed." };
  }
  if (input.customerRedeemedCount >= campaign.perCustomerLimit) {
    return { redeemable: false, blockedReason: "You have already redeemed this bonus." };
  }
  if (campaign.minBalanceMinor !== null && campaign.minBalanceMinor > 0 && input.customerBalanceMinor < campaign.minBalanceMinor) {
    return { redeemable: false, blockedReason: `Fund your ${campaign.currency} wallet to the required minimum to unlock this bonus.` };
  }
  return { redeemable: true, blockedReason: null };
}

// ---------------------------------------------------------------------------
// Banner policy + customer feed
// ---------------------------------------------------------------------------

/** The singleton policy that controls the customer-facing bonus banner. */
export type BonusSettings = {
  enabled: boolean;
  headline: string;
  subheading: string;
  /** Reveal each claimable code on the banner instead of requiring a manual entry. */
  revealCodes: boolean;
};

export const BONUS_SETTINGS_KEY = "customer.bonuses";

export const DEFAULT_BONUS_SETTINGS: BonusSettings = {
  enabled: true,
  headline: "Your bonus rewards",
  subheading: "Claim the bonuses you have unlocked. Codes are unique and time-limited.",
  revealCodes: true,
};

export function normalizeBonusSettings(input: unknown): BonusSettings {
  const source = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  return {
    enabled: source.enabled === false ? false : true,
    headline: String(source.headline ?? DEFAULT_BONUS_SETTINGS.headline).trim().slice(0, 120) || DEFAULT_BONUS_SETTINGS.headline,
    subheading: String(source.subheading ?? DEFAULT_BONUS_SETTINGS.subheading).trim().slice(0, 240) || DEFAULT_BONUS_SETTINGS.subheading,
    revealCodes: source.revealCodes === false ? false : true,
  };
}

export function validateBonusSettings(settings: BonusSettings): string[] {
  const errors: string[] = [];
  if (!settings.headline) errors.push("Give the bonus banner a headline.");
  return errors;
}

/** The trimmed, per-customer feed rendered on the customer rail. */
export type BonusFeed = {
  enabled: boolean;
  headline: string;
  subheading: string;
  revealCodes: boolean;
  offers: BonusOffer[];
  redemptions: BonusRedemptionRecord[];
  creditedThisCustomer: Array<{ currency: string; amountMinor: number }>;
};
