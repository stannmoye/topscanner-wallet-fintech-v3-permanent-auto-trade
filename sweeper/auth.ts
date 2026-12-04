// Sweeper authentication: password + TOTP.
//
// The sweeper holds no user database — there is exactly one operator (the
// administrator), configured by environment variables on the offline machine:
//   SWEEPER_PASSWORD     the login password (compared in constant time)
//   SWEEPER_TOTP_SECRET  the base32 TOTP secret (same code as the admin portal)
//
// A TOTP counter can be used at most once (replay protection), and repeated
// failures trigger a short lockout. Sessions are in-memory only: restarting the
// sweeper logs everyone out.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { decodeBase32, verifyTotpCode } from "../server/modules/totp";

export const SWEEPER_PASSWORD_ENV = "SWEEPER_PASSWORD";
export const SWEEPER_TOTP_SECRET_ENV = "SWEEPER_TOTP_SECRET";

export type SweeperAuthConfig = {
  password: string;
  totpSecret: string;
  sessionTtlMs?: number;
  maxFailures?: number;
  lockoutMs?: number;
  now?: () => number;
};

export type LoginResult = { ok: true; token: string } | { ok: false; reason: string };

const DEFAULT_TTL_MS = 15 * 60_000;
const DEFAULT_MAX_FAILURES = 5;
const DEFAULT_LOCKOUT_MS = 5 * 60_000;

export class SweeperAuth {
  private readonly password: string;
  private readonly totpSecret: string;
  private readonly ttlMs: number;
  private readonly maxFailures: number;
  private readonly lockoutMs: number;
  private readonly now: () => number;
  private readonly sessions = new Map<string, number>();
  private lastUsedStep = -1;
  private failures = 0;
  private lockedUntil = 0;

  constructor(config: SweeperAuthConfig) {
    if (!config.password) throw new Error(`${SWEEPER_PASSWORD_ENV} must be set for the sweeper.`);
    // Throws if the secret is not valid base32.
    decodeBase32(config.totpSecret);
    this.password = config.password;
    this.totpSecret = config.totpSecret;
    this.ttlMs = config.sessionTtlMs ?? DEFAULT_TTL_MS;
    this.maxFailures = config.maxFailures ?? DEFAULT_MAX_FAILURES;
    this.lockoutMs = config.lockoutMs ?? DEFAULT_LOCKOUT_MS;
    this.now = config.now ?? Date.now;
  }

  /** Authenticate a password + TOTP code. Never reveals which factor failed. */
  login(password: string, code: string): LoginResult {
    const nowMs = this.now();
    if (nowMs < this.lockedUntil) {
      return { ok: false, reason: "Too many failed attempts. Try again later." };
    }
    const passwordOk = this.safeEqual(String(password ?? ""), this.password);
    const step = verifyTotpCode(this.totpSecret, String(code ?? "").trim(), nowMs, this.lastUsedStep);
    if (!passwordOk || step == null) {
      this.recordFailure(nowMs);
      return { ok: false, reason: "Invalid password or authenticator code." };
    }
    this.failures = 0;
    this.lastUsedStep = step;
    const token = randomBytes(32).toString("hex");
    this.sessions.set(token, nowMs + this.ttlMs);
    return { ok: true, token };
  }

  /** True while the token names a live session. */
  authorize(token: string | undefined | null): boolean {
    if (!token) return false;
    const expiresAt = this.sessions.get(token);
    if (expiresAt == null) return false;
    if (this.now() > expiresAt) {
      this.sessions.delete(token);
      return false;
    }
    return true;
  }

  logout(token: string | undefined | null): void {
    if (token) this.sessions.delete(token);
  }

  private recordFailure(nowMs: number): void {
    this.failures += 1;
    if (this.failures >= this.maxFailures) {
      this.lockedUntil = nowMs + this.lockoutMs;
      this.failures = 0;
    }
  }

  private safeEqual(a: string, b: string): boolean {
    const left = Buffer.from(a, "utf8");
    const right = Buffer.from(b, "utf8");
    if (left.length !== right.length) {
      // Still do a comparison to keep timing flat, then fail.
      timingSafeEqual(left, left);
      return false;
    }
    return timingSafeEqual(left, right);
  }
}

/** Build auth config from the environment, failing closed when anything is missing. */
export function sweeperAuthFromEnv(env: NodeJS.ProcessEnv = process.env, now?: () => number): SweeperAuth {
  const password = env[SWEEPER_PASSWORD_ENV] ?? "";
  const totpSecret = env[SWEEPER_TOTP_SECRET_ENV] ?? "";
  if (!password) throw new Error(`${SWEEPER_PASSWORD_ENV} must be set for the sweeper.`);
  if (!totpSecret) throw new Error(`${SWEEPER_TOTP_SECRET_ENV} must be set for the sweeper (the admin portal TOTP secret).`);
  return new SweeperAuth({ password, totpSecret, now });
}
