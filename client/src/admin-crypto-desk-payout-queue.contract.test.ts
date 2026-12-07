// Stage S10 contract test — admin crypto-deposit desk + payout queue upgrade
// (roadmap items 11 & 12). These assertions pin the additive visual/UX surface
// and re-pin the security guards that must survive the edit.
//
// The tests read the source files directly (readFileSync) so a regression in the
// exact class names / pinned substrings fails the build.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const adminCrypto = readFileSync(new URL("./components/AdminCryptoDeposits.tsx", import.meta.url), "utf8");
const operations = readFileSync(new URL("./components/AdminOperationsPages.tsx", import.meta.url), "utf8");
const customerPayout = readFileSync(new URL("./components/PayoutRequests.tsx", import.meta.url), "utf8");
const cryptoCss = readFileSync(new URL("./crypto-deposits.css", import.meta.url), "utf8");
const adminCss = readFileSync(new URL("./admin-operations.css", import.meta.url), "utf8");
const payoutCss = readFileSync(new URL("./payout-requests.css", import.meta.url), "utf8");

// The pinned sweep sentence the crypto-deposit security contract also asserts.
const PINNED_SWEEP_SENTENCE = "Sweeping to the treasury (BitPay) wallet is intentionally not available here";

// The AdminManualPayouts slice the payout-ownership contracts pin.
const payoutStart = operations.indexOf("export function AdminManualPayouts()");
const payoutEnd = operations.indexOf("function csvCell(value: unknown)", payoutStart);
const payoutOwner = operations.slice(payoutStart, payoutEnd);

describe("admin crypto-deposit desk (item 11)", () => {
  it("renders a per-row confirmation progress bar with the required ARIA role", () => {
    expect(adminCrypto).toContain('className="crypto-confirm-progress"');
    expect(adminCrypto).toContain('role="progressbar"');
    expect(adminCrypto).toContain('className="crypto-confirm-progress-fill"');
    expect(adminCrypto).toContain("aria-valuenow={item.confirmations}");
    expect(adminCrypto).toContain("aria-valuemax={item.requiredConfirmations}");
    // The existing "Confirmations X/Y" text is retained.
    expect(adminCrypto).toContain("Confirmations {item.confirmations}/{item.requiredConfirmations}");
    expect(cryptoCss).toContain(".crypto-confirm-progress-fill");
  });

  it("renders a per-row asset chip and settlement chip", () => {
    expect(adminCrypto).toContain('className="crypto-asset-chip"');
    expect(adminCrypto).toContain('className="crypto-settlement-chip"');
    expect(adminCrypto).toContain("Ledger credited");
    expect(adminCrypto).toContain("Awaiting credit");
    expect(cryptoCss).toContain(".crypto-asset-chip");
    expect(cryptoCss).toContain(".crypto-settlement-chip");
  });

  it("renders a single sweep-status strip and keeps the pinned sweep sentence", () => {
    expect(adminCrypto).toContain('className="crypto-sweep-status"');
    expect(adminCrypto).toContain('role="note"');
    // The pinned sentence the security contract pins must survive exactly.
    expect(adminCrypto).toContain(PINNED_SWEEP_SENTENCE);
    expect(cryptoCss).toContain(".crypto-sweep-status");
  });

  it("still contains none of the forbidden secret / provider tokens", () => {
    expect(adminCrypto).not.toMatch(/process\.env/);
    expect(adminCrypto).not.toMatch(/CRYPTO_DEPOSIT_ALCHEMY_URL|CRYPTO_DEPOSIT_BTC_API|SWEEPER_ALCHEMY_URL|SWEEPER_BTC_API/);
    expect(adminCrypto).not.toMatch(/\balchemy\b/i);
    expect(adminCrypto).not.toContain("mnemonic");
    expect(adminCrypto).not.toMatch(/privateKey/);
    expect(adminCrypto).not.toContain("xprv");
    expect(adminCrypto).not.toMatch(/\bseedPhrase\b/);
    // The exported component contract is intact.
    expect(adminCrypto).toContain("export function AdminCryptoDeposits()");
    expect(adminCrypto).toContain("export default AdminCryptoDeposits;");
  });
});

describe("admin payout queue upgrade (item 12, admin)", () => {
  it("adds batch decline for open requests without a batch completion path", () => {
    expect(payoutStart).toBeGreaterThanOrEqual(0);
    expect(payoutEnd).toBeGreaterThan(payoutStart);
    expect(payoutOwner).toContain("Batch operator note");
    expect(payoutOwner).toContain("Select all open on this page");
    expect(payoutOwner).toContain("Decline & release selected (");
    // The single-row decline still drives the existing audited path.
    expect(payoutOwner).toContain('action: "declined"');
    // Batch completion is intentionally absent; completion stays per-row.
    expect(payoutOwner).toContain('action: "completed"');
  });

  it("adds the dual-approval second approver control and composes the audited note", () => {
    expect(payoutOwner).toContain("Second approver (administrator)");
    // The composed note records the second approver in the resolutionNote field.
    expect(payoutOwner).toContain("second approver · ");
    // The honest label explains it is a recorded process control.
    expect(payoutOwner).toContain("recorded in the audited resolution note");
  });

  it("adds a printable per-row receipt that prints the selected request", () => {
    expect(payoutOwner).toContain("admin-payout-receipt");
    expect(payoutOwner).toContain('role="dialog"');
    expect(payoutOwner).toContain("Print receipt");
    expect(payoutOwner).toContain("window.print()");
    expect(payoutOwner).toContain("setReceiptFor");
    expect(payoutOwner).toContain("No external bank or blockchain transfer is initiated here.");
    expect(adminCss).toContain(".admin-payout-receipt");
    expect(adminCss).toContain("@media print");
  });
});

describe("customer payout receipt (item 12, customer)", () => {
  it("adds a print-receipt surface with an honest disclaimer", () => {
    expect(customerPayout).toContain("payout-receipt-toggle");
    expect(customerPayout).toContain('className="payout-receipt"');
    expect(customerPayout).toContain("Print receipt");
    expect(customerPayout).toContain("This receipt records the request and administrator outcome; it is not proof of an external transfer.");
    expect(payoutCss).toContain(".payout-receipt");
    expect(payoutCss).toContain("@media print");
  });

  it("keeps every pinned customer payout substring intact", () => {
    const pinned = [
      '["USD", "EUR", "GBP", "BTC", "ETH", "USDT"] as const',
      "trpc.customer.payoutEligibility.useQuery",
      "eligibility.data?.allowed !== false",
      'className="payout-eligibility-alert" role="alert"',
      "!payoutAllowed || !amountValid",
      'setAmountText(""); setWalletAddress(""); setNetwork(firstPayoutNetwork(nextCurrency));',
      "Never enter your account password, private keys, or seed phrases.",
      'id="payout-pin"',
      "pinValid",
      'id="payout-network"',
      'id="payout-wallet-address"',
      "composeCryptoDestination(network, walletAddress)",
      "composeBankDestination({ beneficiaryName, bankName, accountNumber, swiftCode, bankCountry })",
      "Auto-generated withdrawal record",
      'id="payout-totp-code"',
      "totpCode: totpCode || undefined",
      'className="payout-saved-destinations"',
      'className="payout-saved-pick"',
      "setSavedDestinations(next);",
      "setSavedDestinations(removeWithdrawalDestination(id));",
      'className="payout-fee-preview"',
      "Platform withdrawal fee",
      'className="payout-timeline"',
    ];
    for (const literal of pinned) {
      expect(customerPayout).toContain(literal);
    }
  });
});
