import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const server = readFileSync(new URL("./bankDeposits.ts", import.meta.url), "utf8");
const shared = readFileSync(new URL("../shared/bank-deposits.ts", import.meta.url), "utf8");
const router = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../drizzle/0139_bank_transfer_deposits.sql", import.meta.url), "utf8");
const journal = readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8");
const customerUi = readFileSync(new URL("../client/src/components/BankDeposits.tsx", import.meta.url), "utf8");
const adminUi = readFileSync(new URL("../client/src/components/AdminBankDeposits.tsx", import.meta.url), "utf8");
const adminNav = readFileSync(new URL("../client/src/admin-navigation.ts", import.meta.url), "utf8");
const appShell = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
const depositNav = readFileSync(new URL("../client/src/deposit-navigation.ts", import.meta.url), "utf8");

const createStart = server.indexOf("export async function createCustomerBankDeposit");
const listStart = server.indexOf("export async function listCustomerBankDeposits");
const resolveStart = server.indexOf("export async function resolveCustomerBankDeposit");
const analyticsStart = server.indexOf("export async function getBankDepositAnalytics");
const createService = server.slice(createStart, listStart);
const resolveService = server.slice(resolveStart, analyticsStart);

describe("bank-transfer deposit contract", () => {
  it("supports only USD, EUR and GBP bank transfers across the catalogue, router and client", () => {
    expect(shared).toContain('export const BANK_DEPOSIT_CURRENCIES = ["USD", "EUR", "GBP"] as const');
    expect(shared).toContain("Deposits are supported in USD, EUR and GBP only.");
    expect(router).toContain('z.enum(["USD", "EUR", "GBP"])');
    expect(customerUi).toContain('const DEPOSIT_CURRENCIES = ["USD", "EUR", "GBP"] as const');
    // Bank transfer only: no card or third-party provider wiring anywhere.
    expect(server).not.toContain("stripe");
    expect(server).not.toContain("paymentProvider");
    expect(customerUi).toContain("Bank transfer only");
  });

  it("ships standard, per-currency banking details that admins override and the portal labels when unset", () => {
    expect(shared).toContain("export const STANDARD_BANK_DETAILS");
    expect(shared).toContain("export function resolveBankDepositDetails");
    expect(shared).toContain("export function bankDepositDetailFields");
    expect(shared).toContain("export function bankDepositDetailsArePlaceholders");
    // A blank override falls back to the standard default so a required field can never blank out.
    expect(shared).toContain("return candidate || fallback;");
    // Sending instructions are part of the per-currency detail set.
    expect(shared).toContain("instructions: string[]");
    expect(shared).toContain("notes: string[]");
  });

  it("creates the three additive deposit tables in a tracked migration and provision them at runtime", () => {
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS `bank_deposit_references`");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS `bank_deposit_reference_history`");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS `bank_transfer_deposits`");
    expect(migration).toContain("UNIQUE KEY `bank_deposit_references_reference` (`reference`)");
    expect(migration).toContain("UNIQUE KEY `bank_transfer_deposits_idem` (`idempotencyKey`)");
    expect(migration).toContain("`amountMinor` bigint NOT NULL");
    expect(journal).toContain('"tag": "0139_bank_transfer_deposits"');
    // Runtime helper mirrors the migration so hosts on guarded main migrations still get the tables.
    expect(server).toContain("export function ensureBankDepositSchema");
    expect(server).toContain("CREATE TABLE IF NOT EXISTS bank_deposit_references");
    expect(server).toContain("CREATE TABLE IF NOT EXISTS bank_transfer_deposits");
    expect(server).toContain("getRawDbPool()");
  });

  it("auto-generates a unique account-style reference per customer and currency, and lets the customer rotate it", () => {
    expect(server).toContain("export async function getOrCreateDepositReference");
    expect(server).toContain("export async function regenerateDepositReference");
    // Account-style reference e.g. WBUSD0048291370 — unique, enforced by a UNIQUE key with a retry loop.
    expect(server).toContain("return `WB${currency}${digits}`;");
    expect(server).toContain("bank_deposit_references_reference (reference)");
    expect(server).toContain("function isDuplicateKeyError(");
    expect(server).toContain('code === "ER_DUP_ENTRY"');
    expect(server).toContain("for (let attempt = 0; attempt < 6; attempt += 1)");
    // Rotation updates the stored reference in place and records the audit trail.
    expect(server).toContain("SET reference = ?, rotatedCount = rotatedCount + 1");
    expect(server).toContain("export async function listDepositReferenceHistory");
    expect(server).toContain('INSERT INTO bank_deposit_reference_history');
    // Customer portal exposes the reference and a regenerate action.
    expect(router).toContain("regenerateDepositReference: protectedProcedure");
    expect(customerUi).toContain("trpc.customer.regenerateDepositReference.useMutation");
    expect(customerUi).toContain("bank-deposit-reference-value");
  });

  it("stores every value server-side from the admin portal with no hard-coded policy", () => {
    expect(server).toContain('export const BANK_DEPOSIT_DETAILS_SETTING_KEY = "bankdeposit.details"');
    expect(server).toContain('export const BANK_DEPOSIT_LIMITS_SETTING_KEY = "bankdeposit.limits"');
    expect(server).toContain('export const BANK_DEPOSIT_VELOCITY_SETTING_KEY = "bankdeposit.velocity"');
    expect(server).toContain('export const BANK_DEPOSIT_AVAILABILITY_SETTING_KEY = "bankdeposit.availability"');
    expect(server).toContain('export const BANK_DEPOSIT_PRESETS_SETTING_KEY = "bankdeposit.presets"');
    expect(server).toContain('export const BANK_DEPOSIT_SLA_SETTING_KEY = "bankdeposit.slaHours"');
    expect(server).toContain("await getAppSetting(");
    expect(server).toContain("await setAppSetting(");
    expect(server).toContain("export async function saveBankDepositSettings");
    expect(server).toContain("export async function saveBankDepositSlaHours");
    // Shared defaults are only fallbacks, never the live policy.
    expect(shared).toContain("Every value here is only a DEFAULT.");
  });

  it("credits a confirmed deposit only through the authoritative ledger path, idempotently", () => {
    expect(createService).toContain("INSERT INTO bank_transfer_deposits");
    // Recording intent moves no funds: the create path never touches a wallet or the ledger.
    expect(createService).not.toContain("adjustCustomerBalance");
    expect(createService).not.toContain("UPDATE wallets");
    // The single authoritative credit happens on admin confirmation.
    expect(resolveService).toContain("adjustCustomerBalance(adminId, {");
    expect(resolveService).toContain('mode: "credit"');
    expect(resolveService).toContain('creditClassification: "qualifying_deposit"');
    expect(resolveService).toContain("idempotencyKey: `bank-deposit:${deposit.depositReference}`");
    // The deposit record is marked credited and linked to the ledger entry.
    expect(resolveService).toContain("SET status = 'credited'");
    expect(resolveService).toContain("ledgerId = ?");
    expect(resolveService).not.toContain("UPDATE wallets");
    expect(server).toContain("ledgerId int NULL");
  });

  it("is idempotent on customer submission so a retry cannot double-record a deposit", () => {
    expect(server).toContain("UNIQUE KEY bank_transfer_deposits_idem (idempotencyKey)");
    expect(createService).toContain("SELECT * FROM bank_transfer_deposits WHERE idempotencyKey = ? LIMIT 1");
    expect(createService).toContain("idempotentReplay: true as const");
    expect(createService).toContain("idempotency key was already used for a different deposit.");
    // The router bounds the key and the client rotates it on every form change.
    expect(router).toContain("idempotencyKey: z.string().trim().min(8).max(160)");
    expect(customerUi).toContain("function newIdempotencyKey()");
    expect(customerUi).toContain("globalThis.crypto?.randomUUID?.()");
    expect(customerUi).toContain("setIdempotencyKey(newIdempotencyKey())");
  });

  it("fails closed on availability, limits and per-customer velocity before recording a deposit", () => {
    expect(createService).toContain("if (!availability[currency].enabled)");
    expect(createService).toContain("input.amountMinor < limit.minimumMinor");
    expect(createService).toContain("input.amountMinor > limit.maximumMinor");
    expect(createService).toContain("usage.todayMinor + input.amountMinor > cap.dailyMinor");
    expect(createService).toContain("usage.monthMinor + input.amountMinor > cap.monthlyMinor");
    expect(createService).toContain("would exceed your daily deposit limit");
    expect(createService).toContain("would exceed your monthly deposit limit");
    // Velocity usage counts open and credited deposits only.
    expect(server).toContain("status IN ('submitted','processing','credited')");
  });

  it("exposes customer-owned deposit procedures and admin-only configuration under the right guards", () => {
    expect(router).toContain("depositBankDetails: protectedProcedure");
    expect(router).toContain("createDeposit: protectedProcedure");
    expect(router).toContain("bankDeposits: protectedProcedure");
    expect(router).toContain("cancelDeposit: protectedProcedure");
    expect(router).toContain("bankDepositSettings: adminProcedure");
    expect(router).toContain("saveBankDepositSettings: adminProcedure");
    expect(router).toContain("saveBankDepositSla: adminProcedure");
    expect(router).toContain("resolveBankDeposit: adminProcedure");
    expect(router).toContain("bankDepositAnalytics: adminProcedure");
    // No admin mutation leaks into the protected customer namespace.
    const customerBlock = router.slice(router.indexOf("depositBankDetails: protectedProcedure"), router.indexOf("walletPreferences: protectedProcedure"));
    expect(customerBlock).not.toContain("adminProcedure");
    expect(customerBlock).not.toContain("saveBankDepositSettings");
  });

  it("lets the administrator edit and review from a dedicated console", () => {
    expect(adminUi).toContain("trpc.adminOperations.bankDepositSettings.useQuery");
    expect(adminUi).toContain("trpc.adminOperations.saveBankDepositSettings.useMutation");
    expect(adminUi).toContain("trpc.adminOperations.resolveBankDeposit.useMutation");
    expect(adminUi).toContain("trpc.adminOperations.bankDepositAnalytics.useQuery");
    // Reconciliation aids and the overdue SLA flag are surfaced to the reviewer.
    expect(adminUi).toContain("duplicateReference");
    expect(adminUi).toContain("possibleDuplicateAmount");
    expect(adminUi).toContain("overdue");
    expect(adminUi).toContain("qualifying deposit");
    // Admin navigation entry is registered with the deposit target.
    expect(adminNav).toContain('id: "bank-deposits"');
    expect(adminNav).toContain('target: "bankDeposits"');
  });

  it("wires the customer deposit section and wallet tiles into the portal shell", () => {
    expect(appShell).toContain('import { requestWalletDeposit } from "./deposit-navigation"');
    expect(appShell).toContain('"dashboard","intelligence","opportunities","wallet","deposit","withdraw"');
    expect(appShell).toContain('"bankDeposits"');
    expect(appShell).toContain("requestWalletDeposit(row.currency)");
    expect(appShell).toContain('className="wallet-card-deposit"');
    expect(depositNav).toContain('export const DEPOSIT_SECTION = "deposit"');
    expect(depositNav).toContain('"arbitrade:customer-navigate"');
  });

  it("surfaces overdue-review and USD analytics for the deposit desk", () => {
    expect(server).toContain("export async function listAdminBankDeposits");
    expect(server).toContain("export async function getBankDepositAnalytics");
    expect(server).toContain("overdueCount");
    expect(server).toContain("creditedUsdTotal");
    expect(server).toContain("pendingUsdTotal");
    // Overdue is derived from the admin-configured SLA, not a hard-coded window.
    expect(server).toContain("NOW() - INTERVAL ? HOUR");
    expect(server).toContain("export async function readBankDepositSlaHours");
  });
});
