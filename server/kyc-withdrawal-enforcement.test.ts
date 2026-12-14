import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 3 of the owner-directed KYC plan: the KYC-gated withdrawal-limit engine
// and its enforcement in the payout path, plus the customer-side messaging. The
// pure limit maths is unit-tested in kyc-withdrawal-limits.test.ts; these
// source-contract assertions pin the wiring so the gate cannot silently detach
// from the payout transaction or from the withdrawal screen.

const db = readFileSync(new URL("./db.ts", import.meta.url), "utf8");
const routers = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
const payoutUi = readFileSync(new URL("../client/src/components/PayoutRequests.tsx", import.meta.url), "utf8");
const payoutCss = readFileSync(new URL("../client/src/payout-requests.css", import.meta.url), "utf8");

describe("KYC-gated withdrawal limit enforcement (Phase 3)", () => {
  it("resolves the limit from the customer's KYC level and rolling usage in db.ts", () => {
    expect(db).toContain("readWithdrawalLimitPolicy");
    expect(db).toContain("resolveCustomerWithdrawalLimit");
    expect(db).toContain("withdrawal_limit_enforced");
    expect(db).toContain("resolveWithdrawalLimit(policy.rows, level, currencyCode)");
    expect(db).toContain("withdrawalWindowBounds(now)");
    expect(db).toContain("evaluateWithdrawalLimit({ limit, requestedMinor, usedTodayMinor, usedMonthMinor })");
    // Rolling usage is summed only from requests that actually consume the limit.
    expect(db).toContain("AND status IN (");
    expect(db).toContain("FROM payout_requests");
  });

  it("fails a payout request closed when enforcement is on and the request breaches the limit", () => {
    expect(db).toContain("if (!limitContext.decision.allowed) throw new Error(limitContext.decision.message);");
    expect(db).toContain("export async function createCustomerPayoutRequest");
  });

  it("defaults to no enforcement so existing withdrawal behaviour is unchanged", () => {
    expect(db).toContain('String(settingRows?.[0]?.settingValue ?? "0") === "1"');
    expect(db).toContain('code: "NOT_ENFORCED"');
  });

  it("exposes the customer's own limits over tRPC", () => {
    expect(routers).toContain("getCustomerWithdrawalLimits, getCustomerAuthenticatorStatus");
    expect(routers).toContain("withdrawalLimits: protectedProcedure.input(z.object({ currency:");
    expect(routers).toContain("getCustomerWithdrawalLimits(ctx.user.id, input.currency)");
  });

  it("surfaces the limit and a verify-to-raise path in the withdrawal screen", () => {
    expect(payoutUi).toContain("trpc.customer.withdrawalLimits.useQuery({ currency }");
    expect(payoutUi).toContain("withdrawalLimits.data?.enforcementEnabled &&");
    expect(payoutUi).toContain("Verify your identity to raise your limit");
    expect(payoutUi).toContain('new CustomEvent("arbitrade:customer-navigate", { detail: "kyc" })');
    expect(payoutCss).toContain(".payout-limit-note");
    expect(payoutCss).toContain(".payout-limit-upgrade");
  });
});
