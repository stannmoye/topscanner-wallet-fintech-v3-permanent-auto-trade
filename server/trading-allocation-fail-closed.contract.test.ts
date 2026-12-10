import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decideTradeExecutionRetry } from "./modules/trade-execution-retry";
import { canReserveReward, remainingRewardAllowance } from "./modules/advanced-auto-trading";

const source = readFileSync(new URL("./db.ts", import.meta.url), "utf8");
const createTradeStart = source.indexOf("export async function createTrade(");
const createTradeEnd = source.indexOf("\nexport async function listTrades(", createTradeStart);
const createTrade = source.slice(createTradeStart, createTradeEnd);

const BLOCKED_CODES = [
  "NO_ELIGIBLE_TIER",
  "DAILY_OPPORTUNITY_QUOTA_EXHAUSTED",
];

describe("allocation cap enforcement (item 10)", () => {
  it("fails closed instead of silently falling back to every subscription", () => {
    expect(createTradeStart).toBeGreaterThanOrEqual(0);
    expect(createTradeEnd).toBeGreaterThan(createTradeStart);
    expect(createTrade).not.toContain("subscriptionsWithQuota=eligibleSubscriptions.slice()");
    expect(createTrade).not.toContain("eligibleSubscriptions=activePackageSubscriptions.slice()");
    expect(createTrade).toContain("const eligibleSubscriptions=activePackageSubscriptions.filter");
    expect(createTrade).toContain("const subscriptionsWithQuota=eligibleSubscriptions.filter");
    expect(createTrade).toContain('throw allocationBlockedError("NO_ELIGIBLE_TIER"');
    expect(createTrade).toContain('throw allocationBlockedError("DAILY_OPPORTUNITY_QUOTA_EXHAUSTED"');
  });

  it("no longer enforces a tier active-investment cap during allocation", () => {
    expect(createTrade).not.toContain("const tierActiveLimit=");
    expect(createTrade).not.toContain('allocationBlockedError("TIER_ACTIVE_INVESTMENT_LIMIT_REACHED"');
  });

  it("no longer enforces customer-wide concurrency or daily successful-trade caps", () => {
    expect(createTrade).not.toContain("const maxConcurrentActiveTrades=");
    expect(createTrade).not.toContain('allocationBlockedError("CONCURRENT_ACTIVE_TRADE_LIMIT_REACHED"');
    expect(createTrade).not.toContain("const maxSuccessfulTradesPerDay=");
    expect(createTrade).not.toContain('allocationBlockedError("DAILY_SUCCESSFUL_TRADE_LIMIT_REACHED"');
  });

  it("no longer enforces a daily reward ceiling before the wallet debit", () => {
    expect(createTrade).not.toContain("canReserveReward(Number(packagePolicy.maxDailyRewardMinor)");
    expect(createTrade).not.toContain('allocationBlockedError("DAILY_REWARD_CEILING_REACHED"');
  });

  it("attaches an uppercase code so each block is a terminal, auditable state", () => {
    const helper = source.slice(source.indexOf("function allocationBlockedError("), createTradeStart);
    expect(helper).toContain("error.code=code");
    for (const code of BLOCKED_CODES) {
      expect(code).toMatch(/^[A-Z0-9_]{1,80}$/);
      expect(createTrade).toContain(`allocationBlockedError("${code}"`);
      // decideTradeExecutionRetry preserves the code and treats it as a terminal
      // failure, which the worker records as the missed-opportunity reason.
      const error = new Error("business block") as Error & { code: string };
      error.code = code;
      expect(decideTradeExecutionRetry(error, 1, 5, new Date())).toEqual({ kind: "failed", attemptNumber: 1, errorCode: code });
    }
  });

  it("treats a zero cap as no cap only where the tier editor documents it", () => {
    // maxDailyRewardMinor = 0 disables the ceiling; a positive cap limits reward.
    expect(canReserveReward(1000, 0, 0, 1000)).toBe(true);
    expect(canReserveReward(1000, 0, 0, 1001)).toBe(false);
    expect(canReserveReward(1000, 600, 300, 100)).toBe(true);
    expect(canReserveReward(1000, 600, 400, 1)).toBe(false);
    expect(remainingRewardAllowance(1000, 600, 300)).toBe(100);
  });

  it("keeps the daily opportunity entitlement as the only generation-side allocation gate", () => {
    const start = source.indexOf("export async function listCustomerOpportunities(");
    const end = source.indexOf("\nexport async function claimAutoTradeCycleCustomers(", start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const delivery = source.slice(start, end);
    // The per-package daily successful-trade ceiling was removed; every pop-up a
    // customer receives allocates for as long as spendable balance remains.
    expect(delivery).not.toContain("packageHasDailySuccessfulCapacity");
    expect(delivery).not.toContain("subscriptionHasDailySuccessfulCapacity");
    expect(delivery).not.toContain("DAILY_SUCCESSFUL_TRADE_LIMIT_REACHED");
  });
});
