import { describe, expect, it } from "vitest";
import {
  KYC_LEVEL_CODES,
  KYC_WITHDRAWAL_FALLBACK_CURRENCY,
  assertValidWithdrawalLimitRow,
  evaluateWithdrawalLimit,
  normalizeKycLevel,
  resolveWithdrawalLimit,
  type KycWithdrawalLimitRow,
} from "@shared/kyc-withdrawal-limits";

function row(overrides: Partial<KycWithdrawalLimitRow> = {}): KycWithdrawalLimitRow {
  return {
    levelCode: "L3",
    currency: "USD",
    perTransactionMinor: 0,
    dailyMinor: 0,
    monthlyMinor: 0,
    enabled: true,
    ...overrides,
  };
}

describe("normalizeKycLevel", () => {
  it("accepts the canonical level codes case-insensitively", () => {
    for (const code of KYC_LEVEL_CODES) expect(normalizeKycLevel(code.toLowerCase())).toBe(code);
  });

  it("falls back to NONE for unknown or empty input", () => {
    expect(normalizeKycLevel("L9")).toBe("NONE");
    expect(normalizeKycLevel("")).toBe("NONE");
    expect(normalizeKycLevel(null)).toBe("NONE");
    expect(normalizeKycLevel(undefined)).toBe("NONE");
  });
});

describe("assertValidWithdrawalLimitRow", () => {
  it("accepts a well-formed row", () => {
    expect(() => assertValidWithdrawalLimitRow(row({ perTransactionMinor: 1000, dailyMinor: 5000, monthlyMinor: 20000 }))).not.toThrow();
  });

  it("rejects unknown levels, empty currency and negative or fractional amounts", () => {
    expect(() => assertValidWithdrawalLimitRow(row({ levelCode: "L9" }))).toThrow();
    expect(() => assertValidWithdrawalLimitRow(row({ currency: "" }))).toThrow();
    expect(() => assertValidWithdrawalLimitRow(row({ perTransactionMinor: -1 }))).toThrow();
    expect(() => assertValidWithdrawalLimitRow(row({ dailyMinor: 1.5 }))).toThrow();
  });

  it("rejects a daily cap below the per-transaction cap and a monthly cap below daily", () => {
    expect(() => assertValidWithdrawalLimitRow(row({ perTransactionMinor: 5000, dailyMinor: 1000 }))).toThrow();
    expect(() => assertValidWithdrawalLimitRow(row({ dailyMinor: 5000, monthlyMinor: 1000 }))).toThrow();
  });
});

describe("resolveWithdrawalLimit", () => {
  const rows: KycWithdrawalLimitRow[] = [
    row({ levelCode: "L3", currency: "USD", perTransactionMinor: 100 }),
    row({ levelCode: "L3", currency: KYC_WITHDRAWAL_FALLBACK_CURRENCY, perTransactionMinor: 50 }),
    row({ levelCode: "L4", currency: "USD", perTransactionMinor: 999, enabled: false }),
  ];

  it("prefers an exact currency match over the fallback", () => {
    expect(resolveWithdrawalLimit(rows, "L3", "usd")?.perTransactionMinor).toBe(100);
  });

  it("falls back to the wildcard currency when there is no exact row", () => {
    expect(resolveWithdrawalLimit(rows, "L3", "EUR")?.perTransactionMinor).toBe(50);
  });

  it("ignores disabled rows and unknown levels", () => {
    expect(resolveWithdrawalLimit(rows, "L4", "USD")).toBeNull();
    expect(resolveWithdrawalLimit(rows, "L1", "USD")).toBeNull();
  });
});

describe("evaluateWithdrawalLimit", () => {
  it("treats a missing configuration as no ceiling rather than a block", () => {
    const decision = evaluateWithdrawalLimit({ limit: null, requestedMinor: 10_000_000 });
    expect(decision.allowed).toBe(true);
    expect(decision.code).toBe("NO_LIMIT_CONFIGURED");
  });

  it("allows a request within every cap", () => {
    const decision = evaluateWithdrawalLimit({ limit: row({ perTransactionMinor: 5000, dailyMinor: 10000, monthlyMinor: 40000 }), requestedMinor: 4000, usedTodayMinor: 1000, usedMonthMinor: 1000 });
    expect(decision.allowed).toBe(true);
    expect(decision.code).toBe("WITHIN_LIMIT");
  });

  it("blocks a per-transaction breach", () => {
    const decision = evaluateWithdrawalLimit({ limit: row({ perTransactionMinor: 5000 }), requestedMinor: 5001 });
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("PER_TRANSACTION_LIMIT");
  });

  it("blocks a daily breach using rolling usage", () => {
    const decision = evaluateWithdrawalLimit({ limit: row({ perTransactionMinor: 10000, dailyMinor: 12000 }), requestedMinor: 5000, usedTodayMinor: 8000 });
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("DAILY_LIMIT");
  });

  it("blocks a monthly breach using rolling usage", () => {
    const decision = evaluateWithdrawalLimit({ limit: row({ dailyMinor: 100000, monthlyMinor: 20000 }), requestedMinor: 5000, usedMonthMinor: 18000 });
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe("MONTHLY_LIMIT");
  });

  it("treats a stored zero as an open ceiling for that dimension", () => {
    const decision = evaluateWithdrawalLimit({ limit: row({ perTransactionMinor: 0, dailyMinor: 0, monthlyMinor: 0 }), requestedMinor: 9_000_000_000, usedTodayMinor: 1, usedMonthMinor: 1 });
    expect(decision.allowed).toBe(true);
    expect(decision.maxAllowedMinor).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("reports the remaining headroom as the tightest cap", () => {
    const decision = evaluateWithdrawalLimit({ limit: row({ perTransactionMinor: 5000, dailyMinor: 9000, monthlyMinor: 40000 }), requestedMinor: 100, usedTodayMinor: 6000 });
    expect(decision.maxAllowedMinor).toBe(3000);
  });
});
