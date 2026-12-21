import { describe, expect, it } from "vitest";
import {
  applyWalletCredit,
  applyWalletDebit,
  applyWalletDelta,
  parseWalletMovements,
  pruneWalletMovements,
  serializeWalletMovements,
  WALLET_MOVEMENT_CREDIT_TTL_MS,
  type WalletMovements,
} from "./customer-wallet-movement";

describe("customer wallet movement", () => {
  it("records a debit that has no expiry so it survives a refresh", () => {
    const next = applyWalletDelta({}, "usd", -25000, 1_000);
    expect(next.USD).toEqual({ kind: "debit", amountMinor: 25000, updatedAt: 1_000 });
    // No expiresAt: a debit stays until a credit replaces it.
    expect(next.USD.expiresAt).toBeUndefined();
    expect(pruneWalletMovements(next, 1_000 + 10 * WALLET_MOVEMENT_CREDIT_TTL_MS)).toBe(next);
  });

  it("keeps the same reference when a repeated debit is unchanged", () => {
    const first = applyWalletDebit({}, "USD", 25000, 1_000);
    expect(applyWalletDebit(first, "USD", 25000, 5_000)).toBe(first);
  });

  it("replaces a debit with a credit that clears after the TTL window", () => {
    const debited = applyWalletDebit({}, "USD", 25000, 1_000);
    const credited = applyWalletDelta(debited, "USD", 32000, 9_000);
    expect(credited.USD.kind).toBe("credit");
    expect(credited.USD.amountMinor).toBe(32000);
    expect(credited.USD.expiresAt).toBe(9_000 + WALLET_MOVEMENT_CREDIT_TTL_MS);

    // Still visible just before the window closes.
    expect(pruneWalletMovements(credited, 9_000 + WALLET_MOVEMENT_CREDIT_TTL_MS - 1)).toBe(credited);
    // Gone once the window has passed.
    expect(pruneWalletMovements(credited, 9_000 + WALLET_MOVEMENT_CREDIT_TTL_MS)).toEqual({});
  });

  it("ignores zero, non-finite and blank-currency amounts", () => {
    expect(applyWalletDelta({}, "USD", 0, 1)).toEqual({});
    expect(applyWalletDelta({}, "USD", Number.NaN, 1)).toEqual({});
    expect(applyWalletDebit({}, "", 100, 1)).toEqual({});
    expect(applyWalletDebit({}, "USD", 0, 1)).toEqual({});
    expect(applyWalletCredit({}, "USD", Number.NaN, 1)).toEqual({});
  });

  it("round-trips through serialize / parse and drops malformed entries", () => {
    const map: WalletMovements = {
      USD: { kind: "debit", amountMinor: 25000, updatedAt: 1_000 },
      EUR: { kind: "credit", amountMinor: 32000, updatedAt: 9_000, expiresAt: 19_000 },
    };
    expect(parseWalletMovements(serializeWalletMovements(map))).toEqual(map);
    expect(parseWalletMovements("not json")).toEqual({});
    expect(parseWalletMovements(JSON.stringify({ USD: { kind: "nope" }, GBP: null }))).toEqual({});
  });
});
