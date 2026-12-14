/**
 * KYC-gated withdrawal limits — pure policy logic.
 *
 * Withdrawal requests are unconditional by default. When an administrator turns
 * on enforcement (kyc_settings.withdrawal_limit_enforced), a request is checked
 * against the limit row for the customer's KYC level and the requested currency.
 * An empty/`*` currency row is the fallback applied when the requested currency
 * has no explicit row. A stored 0 means "no ceiling" for that dimension.
 *
 * Everything here is pure so it can be unit-tested without a database; the
 * database read/write lives in server/kyc.ts and enforcement lives in server/db.ts.
 */

export const KYC_LEVEL_CODES = ["NONE", "L0", "L1", "L2", "L3", "L4"] as const;
export type KycLevelCode = (typeof KYC_LEVEL_CODES)[number];

export const KYC_WITHDRAWAL_FALLBACK_CURRENCY = "*";

export const KYC_LEVEL_LABELS: Record<KycLevelCode, string> = {
  NONE: "Unverified",
  L0: "Level 0 — email verified",
  L1: "Level 1 — phone verified",
  L2: "Level 2 — address verified",
  L3: "Level 3 — identity document verified",
  L4: "Level 4 — face & liveness verified",
};

export type KycWithdrawalLimitRow = {
  levelCode: string;
  currency: string;
  perTransactionMinor: number;
  dailyMinor: number;
  monthlyMinor: number;
  enabled: boolean;
};

export type WithdrawalLimitDecision = {
  allowed: boolean;
  code:
    | "NOT_ENFORCED"
    | "NO_LIMIT_CONFIGURED"
    | "WITHIN_LIMIT"
    | "LIMIT_DISABLED"
    | "PER_TRANSACTION_LIMIT"
    | "DAILY_LIMIT"
    | "MONTHLY_LIMIT";
  /** Largest additional amount the customer may withdraw right now, in minor units. */
  maxAllowedMinor: number;
  message: string;
};

/**
 * UTC day and month boundaries, formatted as MySQL DATETIME strings, used to
 * compute the rolling daily/monthly usage a request is measured against.
 * Pure and timezone-pinned so server and tests agree.
 */
export function withdrawalWindowBounds(now: Date): { dayStart: string; monthStart: string } {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  const stamp = (y: number, m: number, d: number) =>
    `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")} 00:00:00`;
  return { dayStart: stamp(year, month, day), monthStart: stamp(year, month, 1) };
}

/** Normalise any stored/derived level string to a known KYC level code. */
export function normalizeKycLevel(level: string | null | undefined): KycLevelCode {
  const value = String(level ?? "").trim().toUpperCase();
  return (KYC_LEVEL_CODES as readonly string[]).includes(value) ? (value as KycLevelCode) : "NONE";
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/**
 * Validate a single withdrawal-limit row. Throws a descriptive error on any
 * invalid value; callers surface the message to the administrator.
 */
export function assertValidWithdrawalLimitRow(row: KycWithdrawalLimitRow): void {
  const level = normalizeKycLevel(row.levelCode);
  if (level !== row.levelCode) throw new Error(`Unknown KYC level "${row.levelCode}".`);
  const currency = String(row.currency ?? "").trim();
  if (!currency || currency.length > 12) throw new Error("Each limit row needs a currency of 1–12 characters.");
  for (const [label, value] of [
    ["Per-transaction limit", row.perTransactionMinor],
    ["Daily limit", row.dailyMinor],
    ["Monthly limit", row.monthlyMinor],
  ] as const) {
    if (!isNonNegativeInteger(value)) throw new Error(`${label} must be a whole number of minor units that is zero or more.`);
  }
  if (row.perTransactionMinor > 0 && row.dailyMinor > 0 && row.dailyMinor < row.perTransactionMinor) {
    throw new Error("The daily limit cannot be lower than the per-transaction limit.");
  }
  if (row.dailyMinor > 0 && row.monthlyMinor > 0 && row.monthlyMinor < row.dailyMinor) {
    throw new Error("The monthly limit cannot be lower than the daily limit.");
  }
}

/**
 * Pick the enabled limit row that governs a level/currency pair. Exact currency
 * wins; the `*` fallback row is used otherwise. Returns null when nothing is
 * configured for the level.
 */
export function resolveWithdrawalLimit(
  rows: KycWithdrawalLimitRow[],
  levelCode: string,
  currency: string,
): KycWithdrawalLimitRow | null {
  const level = normalizeKycLevel(levelCode);
  const code = String(currency ?? "").trim().toUpperCase();
  const enabled = rows.filter((row) => row.enabled && normalizeKycLevel(row.levelCode) === level);
  const exact = enabled.find((row) => String(row.currency).toUpperCase() === code);
  if (exact) return exact;
  return enabled.find((row) => String(row.currency) === KYC_WITHDRAWAL_FALLBACK_CURRENCY) ?? null;
}

/**
 * Evaluate a withdrawal request against a resolved limit row. `limit` may be
 * null (nothing configured) — that is treated as "no ceiling" so a missing
 * configuration can never silently block a customer.
 */
export function evaluateWithdrawalLimit(input: {
  limit: KycWithdrawalLimitRow | null;
  requestedMinor: number;
  usedTodayMinor?: number;
  usedMonthMinor?: number;
}): WithdrawalLimitDecision {
  const requested = isNonNegativeInteger(input.requestedMinor) ? input.requestedMinor : 0;
  const usedToday = isNonNegativeInteger(input.usedTodayMinor) ? input.usedTodayMinor : 0;
  const usedMonth = isNonNegativeInteger(input.usedMonthMinor) ? input.usedMonthMinor : 0;
  const limit = input.limit;

  if (!limit) {
    return { allowed: true, code: "NO_LIMIT_CONFIGURED", maxAllowedMinor: Number.MAX_SAFE_INTEGER, message: "No withdrawal limit is configured for this level." };
  }

  const perTransaction = limit.perTransactionMinor;
  const dailyRemaining = limit.dailyMinor > 0 ? Math.max(0, limit.dailyMinor - usedToday) : Number.MAX_SAFE_INTEGER;
  const monthlyRemaining = limit.monthlyMinor > 0 ? Math.max(0, limit.monthlyMinor - usedMonth) : Number.MAX_SAFE_INTEGER;
  const perTransactionCap = perTransaction > 0 ? perTransaction : Number.MAX_SAFE_INTEGER;
  const maxAllowedMinor = Math.min(perTransactionCap, dailyRemaining, monthlyRemaining);

  if (perTransaction > 0 && requested > perTransaction) {
    return { allowed: false, code: "PER_TRANSACTION_LIMIT", maxAllowedMinor: Math.min(perTransaction, dailyRemaining, monthlyRemaining), message: `A single withdrawal for this verification level cannot exceed ${perTransaction} minor units.` };
  }
  if (limit.dailyMinor > 0 && usedToday + requested > limit.dailyMinor) {
    return { allowed: false, code: "DAILY_LIMIT", maxAllowedMinor: dailyRemaining, message: "This withdrawal would exceed the daily limit for your verification level." };
  }
  if (limit.monthlyMinor > 0 && usedMonth + requested > limit.monthlyMinor) {
    return { allowed: false, code: "MONTHLY_LIMIT", maxAllowedMinor: monthlyRemaining, message: "This withdrawal would exceed the monthly limit for your verification level." };
  }
  return { allowed: true, code: "WITHIN_LIMIT", maxAllowedMinor, message: "Within the withdrawal limit for this verification level." };
}
