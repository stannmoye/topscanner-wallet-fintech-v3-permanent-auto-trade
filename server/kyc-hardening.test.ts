import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createCustomerKycRateLimiter, KYC_RATE_LIMITS } from "./_core/customerKycRateLimit";
import { KYC_RETENTION_DEFAULT_RAW_DAYS, resolveRawRetentionCutoff } from "./kycRetention";

// Phase 6 of the KYC completion: hardening. These tests pin the three hardening
// controls — the per-account customer KYC rate limiter, the atomic single-use
// liveness session (anti-replay), and the raw-capture retention job — and the
// wiring of each into the tRPC surface and the worker runtime.

const routers = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
const kycServer = readFileSync(new URL("./kyc.ts", import.meta.url), "utf8");
const coreIndex = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");
const retention = readFileSync(new URL("./kycRetention.ts", import.meta.url), "utf8");

describe("customer KYC rate limiter (unit)", () => {
  it("allows up to the budget and rejects the next request", async () => {
    const consume = createCustomerKycRateLimiter({ now: () => 1_000 });
    for (let i = 0; i < KYC_RATE_LIMITS.otp.max; i += 1) {
      await expect(consume(7, "otp")).resolves.toBeUndefined();
    }
    await expect(consume(7, "otp")).rejects.toThrow(/Too many verification code requests/);
  });

  it("counts each scope independently for the same account", async () => {
    const consume = createCustomerKycRateLimiter({ now: () => 1_000 });
    for (let i = 0; i < KYC_RATE_LIMITS.otp.max; i += 1) await consume(9, "otp");
    await expect(consume(9, "otp")).rejects.toThrow();
    // A separate scope still has its full budget.
    await expect(consume(9, "capture")).resolves.toBeUndefined();
  });

  it("resets the window when it expires", async () => {
    let now = 0;
    const consume = createCustomerKycRateLimiter({ now: () => now });
    for (let i = 0; i < KYC_RATE_LIMITS.otp.max; i += 1) await consume(3, "otp");
    await expect(consume(3, "otp")).rejects.toThrow();
    now = KYC_RATE_LIMITS.otp.windowMs + 1;
    await expect(consume(3, "otp")).resolves.toBeUndefined();
  });

  it("keys by account so one customer cannot throttle another", async () => {
    const consume = createCustomerKycRateLimiter({ now: () => 1_000 });
    for (let i = 0; i < KYC_RATE_LIMITS.capture.max; i += 1) await consume(1, "capture");
    await expect(consume(1, "capture")).rejects.toThrow();
    await expect(consume(2, "capture")).resolves.toBeUndefined();
  });

  it("uses the shared store and enforces its counter", async () => {
    const keys: string[] = [];
    const store = { consume: async (key: string) => { keys.push(key); return { count: KYC_RATE_LIMITS.verify.max + 1, resetMs: 1_000 }; } };
    const consume = createCustomerKycRateLimiter({ store });
    await expect(consume(42, "verify")).rejects.toThrow(/Too many verification attempts/);
    expect(keys[0]).toBe("customer-kyc:verify:42");
  });

  it("fails open when the shared store is unavailable", async () => {
    const store = { consume: async () => { throw new Error("store down"); } };
    const consume = createCustomerKycRateLimiter({ store });
    await expect(consume(5, "stage-start")).resolves.toBeUndefined();
  });
});

describe("KYC raw-capture retention cutoff (unit)", () => {
  it("subtracts the configured days", () => {
    const now = new Date("2026-12-15T00:00:00.000Z");
    expect(resolveRawRetentionCutoff(now, 1).toISOString()).toBe("2026-12-14T00:00:00.000Z");
    expect(resolveRawRetentionCutoff(now, 7).toISOString()).toBe("2026-12-08T00:00:00.000Z");
  });

  it("falls back to the default for a missing or invalid setting", () => {
    const now = new Date("2026-12-15T00:00:00.000Z");
    const expected = new Date(now.getTime() - KYC_RETENTION_DEFAULT_RAW_DAYS * 24 * 60 * 60 * 1000).toISOString();
    expect(resolveRawRetentionCutoff(now, Number.NaN).toISOString()).toBe(expected);
    expect(resolveRawRetentionCutoff(now, -5).toISOString()).toBe(expected);
  });
});

describe("KYC hardening wiring (source contract)", () => {
  it("applies the per-account limiter to every customer KYC mutation", () => {
    const expected: Array<[string, string]> = [
      ["kycStartStage", "stage-start"],
      ["kycIssueEmail", "otp"],
      ["kycIssuePhone", "otp"],
      ["kycVerifyEmail", "verify"],
      ["kycVerifyPhone", "verify"],
      ["kycSubmitAddress", "capture"],
      ["kycConsent", "verify"],
      ["kycSubmitDocument", "capture"],
      ["kycSubmitLiveness", "capture"],
    ];
    for (const [, scope] of expected) {
      expect(routers).toContain(`enforceKycRateLimit(ctx.user.id, "${scope}")`);
    }
    for (const [name] of expected) expect(routers).toContain(`${name}: protectedProcedure`);
  });

  it("throttles the KYC capture upload endpoints", () => {
    expect(coreIndex).toContain('scope: "kyc-capture-prepare-upload"');
    expect(coreIndex).toContain('scope: "kyc-capture-upload"');
    expect(coreIndex).toContain('app.post("/api/kyc/capture/prepare-upload", kycCapturePrepareUploadRateLimit,');
    expect(coreIndex).toContain('app.put("/api/kyc/capture/upload", kycCaptureUploadRateLimit,');
  });

  it("consumes the liveness session atomically so it cannot be replayed", () => {
    expect(kycServer).toContain("SET status='COMPLETE',attemptCount=attemptCount+1 WHERE id=? AND profileId=? AND status='ACTIVE'");
    expect(kycServer).toContain("has already been used");
    // The old non-atomic completion write must be gone.
    expect(kycServer).not.toContain('UPDATE kyc_verification_sessions SET status=\'COMPLETE\' WHERE id=?');
  });

  it("runs the KYC retention purge on startup and a schedule", () => {
    expect(retention).toContain("export async function purgeKycRetention");
    expect(retention).toContain("SELECT settingKey,settingValue FROM kyc_settings WHERE settingKey='retention_raw_days'");
    expect(retention).toContain("SET frontStorageKey=NULL,backStorageKey=NULL");
    expect(retention).toContain("SET selfieStorageKey=NULL");
    expect(coreIndex).toContain('import { purgeKycRetention } from "../kycRetention";');
    expect(coreIndex).toContain('void runKycRetention("startup");');
    expect(coreIndex).toContain("const kycRetentionTimer = registerWorkerInterval(");
    expect(coreIndex).toContain("kycRetentionTimer.unref();");
  });
});
