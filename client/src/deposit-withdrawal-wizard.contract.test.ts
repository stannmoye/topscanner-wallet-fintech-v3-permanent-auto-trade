import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const cryptoDeposits = readFileSync(
  new URL("./components/CryptoDeposits.tsx", import.meta.url),
  "utf8",
);
const bankDeposits = readFileSync(
  new URL("./components/BankDeposits.tsx", import.meta.url),
  "utf8",
);
const depositNav = readFileSync(new URL("./deposit-navigation.ts", import.meta.url), "utf8");
const payoutRequests = readFileSync(
  new URL("./components/PayoutRequests.tsx", import.meta.url),
  "utf8",
);
const withdrawalNav = readFileSync(new URL("./withdrawal-navigation.ts", import.meta.url), "utf8");

// Deposit-side styling for the address book, per-chain QR and confirmation bar.
const cryptoCss = readFileSync(new URL("./crypto-deposits.css", import.meta.url), "utf8");
const bankCss = readFileSync(new URL("./bank-deposits.css", import.meta.url), "utf8");
const payoutCss = readFileSync(new URL("./payout-requests.css", import.meta.url), "utf8");

describe("customer deposit flow upgrade (item 3)", () => {
  it("renders a per-chain QR code and a copy action from the deposit address", () => {
    expect(cryptoDeposits).toContain('import { QRCodeSVG } from "qrcode.react";');
    expect(cryptoDeposits).toContain("<QRCodeSVG");
    expect(cryptoDeposits).toContain("navigator.clipboard.writeText");
    expect(cryptoDeposits).toContain('aria-expanded={showQrFor === entry.chain}');
    expect(cryptoDeposits).toContain("crypto-address-book-qr");
  });

  it("keeps a per-account address book backed by browser-local labels", () => {
    expect(depositNav).toContain('const DEPOSIT_ADDRESS_BOOK_KEY = "arbitrade:deposit-address-book";');
    expect(depositNav).toContain("export function readDepositAddressBook(): Record<string, string> {");
    expect(depositNav).toContain("export function setDepositAddressLabel(chain: string, label: string): Record<string, string> {");
    expect(cryptoDeposits).toContain("import { readDepositAddressBook, setDepositAddressLabel } from \"../deposit-navigation\";");
    expect(cryptoDeposits).toContain("setBookLabels(setDepositAddressLabel(entry.chain, event.target.value))");
    expect(cryptoDeposits).toContain('className="crypto-address-book"');
  });

  it("shows a confirmation progress bar and an explorer deep-link per crypto deposit", () => {
    expect(cryptoDeposits).toContain('className="crypto-confirm-progress"');
    expect(cryptoDeposits).toContain('role="progressbar"');
    expect(cryptoDeposits).toContain("cryptoDepositExplorerUrl(deposit.chain, deposit.txHash)");
    expect(cryptoDeposits).toContain("View on explorer");
    expect(cryptoCss).toContain(".crypto-confirm-progress-bar");
    expect(cryptoCss).toContain("@media(prefers-reduced-motion:reduce){.crypto-confirm-progress-bar{transition:none}}");
  });

  it("shows a review/confirmation progress bar per bank deposit", () => {
    expect(bankDeposits).toContain("const DEPOSIT_REVIEW_MAX = 3;");
    expect(bankDeposits).toContain("function depositReviewStep(status: string): number {");
    expect(bankDeposits).toContain('className="bank-deposit-review-progress"');
    expect(bankDeposits).toContain("aria-valuenow={depositReviewStep(deposit.status)}");
    expect(bankCss).toContain(".bank-deposit-review-bar");
    expect(bankCss).toContain("@media(prefers-reduced-motion:reduce){.bank-deposit-review-bar{transition:none}}");
  });
});

describe("customer withdrawal wizard (item 4)", () => {
  it("offers a saved-destinations picker that repopulates the form", () => {
    expect(payoutRequests).toContain("listSavedWithdrawalDestinations");
    expect(payoutRequests).toContain('className="payout-saved-destinations"');
    expect(payoutRequests).toContain('className="payout-saved-pick"');
    expect(payoutRequests).toContain("const applyDestination = (destination: SavedWithdrawalDestination) => {");
    expect(payoutRequests).toContain("onClick={() => applyDestination(destination)}");
  });

  it("persists saved destinations in the browser only", () => {
    expect(withdrawalNav).toContain('const SAVED_DESTINATIONS_KEY = "arbitrade:withdrawal-destinations";');
    expect(withdrawalNav).toContain("export function listSavedWithdrawalDestinations(currency?: string): SavedWithdrawalDestination[] {");
    expect(withdrawalNav).toContain("export function saveWithdrawalDestination(entry: Omit<SavedWithdrawalDestination, \"id\" | \"savedAt\">): SavedWithdrawalDestination[] {");
    expect(withdrawalNav).toContain("export function removeWithdrawalDestination(id: string): SavedWithdrawalDestination[] {");
    expect(payoutRequests).toContain("const next = saveWithdrawalDestination(");
    expect(payoutRequests).toContain("setSavedDestinations(next);");
    expect(payoutRequests).toContain("setSavedDestinations(removeWithdrawalDestination(id));");
  });

  it("previews the fee and estimated timing before confirming", () => {
    expect(payoutRequests).toContain('className="payout-fee-preview"');
    expect(payoutRequests).toContain("Platform withdrawal fee");
    expect(payoutRequests).toContain("Estimated processing");
    expect(payoutRequests).toContain("This is an estimate, not a guaranteed settlement time.");
    expect(payoutCss).toContain(".payout-fee-preview-grid");
  });

  it("shows a per-request status timeline built from the lifecycle vocabulary", () => {
    expect(payoutRequests).toContain("function payoutTimelineSteps(status: string): PayoutTimelineStep[] {");
    expect(payoutRequests).toContain("payoutTimelineSteps(request.status).map((step) => (");
    expect(payoutRequests).toContain('className="payout-timeline"');
    expect(payoutRequests).toContain("aria-expanded={timelineFor === Number(request.id)}");
    expect(payoutCss).toContain(".payout-timeline-step.is-done .payout-timeline-dot");
    expect(payoutCss).toContain(".payout-timeline-step.is-current .payout-timeline-dot");
  });
});
