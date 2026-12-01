import { describe, expect, it } from "vitest";
import {
  BONUS_CAMPAIGN_TYPES,
  BONUS_SETTINGS_KEY,
  BONUS_TYPE_CATALOGUE,
  DEFAULT_BONUS_SETTINGS,
  MAX_BONUS_CAMPAIGNS,
  MAX_BONUS_CODE_LENGTH,
  MAX_BONUS_PERCENT_BPS,
  MAX_BULK_BONUS_BATCH,
  MIN_BONUS_PERCENT_BPS,
  bonusRemainingRedemptions,
  computeBonusCreditMinor,
  evaluateBonusEligibility,
  generateBonusCode,
  isValidBonusCodeFormat,
  normalizeBonusCampaignInput,
  normalizeBonusCodeInput,
  normalizeBonusSettings,
  resolveBonusCampaignStatus,
  validateBonusCampaignInput,
  validateBonusSettings,
  type BonusCampaign,
} from "../shared/bonuses";

describe("bonus programme contract", () => {
  it("ships eleven campaign types, seven of which are the new bonus ideas", () => {
    expect(BONUS_CAMPAIGN_TYPES).toHaveLength(11);
    const newIdeas = BONUS_CAMPAIGN_TYPES.filter((type) => BONUS_TYPE_CATALOGUE[type].newIdea);
    expect(newIdeas).toEqual(["deposit_match", "referral", "loyalty_tier", "milestone", "cashback", "flash_drop", "seasonal"]);
    expect(newIdeas).toHaveLength(7);
    // universal + single_use are the two requested scopes; welcome + voucher are the standard extras.
    expect(BONUS_TYPE_CATALOGUE.universal.defaultScope).toBe("universal");
    expect(BONUS_TYPE_CATALOGUE.single_use.defaultScope).toBe("single_use");
  });

  it("gives every type a distinct professional prefix", () => {
    const prefixes = BONUS_CAMPAIGN_TYPES.map((type) => BONUS_TYPE_CATALOGUE[type].codePrefix);
    expect(new Set(prefixes).size).toBe(prefixes.length);
    expect(BONUS_TYPE_CATALOGUE.universal.codePrefix).toBe("WISE");
    expect(BONUS_TYPE_CATALOGUE.single_use.codePrefix).toBe("ONCE");
  });

  it("generates a prefixed, dash-grouped, unambiguous promo code", () => {
    const code = generateBonusCode("voucher");
    expect(code.startsWith("GIFT-")).toBe(true);
    // Two groups of four by default.
    expect(code).toMatch(/^GIFT-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    // The random groups avoid the ambiguous glyphs I, O, 0 and 1.
    const randomPart = code.slice("GIFT-".length);
    expect(randomPart).not.toMatch(/[IO01]/);
    expect(isValidBonusCodeFormat(code)).toBe(true);
  });

  it("widens the entropy when asked and stays unique across many draws", () => {
    expect(generateBonusCode("welcome", 1)).toMatch(/^HELLO-(?:[A-Z2-9]{4}-){2}[A-Z2-9]{4}$/);
    expect(generateBonusCode("referral", 2)).toMatch(/^REFER-(?:[A-Z2-9]{4}-){3}[A-Z2-9]{4}$/);
    const drawn = new Set(Array.from({ length: 200 }, () => generateBonusCode("universal")));
    expect(drawn.size).toBe(200);
  });

  it("normalises free-typed codes into the canonical upper-case form", () => {
    expect(normalizeBonusCodeInput("  gift 7k2q-9xmp ")).toBe("GIFT-7K2Q-9XMP");
    expect(normalizeBonusCodeInput("hello--new--2026")).toBe("HELLO-NEW-2026");
    expect(normalizeBonusCodeInput("--edge--")).toBe("EDGE");
    expect(normalizeBonusCodeInput("bad!@#$characters")).toBe("BADCHARACTERS");
    expect(normalizeBonusCodeInput(null)).toBe("");
    expect(normalizeBonusCodeInput("x".repeat(80)).length).toBe(MAX_BONUS_CODE_LENGTH);
  });

  it("rejects malformed code formats", () => {
    expect(isValidBonusCodeFormat("WISE")).toBe(true);
    expect(isValidBonusCodeFormat("WISE-7K2Q-9XMP")).toBe(true);
    expect(isValidBonusCodeFormat("ABC")).toBe(false);
    expect(isValidBonusCodeFormat("has space")).toBe(false);
    expect(isValidBonusCodeFormat("-LEADING")).toBe(false);
    expect(isValidBonusCodeFormat("TRAILING-")).toBe(false);
  });

  it("clamps a campaign spec into the allowed envelope", () => {
    const normalized = normalizeBonusCampaignInput({
      bonusType: "not-a-real-type",
      valueType: "percentage",
      redemptionScope: "made-up",
      creditBucket: "somewhere",
      perCustomerLimit: 9_999_999,
      valuePercentBps: 999_999,
    });
    expect(normalized.bonusType).toBe("universal");
    expect(normalized.redemptionScope).toBe("universal");
    expect(normalized.creditBucket).toBe("promotional");
    expect(normalized.perCustomerLimit).toBe(1_000_000);
  });

  it("forces a single-use campaign to a one-claim cap", () => {
    const normalized = normalizeBonusCampaignInput({ bonusType: "voucher", valueType: "credit", valueMinor: 500, redemptionScope: "single_use", maxRedemptions: 50 });
    expect(normalized.redemptionScope).toBe("single_use");
    expect(normalized.maxRedemptions).toBe(1);
  });

  it("keeps a percentage bonus percent-only and a credit bonus amount-only", () => {
    const percentage = normalizeBonusCampaignInput({ valueType: "percentage", valuePercentBps: 500, valueMinor: 9_999 });
    expect(percentage.valueType).toBe("percentage");
    expect(percentage.valueMinor).toBe(9_999);
    const credit = normalizeBonusCampaignInput({ valueType: "credit", valuePercentBps: 500 });
    expect(credit.valuePercentBps).toBeNull();
  });

  it("requires a name, a code and a well-formed reward", () => {
    const blank = normalizeBonusCampaignInput({ valueType: "credit" });
    const blankErrors = validateBonusCampaignInput(blank);
    expect(blankErrors).toContain("Give the bonus a name.");
    expect(blankErrors).toContain("Provide or generate a promo code.");

    const percentNoBase = validateBonusCampaignInput(normalizeBonusCampaignInput({ name: "Capped", code: "CAP-1", valueType: "percentage", valuePercentBps: 250 }));
    expect(percentNoBase.some((error) => error.includes("reference amount"))).toBe(true);

    const good = normalizeBonusCampaignInput({ name: "Welcome credit", code: "WISE-7K2Q", valueType: "credit", valueMinor: 1_000 });
    expect(validateBonusCampaignInput(good)).toEqual([]);
  });

  it("flags an expiry that is not after the start", () => {
    const bad = normalizeBonusCampaignInput({
      name: "Windowed",
      code: "WIN-1",
      valueType: "credit",
      valueMinor: 100,
      startsAt: "2026-06-01T00:00:00.000Z",
      expiresAt: "2026-05-01T00:00:00.000Z",
    });
    expect(validateBonusCampaignInput(bad).some((error) => error.includes("expiry must be later"))).toBe(true);
  });

  it("computes a fixed-credit reward and ignores the wrong value type", () => {
    expect(computeBonusCreditMinor({ valueType: "credit", valueMinor: 2_500, valuePercentBps: null, percentageBaseMinor: null, maxCreditMinor: null })).toBe(2_500);
    expect(computeBonusCreditMinor({ valueType: "credit", valueMinor: 0, valuePercentBps: null, percentageBaseMinor: null, maxCreditMinor: null })).toBeNull();
    expect(computeBonusCreditMinor({ valueType: "credit", valueMinor: -5, valuePercentBps: null, percentageBaseMinor: null, maxCreditMinor: null })).toBeNull();
  });

  it("computes a bounded percentage reward and applies the cap", () => {
    // 12.5% of 100.00 (10,000 minor) = 1,250 minor.
    expect(computeBonusCreditMinor({ valueType: "percentage", valueMinor: null, valuePercentBps: 1_250, percentageBaseMinor: 10_000, maxCreditMinor: null })).toBe(1_250);
    // The cap wins when the fraction is larger.
    expect(computeBonusCreditMinor({ valueType: "percentage", valueMinor: null, valuePercentBps: 5_000, percentageBaseMinor: 1_000_000, maxCreditMinor: 20_000 })).toBe(20_000);
    // Out-of-range percentage and missing base both fail closed.
    expect(computeBonusCreditMinor({ valueType: "percentage", valueMinor: null, valuePercentBps: MAX_BONUS_PERCENT_BPS + 1, percentageBaseMinor: 10_000, maxCreditMinor: null })).toBeNull();
    expect(computeBonusCreditMinor({ valueType: "percentage", valueMinor: null, valuePercentBps: MIN_BONUS_PERCENT_BPS - 1, percentageBaseMinor: 10_000, maxCreditMinor: null })).toBeNull();
    expect(computeBonusCreditMinor({ valueType: "percentage", valueMinor: null, valuePercentBps: 500, percentageBaseMinor: null, maxCreditMinor: null })).toBeNull();
  });

  it("derives the live status from the clock and the claim count", () => {
    const base: Pick<BonusCampaign, "isActive" | "startsAt" | "expiresAt" | "maxRedemptions" | "usedCount"> = {
      isActive: true,
      startsAt: null,
      expiresAt: null,
      maxRedemptions: null,
      usedCount: 0,
    };
    const now = Date.parse("2026-06-15T12:00:00.000Z");
    expect(resolveBonusCampaignStatus(base, now)).toBe("active");
    expect(resolveBonusCampaignStatus({ ...base, isActive: false }, now)).toBe("inactive");
    expect(resolveBonusCampaignStatus({ ...base, startsAt: "2026-07-01T00:00:00.000Z" }, now)).toBe("scheduled");
    expect(resolveBonusCampaignStatus({ ...base, expiresAt: "2026-06-01T00:00:00.000Z" }, now)).toBe("expired");
    expect(resolveBonusCampaignStatus({ ...base, maxRedemptions: 5, usedCount: 5 }, now)).toBe("exhausted");
  });

  it("reports the remaining global claims honestly", () => {
    expect(bonusRemainingRedemptions({ maxRedemptions: null, usedCount: 12 })).toBeNull();
    expect(bonusRemainingRedemptions({ maxRedemptions: 10, usedCount: 3 })).toBe(7);
    expect(bonusRemainingRedemptions({ maxRedemptions: 10, usedCount: 30 })).toBe(0);
  });

  it("blocks redemption for the right customer-facing reason", () => {
    const campaign = {
      isActive: true,
      startsAt: null,
      expiresAt: null,
      maxRedemptions: null,
      usedCount: 0,
      perCustomerLimit: 1,
      minBalanceMinor: 5_000,
      currency: "USD",
    };
    const now = Date.parse("2026-06-15T12:00:00.000Z");
    expect(evaluateBonusEligibility({ campaign, customerRedeemedCount: 0, customerBalanceMinor: 10_000, nowMilliseconds: now }).redeemable).toBe(true);
    expect(evaluateBonusEligibility({ campaign, customerRedeemedCount: 0, customerBalanceMinor: 1_000, nowMilliseconds: now }).blockedReason).toMatch(/minimum/);
    expect(evaluateBonusEligibility({ campaign, customerRedeemedCount: 1, customerBalanceMinor: 10_000, nowMilliseconds: now }).blockedReason).toMatch(/already redeemed/);
    expect(evaluateBonusEligibility({ campaign: { ...campaign, isActive: false }, customerRedeemedCount: 0, customerBalanceMinor: 10_000, nowMilliseconds: now }).blockedReason).toMatch(/paused/);
    expect(evaluateBonusEligibility({ campaign: { ...campaign, expiresAt: "2026-06-01T00:00:00.000Z" }, customerRedeemedCount: 0, customerBalanceMinor: 10_000, nowMilliseconds: now }).blockedReason).toMatch(/expired/);
    expect(evaluateBonusEligibility({ campaign: { ...campaign, maxRedemptions: 2, usedCount: 2 }, customerRedeemedCount: 0, customerBalanceMinor: 10_000, nowMilliseconds: now }).blockedReason).toMatch(/fully claimed/);
  });

  it("falls back to defaults for malformed banner policy and validates the headline", () => {
    expect(normalizeBonusSettings(null)).toEqual(DEFAULT_BONUS_SETTINGS);
    expect(normalizeBonusSettings("nonsense")).toEqual(DEFAULT_BONUS_SETTINGS);
    expect(normalizeBonusSettings({ enabled: false, revealCodes: false, headline: "  ", subheading: "  " })).toEqual({
      enabled: false,
      revealCodes: false,
      headline: DEFAULT_BONUS_SETTINGS.headline,
      subheading: DEFAULT_BONUS_SETTINGS.subheading,
    });
    expect(validateBonusSettings(DEFAULT_BONUS_SETTINGS)).toEqual([]);
    expect(validateBonusSettings({ ...DEFAULT_BONUS_SETTINGS, headline: "" })).toHaveLength(1);
  });

  it("pins the storage + batching limits used by the admin console", () => {
    expect(MAX_BONUS_CAMPAIGNS).toBe(5000);
    expect(MAX_BULK_BONUS_BATCH).toBe(500);
    expect(BONUS_SETTINGS_KEY).toBe("customer.bonuses");
  });
});
