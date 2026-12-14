import { TRPCError } from "@trpc/server";
import { configuredAuthRateLimitStore, type AuthRateLimitStore } from "./authRateLimit";

/**
 * KYC Phase 6 (hardening): customer KYC endpoints are proof-of-effort flows —
 * one-time email/phone codes and document/liveness capture uploads — and were
 * previously unthrottled on the tRPC surface. This limiter bounds abusive or
 * runaway automation without constraining normal verification.
 *
 * Design constraints (mirroring the administrator mutation limiter):
 * - Keyed by the signed-in customer's account id, never by IP, so a shared or
 *   NATed address can never throttle a legitimate customer.
 * - Counters are per-scope, so requesting a fresh email code never eats into the
 *   capture/verification budget for the same account.
 * - Deliberately far above human interaction rates; the tightest budget is the
 *   one-time-code issuance scope, which is the only KYC step a customer repeats.
 * - If a shared rate-limit store is configured but unavailable, the request is
 *   allowed (fail-open) with a bounded warning, because blocking an already
 *   authenticated customer out of verification is worse than a temporary gap.
 *   Cross-instance enforcement resumes automatically once the store recovers.
 */

export type KycRateLimitScope = "otp" | "verify" | "stage-start" | "capture";

export type KycRateLimitRule = { windowMs: number; max: number; message: string };

export const KYC_RATE_LIMITS: Record<KycRateLimitScope, KycRateLimitRule> = {
  // Requesting an email/phone verification code (repeatable, so kept tight).
  otp: { windowMs: 15 * 60_000, max: 10, message: "Too many verification code requests. Please wait a few minutes and try again." },
  // Submitting an email/phone code or consent.
  verify: { windowMs: 15 * 60_000, max: 25, message: "Too many verification attempts. Please wait a few minutes and try again." },
  // Starting a guided capture session (document or face).
  "stage-start": { windowMs: 15 * 60_000, max: 60, message: "Too many verification session requests. Please wait a few minutes and try again." },
  // Uploading a document/selfie or submitting a capture result.
  capture: { windowMs: 15 * 60_000, max: 40, message: "Too many capture submissions. Please wait a few minutes and try again." },
};

type Bucket = { count: number; resetAt: number };

export type CustomerKycRateLimiterOptions = {
  store?: AuthRateLimitStore;
  now?: () => number;
};

function tooManyRequests(message: string): TRPCError {
  return new TRPCError({ code: "TOO_MANY_REQUESTS", message });
}

export function createCustomerKycRateLimiter(options: CustomerKycRateLimiterOptions = {}) {
  const store = options.store;
  const now = options.now ?? Date.now;
  const buckets = new Map<string, Bucket>();

  return async function consume(userId: number, scope: KycRateLimitScope): Promise<void> {
    const rule = KYC_RATE_LIMITS[scope];
    // An unknown scope is a programming error, not a customer action; allow it
    // rather than silently failing the request.
    if (!rule) return;
    const key = `customer-kyc:${scope}:${userId}`;

    if (store) {
      let result: { count: number; resetMs: number };
      try {
        result = await store.consume(key, rule.windowMs);
      } catch (error) {
        // Fail open so a rate-limit store outage can never lock a customer out
        // of identity verification. The event is logged (bounded) for monitoring.
        console.warn(
          "[KycRateLimit] Shared store unavailable; allowing KYC request",
          error instanceof Error ? error.name : "UnknownError",
        );
        return;
      }
      if (result.count > rule.max) throw tooManyRequests(rule.message);
      return;
    }

    const current = now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= current) {
      bucket = { count: 0, resetAt: current + rule.windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    // Bound memory if a very large number of customers is active in one window;
    // drop the oldest entry rather than growing without limit.
    if (buckets.size > 10_000) {
      const oldest = buckets.keys().next().value;
      if (oldest !== undefined && oldest !== key) buckets.delete(oldest);
    }
    if (bucket.count > rule.max) throw tooManyRequests(rule.message);
  };
}

export const enforceKycRateLimit = createCustomerKycRateLimiter({
  store: configuredAuthRateLimitStore,
});
