import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const server = readFileSync(new URL("./bankDeposits.ts", import.meta.url), "utf8");
const shared = readFileSync(new URL("../shared/bank-deposits.ts", import.meta.url), "utf8");
const router = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../drizzle/0139_bank_transfer_deposits.sql", import.meta.url), "utf8");
const proofMigration = readFileSync(new URL("../drizzle/0140_bank_deposit_proof_events.sql", import.meta.url), "utf8");
const journal = readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8");
const customerUi = readFileSync(new URL("../client/src/components/BankDeposits.tsx", import.meta.url), "utf8");
const adminUi = readFileSync(new URL("../client/src/components/AdminBankDeposits.tsx", import.meta.url), "utf8");
const adminNav = readFileSync(new URL("../client/src/admin-navigation.ts", import.meta.url), "utf8");
const appShell = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
const depositNav = readFileSync(new URL("../client/src/deposit-navigation.ts", import.meta.url), "utf8");
const coreIndex = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");
const localStorageRoutes = readFileSync(new URL("./_core/localStorageRoutes.ts", import.meta.url), "utf8");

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
    // Velocity usage counts open (including second-approval) and credited deposits only.
    expect(server).toContain("status IN ('submitted','processing','awaiting_approval','credited')");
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
    // Finding #9: the Home "Add funds" shortcut and the Wallet "Fund wallet"
    // action are the same canonical deposit entry (USD), not a dead toast, so
    // both open the deposit page identically.
    expect(appShell).toContain('onClick={()=>requestWalletDeposit("USD")}><Plus size={15}/> Add funds');
    expect(appShell).toContain('onClick={()=>requestWalletDeposit("USD")}><Plus size={15}/> Fund wallet');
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

  it("lets a customer attach a screenshot or PDF proof of payment through a scoped, owner-locked upload", () => {
    // Shared policy the picker and the server agree on.
    expect(shared).toContain("export const DEPOSIT_PROOF_ACCEPT = \"image/*,application/pdf\"");
    expect(shared).toContain("export const DEPOSIT_PROOF_MAX_MB = 15");
    expect(shared).toContain("export const DEPOSIT_PROOF_ALLOWED_MIME_TYPES");
    // Server-side validation: proof policy, attachment gate, and a customer-scoped key.
    expect(server).toContain("export function depositProofUploadPolicy");
    expect(server).toContain("export function isAllowedDepositProofUpload");
    expect(server).toContain("export function isValidDepositProofStorageKey");
    expect(server).toContain("^bank-deposit-proofs\\/([1-9][0-9]*)\\/([a-f0-9]{48})-([A-Za-z0-9._-]{1,120})$");
    expect(server).toContain("export async function getDepositProofAccess");
    expect(server).toContain("export async function attachCustomerDepositProof");
    expect(server).toContain("export async function removeCustomerDepositProof");
    expect(server).toContain("function normalizeProofInput");
    // Two-phase upload endpoints, mirroring the support-attachment pattern.
    expect(coreIndex).toContain('app.post("/api/bank-deposits/proof/prepare-upload"');
    expect(coreIndex).toContain('app.put("/api/bank-deposits/proof/upload", express.raw({ type: "*/*", limit: "20mb" })');
    expect(coreIndex).toContain("bank-deposit-proofs/${user.id}/");
    expect(coreIndex).toContain("writeStorageObject(key, req.body, mimeType)");
    // Read authorization is owner-or-admin; anyone else is 404 (fail closed).
    expect(localStorageRoutes).toContain('key.startsWith("bank-deposit-proofs/")');
    expect(localStorageRoutes).toContain("getDepositProofAccess");
    expect(localStorageRoutes).toContain('user.role !== "admin" && Number(proof.userId) !== Number(user.id)');
    // Customer router + UI.
    expect(router).toContain("attachDepositProof: protectedProcedure");
    expect(router).toContain("removeDepositProof: protectedProcedure");
    expect(customerUi).toContain("async function uploadDepositProofFile");
    expect(customerUi).toContain("DEPOSIT_PROOF_ACCEPT");
    // Tamper-evidence: the bytes are hashed client-side before the row is attached.
    expect(customerUi).toContain("crypto.subtle.digest");
  });

  it("keeps an append-only audit trail of every deposit event", () => {
    expect(server).toContain("CREATE TABLE IF NOT EXISTS bank_deposit_events");
    expect(server).toContain("CREATE_EVENTS_TABLE_SQL");
    expect(server).toContain("const DEPOSIT_COLUMN_MIGRATIONS");
    expect(server).toContain("async function recordDepositEvent");
    expect(server).toContain("export async function listDepositEvents");
    // Additive, idempotent column migration: ER_DUP_FIELDNAME (1060) is swallowed.
    expect(server).toContain("1060");
    expect(proofMigration).toContain("CREATE TABLE IF NOT EXISTS `bank_deposit_events`");
    expect(proofMigration).toContain("ALTER TABLE `bank_transfer_deposits`");
    expect(proofMigration).toContain("ADD COLUMN IF NOT EXISTS `proofStorageKey`");
    expect(journal).toContain('"tag": "0140_bank_deposit_proof_events"');
    // Both portals can read the trail.
    expect(router).toContain("depositEvents: protectedProcedure");
    expect(router).toContain("bankDepositEvents: adminProcedure");
    expect(customerUi).toContain("trpc.customer.depositEvents.useQuery");
    expect(adminUi).toContain("trpc.adminOperations.bankDepositEvents.useQuery");
  });

  it("holds a large credit for a different administrator (maker–checker dual approval)", () => {
    expect(server).toContain('export const BANK_DEPOSIT_APPROVAL_SETTING_KEY = "bankdeposit.approvalThresholds"');
    expect(server).toContain("export async function readBankDepositApprovalThresholds");
    expect(server).toContain("export async function saveBankDepositPolicy");
    expect(server).toContain("A different administrator must complete the second approval.");
    expect(server).toContain("SET status = 'awaiting_approval'");
    expect(server).toContain("approvalRequestedBy");
    expect(server).toContain('"approval_requested"');
    // The router accepts the second-step actions and the policy mutation.
    expect(router).toContain('action: z.enum(["processing", "credited", "declined", "approved", "rejected"])');
    expect(router).toContain("saveBankDepositPolicy: adminProcedure");
    expect(router).toContain('"awaiting_approval"');
    // The admin console surfaces the approve/reject step and the threshold editor.
    expect(adminUi).toContain("saveBankDepositPolicy.useMutation");
    expect(adminUi).toContain('beginResolve(item, "approved")');
    expect(adminUi).toContain('beginResolve(item, "rejected")');
    expect(adminUi).toContain("Second-approval threshold");
  });

  it("auto-cancels unconfirmed deposits past the admin-configured expiry window", () => {
    expect(server).toContain('export const BANK_DEPOSIT_EXPIRY_SETTING_KEY = "bankdeposit.expiryHours"');
    expect(server).toContain("export async function readBankDepositExpiryHours");
    expect(server).toContain("export async function sweepExpiredBankDeposits");
    expect(server).toContain('"expired"');
    // The sweep runs on the monitored worker loop, unref'd so it never pins the process.
    expect(coreIndex).toContain('runMonitoredWorkerCycle("bank-deposit-expiry"');
    expect(coreIndex).toContain("bankDepositExpiryTimer.unref()");
    // The window is editable from the admin policy card.
    expect(adminUi).toContain("Auto-expiry window");
  });

  it("lets a customer report a payment discrepancy and an admin resolve it without moving funds", () => {
    expect(server).toContain("export async function reportDepositDiscrepancy");
    expect(server).toContain("export async function resolveDepositDispute");
    expect(server).toContain('"dispute_reported"');
    expect(server).toContain('"dispute_resolved"');
    // Resolving a dispute never touches the ledger; it only records the finding.
    expect(server).toContain("SET disputed = 0, disputeNote = ?");
    expect(router).toContain("disputeDeposit: protectedProcedure");
    expect(router).toContain("resolveBankDepositDispute: adminProcedure");
    expect(customerUi).toContain("trpc.customer.disputeDeposit.useMutation");
    expect(adminUi).toContain("trpc.adminOperations.resolveBankDepositDispute.useMutation");
  });

  it("exports deposits to CSV from one shared, byte-identical serializer", () => {
    expect(shared).toContain("export function bankDepositsToCsv");
    expect(shared).toContain("export type CsvColumn");
    expect(customerUi).toContain("bankDepositsToCsv");
    expect(customerUi).toContain("Export CSV");
    expect(adminUi).toContain("bankDepositsToCsv");
    expect(adminUi).toContain("Export CSV");
  });

  it("counts the second-approval and discrepancy queues separately in analytics", () => {
    expect(server).toContain("awaitingApprovalCount");
    expect(server).toContain("disputedCount");
    expect(adminUi).toContain("awaitingApprovalCount");
    expect(adminUi).toContain("disputedCount");
  });
});
