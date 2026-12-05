import { describe, expect, it } from "vitest";
import {
  __testBoostActive,
  __testEffectiveRateBps,
  __testReferralCode,
  __testStakeAchievements,
  __testVolumeTierBonus,
  referralCodeToUserId,
} from "./stakeEarnAdmin";
import { __testEarlyExitPenaltyMinor } from "./stakeEarn";

describe("Stake & Earn Stage 4 — advanced feature helpers", () => {
  it("applies the highest qualifying volume-tier bonus", () => {
    const tiers = [
      { minMinor: 100_000, bonusBps: 25 },
      { minMinor: 1_000_000, bonusBps: 60 },
    ];
    expect(__testVolumeTierBonus(50_000, tiers)).toBe(0);
    expect(__testVolumeTierBonus(250_000, tiers)).toBe(25);
    expect(__testVolumeTierBonus(5_000_000, tiers)).toBe(60);
  });

  it("composes the effective rate from base plus every active bonus", () => {
    expect(__testEffectiveRateBps(620, { boostBps: 50, tierBonusBps: 25, lockBonusBps: 10 })).toBe(705);
    expect(__testEffectiveRateBps(620, {})).toBe(620);
    expect(__testEffectiveRateBps(-10, { boostBps: 5 })).toBe(0);
  });

  it("honours the limited-time boost expiry", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(__testBoostActive({ boostRateBps: 50, boostEndsAt: null }, now)).toBe(true);
    expect(__testBoostActive({ boostRateBps: 50, boostEndsAt: "2026-06-01T00:00:00Z" }, now)).toBe(true);
    expect(__testBoostActive({ boostRateBps: 50, boostEndsAt: "2025-06-01T00:00:00Z" }, now)).toBe(false);
    expect(__testBoostActive({ boostRateBps: 0, boostEndsAt: null }, now)).toBe(false);
  });

  it("produces a deterministic, non-sequential referral code that decodes back to its owner", () => {
    const code = __testReferralCode(42);
    expect(code).toMatch(/^STK[0-9A-Z]{1,6}$/);
    expect(__testReferralCode(42)).toBe(code);
    expect(referralCodeToUserId(code)).toBe(42);
    // Sequential user ids must not yield sequential codes.
    expect(__testReferralCode(43)).not.toBe(code);
    expect(referralCodeToUserId("NOT-A-CODE")).toBeNull();
  });

  it("unlocks achievements from position history", () => {
    const none = __testStakeAchievements({ total: 0, active: 0, completed: 0, categories: 0, principalMinor: 0, maxPrincipalMinor: 0, referrals: 0, rollovers: 0 });
    expect(none).toHaveLength(0);
    const many = __testStakeAchievements({ total: 4, active: 2, completed: 1, categories: 3, principalMinor: 6_000_000, maxPrincipalMinor: 2_000_000, referrals: 1, rollovers: 1 });
    const codes = many.map((badge) => badge.code);
    expect(codes).toEqual(expect.arrayContaining(["FIRST_STAKE", "DIVERSIFIED", "HIGH_ROLLER", "COMPLETER", "COMPOUNDER", "CONNECTOR", "PORTFOLIO_BUILDER"]));
  });

  it("waives the early-exit penalty inside the grace period and charges it afterwards", () => {
    expect(__testEarlyExitPenaltyMinor(1_000_000, 200, 3, 1)).toBe(0);
    expect(__testEarlyExitPenaltyMinor(1_000_000, 200, 3, 10)).toBe(20_000);
    expect(__testEarlyExitPenaltyMinor(1_000_000, 0, 0, 10)).toBe(0);
  });
});
