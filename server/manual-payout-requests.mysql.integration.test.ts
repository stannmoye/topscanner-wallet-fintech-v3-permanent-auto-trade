import crypto from "node:crypto";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { totpAtStep } from "./modules/totp";
import {
  cancelCustomerPayoutRequest,
  createCustomerPayoutRequest,
  getCustomerPayoutEligibility,
  getCustomerAuthenticatorStatus,
  startCustomerAuthenticatorEnrollment,
  confirmCustomerAuthenticatorEnrollment,
  generateCustomerAuthenticatorRecoveryCodes,
  startCustomerAuthenticatorRecoveryReplacement,
  startCustomerAuthenticatorReplacement,
  confirmCustomerAuthenticatorReplacement,
  deleteAdminCustomer,
  deleteAdminCustomers,
  getDb,
  listCustomerPayoutRequests,
  resolveCustomerPayoutRequest,
  setCustomerWithdrawalPin,
  clearCustomerWithdrawalPin,
  getCustomerWithdrawalPinStatus,
} from "./db";

const databaseUrl = process.env.PAYOUT_TEST_DATABASE_URL;
const integrationDescribe = databaseUrl ? describe : describe.skip;

type WalletBalance = { availableMinor: number; lockedMinor: number; promotionalMinor: number };
type PayoutInput = {
  currency: "USD" | "EUR" | "GBP" | "BTC" | "ETH" | "USDT";
  amountMinor: number;
  destinationType: "bank_transfer" | "crypto_transfer";
  destinationDetails: string;
  idempotencyKey: string;
  /** The 6-digit withdrawal PIN required for every request. */
  pin: string;
  totpCode?: string;
};

/** The 6-digit withdrawal PIN every fixture customer sets before withdrawing. */
const FIXTURE_WITHDRAWAL_PIN = "123456";

integrationDescribe("manual payout lifecycle against disposable MySQL/MariaDB", () => {
  const pool = databaseUrl ? mysql.createPool(databaseUrl) : null;
  const fixtureUserIds: number[] = [];
  let previousPolicy: string | null = null;
  let policyExisted = false;
  let adminId = 0;

  const unique = (prefix: string) => prefix + "-" + crypto.randomUUID();
  const destination = "Beneficiary Example; Example Bank; account 0000123456";

  async function setPolicy(policy: Record<string, unknown>) {
    if (!pool) throw new Error("Missing payout test database pool");
    await pool.execute(
      "INSERT INTO app_settings (settingKey,settingValue) VALUES ('policy.defaults',?) ON DUPLICATE KEY UPDATE settingValue=VALUES(settingValue)",
      [JSON.stringify(policy)],
    );
  }

  async function createAccount(role: "user" | "admin" = "user", options: { withdrawalsEnabled?: boolean; kycRequired?: boolean } = {}) {
    if (!pool) throw new Error("Missing payout test database pool");
    const openId = unique("payout-ci");
    const email = openId + "@example.test";
    const [insert] = await pool.execute<any>(
      "INSERT INTO users (openId,name,email,role,lastSignedIn) VALUES (?,?,?, ?,NOW())",
      [openId, "Payout CI Fixture", email, role],
    );
    const userId = Number(insert.insertId);
    fixtureUserIds.push(userId);

    if (role === "user") {
      await pool.execute(
        "INSERT INTO customer_controls (userId,accountStatus,withdrawalsEnabled,kycRequired,emailVerified) VALUES (?, 'active', ?, ?, 1)",
        [userId, options.withdrawalsEnabled === false ? 0 : 1, options.kycRequired === true ? 1 : 0],
      );
      await pool.execute(
        "INSERT INTO customer_balances (userId,currency,availableMinor,lockedMinor,promotionalMinor,earnedMinor) VALUES (?, 'USD', 10000, 0, 2000, 0)",
        [userId],
      );
      // Every withdrawal requires the customer's 6-digit PIN.
      await setCustomerWithdrawalPin(userId, FIXTURE_WITHDRAWAL_PIN);
    }
    return userId;
  }

  async function balance(userId: number): Promise<WalletBalance> {
    if (!pool) throw new Error("Missing payout test database pool");
    const [rows] = await pool.execute<any[]>(
      "SELECT availableMinor,lockedMinor,promotionalMinor FROM customer_balances WHERE userId=? AND currency='USD' LIMIT 1",
      [userId],
    );
    if (!rows[0]) throw new Error("Expected payout fixture wallet was not found");
    return {
      availableMinor: Number(rows[0].availableMinor),
      lockedMinor: Number(rows[0].lockedMinor),
      promotionalMinor: Number(rows[0].promotionalMinor),
    };
  }

  async function ledgerCount(userId: number, entryType: string) {
    if (!pool) throw new Error("Missing payout test database pool");
    const [rows] = await pool.execute<any[]>(
      "SELECT COUNT(*) AS count FROM balance_ledger WHERE userId=? AND entryType=?",
      [userId, entryType],
    );
    return Number(rows[0].count);
  }

  function requestInput(amountMinor: number, idempotencyKey: string): PayoutInput {
    return {
      currency: "USD",
      amountMinor,
      destinationType: "bank_transfer",
      destinationDetails: destination,
      idempotencyKey,
      pin: FIXTURE_WITHDRAWAL_PIN,
    };
  }

  beforeAll(async () => {
    if (!pool) throw new Error("PAYOUT_TEST_DATABASE_URL is required for the payout integration suite");
    const [policyRows] = await pool.execute<any[]>(
      "SELECT settingValue FROM app_settings WHERE settingKey='policy.defaults' LIMIT 1",
    );
    policyExisted = policyRows.length > 0;
    previousPolicy = policyExisted ? String(policyRows[0].settingValue) : null;

    const [currencyRows] = await pool.execute<any[]>(
      "SELECT code,scale,enabled FROM currency_registry WHERE code='USD' LIMIT 1",
    );
    if (!currencyRows[0] || Number(currencyRows[0].enabled) !== 1 || Number(currencyRows[0].scale) !== 2) {
      throw new Error("The disposable installation must contain an enabled USD currency with scale 2");
    }
    await setPolicy({ kyc: false, withdrawals: true, twofa: false, facial: false });
    adminId = await createAccount("admin");
  });

  afterAll(async () => {
    if (!pool) return;
    if (fixtureUserIds.length) {
      const marks = fixtureUserIds.map(() => "?").join(",");
      const params = [...fixtureUserIds];
      for (const table of [
        "customer_notifications",
        "customer_totp_authenticators",
        "customer_withdrawal_pins",
        "payout_requests",
        "balance_ledger",
        "customer_balances",
        "customer_controls",
        "kyc_profiles",
        "users",
      ]) {
        const idColumn = table === "users" ? "id" : "userId";
        await pool.execute("DELETE FROM " + table + " WHERE " + idColumn + " IN (" + marks + ")", params);
      }
    }
    if (policyExisted && previousPolicy !== null) {
      await pool.execute("UPDATE app_settings SET settingValue=? WHERE settingKey='policy.defaults'", [previousPolicy]);
    } else {
      await pool.execute("DELETE FROM app_settings WHERE settingKey='policy.defaults'");
    }
    const internalDb = await getDb() as any;
    if (internalDb?.$client && typeof internalDb.$client.end === "function") await internalDb.$client.end();
    await pool.end();
  });

  it("reserves non-promotional funds once, replays matching keys, and releases on cancel", async () => {
    const userId = await createAccount();
    const key = unique("payout-idem");
    const input = requestInput(5000, key);

    await expect(createCustomerPayoutRequest(userId, { ...requestInput(1000, unique("fiat-to-crypto")), destinationType: "crypto_transfer" }))
      .rejects.toThrow("USD, EUR, and GBP payouts require a bank-transfer destination");
    await expect(createCustomerPayoutRequest(userId, { ...requestInput(1000, unique("crypto-to-bank")), currency: "BTC", destinationType: "bank_transfer" }))
      .rejects.toThrow("BTC, ETH, and USDT payouts require a crypto-wallet destination");
    expect(await balance(userId)).toEqual({ availableMinor: 10000, lockedMinor: 0, promotionalMinor: 2000 });

    const created = await createCustomerPayoutRequest(userId, input);
    expect(created.status).toBe("processing");
    expect(await balance(userId)).toEqual({ availableMinor: 5000, lockedMinor: 5000, promotionalMinor: 2000 });

    const replay = await createCustomerPayoutRequest(userId, input);
    expect(Number(replay.id)).toBe(Number(created.id));
    expect(await ledgerCount(userId, "payout_reserve")).toBe(1);

    await expect(createCustomerPayoutRequest(userId, requestInput(5001, key)))
      .rejects.toThrow("already used for a different request");
    await expect(createCustomerPayoutRequest(userId, requestInput(3001, unique("payout-too-large"))))
      .rejects.toThrow("exceeds the available non-promotional balance");
    expect(await balance(userId)).toEqual({ availableMinor: 5000, lockedMinor: 5000, promotionalMinor: 2000 });

    const cancelled = await cancelCustomerPayoutRequest(userId, Number(created.id));
    expect(cancelled.status).toBe("cancelled");
    expect(await balance(userId)).toEqual({ availableMinor: 10000, lockedMinor: 0, promotionalMinor: 2000 });
    expect(await ledgerCount(userId, "payout_reserve")).toBe(1);
    expect(await ledgerCount(userId, "payout_release")).toBe(1);
    const history = await listCustomerPayoutRequests(userId);
    expect(history.items.map((item: any) => Number(item.id))).toContain(Number(created.id));
  });

  it("enrolls, replaces, and recovers a customer authenticator without gating payouts", async () => {
    const userId = await createAccount();
    const previousEncryptionKey = process.env.TOTP_ENCRYPTION_KEY;
    process.env.TOTP_ENCRYPTION_KEY = "a".repeat(64);
    try {
      await setPolicy({ kyc: false, withdrawals: true, twofa: true, facial: false });
      // Even under the strictest global policy every customer may request a payout.
      expect(await getCustomerPayoutEligibility(userId)).toMatchObject({ allowed: true });

      // Two tabs may start setup together. Both responses must describe the same
      // persisted pending secret, rather than invalidating the first tab's QR code.
      const [setup, repeatedSetup] = await Promise.all([
        startCustomerAuthenticatorEnrollment(userId),
        startCustomerAuthenticatorEnrollment(userId),
      ]);
      expect(repeatedSetup.secret).toBe(setup.secret);
      expect(repeatedSetup.provisioningUri).toBe(setup.provisioningUri);
      expect(repeatedSetup.expiresAt).toEqual(setup.expiresAt);

      const enrollmentStep = Math.floor(Date.now() / 30_000);
      const enrolled = await confirmCustomerAuthenticatorEnrollment(userId, totpAtStep(setup.secret, enrollmentStep));
      expect(enrolled.recoveryCodes).toHaveLength(10);
      expect(await getCustomerAuthenticatorStatus(userId)).toMatchObject({ enabled: true, recoveryCodesRemaining: 10 });
      expect((await getCustomerPayoutEligibility(userId)).allowed).toBe(true);

      // Replacing a key requires a fresh code from the existing authenticator. The
      // previous key stays enabled until the new key is explicitly confirmed.
      const replacementStartStep = Math.floor(Date.now() / 30_000);
      const replacement = await startCustomerAuthenticatorReplacement(
        userId,
        totpAtStep(setup.secret, replacementStartStep + 1),
      );
      expect(replacement.expiresAt.getMilliseconds()).toBe(0);
      expect(await getCustomerAuthenticatorStatus(userId)).toMatchObject({ enabled: true, replacementPending: true });
      await expect(startCustomerAuthenticatorReplacement(
        userId,
        totpAtStep(setup.secret, replacementStartStep + 1),
      )).rejects.toThrow("invalid, expired, or has already been used");
      await confirmCustomerAuthenticatorReplacement(
        userId,
        totpAtStep(replacement.secret, replacementStartStep),
      );
      expect(await getCustomerAuthenticatorStatus(userId)).toMatchObject({ enabled: true, replacementPending: false, recoveryCodesRemaining: 10 });
      expect((await getCustomerPayoutEligibility(userId)).allowed).toBe(true);

      // Regenerating codes requires an unused current TOTP and invalidates the old set.
      const recoveryCodeStep = Math.floor(Date.now() / 30_000) + 1;
      const regenerated = await generateCustomerAuthenticatorRecoveryCodes(userId, totpAtStep(replacement.secret, recoveryCodeStep));
      expect(regenerated.recoveryCodes).toHaveLength(10);
      expect(await getCustomerAuthenticatorStatus(userId)).toMatchObject({ recoveryCodesRemaining: 10 });

      // Race two lost-device recovery attempts with the same one-time code.
      // Exactly one transaction may consume it and create the pending authenticator.
      const recoveryAttempts = await Promise.allSettled([
        startCustomerAuthenticatorRecoveryReplacement(userId, regenerated.recoveryCodes[0]),
        startCustomerAuthenticatorRecoveryReplacement(userId, regenerated.recoveryCodes[0]),
      ]);
      const successfulRecoveries = recoveryAttempts.filter(
        (attempt): attempt is PromiseFulfilledResult<Awaited<ReturnType<typeof startCustomerAuthenticatorRecoveryReplacement>>> =>
          attempt.status === "fulfilled",
      );
      const rejectedRecoveries = recoveryAttempts.filter((attempt) => attempt.status === "rejected");
      expect(successfulRecoveries).toHaveLength(1);
      expect(rejectedRecoveries).toHaveLength(1);
      expect((rejectedRecoveries[0] as PromiseRejectedResult).reason.message)
        .toContain("invalid or has already been used");
      const recovery = successfulRecoveries[0].value;
      expect(recovery.expiresAt.getMilliseconds()).toBe(0);
      expect(await getCustomerAuthenticatorStatus(userId)).toMatchObject({ enabled: true, replacementPending: true, recoveryCodesRemaining: 9 });
      await confirmCustomerAuthenticatorReplacement(
        userId,
        totpAtStep(recovery.secret, Math.floor(Date.now() / 30_000)),
      );
      expect(await getCustomerAuthenticatorStatus(userId)).toMatchObject({ enabled: true, replacementPending: false, recoveryCodesRemaining: 9 });
      expect((await getCustomerPayoutEligibility(userId)).allowed).toBe(true);

      // A payout request no longer requires an authenticator code.
      const request = await createCustomerPayoutRequest(userId, requestInput(1000, unique("payout-no-code")));
      expect(request.status).toBe("processing");
      expect(await balance(userId)).toEqual({ availableMinor: 9000, lockedMinor: 1000, promotionalMinor: 2000 });
      await cancelCustomerPayoutRequest(userId, Number(request.id));
      expect(await balance(userId)).toEqual({ availableMinor: 10000, lockedMinor: 0, promotionalMinor: 2000 });
    } finally {
      if (previousEncryptionKey === undefined) delete process.env.TOTP_ENCRYPTION_KEY;
      else process.env.TOTP_ENCRYPTION_KEY = previousEncryptionKey;
      await setPolicy({ kyc: false, withdrawals: true, twofa: false, facial: false });
    }
  });

  it("does not require a payout authenticator code even when the customer enabled an authenticator", async () => {
    const userId = await createAccount();
    const previousEncryptionKey = process.env.TOTP_ENCRYPTION_KEY;
    process.env.TOTP_ENCRYPTION_KEY = "b".repeat(64);
    try {
      await setPolicy({ kyc: false, withdrawals: true, twofa: false, facial: false });
      const setup = await startCustomerAuthenticatorEnrollment(userId);
      await confirmCustomerAuthenticatorEnrollment(
        userId,
        totpAtStep(setup.secret, Math.floor(Date.now() / 30_000)),
      );

      // A payout succeeds without any authenticator code.
      const request = await createCustomerPayoutRequest(
        userId,
        requestInput(1000, unique("payout-enabled-authenticator-no-code")),
      );
      expect(request.status).toBe("processing");
      expect(await balance(userId)).toEqual({ availableMinor: 9000, lockedMinor: 1000, promotionalMinor: 2000 });
      expect(await ledgerCount(userId, "payout_reserve")).toBe(1);
      await cancelCustomerPayoutRequest(userId, Number(request.id));
      expect(await balance(userId)).toEqual({ availableMinor: 10000, lockedMinor: 0, promotionalMinor: 2000 });
    } finally {
      if (previousEncryptionKey === undefined) delete process.env.TOTP_ENCRYPTION_KEY;
      else process.env.TOTP_ENCRYPTION_KEY = previousEncryptionKey;
      await setPolicy({ kyc: false, withdrawals: true, twofa: false, facial: false });
    }
  });

  it("marks a request completed only with a unique manual reference and releases declined requests", async () => {
    const userId = await createAccount();
    const paidRequest = await createCustomerPayoutRequest(userId, requestInput(2500, unique("payout-paid")));
    const externalReference = unique("external-transfer");
    const paid = await resolveCustomerPayoutRequest(adminId, {
      requestId: Number(paidRequest.id),
      action: "completed",
      externalReference,
      note: "Administrator verified the manual transfer receipt.",
    });
    expect(paid.status).toBe("completed");
    expect(paid.externalReference).toBe(externalReference);
    expect(paid.resolutionNote).toBe("Administrator verified the manual transfer receipt.");
    expect(await balance(userId)).toEqual({ availableMinor: 7500, lockedMinor: 0, promotionalMinor: 2000 });
    expect(await ledgerCount(userId, "payout_reserve")).toBe(1);
    expect(await ledgerCount(userId, "payout_paid")).toBe(1);

    const rejectedRequest = await createCustomerPayoutRequest(userId, requestInput(4000, unique("payout-reject")));
    const rejected = await resolveCustomerPayoutRequest(adminId, {
      requestId: Number(rejectedRequest.id),
      action: "declined",
      note: "CI fixture decline; no external transfer was sent.",
    });
    expect(rejected.status).toBe("declined");
    expect(rejected.resolutionNote).toBe("CI fixture decline; no external transfer was sent.");
    expect(await balance(userId)).toEqual({ availableMinor: 7500, lockedMinor: 0, promotionalMinor: 2000 });
    expect(await ledgerCount(userId, "payout_release")).toBe(1);

    const duplicateReferenceRequest = await createCustomerPayoutRequest(userId, requestInput(1000, unique("payout-duplicate-ref")));
    await expect(resolveCustomerPayoutRequest(adminId, {
      requestId: Number(duplicateReferenceRequest.id),
      action: "completed",
      externalReference,
      note: "Duplicate reference must be rejected.",
    })).rejects.toThrow("already assigned to another payout");
    expect((await balance(userId)).lockedMinor).toBe(1000);
    await resolveCustomerPayoutRequest(adminId, {
      requestId: Number(duplicateReferenceRequest.id),
      action: "declined",
      note: "Release duplicate-reference fixture.",
    });
    expect(await balance(userId)).toEqual({ availableMinor: 7500, lockedMinor: 0, promotionalMinor: 2000 });
  });

  it("serializes competing administrator resolutions so a request is finalized only once", async () => {
    const userId = await createAccount();
    const request = await createCustomerPayoutRequest(userId, requestInput(1000, unique("payout-race")));
    const results = await Promise.allSettled([
      resolveCustomerPayoutRequest(adminId, {
        requestId: Number(request.id),
        action: "completed",
        externalReference: unique("external-race"),
        note: "Competing completed resolution reason.",
      }),
      resolveCustomerPayoutRequest(adminId, {
        requestId: Number(request.id),
        action: "declined",
        note: "Competing CI resolution.",
      }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const [finalRows] = await pool!.execute<any[]>(
      "SELECT status FROM payout_requests WHERE id=? LIMIT 1",
      [Number(request.id)],
    );
    expect(["completed", "declined"]).toContain(finalRows[0]?.status);
    const current = await balance(userId);
    expect(current.lockedMinor).toBe(0);
    if (finalRows[0].status === "completed") expect(current.availableMinor).toBe(9000);
    else expect(current.availableMinor).toBe(10000);
  });

  it("permanently deletes a customer and every record stored against them", async () => {
    const userId = await createAccount();
    const request = await createCustomerPayoutRequest(userId, requestInput(1000, unique("payout-delete-purge")));

    // Seed the sidelines that previously broke the purge: a queued email keyed by
    // the customer's address, and KYC rows reached through the profile (the
    // kyc_audit_logs predicate references the customer id twice).
    const [emailRows] = await pool!.execute<any[]>("SELECT email FROM users WHERE id=? LIMIT 1", [userId]);
    const email = String(emailRows[0].email);
    await pool!.execute(
      "INSERT INTO email_outbox (recipient,templateKey,encryptedPayload,idempotencyKey) VALUES (?,?,?,?)",
      [email, "payout-approved", "ciphertext", unique("outbox-delete")],
    );
    const [profileInsert] = await pool!.execute<any>("INSERT INTO kyc_profiles (userId) VALUES (?)", [userId]);
    const profileId = Number(profileInsert.insertId);
    await pool!.execute(
      "INSERT INTO kyc_audit_logs (event,profileId,customerId,actorType,recordHash) VALUES ('TEST',?,?,'system','hash-a')",
      [profileId, userId],
    );
    // A row matched only through the profile subquery (customerId stays NULL).
    await pool!.execute(
      "INSERT INTO kyc_audit_logs (event,profileId,customerId,actorType,recordHash) VALUES ('TEST',?,NULL,'system','hash-b')",
      [profileId],
    );

    const result = await deleteAdminCustomer(adminId, userId);
    expect(result.success).toBe(true);
    expect(result.userId).toBe(userId);

    const [userRows] = await pool!.execute<any[]>("SELECT id FROM users WHERE id=? LIMIT 1", [userId]);
    const [payoutRows] = await pool!.execute<any[]>("SELECT id FROM payout_requests WHERE userId=? LIMIT 1", [userId]);
    const [balanceRows] = await pool!.execute<any[]>("SELECT id FROM customer_balances WHERE userId=? LIMIT 1", [userId]);
    const [controlRows] = await pool!.execute<any[]>("SELECT id FROM customer_controls WHERE userId=? LIMIT 1", [userId]);
    const [outboxRows] = await pool!.execute<any[]>("SELECT id FROM email_outbox WHERE recipient=? LIMIT 1", [email]);
    const [profileRows] = await pool!.execute<any[]>("SELECT id FROM kyc_profiles WHERE userId=? LIMIT 1", [userId]);
    const [kycAuditRows] = await pool!.execute<any[]>(
      "SELECT id FROM kyc_audit_logs WHERE customerId=? OR profileId=? LIMIT 1",
      [userId, profileId],
    );
    expect(userRows).toHaveLength(0);
    expect(payoutRows).toHaveLength(0);
    expect(balanceRows).toHaveLength(0);
    expect(controlRows).toHaveLength(0);
    expect(outboxRows).toHaveLength(0);
    expect(profileRows).toHaveLength(0);
    expect(kycAuditRows).toHaveLength(0);

    // The audit trail keeps the deletion event but is no longer owned by the removed customer.
    const [auditRows] = await pool!.execute<any[]>(
      "SELECT action FROM v5_audit_events WHERE entityType='customer_account' AND entityId=? ORDER BY id DESC LIMIT 1",
      [String(userId)],
    );
    expect(auditRows[0]?.action).toBe("admin_customer_deleted");
    void request;
  });

  it("deletes several customers in one bulk request and reports the misses", async () => {
    const first = await createAccount();
    const second = await createAccount();
    const missing = 2_000_000_000;
    // A duplicate id is de-duplicated; a non-existent id is reported, not fatal.
    const result = await deleteAdminCustomers(adminId, [first, second, missing, first]);
    expect(result.success).toBe(false);
    expect(result.deleted).toEqual([first, second]);
    expect(result.deletedCount).toBe(2);
    expect(result.failedCount).toBe(1);
    expect(result.failed[0].userId).toBe(missing);

    const [rows] = await pool!.execute<any[]>("SELECT id FROM users WHERE id IN (?,?)", [first, second]);
    expect(rows).toHaveLength(0);
  });

  it("refuses to delete the administrator account through the customer-deletion path", async () => {
    await expect(deleteAdminCustomer(adminId, adminId)).rejects.toThrow(/cannot delete the administrator account/i);
  });

  it("allows every customer to request a payout regardless of global policy, account status, KYC, or 2FA", async () => {
    // Withdrawals are unconditional for customer accounts: the per-customer flag,
    // global policy, account status, KYC, and 2FA no longer block a payout request.
    const flagDisabledCustomer = await createAccount("user", { withdrawalsEnabled: false, kycRequired: false });
    expect(await getCustomerPayoutEligibility(flagDisabledCustomer)).toMatchObject({ allowed: true });

    const enabledCustomer = await createAccount("user", { withdrawalsEnabled: true, kycRequired: false });
    await setPolicy({ kyc: false, withdrawals: false, twofa: false, facial: false });
    try {
      expect(await getCustomerPayoutEligibility(enabledCustomer)).toMatchObject({ allowed: true });
      const request = await createCustomerPayoutRequest(enabledCustomer, requestInput(1000, unique("payout-global-disabled")));
      expect(request.status).toBe("processing");
      await cancelCustomerPayoutRequest(enabledCustomer, Number(request.id));
    } finally {
      await setPolicy({ kyc: false, withdrawals: true, twofa: false, facial: false });
    }

    const kycCustomer = await createAccount("user", { withdrawalsEnabled: true, kycRequired: true });
    expect(await getCustomerPayoutEligibility(kycCustomer)).toMatchObject({ allowed: true });
    const kycRequest = await createCustomerPayoutRequest(kycCustomer, requestInput(1000, unique("payout-kyc-required")));
    expect(kycRequest.status).toBe("processing");
    await cancelCustomerPayoutRequest(kycCustomer, Number(kycRequest.id));

    const twoFactorCustomer = await createAccount("user", { withdrawalsEnabled: true, kycRequired: false });
    await pool!.execute("UPDATE customer_controls SET twoFactorRequired=1 WHERE userId=?", [twoFactorCustomer]);
    expect(await getCustomerPayoutEligibility(twoFactorCustomer)).toMatchObject({ allowed: true });
    const twoFactorRequest = await createCustomerPayoutRequest(twoFactorCustomer, requestInput(1000, unique("payout-customer-2fa")));
    expect(twoFactorRequest.status).toBe("processing");
    await cancelCustomerPayoutRequest(twoFactorCustomer, Number(twoFactorRequest.id));

    const restrictedCustomer = await createAccount("user", { withdrawalsEnabled: true, kycRequired: false });
    await pool!.execute("UPDATE customer_controls SET accountStatus='restricted' WHERE userId=?", [restrictedCustomer]);
    expect(await getCustomerPayoutEligibility(restrictedCustomer)).toMatchObject({ allowed: true });
    const restrictedRequest = await createCustomerPayoutRequest(restrictedCustomer, requestInput(1000, unique("payout-restricted-account")));
    expect(restrictedRequest.status).toBe("processing");
    await cancelCustomerPayoutRequest(restrictedCustomer, Number(restrictedRequest.id));

    const globalTwoFactorCustomer = await createAccount("user", { withdrawalsEnabled: true, kycRequired: false });
    await setPolicy({ kyc: false, withdrawals: true, twofa: true, facial: false });
    try {
      expect(await getCustomerPayoutEligibility(globalTwoFactorCustomer)).toMatchObject({ allowed: true });
      const globalTwoFactorRequest = await createCustomerPayoutRequest(globalTwoFactorCustomer, requestInput(1000, unique("payout-global-2fa")));
      expect(globalTwoFactorRequest.status).toBe("processing");
      await cancelCustomerPayoutRequest(globalTwoFactorCustomer, Number(globalTwoFactorRequest.id));
    } finally {
      await setPolicy({ kyc: false, withdrawals: true, twofa: false, facial: false });
    }
  });

  it("requires the customer's 6-digit withdrawal PIN for every request", async () => {
    const userId = await createAccount();
    const key = unique("payout-pin-gate");

    // A wrong PIN is rejected before any funds are reserved.
    await expect(createCustomerPayoutRequest(userId, { ...requestInput(1000, key), pin: "000000" }))
      .rejects.toThrow("Incorrect withdrawal PIN");
    expect(await balance(userId)).toEqual({ availableMinor: 10000, lockedMinor: 0, promotionalMinor: 2000 });
    expect(await ledgerCount(userId, "payout_reserve")).toBe(0);

    // A customer without a configured PIN is told to set one first.
    const pinlessUser = await createAccount();
    await pool!.execute("DELETE FROM customer_withdrawal_pins WHERE userId=?", [pinlessUser]);
    await expect(createCustomerPayoutRequest(pinlessUser, { ...requestInput(1000, unique("payout-pin-missing")), pin: "" }))
      .rejects.toThrow("Set your 6-digit withdrawal PIN");
    expect(await balance(pinlessUser)).toEqual({ availableMinor: 10000, lockedMinor: 0, promotionalMinor: 2000 });

    // The correct PIN authorizes the withdrawal.
    const created = await createCustomerPayoutRequest(userId, { ...requestInput(1000, key), pin: FIXTURE_WITHDRAWAL_PIN });
    expect(created.status).toBe("processing");
    expect(await balance(userId)).toEqual({ availableMinor: 9000, lockedMinor: 1000, promotionalMinor: 2000 });
    expect(await ledgerCount(userId, "payout_reserve")).toBe(1);
    await cancelCustomerPayoutRequest(userId, Number(created.id));
    expect(await balance(userId)).toEqual({ availableMinor: 10000, lockedMinor: 0, promotionalMinor: 2000 });
  });

  it("clears a customer's PIN on admin reset and fails closed until they set a new one", async () => {
    const userId = await createAccount();
    expect((await getCustomerWithdrawalPinStatus(userId)).configured).toBe(true);

    const cleared = await clearCustomerWithdrawalPin(userId);
    expect(cleared).toEqual({ configured: false, removed: 1 });
    expect((await getCustomerWithdrawalPinStatus(userId)).configured).toBe(false);

    // With no PIN configured the withdrawal is rejected and no funds move.
    await expect(createCustomerPayoutRequest(userId, { ...requestInput(1000, unique("payout-pin-cleared")), pin: FIXTURE_WITHDRAWAL_PIN }))
      .rejects.toThrow("Set your 6-digit withdrawal PIN");
    expect(await balance(userId)).toEqual({ availableMinor: 10000, lockedMinor: 0, promotionalMinor: 2000 });
    expect(await ledgerCount(userId, "payout_reserve")).toBe(0);

    // Resetting a PIN that is already absent is a harmless no-op.
    expect(await clearCustomerWithdrawalPin(userId)).toEqual({ configured: false, removed: 0 });

    // A newly set PIN authorizes the withdrawal again.
    await setCustomerWithdrawalPin(userId, "654321");
    const created = await createCustomerPayoutRequest(userId, { ...requestInput(1000, unique("payout-pin-reset")), pin: "654321" });
    expect(created.status).toBe("processing");
    expect(await balance(userId)).toEqual({ availableMinor: 9000, lockedMinor: 1000, promotionalMinor: 2000 });
  });
});
