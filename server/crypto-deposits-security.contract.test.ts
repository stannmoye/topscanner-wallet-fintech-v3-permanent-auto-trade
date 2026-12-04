import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Security contract for the crypto deposit feature. These assertions lock in the
// product rules the owner approved: nothing auto-credits, no customer or web route
// can move funds out, an administrator credits manually through the ledger exactly
// once, the ledger commit happens before any notification, and no seed or private
// key ever reaches the deposit service or either web console.
const server = readFileSync(new URL("./cryptoDeposits.ts", import.meta.url), "utf8");
const routers = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
const customerUi = readFileSync(new URL("../client/src/components/CryptoDeposits.tsx", import.meta.url), "utf8");
const adminUi = readFileSync(new URL("../client/src/components/AdminCryptoDeposits.tsx", import.meta.url), "utf8");

/** Return the slice of `source` that makes up one top-level function body. */
function functionBody(source: string, signature: string): string {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error(`Signature not found: ${signature}`);
  const open = source.indexOf("{", start + signature.length);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`Unbalanced braces after: ${signature}`);
}

describe("crypto deposit security contract", () => {
  it("has no customer-facing or web route that sends crypto out", () => {
    // Nothing on the internet-facing service can broadcast a transaction.
    expect(server).not.toMatch(/\bsendTransaction\b/);
    expect(server).not.toMatch(/\bbroadcast\b/i);
    expect(server).not.toMatch(/\bsignTransaction\b/);
    // The shared crypto customer/admin procedures expose no withdraw/send/sweep mutation.
    const cryptoRouterSurface = routers.split("\n").filter((line) => /cryptoDeposit|CryptoDeposit/.test(line)).join("\n");
    expect(cryptoRouterSurface).not.toMatch(/withdraw/i);
    expect(cryptoRouterSurface).not.toMatch(/\bsweep\b/i);
    expect(cryptoRouterSurface).not.toMatch(/\bsend\b/i);
  });

  it("never places a seed, mnemonic or private key in the deposit service or the web consoles", () => {
    for (const source of [server, customerUi, adminUi]) {
      expect(source).not.toContain("mnemonic");
      expect(source).not.toMatch(/privateKey/);
      expect(source).not.toContain("xprv");
      expect(source).not.toMatch(/\bseedPhrase\b/);
    }
  });

  it("credits through the authoritative ledger with a per-deposit idempotency key", () => {
    const body = functionBody(server, "export async function creditCryptoDeposit");
    // The single spend path is the ledger adjustment, keyed by the deposit id.
    expect(body).toContain("adjustCustomerBalance");
    expect(body).toContain("crypto-deposit:${deposit.id}");
    expect(body).toContain('mode: "credit"');
    // A deposit already credited is replayed, never credited twice.
    expect(body).toContain('deposit.status === "credited"');
    expect(body).toContain("idempotentReplay: true as const");
  });

  it("commits the ledger entry before the customer notification is sent", () => {
    const body = functionBody(server, "export async function creditCryptoDeposit");
    const ledgerCommit = body.indexOf("adjustCustomerBalance");
    const statusWrite = body.indexOf("SET status = 'credited'");
    const eventWrite = body.indexOf('"credited", note');
    const notify = body.indexOf('"Crypto deposit credited"');
    expect(ledgerCommit).toBeGreaterThan(-1);
    expect(statusWrite).toBeGreaterThan(-1);
    expect(eventWrite).toBeGreaterThan(-1);
    expect(notify).toBeGreaterThan(-1);
    // Ledger commit and status persistence must both precede the notification.
    expect(statusWrite).toBeGreaterThan(ledgerCommit);
    expect(notify).toBeGreaterThan(statusWrite);
    expect(notify).toBeGreaterThan(eventWrite);
    // A failed notification must never roll back or duplicate the credit: it is caught.
    expect(body).toContain("Credit notification failed after ledger commit");
  });

  it("notifies administrators on detection without crediting anything", () => {
    const body = functionBody(server, "export async function notifyAdminsOfCryptoDeposit");
    expect(body).toContain("role = 'admin'");
    expect(body).toContain("crypto-deposit:${deposit.id}:detected");
    // Detection must never touch the ledger.
    expect(body).not.toContain("adjustCustomerBalance");
    expect(body).not.toContain("mode: \"credit\"");
  });

  it("keeps manual credit and dismissal admin-only and requires a note", () => {
    const credit = functionBody(server, "export async function creditCryptoDeposit");
    const dismiss = functionBody(server, "export async function dismissCryptoDeposit");
    expect(credit).toContain("requireAdminId(adminId)");
    expect(dismiss).toContain("requireAdminId(adminId)");
    // Both decisions are documented and audited.
    expect(credit).toContain("recordCryptoDepositEvent");
    expect(dismiss).toContain("recordCryptoDepositEvent");
    // The admin console states explicitly that sweeping is offline-only.
    expect(adminUi).toContain("Sweeping to the treasury (BitPay) wallet is intentionally not available here");
  });
});
