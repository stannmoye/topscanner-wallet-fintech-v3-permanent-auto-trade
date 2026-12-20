import "dotenv/config";
// Install the crash handlers before any other module evaluates so an import-time
// failure is still journaled to disk. See server/_core/incident-hooks.ts.
import "./incident-hooks";
import express from "express";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { getHeapStatistics } from "node:v8";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerProviderOAuthRoutes } from "./providerOAuth";
import { registerCustomerOAuthRoutes } from "../oauth/customerRoutes";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { catchUpDueAutomaticSettlements, closeDbPool, countOutstandingTrades, createLocalCustomer, createNotification, ensureWithdrawalPinSchema, getAppSetting, getCustomerTicket, getSettlementEvidenceUploadTarget, getUserByEmail, getUserById, processNotificationCampaignLifecycle, reconcileAllDueTradesAwaitingConfirmation, processAutomaticMarketSettlements, processConfirmedTradeCredits, repairLegacyTradeSettlementPolicy, resolveCustomerPackageName, runAutoTradeCycle, runOpportunityDeliveryScheduleCycle, runTradingTierQualificationWorkerCycle } from "../db";
import { buildDeviceContext, isDeviceBlocked, recordDeviceLogin, safeLogDeviceEvent } from "../trusted-devices";
import { COOKIE_NAME } from "@shared/const";
import { languageForCountry } from "@shared/region-language";
import { getSessionCookieOptions } from "./cookies";
import { configuredAuthRateLimitStore, createAuthRateLimiter } from "./authRateLimit";
import { resolveTrustedProxyHops } from "./trustedProxy";
import { isAllowedAttachmentRequest } from "./attachmentPolicy";
import { createLocalSession, passwordHash, verifyPassword, TIMING_DECOY_PASSWORD_HASH } from "./localAuth";
import { writeStorageObject } from "../storage";
import { getTicketUploadPolicy } from "../db";
import { ensureMarketDrivenOpportunities, refreshMarketData } from "../marketSync";
import { serveStatic, setupVite } from "./vite";
import { securityHeadersMiddleware } from "./securityHeaders";
import { csrfProtectionMiddleware } from "./csrfProtection";
import { openTransactionConsoleSession } from "../transactionConsole";
import { runOpportunityRetention } from "../opportunityLifecycle";
import { getLocalSessionFromRequest } from "./localAuth";
import { confirmEmailVerification, confirmRegistrationVerification, isEmailVerificationPending, requestEmailVerification, requestPasswordReset, resetPasswordWithCode } from "../emailAuth";
import { startEmailWorkers } from "../emailQueue";
import { runDailyEmailReports } from "../emailAdmin";
import { startHeartbeatWorker, verifyScheduledCallback } from "./heartbeat";
import { runMonitoredWorkerCycle, sanitizeWorkerErrorMessage, waitForMonitoredWorkerCycles } from "./workerHealth";
import { registerGracefulShutdown, registerWorkerInterval } from "./workerRuntime";
import { closeSharedMysqlPool } from "./mysql";
import { shedRecoverableMemory } from "./memory-pressure";
import { registerLocalStorageRoutes } from "./localStorageRoutes";
import { refreshMiningPriceFeeds } from "../mining-admin";
import { runMiningWorkerCycle } from "../mining";
import { ensureSessionSecret } from "../../installer/session-secret.mjs";
import { isValidSettlementEvidenceStorageKey, settlementEvidenceStorageKey, validateSettlementEvidenceUpload } from "../settlement-evidence";
import { normalizeVisitorKey, recordAnalyticsEvent, ensureVisitorAnalyticsSchema, purgeSiteAnalyticsEvents, VISITOR_COOKIE } from "../site-analytics";
import { ensureSignInActivitySchema, purgeSignInActivity, recordSignInActivity } from "../sign-in-activity";
import { ensureExampleLendingDesk } from "../lendingDossiers";
import { warmCustomerDeskCatalogues } from "../deskCatalogueWarmup";
import { ensureCustomerApiSchema } from "../customer-api/schema";
import { ensureSupportTicketSchema } from "../support-tickets/schema";
import { ensureCustomerAuthenticatorSchema } from "../customer-auth/schema";
import { ensureCustomerTermsSchema } from "../customer-terms/schema";
import { recordSignupTermsAcceptance } from "../customerTerms";
import { registerCustomerApiRoutes } from "../customer-api/gateway";
import { purgeExpiredRevokedApiKeys } from "../customer-api/keys";
import { purgeCustomerDataRetention } from "../customerDataRetention";
import { purgeReadCustomerNotifications } from "../customerDataRetention";
import { purgeKycRetention } from "../kycRetention";
import { TENDER_INGEST_INTERVAL_MS, runTenderIngestCycle } from "../modules/tender/ingest";
import { TENDER_BID_DOCUMENT_MAX_BYTES, TENDER_BID_DOCUMENT_MIME, getCustomerTenderBid, isValidTenderBidDocumentStorageKey, tenderBidDocumentStorageKey, validateTenderBidDocumentUpload } from "../modules/tender/bidDocuments";
import { depositProofUploadPolicy, isAllowedDepositProofUpload, isValidDepositProofStorageKey, sweepExpiredBankDeposits } from "../bankDeposits";
import { KYC_DOCUMENT_MAX_BYTES, validateDocumentUpload } from "@shared/kyc-document";
import { runCryptoDepositWatchCycle } from "../cryptoDepositsWatcher";
import { parse as parseCookieHeader } from "cookie";
import { ensureIncidentLogSchema, purgeIncidentLog, recordIncident } from "../incident-log";
import { ensureApiHealthSchema } from "./apiHealth";

// uncaughtException and unhandledRejection handlers are installed by
// server/_core/incident-hooks.ts (imported first above) so a crash is captured
// even when a later module throws while it is still being loaded.
const APP_SOURCE_REVISION = process.env.GIT_COMMIT_SHA || process.env.SOURCE_VERSION || null;

const registrationRateLimit = createAuthRateLimiter({ windowMs: 60 * 60_000, max: 5, message: "Too many registration attempts. Try again later.", store: configuredAuthRateLimitStore, scope: "customer-register" });
const customerLoginRateLimit = createAuthRateLimiter({ windowMs: 15 * 60_000, max: 10, message: "Too many login attempts. Try again later.", store: configuredAuthRateLimitStore, scope: "customer-login" });
const adminLoginRateLimit = createAuthRateLimiter({ windowMs: 15 * 60_000, max: 8, message: "Too many administrator login attempts. Try again later.", store: configuredAuthRateLimitStore, scope: "admin-login" });
const supportAttachmentPrepareUploadRateLimit = createAuthRateLimiter({ windowMs: 60_000, max: 20, message: "Too many support attachment requests. Try again shortly.", store: configuredAuthRateLimitStore, scope: "support-attachment-prepare-upload" });
const settlementEvidenceUploadRateLimit = createAuthRateLimiter({ windowMs: 60_000, max: 30, message: "Too many settlement evidence upload requests. Try again shortly.", store: configuredAuthRateLimitStore, scope: "settlement-evidence-upload" });
const depositProofUploadRateLimit = createAuthRateLimiter({ windowMs: 60_000, max: 30, message: "Too many deposit proof upload requests. Try again shortly.", store: configuredAuthRateLimitStore, scope: "deposit-proof-upload" });
const tenderBidDocumentPrepareUploadRateLimit = createAuthRateLimiter({ windowMs: 60_000, max: 20, message: "Too many bid document requests. Try again shortly.", store: configuredAuthRateLimitStore, scope: "tender-bid-document-prepare-upload" });
const tenderBidDocumentUploadRateLimit = createAuthRateLimiter({ windowMs: 60_000, max: 30, message: "Too many bid document upload requests. Try again shortly.", store: configuredAuthRateLimitStore, scope: "tender-bid-document-upload" });
// KYC Phase 6 (hardening): the guided capture upload endpoints are the only KYC
// step that streams bytes, so they get their own IP-scoped limit in addition to
// the per-account tRPC limiter (see customerKycRateLimit.ts).
const kycCapturePrepareUploadRateLimit = createAuthRateLimiter({ windowMs: 60_000, max: 20, message: "Too many KYC capture requests. Try again shortly.", store: configuredAuthRateLimitStore, scope: "kyc-capture-prepare-upload" });
const kycCaptureUploadRateLimit = createAuthRateLimiter({ windowMs: 60_000, max: 30, message: "Too many KYC capture uploads. Try again shortly.", store: configuredAuthRateLimitStore, scope: "kyc-capture-upload" });
const passwordResetRequestRateLimit = createAuthRateLimiter({ windowMs: 15 * 60_000, max: 5, message: "Too many password-reset requests. Try again later.", store: configuredAuthRateLimitStore, scope: "password-reset-request" });
const passwordResetConfirmRateLimit = createAuthRateLimiter({ windowMs: 15 * 60_000, max: 10, message: "Too many password-reset attempts. Try again later.", store: configuredAuthRateLimitStore, scope: "password-reset-confirm" });
const emailVerificationRequestRateLimit = createAuthRateLimiter({ windowMs: 15 * 60_000, max: 5, message: "Too many email-verification requests. Try again later.", store: configuredAuthRateLimitStore, scope: "email-verification-request" });
const emailVerificationConfirmRateLimit = createAuthRateLimiter({ windowMs: 15 * 60_000, max: 10, message: "Too many email-verification attempts. Try again later.", store: configuredAuthRateLimitStore, scope: "email-verification-confirm" });
const analyticsVisitRateLimit = createAuthRateLimiter({ windowMs: 60_000, max: 120, message: "Too many analytics requests. Try again shortly.", store: configuredAuthRateLimitStore, scope: "analytics-visit" });

/**
 * Edge/CDN headers that carry a resolved ISO country code. They are trusted only
 * when a trusted reverse proxy is actually terminating the request in front of
 * this app; when none is present the Accept-Language region is used as a
 * best-effort fallback and finally the country is recorded as unknown.
 */
const ANALYTICS_COUNTRY_HEADERS = ["cf-ipcountry", "x-vercel-ip-country", "cloudfront-viewer-country", "x-country-code", "x-geo-country", "fly-client-ip-country"];

function normalizeCountryCode(value: unknown): string | null {
  const code = String(value ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return null;
  return code === "XX" || code === "T1" || code === "ZZ" ? null : code;
}

function resolveRequestCountry(req: express.Request): string | null {
  for (const header of ANALYTICS_COUNTRY_HEADERS) {
    const raw = req.headers[header];
    const value = Array.isArray(raw) ? raw[0] : raw;
    const code = normalizeCountryCode(value);
    if (code) return code;
  }
  const acceptLanguage = typeof req.headers["accept-language"] === "string" ? req.headers["accept-language"] : "";
  const region = acceptLanguage.match(/[a-z]{2,3}-([A-Za-z]{2})\b/i);
  return region ? normalizeCountryCode(region[1]) : null;
}

function requestIpAddress(req: express.Request): string | undefined {
  return req.ip || req.socket?.remoteAddress || undefined;
}

async function startServer() {
  console.info("[StartupDiagnostics] " + JSON.stringify({ timestamp: new Date().toISOString(), event: "application-bootstrap-entered", nodeVersion: process.version, nodeEnv: process.env.NODE_ENV || "unset", portConfigured: Boolean(process.env.PORT), databaseUrlConfigured: Boolean(process.env.DATABASE_URL) }));
  if (process.env.NODE_ENV === "production") {
    console.info("[StartupDiagnostics] " + JSON.stringify({ timestamp: new Date().toISOString(), event: "session-secret-initialization-start" }));
    try {
      const result = await ensureSessionSecret({ root: process.cwd(), env: process.env });
      if (result.generated) {
        console.info("[Session] Generated and securely persisted the missing session secret.");
      }
    } catch {
      console.error("[Session] A stable session secret is missing and could not be persisted securely. Refusing to start.");
      throw new Error("Production session-secret initialization failed.");
    }
  }
  // Every environment requires a real, persistent session-signing secret. The
  // shared development fallback was removed because a public secret lets anyone
  // forge a session token; production provisions one above, any other
  // environment must supply one.
  if (!process.env.SESSION_SECRET?.trim()) {
    console.error("[Session] SESSION_SECRET is required to sign and verify sessions. Refusing to start.");
    throw new Error("SESSION_SECRET is required.");
  }
  console.info("[StartupDiagnostics] " + JSON.stringify({ timestamp: new Date().toISOString(), event: "session-secret-initialization-complete" }));
  const app = express();
  // Item 21: install the baseline browser security headers (CSP, HSTS, frame,
  // referrer, nosniff) before any route is registered so every response — API,
  // static asset and SPA fallback — carries them.
  app.use(securityHeadersMiddleware());
  // Item 22: reject cross-site state-changing requests (tRPC mutations and the
  // auth/upload endpoints) with a Sec-Fetch-Site + Origin/Referer check. Signed
  // heartbeat worker callbacks under /api/scheduled/… are exempt.
  app.use(csrfProtectionMiddleware());
  registerLocalStorageRoutes(app);
  if (process.env.NODE_ENV === "production" && !configuredAuthRateLimitStore) {
    console.warn("[AuthRateLimit] Using process-local counters. Configure AUTH_RATE_LIMIT_REDIS_REST_URL and AUTH_RATE_LIMIT_REDIS_REST_TOKEN for multi-instance deployments.");
  }
  // The installer defaults to direct-client mode because it cannot securely
  // infer the network topology. Trust forwarded headers only when an operator has
  // verified the actual reverse-proxy chain. Malformed values fail closed.
  const proxySetting = process.env.TRUST_PROXY_HOPS;
  const trustedProxyHops = resolveTrustedProxyHops(proxySetting);
  if (proxySetting?.trim() && trustedProxyHops === false && !/^0+$/.test(proxySetting.trim())) {
    console.warn("[Proxy] Invalid TRUST_PROXY_HOPS; using safe direct-client mode (0). Set an integer from 0 to 10 only when the trusted proxy topology is known.");
  }
  app.set("trust proxy", trustedProxyHops);
  const server = createServer(app);
  registerGracefulShutdown({
    server,
    drainWorkers: waitForMonitoredWorkerCycles,
    // Close the main pool, then the shared Desk/Dossier/Mining pool (Stage 2), so
    // no MySQL sockets or keep-alive timers outlive the shutdown.
    closeDatabase: async () => {
      try {
        await closeDbPool();
      } finally {
        await closeSharedMysqlPool();
      }
    },
  });
  // Rate-limit local upload preparation requests before JSON parsing so oversized request
  // bodies cannot consume parser resources before the route limiter runs.
  app.use((req, res, next) => {
    if (req.method === "POST" && req.path === "/api/support/attachments/prepare-upload") {
      return supportAttachmentPrepareUploadRateLimit(req, res, next);
    }
    if (req.method === "POST" && req.path === "/api/tender/bid-documents/prepare-upload") {
      return tenderBidDocumentPrepareUploadRateLimit(req, res, next);
    }
    return next();
  });
  // Item 51: keep ordinary JSON and form bodies small. The only JSON route that
  // legitimately carries a large payload is the admin compose-email tRPC procedure
  // (base64 attachments), so it gets its own larger parser registered ahead of the
  // global one (body-parser skips a body that was already parsed). The binary upload
  // routes below use express.raw with their own limits and are unaffected, because
  // express.json only parses application/json, which those requests do not send. KYC
  // documents, ticket/support attachments and settlement evidence are uploaded as raw
  // bytes to those scoped routes, so none of them needs a larger JSON limit here.
  const LARGE_JSON_LIMIT = "50mb";
  const LARGE_JSON_PROCEDURE = "adminOperations.composeEmail";
  const largeJsonBodyParser = express.json({ limit: LARGE_JSON_LIMIT });
  app.use((req, res, next) => {
    if (req.method === "POST" && req.path.startsWith("/api/trpc/")) {
      const procedures = req.path.slice("/api/trpc/".length).split("?")[0].split(",");
      if (procedures.includes(LARGE_JSON_PROCEDURE)) return largeJsonBodyParser(req, res, next);
    }
    return next();
  });
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ limit: "1mb", extended: true }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  // External-cron catch-up for the opportunity delivery schedule.
  //
  // The in-app schedule worker (registerWorkerInterval, .unref()) only ticks
  // while this Node process is awake; on a host that sleeps when idle the day's
  // pre-seeded slots would not fire. This endpoint lets an external cron (for
  // example a cPanel "Cron Jobs" curl) poke the same bounded build+deliver
  // cycle — and receiving the request itself wakes a sleeping host. It is
  // CSRF-exempt by path (see csrfProtection.ts) and gated by a dedicated shared
  // secret, so it can never be triggered anonymously.
  const authorizeOpportunityScheduleCron = (req: express.Request): { allowed: boolean; reason: string } => {
    const signature = req.get("x-arbitrade-scheduled-signature");
    if (signature) {
      const taskUid = req.get("x-arbitrade-scheduled-job") ?? "";
      const timestamp = req.get("x-arbitrade-scheduled-at") ?? "";
      const body = JSON.stringify(req.body ?? {});
      return { allowed: verifyScheduledCallback(taskUid, timestamp, body, signature), reason: "signed-heartbeat" };
    }
    const expected = process.env.OPPORTUNITY_SCHEDULE_CRON_TOKEN?.trim();
    if (!expected) return { allowed: false, reason: "cron-token-not-configured" };
    const provided = (req.get("x-arbitrade-schedule-token") ?? (typeof req.query.token === "string" ? req.query.token : ""))?.trim();
    if (!provided) return { allowed: false, reason: "cron-token-missing" };
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    return { allowed: a.length === b.length && timingSafeEqual(a, b), reason: "cron-token" };
  };
  const runOpportunityScheduleCron = async (req: express.Request, res: express.Response) => {
    const auth = authorizeOpportunityScheduleCron(req);
    if (!auth.allowed) {
      const notConfigured = auth.reason === "cron-token-not-configured";
      return res.status(notConfigured ? 503 : 401).json({ ok: false, error: notConfigured ? "The opportunity schedule cron endpoint is not configured." : "Unauthorized." });
    }
    try {
      const result = await runMonitoredWorkerCycle("opportunity-delivery-schedule", async () => runOpportunityDeliveryScheduleCycle(), {
        degradedWhen: (value) => value.delivery.failures > 0,
        degradedMessage: (value) => `Scheduled slot delivery failures: ${value.delivery.failures}`,
      });
      return res.json({ ok: true, ranAt: new Date().toISOString(), ...result });
    } catch (error) {
      console.error("[OpportunitySchedule] Cron trigger failed", sanitizeWorkerErrorMessage(error));
      return res.status(500).json({ ok: false, error: "The opportunity schedule cycle failed." });
    }
  };
  app.get("/api/scheduled/opportunity-schedule", (req, res) => { void runOpportunityScheduleCron(req, res); });
  app.post("/api/scheduled/opportunity-schedule", (req, res) => { void runOpportunityScheduleCron(req, res); });
  const setLocalSession = (req: express.Request, res: express.Response, user: { id: number; authVersion?: number }, deviceKey?: string | null) => {
    res.cookie(COOKIE_NAME, createLocalSession(user.id, user.authVersion || 0, deviceKey), { ...getSessionCookieOptions(req), maxAge: 30 * 24 * 60 * 60 * 1000 });
  };
  const requestDeviceContext = (req: express.Request, userId: number, device: unknown) =>
    buildDeviceContext(userId, (device && typeof device === "object" ? device : undefined) as never, {
      userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : undefined,
      ipAddress: req.ip || req.socket?.remoteAddress || undefined,
    });
  /**
   * Resolve (and lazily issue) the anonymous first-party visitor key used to
   * count distinct daily visitors. It is a random id in an httpOnly cookie and
   * carries no personal data.
   */
  const resolveVisitorKey = (req: express.Request, res: express.Response): string => {
    const existing = normalizeVisitorKey(parseCookieHeader(req.headers.cookie ?? "")[VISITOR_COOKIE]);
    if (existing) return existing;
    const key = randomBytes(16).toString("hex");
    res.cookie(VISITOR_COOKIE, key, { ...getSessionCookieOptions(req), httpOnly: true, maxAge: 400 * 24 * 60 * 60 * 1000 });
    return key;
  };
  /** Record one website analytics event for an auth outcome; never blocks the response. */
  const recordAuthAnalytics = (req: express.Request, res: express.Response, eventType: "login" | "signup", userId: number, source: string): void => {
    void recordAnalyticsEvent({
      eventType,
      visitorKey: resolveVisitorKey(req, res),
      userId,
      countryCode: resolveRequestCountry(req),
      source,
      userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : undefined,
      ipAddress: requestIpAddress(req),
    });
  };
  /**
   * Record one sign-in activity row for a successful authentication so the
   * administrator console can list every customer sign-in. Never blocks the
   * response and is retained for a rolling 30-day window.
   */
  const recordSignInActivityEvent = (req: express.Request, user: { id: number; name?: string | null; email?: string | null; role?: string | null }, eventType: "login" | "signup", source: "customer" | "admin", deviceName?: string | null): void => {
    void recordSignInActivity({
      userId: user.id,
      userName: user.name ?? null,
      userEmail: user.email ?? null,
      userRole: user.role ?? null,
      eventType,
      source,
      deviceName: deviceName ?? null,
      countryCode: resolveRequestCountry(req),
      userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : undefined,
      ipAddress: requestIpAddress(req),
    });
  };
  /**
   * Shared post-authentication device step. Refuses a blocked device and records
   * a first-seen or returning login. Returns the device key used to bind the
   * session cookie, or null when the sign-in must be refused.
   */
  const registerLoginDevice = async (req: express.Request, userId: number, device: unknown): Promise<{ deviceKey: string; deviceName: string; blocked: boolean }> => {
    const context = requestDeviceContext(req, userId, device);
    let blocked = false;
    try {
      blocked = await isDeviceBlocked(userId, context.deviceKey);
    } catch {
      blocked = false;
    }
    if (blocked) {
      await safeLogDeviceEvent(userId, { deviceKey: context.deviceKey, deviceName: context.deviceName, action: "login_blocked", actorRole: "system", detail: "Sign-in refused: this device is blocked for the account.", ipAddress: context.ipAddress, userAgent: context.userAgent });
      return { deviceKey: context.deviceKey, deviceName: context.deviceName, blocked: true };
    }
    const record = await recordDeviceLogin(userId, context);
    await safeLogDeviceEvent(userId, { deviceKey: context.deviceKey, deviceName: context.deviceName, action: record.isNew ? "device_first_seen" : "login", actorRole: "customer", actorId: userId, detail: record.isNew ? "New device signed in." : "Signed in from a recognised device.", ipAddress: context.ipAddress, userAgent: context.userAgent });
    if (record.isNew) {
      void createNotification(userId, "New device signed in", `A new device signed in to your account: ${context.deviceName}. If this was not you, open Account Settings → Trusted Devices to block it and change your password.`, { eventKey: `device-new:${record.id}`, category: "security", priority: "high", href: "/customer", emailEventKey: "login_new_device", emailValues: { message: `Device: ${context.deviceName}` } })
        .catch((error) => console.error("[TrustedDevices] New-device notice failed:", error instanceof Error ? error.name : "UnknownError"));
    }
    return { deviceKey: context.deviceKey, deviceName: context.deviceName, blocked: false };
  };
  app.post("/api/customer/register", registrationRateLimit, async (req, res) => {
    try {
      const { email, password, firstName, lastName, termsAccepted } = req.body || {};
      if (typeof email !== "string" || typeof password !== "string" || password.length < 12) return res.status(400).json({ error: "Use an email and a password of at least 12 characters" });
      // A new account must record acceptance of the Terms & Conditions. The
      // explicit consent is captured on the Create Account form; the server
      // refuses a registration that arrives without it. There is no sign-in
      // gate, so this is the one place acceptance is established.
      if (termsAccepted !== true) return res.status(400).json({ error: "Please read and accept the Terms & Conditions to create your account." });
      let user;
      try {
        user = await createLocalCustomer({ email, passwordHash: passwordHash(password), name: `${firstName || ""} ${lastName || ""}`.trim() || email, firstName: firstName || undefined, lastName: lastName || undefined });
      } catch (createError) {
        // Account creation can commit before a follow-up read/provisioning query
        // fails. Recover only when the submitted password proves account ownership.
        const existing = await getUserByEmail(email.trim().toLowerCase());
        if (!existing || !verifyPassword(password, existing.passwordHash)) throw createError;
        user = existing;
      }
      // Record the acceptance against the live version at sign-up. Best-effort:
      // a failed write never fails the account that was just created.
      await recordSignupTermsAcceptance(user.id);
      // Self-registration never grants a session here. The customer must confirm the
      // secure 6-digit code emailed to them before they can sign in or open the portal
      // (unlike admin-created customers, who have immediate access). Only when the
      // account is already verified do we treat this as a normal sign-in.
      if (await isEmailVerificationPending(user.id)) {
        void requestEmailVerification(user.id).catch(error => console.error("[Email] Registration verification enqueue failed:", error instanceof Error ? error.name : "UnknownError"));
        recordAuthAnalytics(req, res, "signup", user.id, "customer");
        recordSignInActivityEvent(req, user, "signup", "customer", null);
        return res.status(202).json({ verificationRequired: true, email: user.email });
      }
      const device = await registerLoginDevice(req, user.id, req.body?.device);
      setLocalSession(req, res, user, device.deviceKey);
      warmCustomerDeskCatalogues();
      recordAuthAnalytics(req, res, "signup", user.id, "customer");
      recordSignInActivityEvent(req, user, "signup", "customer", device.deviceName);
      try {
        await openTransactionConsoleSession(req, res, user.id);
      } catch (error) {
        console.error("[Auth] Transaction console setup failed after registration:", error instanceof Error ? error.name : "UnknownError");
      }
      const { passwordHash: _passwordHash, ...safeUser } = user;
      let packageName: string | null = null;
      try {
        packageName = await resolveCustomerPackageName(user.id);
      } catch (error) {
        console.error("[Auth] Package summary lookup failed after registration:", error instanceof Error ? error.name : "UnknownError");
      }
      return res.json({ user: { ...safeUser, packageName } });
    } catch (error) {
      // Generic response so a registration attempt never confirms whether an email
      // address is already registered. The real cause is logged server-side only.
      console.error("[Auth] Customer registration failed:", error instanceof Error ? error.name : "UnknownError");
      return res.status(400).json({ error: "We could not create your account with those details. If you already have an account, sign in or reset your password instead." });
    }
  });
  // Confirm the secure 6-digit code emailed at registration. Success grants the
  // normal portal session, so the customer lands signed in after confirming.
  app.post("/api/customer/register/verify", emailVerificationConfirmRateLimit, async (req, res) => {
    try {
      const email = typeof req.body?.email === "string" ? req.body.email.trim() : "";
      const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
      if (!email || !/^\d{6}$/.test(code)) return res.status(400).json({ error: "Enter the 6-digit code we emailed you." });
      await confirmRegistrationVerification(email, code);
      const user = await getUserByEmail(email.toLowerCase());
      if (!user || (user.role !== "user" && user.role !== "admin")) return res.status(400).json({ error: "The verification code is invalid or expired" });
      const device = await registerLoginDevice(req, user.id, req.body?.device);
      if (device.blocked) return res.status(403).json({ error: "This device has been blocked for this account. If you believe this is a mistake, contact support." });
      setLocalSession(req, res, user, device.deviceKey);
      warmCustomerDeskCatalogues();
      recordAuthAnalytics(req, res, "login", user.id, "customer");
      recordSignInActivityEvent(req, user, "login", "customer", device.deviceName);
      await openTransactionConsoleSession(req, res, user.id);
      const { passwordHash: _passwordHash, ...safeUser } = user;
      return res.json({ user: { ...safeUser, packageName: await resolveCustomerPackageName(user.id) } });
    } catch (error) {
      return res.status(400).json({ error: error instanceof Error ? error.message : "The verification code is invalid or expired" });
    }
  });
  // Resend the registration confirmation code. Always responds neutrally so the
  // endpoint cannot be used to discover which addresses have pending accounts.
  app.post("/api/customer/register/resend", emailVerificationRequestRateLimit, async (req, res) => {
    try {
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      if (email) {
        const user = await getUserByEmail(email);
        if (user && (await isEmailVerificationPending(user.id))) {
          await requestEmailVerification(user.id).catch(error => console.error("[Email] Registration code resend failed:", error instanceof Error ? error.name : "UnknownError"));
        }
      }
    } catch { /* neutral response below */ }
    return res.status(202).json({ message: "If an account is awaiting confirmation, a new code has been sent." });
  });
  app.post("/api/customer/login", customerLoginRateLimit, async (req, res) => {
    try {
      const { email, password } = req.body || {};
      const user = await getUserByEmail(String(email || ""));
      // Always run one password verification (against a decoy hash for an unknown email)
      // so response timing does not reveal whether the account exists.
      const passwordMatches = verifyPassword(String(password || ""), user?.passwordHash ?? TIMING_DECOY_PASSWORD_HASH);
      // Administrators may sign into their own customer workspace; authorization remains database-role based.
      if (!user || (user.role !== "user" && user.role !== "admin") || !passwordMatches) return res.status(401).json({ error: "Invalid email or password" });
      // A self-registered account cannot sign in until it confirms the emailed
      // 6-digit code. Admin-created and pre-existing accounts are never gated here.
      if (await isEmailVerificationPending(user.id)) return res.status(403).json({ error: "Confirm your email to continue. Enter the 6-digit code we emailed you.", emailVerificationRequired: true, email: user.email });
      const device = await registerLoginDevice(req, user.id, req.body?.device);
      if (device.blocked) return res.status(403).json({ error: "This device has been blocked for this account. If you believe this is a mistake, contact support or ask an administrator to restore access." });
      setLocalSession(req, res, user, device.deviceKey);
      warmCustomerDeskCatalogues();
      recordAuthAnalytics(req, res, "login", user.id, "customer");
      recordSignInActivityEvent(req, user, "login", "customer", device.deviceName);
      await openTransactionConsoleSession(req, res, user.id);
      const { passwordHash: _passwordHash, ...safeUser } = user;
      return res.json({ user: { ...safeUser, packageName: await resolveCustomerPackageName(user.id) } });
    } catch {
      return res.status(503).json({ error: "Authentication service is not configured. Configure DATABASE_URL and run the migrations." });
    }
  });
  app.post("/api/admin/login", adminLoginRateLimit, async (req, res) => {
    try {
      const { email, password } = req.body || {};
      const user = await getUserByEmail(String(email || ""));
      // Identical message and one password verification for every outcome (decoy hash for an
      // unknown email) so the response cannot reveal whether an administrator account exists.
      const passwordMatches = verifyPassword(String(password || ""), user?.passwordHash ?? TIMING_DECOY_PASSWORD_HASH);
      if (!user || user.role !== "admin" || !passwordMatches) return res.status(401).json({ error: "Invalid email or password" });
      const device = await registerLoginDevice(req, user.id, req.body?.device);
      if (device.blocked) return res.status(403).json({ error: "This device has been blocked for this account. If you believe this is a mistake, contact support or ask an administrator to restore access." });
      setLocalSession(req, res, user, device.deviceKey);
      warmCustomerDeskCatalogues();
      recordAuthAnalytics(req, res, "login", user.id, "admin");
      recordSignInActivityEvent(req, user, "login", "admin", device.deviceName);
      await openTransactionConsoleSession(req, res, user.id);
      const { passwordHash: _passwordHash, ...safeUser } = user;
      return res.json({ user: { ...safeUser, packageName: await resolveCustomerPackageName(user.id) } });
    } catch {
      return res.status(503).json({ error: "Authentication service is not configured. Configure DATABASE_URL and run the migrations." });
    }
  });
  app.post("/api/customer/password-reset/request", passwordResetRequestRateLimit, async (req, res) => {
    const email = typeof req.body?.email === "string" ? req.body.email : "";
    await requestPasswordReset(email);
    return res.status(202).json({ message: "If the account exists and email delivery is configured, a reset code will be sent." });
  });
  app.post("/api/customer/password-reset/confirm", passwordResetConfirmRateLimit, async (req, res) => {
    try {
      const { email, code, password } = req.body || {};
      if (typeof email !== "string" || typeof code !== "string" || typeof password !== "string") return res.status(400).json({ error: "Email, reset code and new password are required" });
      await resetPasswordWithCode(email, code, password);
      return res.json({ success: true });
    } catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : "The reset code is invalid or expired" }); }
  });
  app.post("/api/customer/email-verification/request", emailVerificationRequestRateLimit, async (req, res) => {
    const session = getLocalSessionFromRequest(req);
    if (!session) return res.status(401).json({ error: "Authentication required" });
    const user = await getUserById(session.userId);
    if (!user || Number(user.authVersion || 0) !== session.authVersion) return res.status(401).json({ error: "Authentication required" });
    await requestEmailVerification(session.userId);
    return res.status(202).json({ message: "If email delivery is configured, a verification code will be sent." });
  });
  app.post("/api/customer/email-verification/confirm", emailVerificationConfirmRateLimit, async (req, res) => {
    const session = getLocalSessionFromRequest(req);
    if (!session) return res.status(401).json({ error: "Authentication required" });
    try {
      const user = await getUserById(session.userId);
      if (!user || Number(user.authVersion || 0) !== session.authVersion) return res.status(401).json({ error: "Authentication required" });
      const code = typeof req.body?.code === "string" ? req.body.code : "";
      await confirmEmailVerification(session.userId, code);
      return res.json({ success: true });
    } catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : "The verification code is invalid or expired" }); }
  });
  /**
   * First-party page-view beacon. The client fires this once per page load so the
   * administrator dashboard can report total visits and distinct daily visitors.
   * It is deliberately same-origin, body-less and best-effort: it always answers
   * 204 so a tracking failure can never affect the customer experience.
   */
  const recordVisitBeacon = (req: express.Request, res: express.Response) => {
    const requestedPath = typeof req.query.path === "string" ? req.query.path : undefined;
    void recordAnalyticsEvent({
      eventType: "visit",
      visitorKey: resolveVisitorKey(req, res),
      countryCode: resolveRequestCountry(req),
      source: "site",
      path: requestedPath ? requestedPath : req.path,
      userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : undefined,
      ipAddress: requestIpAddress(req),
    });
    return res.status(204).end();
  };
  app.get("/api/analytics/visit", analyticsVisitRateLimit, recordVisitBeacon);
  app.post("/api/analytics/visit", analyticsVisitRateLimit, recordVisitBeacon);
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  /**
   * First-visit region detection. Reports the country the request appears to
   * come from (trusted proxy header, then Accept-Language fallback) and the
   * interface language it maps to. Public and cache-free: the response carries
   * only a coarse, two-letter country code the edge proxy already resolved, and
   * the client uses it solely to pick a starting language once.
   */
  app.get("/api/region", (req, res) => {
    const country = resolveRequestCountry(req);
    res.set("Cache-Control", "no-store").json({ country, language: languageForCountry(country) });
  });
  const resolveLocalSupportUser = async (req: express.Request, res: express.Response) => {
    const session = getLocalSessionFromRequest(req);
    if (!session) { res.status(401).json({ error: "Authentication required" }); return null; }
    const user = await getUserById(session.userId);
    if (!user || Number(user.authVersion ?? 0) !== Number(session.authVersion ?? 0) || user.loginMethod === "closed") {
      res.status(401).json({ error: "Authentication required" });
      return null;
    }
    return user;
  };

  app.post("/api/support/attachments/prepare-upload", async (req, res) => {
    try {
      const user = await resolveLocalSupportUser(req, res);
      if (!user) return;
      const { ticketId, fileName, mimeType, sizeBytes } = req.body ?? {};
      if (!Number.isSafeInteger(ticketId) || ticketId < 1 || typeof fileName !== "string" || typeof mimeType !== "string" || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1) {
        return res.status(400).json({ error: "A valid support attachment is required" });
      }
      if (!(await getCustomerTicket(user.id, ticketId))) return res.status(404).json({ error: "Ticket not found" });
      const policy = await getTicketUploadPolicy();
      if (!isAllowedAttachmentRequest({ fileName, mimeType, sizeBytes }, policy)) {
        return res.status(400).json({ error: `Attachment rejected. Maximum ${policy.maxAttachmentMb} MB. Allowed: ${policy.allowedMimeTypes.join(", ")}` });
      }
      const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120) || "attachment";
      const key = `support/${ticketId}/${randomBytes(24).toString("hex")}-${safeName}`;
      res.set("Cache-Control", "no-store, private");
      return res.json({ uploadUrl: `/api/support/attachments/upload?key=${encodeURIComponent(key)}`, storageKey: key, stableUrl: `/storage/${key}` });
    } catch (error) {
      console.error("[SupportAttachmentUpload] Could not prepare local upload", error instanceof Error ? error.name : "UnknownError");
      return res.status(503).json({ error: "Unable to prepare local upload. Please retry." });
    }
  });

  app.put("/api/support/attachments/upload", express.raw({ type: "*/*", limit: "100mb" }), async (req, res) => {
    try {
      const user = await resolveLocalSupportUser(req, res);
      if (!user) return;
      const key = typeof req.query.key === "string" ? req.query.key : "";
      const match = /^support\/(\d+)\/([a-f0-9]{48})-([A-Za-z0-9._-]{1,120})$/.exec(key);
      if (!match) return res.status(400).json({ error: "Invalid local storage key" });
      const ticketId = Number(match[1]);
      if (!(await getCustomerTicket(user.id, ticketId))) return res.status(404).json({ error: "Ticket not found" });
      if (!Buffer.isBuffer(req.body) || req.body.length < 1) return res.status(400).json({ error: "The uploaded file is empty" });
      const mimeType = String(req.headers["content-type"] || "application/octet-stream").split(";")[0].trim();
      const fileName = match[3];
      const policy = await getTicketUploadPolicy();
      if (!isAllowedAttachmentRequest({ fileName, mimeType, sizeBytes: req.body.length }, policy)) {
        return res.status(400).json({ error: `Attachment rejected. Maximum ${policy.maxAttachmentMb} MB. Allowed: ${policy.allowedMimeTypes.join(", ")}` });
      }
      await writeStorageObject(key, req.body, mimeType);
      res.set("Cache-Control", "no-store, private");
      return res.status(201).json({ success: true, storageKey: key });
    } catch (error) {
      console.error("[SupportAttachmentUpload] Local disk write failed", error instanceof Error ? error.name : "UnknownError");
      const errorCode = error && typeof error === "object" ? (error as NodeJS.ErrnoException).code : undefined;
      const message = errorCode === "EEXIST" ? "Upload key already exists" : "Unable to save the attachment";
      return res.status(500).json({ error: message });
    }
  });

  app.post("/api/bank-deposits/proof/prepare-upload", depositProofUploadRateLimit, async (req, res) => {
    try {
      const user = await resolveLocalSupportUser(req, res);
      if (!user) return;
      const { fileName, mimeType, sizeBytes } = req.body ?? {};
      if (typeof fileName !== "string" || typeof mimeType !== "string" || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1) {
        return res.status(400).json({ error: "A valid proof-of-payment file is required" });
      }
      const policy = depositProofUploadPolicy();
      if (!isAllowedDepositProofUpload({ fileName, mimeType, sizeBytes })) {
        return res.status(400).json({ error: `Proof rejected. Maximum ${policy.maxAttachmentMb} MB. Allowed: ${policy.allowedMimeTypes.join(", ")}` });
      }
      const safeName = String(fileName).replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120) || "proof";
      const key = `bank-deposit-proofs/${user.id}/${randomBytes(24).toString("hex")}-${safeName}`;
      res.set("Cache-Control", "no-store, private");
      return res.json({ uploadUrl: `/api/bank-deposits/proof/upload?key=${encodeURIComponent(key)}`, storageKey: key, stableUrl: `/storage/${key}` });
    } catch (error) {
      console.error("[DepositProofUpload] Could not prepare local upload", error instanceof Error ? error.name : "UnknownError");
      return res.status(503).json({ error: "Unable to prepare local upload. Please retry." });
    }
  });

  app.put("/api/bank-deposits/proof/upload", express.raw({ type: "*/*", limit: "20mb" }), async (req, res) => {
    try {
      const user = await resolveLocalSupportUser(req, res);
      if (!user) return;
      const key = typeof req.query.key === "string" ? req.query.key : "";
      if (!isValidDepositProofStorageKey(key, user.id)) return res.status(400).json({ error: "Invalid local storage key" });
      if (!Buffer.isBuffer(req.body) || req.body.length < 1) return res.status(400).json({ error: "The uploaded file is empty" });
      const mimeType = String(req.headers["content-type"] || "application/octet-stream").split(";", 1)[0].trim();
      const fileName = /^bank-deposit-proofs\/[1-9][0-9]*\/[a-f0-9]{48}-([A-Za-z0-9._-]{1,120})$/.exec(key)?.[1] || "proof";
      const policy = depositProofUploadPolicy();
      if (!isAllowedDepositProofUpload({ fileName, mimeType, sizeBytes: req.body.length })) {
        return res.status(400).json({ error: `Proof rejected. Maximum ${policy.maxAttachmentMb} MB. Allowed: ${policy.allowedMimeTypes.join(", ")}` });
      }
      await writeStorageObject(key, req.body, mimeType);
      res.set("Cache-Control", "no-store, private");
      return res.status(201).json({ success: true, storageKey: key });
    } catch (error) {
      console.error("[DepositProofUpload] Local disk write failed", error instanceof Error ? error.name : "UnknownError");
      const errorCode = error && typeof error === "object" ? (error as NodeJS.ErrnoException).code : undefined;
      const message = errorCode === "EEXIST" ? "Upload key already exists" : "Unable to save the proof of payment";
      return res.status(500).json({ error: message });
    }
  });

  app.post("/api/admin/settlement-evidence/prepare-upload", settlementEvidenceUploadRateLimit, async (req, res) => {
    try {
      const user = await resolveLocalSupportUser(req, res);
      if (!user) return;
      if (user.role !== "admin") return res.status(403).json({ error: "Administrator access required" });
      const { tradeId, fileName, mimeType, sizeBytes } = req.body ?? {};
      if (!Number.isSafeInteger(tradeId) || tradeId < 1 || typeof fileName !== "string" || typeof mimeType !== "string" || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1) return res.status(400).json({ error: "A valid settlement evidence file is required" });
      const target = await getSettlementEvidenceUploadTarget(tradeId);
      if (!target || target.status !== "confirmed" || !["pending", "confirmed_awaiting_credit"].includes(String(target.settlementStatus))) return res.status(409).json({ error: "This trade is not accepting settlement evidence" });
      if (sizeBytes > 25_000_000) return res.status(400).json({ error: "Settlement evidence exceeds the 25 MB maximum" });
      const key = settlementEvidenceStorageKey(tradeId, fileName);
      res.set("Cache-Control", "no-store, private");
      return res.json({ uploadUrl: `/api/admin/settlement-evidence/upload?key=${encodeURIComponent(key)}`, storageKey: key, stableUrl: `/storage/${key}` });
    } catch (error) {
      console.error("[SettlementEvidenceUpload] Could not prepare upload", error instanceof Error ? error.name : "UnknownError");
      return res.status(503).json({ error: "Unable to prepare settlement evidence upload" });
    }
  });
  app.put("/api/admin/settlement-evidence/upload", express.raw({ type: "*/*", limit: "30mb" }), async (req, res) => {
    try {
      const user = await resolveLocalSupportUser(req, res);
      if (!user) return;
      if (user.role !== "admin") return res.status(403).json({ error: "Administrator access required" });
      const key = typeof req.query.key === "string" ? req.query.key : "";
      const match = /^settlement-evidence\/([1-9][0-9]*)\/[a-f0-9]{48}-([A-Za-z0-9._-]{1,120})$/.exec(key);
      if (!match || !isValidSettlementEvidenceStorageKey(key, Number(match[1]))) return res.status(400).json({ error: "Invalid settlement evidence storage key" });
      const target = await getSettlementEvidenceUploadTarget(Number(match[1]));
      if (!target || target.status !== "confirmed" || !["pending", "confirmed_awaiting_credit"].includes(String(target.settlementStatus))) return res.status(409).json({ error: "This trade is not accepting settlement evidence" });
      if (!Buffer.isBuffer(req.body) || req.body.length < 1) return res.status(400).json({ error: "The uploaded evidence is empty" });
      const mimeType = String(req.headers["content-type"] || "application/octet-stream").split(";", 1)[0].trim();
      const validated = validateSettlementEvidenceUpload({ fileName: match[2], declaredMimeType: mimeType, sizeBytes: req.body.length, content: req.body });
      await writeStorageObject(key, req.body, validated.mimeType);
      res.set("Cache-Control", "no-store, private");
      return res.status(201).json({ success: true, storageKey: key, mimeType: validated.mimeType, sizeBytes: req.body.length, sha256: validated.sha256 });
    } catch (error) {
      console.error("[SettlementEvidenceUpload] Upload failed", error instanceof Error ? error.name : "UnknownError");
      return res.status(400).json({ error: "Settlement evidence upload was rejected" });
    }
  });
  // Customer bid documents (optional PDF supporting files attached to a placed
  // bid). Two-phase: prepare mints a private key scoped to the customer's own
  // bid, then the raw-bytes PUT writes it. Only real PDFs are stored (validated
  // from the bytes, not the declared type) and the metadata is registered via a
  // separate tRPC call. Nothing here blocks the bid itself.
  app.post("/api/tender/bid-documents/prepare-upload", async (req, res) => {
    try {
      const user = await resolveLocalSupportUser(req, res);
      if (!user) return;
      const { bidId, fileName, mimeType, sizeBytes } = req.body ?? {};
      if (!Number.isSafeInteger(bidId) || bidId < 1 || typeof fileName !== "string" || typeof mimeType !== "string" || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1) {
        return res.status(400).json({ error: "A valid bid document is required" });
      }
      if (String(mimeType).split(";", 1)[0].trim().toLowerCase() !== TENDER_BID_DOCUMENT_MIME) {
        return res.status(400).json({ error: "Only PDF documents are accepted" });
      }
      if (sizeBytes > TENDER_BID_DOCUMENT_MAX_BYTES) {
        return res.status(400).json({ error: `The document exceeds the ${Math.round(TENDER_BID_DOCUMENT_MAX_BYTES / 1_000_000)} MB maximum` });
      }
      if (!(await getCustomerTenderBid(user.id, bidId))) return res.status(404).json({ error: "Bid not found" });
      const key = tenderBidDocumentStorageKey(bidId, fileName);
      res.set("Cache-Control", "no-store, private");
      return res.json({ uploadUrl: `/api/tender/bid-documents/upload?key=${encodeURIComponent(key)}`, storageKey: key, stableUrl: `/storage/${key}` });
    } catch (error) {
      console.error("[TenderBidDocumentUpload] Could not prepare upload", error instanceof Error ? error.name : "UnknownError");
      return res.status(503).json({ error: "Unable to prepare the document upload. Please retry." });
    }
  });
  app.put("/api/tender/bid-documents/upload", tenderBidDocumentUploadRateLimit, express.raw({ type: "*/*", limit: "30mb" }), async (req, res) => {
    try {
      const user = await resolveLocalSupportUser(req, res);
      if (!user) return;
      const key = typeof req.query.key === "string" ? req.query.key : "";
      const match = /^tender-bid-documents\/([1-9][0-9]*)\/([a-f0-9]{48})-([A-Za-z0-9._-]{1,120})$/.exec(key);
      if (!match || !isValidTenderBidDocumentStorageKey(key, Number(match[1]))) return res.status(400).json({ error: "Invalid document storage key" });
      if (!(await getCustomerTenderBid(user.id, Number(match[1])))) return res.status(404).json({ error: "Bid not found" });
      if (!Buffer.isBuffer(req.body) || req.body.length < 1) return res.status(400).json({ error: "The uploaded document is empty" });
      const mimeType = String(req.headers["content-type"] || "application/octet-stream").split(";", 1)[0].trim();
      const validated = validateTenderBidDocumentUpload({ fileName: match[3], declaredMimeType: mimeType, sizeBytes: req.body.length, content: req.body });
      await writeStorageObject(key, req.body, validated.mimeType);
      res.set("Cache-Control", "no-store, private");
      return res.status(201).json({ success: true, storageKey: key, mimeType: validated.mimeType, sizeBytes: req.body.length, sha256: validated.sha256 });
    } catch (error) {
      console.error("[TenderBidDocumentUpload] Upload failed", error instanceof Error ? error.name : "UnknownError");
      return res.status(400).json({ error: "The document upload was rejected. Only PDF files are accepted." });
    }
  });
  // KYC capture uploads (Phase 2). Two-phase like the other private uploads:
  // prepare mints a key scoped to the caller's own user id, then the raw-bytes
  // PUT validates the real document format and writes it. The customer then
  // submits the storage key to tRPC, where the server re-derives the MRZ and
  // applies the policy. Images/PDFs only; a selfie can never be a PDF.
  const KYC_CAPTURE_KINDS = new Set(["DOCUMENT_FRONT", "DOCUMENT_BACK", "SELFIE"]);
  app.post("/api/kyc/capture/prepare-upload", kycCapturePrepareUploadRateLimit, async (req, res) => {
    try {
      const user = await resolveLocalSupportUser(req, res);
      if (!user) return;
      const { kind, fileName, mimeType, sizeBytes } = req.body ?? {};
      if (!KYC_CAPTURE_KINDS.has(String(kind)) || typeof fileName !== "string" || typeof mimeType !== "string" || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1) {
        return res.status(400).json({ error: "A valid capture file is required" });
      }
      if (sizeBytes > KYC_DOCUMENT_MAX_BYTES) {
        return res.status(400).json({ error: `The capture exceeds the ${Math.round(KYC_DOCUMENT_MAX_BYTES / 1_000_000)} MB maximum` });
      }
      const safeName = String(fileName).replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120) || "capture";
      const key = `kyc/${user.id}/${randomBytes(24).toString("hex")}-${safeName}`;
      res.set("Cache-Control", "no-store, private");
      return res.json({ uploadUrl: `/api/kyc/capture/upload?key=${encodeURIComponent(key)}&kind=${encodeURIComponent(String(kind))}`, storageKey: key });
    } catch (error) {
      console.error("[KycCaptureUpload] Could not prepare upload", error instanceof Error ? error.name : "UnknownError");
      return res.status(503).json({ error: "Unable to prepare the capture upload. Please retry." });
    }
  });
  app.put("/api/kyc/capture/upload", kycCaptureUploadRateLimit, express.raw({ type: "*/*", limit: "20mb" }), async (req, res) => {
    try {
      const user = await resolveLocalSupportUser(req, res);
      if (!user) return;
      const key = typeof req.query.key === "string" ? req.query.key : "";
      const kind = typeof req.query.kind === "string" ? req.query.kind : "";
      const match = /^kyc\/([1-9][0-9]*)\/([a-f0-9]{48})-([A-Za-z0-9._-]{1,120})$/.exec(key);
      if (!match || Number(match[1]) !== user.id || !KYC_CAPTURE_KINDS.has(kind)) {
        return res.status(400).json({ error: "Invalid capture storage key" });
      }
      if (!Buffer.isBuffer(req.body) || req.body.length < 1) return res.status(400).json({ error: "The captured file is empty" });
      const declaredMimeType = String(req.headers["content-type"] || "application/octet-stream").split(";", 1)[0].trim();
      const validated = validateDocumentUpload({ declaredMimeType, sizeBytes: req.body.length, content: req.body });
      if (!validated.accepted || !validated.mimeType) return res.status(400).json({ error: validated.error || "The captured file was rejected" });
      if (kind === "SELFIE" && validated.mimeType === "application/pdf") return res.status(400).json({ error: "A selfie must be an image, not a PDF" });
      await writeStorageObject(key, req.body, validated.mimeType);
      res.set("Cache-Control", "no-store, private");
      return res.status(201).json({ success: true, storageKey: key, mimeType: validated.mimeType, sizeBytes: req.body.length });
    } catch (error) {
      console.error("[KycCaptureUpload] Upload failed", error instanceof Error ? error.name : "UnknownError");
      const errorCode = error && typeof error === "object" ? (error as NodeJS.ErrnoException).code : undefined;
      const message = errorCode === "EEXIST" ? "Upload key already exists" : "The capture upload was rejected";
      return res.status(400).json({ error: message });
    }
  });
  registerProviderOAuthRoutes(app);
  // Customer Google / Microsoft OIDC sign-in (Stage O2). Registered before the
  // tRPC/static fallback; reuses the same session, device, analytics and
  // sign-in-activity helpers as the email/password routes above.
  registerCustomerOAuthRoutes(app, { setLocalSession, registerLoginDevice, recordAuthAnalytics, recordSignInActivityEvent });
  // Customer API v1 — versioned public REST surface (scoped API keys + read
  // gateway) and the customer-portal key-management routes. Registered before
  // the tRPC/static fallback so /api/v1 is never shadowed by the SPA.
  registerCustomerApiRoutes(app);
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
      // tRPC maps unexpected failures to a generic INTERNAL_SERVER_ERROR and only
      // forwards the outer `message` to the client (the driver error is dropped from
      // the response, which is intentional). Without this hook the real database
      // cause — driver code, SQLSTATE, column/table and message — is lost entirely,
      // so a broken admin query such as `settlementIntegrityIssues` fails silently.
      // Log the underlying cause server-side (redacted) while leaving the client
      // response unchanged.
      onError({ error, path, type }) {
        const cause = (error as { cause?: unknown }).cause;
        if (cause == null) return;
        const details = cause && typeof cause === "object" ? (cause as Record<string, unknown>) : {};
        const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : undefined);
        console.error("[trpc] procedure failed", {
          path: path ?? "unknown",
          type,
          name: text(details.name)?.slice(0, 80) ?? "UnknownCause",
          code: details.code == null ? undefined : String(details.code).replace(/[^A-Z0-9_]/gi, "").slice(0, 80),
          errno: details.errno == null ? undefined : details.errno,
          sqlState: details.sqlState == null ? undefined : String(details.sqlState).slice(0, 16),
          table: details.table == null ? undefined : String(details.table).replace(/[^A-Z0-9_]/gi, "").slice(0, 120),
          column: details.column == null ? undefined : String(details.column).replace(/[^A-Z0-9_]/gi, "").slice(0, 120),
          cause: sanitizeWorkerErrorMessage(details.sqlMessage ?? details.message ?? cause),
        });
      },
    })
  );
  // development mode uses Vite, production mode uses static files
  console.info("[StartupDiagnostics] " + JSON.stringify({ timestamp: new Date().toISOString(), event: "routes-registered-and-static-setup-start", nodeEnv: process.env.NODE_ENV || "unset" }));
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }
  console.info("[StartupDiagnostics] " + JSON.stringify({ timestamp: new Date().toISOString(), event: "routes-and-static-setup-complete" }));

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  if (process.env.DATABASE_URL) {
    // Guarantee the additive visitor-analytics table exists before serving, so
    // the administrator dashboard works even when this process is started
    // directly from dist/index.js (which skips the external startup wrapper).
    await ensureVisitorAnalyticsSchema();
    // Clear aged first-party analytics and then keep clearing them so the
    // high-volume, append-only site_analytics_events table stays bounded — it is
    // the first table to fill a small database volume when it is never swept.
    void purgeSiteAnalyticsEvents()
      .then(result => { if (result.deleted) console.log("[Analytics] cleared expired events on startup", { deleted: result.deleted, retentionDays: result.retentionDays }); })
      .catch(error => console.error("[Analytics] startup purge failed", error instanceof Error ? error.message : "UnknownError"));
    const analyticsRetentionTimer = registerWorkerInterval(() => {
      void purgeSiteAnalyticsEvents()
        .then(result => { if (result.deleted) console.log("[Analytics] auto-cleared expired events", { deleted: result.deleted, retentionDays: result.retentionDays }); })
        .catch(error => console.error("[Analytics] retention sweep failed", error instanceof Error ? error.message : "UnknownError"));
    }, 24 * 60 * 60_000, { jitterMs: 30 * 60_000 });
    analyticsRetentionTimer.unref();
    // Guarantee the additive support-ticket columns and side tables exist even
    // when the host runs only the guarded main migration chain.
    await ensureSupportTicketSchema();
    // Guarantee the additive customer authenticator (TOTP) table exists before
    // serving, so the customer Account Settings authenticator panel and the
    // withdrawal page work on hosts that run only the guarded main migrations
    // (the additive portal migration that creates it is not on that path).
    await ensureCustomerAuthenticatorSchema();
    // Guarantee the additive Terms & Conditions acceptance columns exist before
    // serving, so the first-login gate can always read the recorded acceptance
    // and therefore always enforce it on hosts that run only the guarded main
    // migrations (the additive portal migration is not on that path).
    await ensureCustomerTermsSchema();
    // Guarantee the additive Customer API tables exist before serving, so the
    // customer/admin key-management surface works on hosts that run only the
    // guarded main migrations (the additive portal migration is not on that path).
    await ensureCustomerApiSchema();
    const runRevokedApiKeyCleanup = async (source: "startup" | "scheduled") => {
      try {
        const deleted = await purgeExpiredRevokedApiKeys();
        if (deleted > 0) console.info("[CustomerApi] Permanently deleted expired revoked keys", { deleted, source });
      } catch (error) {
        console.error("[CustomerApi] Revoked-key cleanup failed", error instanceof Error ? error.name : "UnknownError");
      }
    };
    void runRevokedApiKeyCleanup("startup");
    const revokedApiKeyCleanupTimer = registerWorkerInterval(() => {
      void runRevokedApiKeyCleanup("scheduled");
    }, 5 * 60_000, { jitterMs: 60_000 });
    revokedApiKeyCleanupTimer.unref();
    // Guarantee the additive customer withdrawal-PIN table exists before serving,
    // so the PIN requirement on every withdrawal and the admin PIN viewer work on
    // hosts that run only the guarded main migrations.
    await ensureWithdrawalPinSchema();
    // Guarantee the additive sign-in activity table exists before serving, so the
    // administrator "Sign in Activity" console works on hosts that run only the
    // guarded main migrations.
    await ensureSignInActivitySchema();
    // Clear any sign-in activity older than the 30-day retention window and
    // then keep clearing it automatically so the system never accumulates stale
    // sign-in logs or residue.
    void purgeSignInActivity()
      .then(result => { if (result.deleted) console.log("[SignInActivity] cleared expired sign-in records on startup", { deleted: result.deleted, retentionDays: result.retentionDays }); })
      .catch(error => console.error("[SignInActivity] startup purge failed", error instanceof Error ? error.message : "UnknownError"));
    const signInActivityRetentionTimer = registerWorkerInterval(() => {
      void purgeSignInActivity()
        .then(result => { if (result.deleted) console.log("[SignInActivity] auto-cleared expired sign-in records", { deleted: result.deleted, retentionDays: result.retentionDays }); })
        .catch(error => console.error("[SignInActivity] retention sweep failed", error instanceof Error ? error.message : "UnknownError"));
    }, 60 * 60_000);
    signInActivityRetentionTimer.unref();
    const runCustomerDataRetention = async (source: "startup" | "scheduled") => {
      try {
        const result = await purgeCustomerDataRetention();
        const deleted = result.sessions + result.devices + result.deviceEvents + result.deliveries + result.notifications;
        if (deleted > 0) console.info("[CustomerRetention] Cleared aged customer activity", { ...result, source });
      } catch (error) {
        console.error("[CustomerRetention] Activity cleanup failed", error instanceof Error ? error.name : "UnknownError", { source });
      }
    };
    void runCustomerDataRetention("startup");
    const customerDataRetentionTimer = registerWorkerInterval(() => {
      void runCustomerDataRetention("scheduled");
    }, 24 * 60 * 60_000, { jitterMs: 30 * 60_000 });
    customerDataRetentionTimer.unref();
    // Owner-approved: a notification the customer already read clears from the
    // server 24 hours later. Sweep hourly (not on the daily window) so the
    // approved 24-hour limit is honoured without carrying seen notices longer.
    const runReadNotificationRetention = async (source: "startup" | "scheduled") => {
      try {
        const deleted = await purgeReadCustomerNotifications();
        if (deleted > 0) console.info("[CustomerRetention] Cleared read notifications past the 24-hour window", { deleted, source });
      } catch (error) {
        console.error("[CustomerRetention] Read-notification cleanup failed", error instanceof Error ? error.name : "UnknownError", { source });
      }
    };
    void runReadNotificationRetention("startup");
    const readNotificationRetentionTimer = registerWorkerInterval(() => {
      void runReadNotificationRetention("scheduled");
    }, 60 * 60_000);
    readNotificationRetentionTimer.unref();
    // KYC Phase 6 (hardening): delete the short-lived raw selfie/document
    // captures on the administrator-configured retention schedule, then keep
    // doing so. Runs on startup and every six hours so the default one-day
    // window is honoured without carrying raw biometrics indefinitely.
    const runKycRetention = async (source: "startup" | "scheduled") => {
      try {
        const result = await purgeKycRetention();
        const deleted = result.rawDocuments + result.rawSelfies + result.sessions + result.emailVerifications + result.phoneVerifications;
        if (deleted > 0) console.info("[KycRetention] Cleared aged KYC captures and expired verification rows", { ...result, source });
      } catch (error) {
        console.error("[KycRetention] Capture cleanup failed", error instanceof Error ? error.name : "UnknownError", { source });
      }
    };
    void runKycRetention("startup");
    const kycRetentionTimer = registerWorkerInterval(() => {
      void runKycRetention("scheduled");
    }, 6 * 60 * 60_000, { jitterMs: 30 * 60_000 });
    kycRetentionTimer.unref();
    // Guarantee the additive incident log and API-health tables exist before
    // serving, so the administrator Diagnostics & Health console works on hosts
    // that run only the guarded main migrations.
    await ensureIncidentLogSchema();
    await ensureApiHealthSchema();
    // Clear incident records older than the retention window and then keep
    // clearing them automatically so the crash history stays bounded.
    void purgeIncidentLog()
      .then(result => { if (result.deleted) console.log("[IncidentLog] cleared expired incidents on startup", { deleted: result.deleted, retentionDays: result.retentionDays }); })
      .catch(error => console.error("[IncidentLog] startup purge failed", error instanceof Error ? error.message : "UnknownError"));
    const incidentRetentionTimer = registerWorkerInterval(() => {
      void purgeIncidentLog()
        .then(result => { if (result.deleted) console.log("[IncidentLog] auto-cleared expired incidents", { deleted: result.deleted, retentionDays: result.retentionDays }); })
        .catch(error => console.error("[IncidentLog] retention sweep failed", error instanceof Error ? error.message : "UnknownError"));
    }, 6 * 60 * 60_000, { jitterMs: 5 * 60_000 });
    incidentRetentionTimer.unref();
    // Watch resident and heap memory and persist a resource-exhaustion incident
    // before the process is killed for exceeding its memory limit. V8 heap
    // exhaustion aborts the process without raising a catchable error, so this
    // proactive record is the only in-process way to capture the cause; the
    // supervisor additionally records a resource-exhaustion incident if the
    // process is OOM-killed outright. Rate-limited to one record per 30 minutes.
    //
    // Under the same trip it also sheds recoverable memory (Stage 4): pure
    // performance caches that are rebuilt on demand from the authoritative
    // source, plus a forced GC when the runtime exposes one. Shedding runs on a
    // shorter five-minute throttle than the incident record so pressure is
    // relieved promptly without the shed work or log line becoming a cost.
    let lastMemoryIncidentAt = 0;
    let lastMemoryShedAt = 0;
    const memoryWatchdogTimer = registerWorkerInterval(() => {
      const usage = process.memoryUsage();
      // Judge pressure against the real budgets, never the committed heap
      // (`heapTotal`): a freshly-grown committed heap can sit at a high share of
      // itself with plenty of headroom under the configured ceiling. Only the
      // container/cgroup limit is fatal on its own (an imminent OOM kill); heap
      // nearing its configured V8 ceiling is recorded at a lower severity, since
      // a V8 heap abort is additionally captured by the supervisor as V8_HEAP_OOM.
      let heapLimitBytes = 0;
      try { heapLimitBytes = getHeapStatistics().heap_size_limit; } catch { heapLimitBytes = 0; }
      const heapLimitUsePercent = heapLimitBytes > 0 ? usage.heapUsed / heapLimitBytes : 0;
      const constrained = (process as unknown as { constrainedMemory?: () => number }).constrainedMemory;
      const limitBytes = typeof constrained === "function" ? constrained.call(process) : 0;
      const limitUsePercent = limitBytes > 0 ? usage.rss / limitBytes : 0;
      const containerCritical = limitUsePercent >= 0.9;
      const heapCritical = heapLimitUsePercent >= 0.9;
      if (!containerCritical && !heapCritical) return;
      const now = Date.now();
      // Relieve pressure first, on a short throttle, before deciding whether to
      // record: shedding recoverable caches (and a forced GC) can only lower
      // usage, and must not be skipped just because the incident record itself
      // is still inside its 30-minute quiet window.
      if (now - lastMemoryShedAt >= 5 * 60_000) {
        lastMemoryShedAt = now;
        const shed = shedRecoverableMemory();
        console.warn("[Memory] released recoverable caches under pressure", {
          cachesShed: shed.cachesShed,
          gcRequested: shed.gcRequested,
          rssBytes: usage.rss,
          heapUsedBytes: usage.heapUsed,
        });
      }
      if (now - lastMemoryIncidentAt < 30 * 60_000) return;
      lastMemoryIncidentAt = now;
      void recordIncident({
        severity: containerCritical ? "fatal" : "error",
        category: "resource_exhaustion",
        eventCode: "MEMORY_PRESSURE",
        message: `Memory reached a dangerous level (heap ${Math.round(heapLimitUsePercent * 100)}% of the ${heapLimitBytes > 0 ? `${Math.round(heapLimitBytes / 1024 / 1024)} MB configured heap limit` : "available heap"}${limitBytes > 0 ? `, process ${Math.round(limitUsePercent * 100)}% of its ${Math.round(limitBytes / 1024 / 1024)} MB limit` : ""}).`,
        context: { rssBytes: usage.rss, heapUsedBytes: usage.heapUsed, heapTotalBytes: usage.heapTotal, heapLimitBytes: heapLimitBytes > 0 ? heapLimitBytes : null, limitBytes: limitBytes > 0 ? limitBytes : null },
        sourceRevision: APP_SOURCE_REVISION,
      }).catch(() => undefined);
    }, 60_000, { jitterMs: 15_000 });
    memoryWatchdogTimer.unref();
    // Publish the six demonstration loan auctions and lender reserves on boot so
    // the customer lending desk always has a working board after a rebuild. The
    // seed only touches rows whose id starts with `example-`, so real loans are
    // never modified.
    void ensureExampleLendingDesk()
      .then(() => console.log("[Lending] Example auctions ensured on startup"))
      .catch(error => console.error("[Lending] Startup example seed failed:", error instanceof Error ? error.message : "UnknownError"));
    startEmailWorkers();
    // Persist the durable daily report (`v5_reports` + `v5_email_jobs`) for every
    // customer once per UTC day after the administrator-configured close time.
    // The run is idempotent per customer and day, so this cheap periodic check is
    // safe to repeat and recovers the day if the host restarts before it ran.
    const runDailyReportCycle = () => runMonitoredWorkerCycle("daily-reports", () => runDailyEmailReports())
      .then(result => { if (!(result as any).skipped) console.log("[DailyReports] daily report run", result); })
      .catch(error => console.error("[DailyReports]", error instanceof Error ? error.message : error));
    const dailyReportTimer = registerWorkerInterval(() => { void runDailyReportCycle(); }, 60_000);
    dailyReportTimer.unref();
    void runDailyReportCycle();
    startHeartbeatWorker();
    // Durable queue polling is cheap while idle (indexed lookup only), processes
    // new qualifying credits promptly, and recovers jobs left by process restarts.
    let tradingTierQualificationCycleRunning=false;
    const runTradingTierQualificationCycle=async()=>{
      if(tradingTierQualificationCycleRunning)return;
      tradingTierQualificationCycleRunning=true;
      try{
        const result=await runMonitoredWorkerCycle("trading-tier-qualification",()=>runTradingTierQualificationWorkerCycle({batchSize:20}));
        if(result.claimed||result.retrying||result.dead)console.log("[TradingTierWorker] cycle",result);
      }catch(error){
        console.error("[TradingTierWorker] cycle failed",error instanceof Error?error.message:"UnknownError");
      }finally{
        tradingTierQualificationCycleRunning=false;
      }
    };
    const tradingTierQualificationTimer=registerWorkerInterval(()=>{void runTradingTierQualificationCycle();},5_000);
    tradingTierQualificationTimer.unref();
    void runTradingTierQualificationCycle();
    let notificationCampaignCycleRunning = false;
    const runNotificationCampaignCycle = async () => {
      if(notificationCampaignCycleRunning)return;
      notificationCampaignCycleRunning=true;
      try {
        const result=await runMonitoredWorkerCycle("notification-campaigns",()=>processNotificationCampaignLifecycle());
        if(result.expired||result.published||result.failed)console.log("[NotificationCampaigns] lifecycle",result);
      } catch(error) {
        const details = error && typeof error === "object" ? error as { name?: unknown; message?: unknown; code?: unknown; table?: unknown } : {};
        const message = typeof details.message === "string"
          ? details.message.replace(/\b(?:mysql|mariadb):\/\/[^\s"'<>]+/gi, "[database-url-redacted]").slice(0, 500)
          : "No error message was provided";
        const code = details.code == null ? undefined : String(details.code).replace(/[^A-Z0-9_]/gi, "").slice(0, 80);
        const table = details.table == null ? undefined : String(details.table).replace(/[^A-Z0-9_]/gi, "").slice(0, 120);
        console.error("[NotificationCampaigns] lifecycle failed", {
          name: typeof details.name === "string" ? details.name.slice(0, 80) : "UnknownError",
          code,
          table,
          message,
        });
      } finally { notificationCampaignCycleRunning=false; }
    };
    const notificationCampaignTimer=registerWorkerInterval(()=>{void runNotificationCampaignCycle();},30_000);
    notificationCampaignTimer.unref();
    void runNotificationCampaignCycle();
    let miningCycleRunning = false;
    const runMiningCycle = async () => {
      if (miningCycleRunning) return;
      miningCycleRunning = true;
      try {
        const result = await runMonitoredWorkerCycle("mining-rewards", () => runMiningWorkerCycle());
        if (result.intervalsProcessed || result.conversionJobs.completed || result.conversionJobs.retrying) console.log("[MiningWorker] cycle", result);
      } catch (error) { console.error("[MiningWorker]", error instanceof Error ? error.message : error); }
      finally { miningCycleRunning = false; }
    };
    const miningWorkerTimer = registerWorkerInterval(() => { void runMiningCycle(); }, 30_000);
    miningWorkerTimer.unref();
    void runMiningCycle();
    const miningFeedTimer = registerWorkerInterval(() => { void runMonitoredWorkerCycle("mining-price-feeds", () => refreshMiningPriceFeeds()).then(result => console.log("[MiningFeeds] refreshed", result)).catch(error => console.error("[MiningFeeds]", error instanceof Error ? error.message : error)); }, 5 * 60_000, { jitterMs: 30_000 });
    miningFeedTimer.unref();
    // Auto-expiry sweep: closes unconfirmed bank deposits past the admin-configured
    // window so the reconciliation queue cannot grow without bound.
    const bankDepositExpiryTimer = registerWorkerInterval(() => { void runMonitoredWorkerCycle("bank-deposit-expiry", () => sweepExpiredBankDeposits()).then((count) => { if (count > 0) console.log("[BankDeposits] auto-expired open deposits", count); }).catch(error => console.error("[BankDeposits]", error instanceof Error ? error.message : error)); }, 15 * 60_000, { jitterMs: 60_000 });
    bankDepositExpiryTimer.unref();
    // Crypto deposit watcher: notices on-chain payments to customer deposit
    // addresses and notifies administrators. It NEVER credits or moves funds —
    // the administrator still credits each deposit manually. A provider error is
    // surfaced as a degraded cycle and never fabricates a credit.
    const cryptoDepositWatcherTimer = registerWorkerInterval(() => {
      void runMonitoredWorkerCycle(
        "crypto-deposit-watcher",
        () => runCryptoDepositWatchCycle(),
        {
          degradedWhen: (summary) => summary.providerErrors.length > 0,
          degradedMessage: (summary) => `Provider errors: ${summary.providerErrors.join("; ")}`,
        },
      )
        .then((summary) => { if (summary.detected || summary.confirmed) console.log("[CryptoDeposits] watch cycle detected/confirmed", { detected: summary.detected, confirmed: summary.confirmed, polled: summary.polled }); })
        .catch(error => console.error("[CryptoDeposits]", error instanceof Error ? error.message : error));
    }, 60_000, { jitterMs: 15_000 });
    cryptoDepositWatcherTimer.unref();
    const popupRetentionTimer = registerWorkerInterval(() => { void runMonitoredWorkerCycle("popup-retention", () => runOpportunityRetention()).then(result => { if (result.expiredAssignments || result.deletedEvents || result.deletedDeliveryRows) console.log("[PopupRetention] expired generated assignments and archived old popup rows", result); }).catch(error => console.error("[PopupRetention]", error instanceof Error ? error.message : error)); }, 60 * 60_000, { jitterMs: 60_000 });
    popupRetentionTimer.unref();
    void runMonitoredWorkerCycle("popup-retention", () => runOpportunityRetention()).catch(error => console.error("[PopupRetention]", error instanceof Error ? error.message : error));
    let tradeCycleRunning = false;
    let tradeCycleConsecutiveFailures = 0;
    let tradeCycleRetryAfterMs = 0;
    const tradeCycleBaseIntervalMs = 30_000;
    const tradeCycleMaximumBackoffMs = 5 * 60_000;
    const runTradeCycle = async () => {
      if (tradeCycleRunning || Date.now() < tradeCycleRetryAfterMs) return;
      tradeCycleRunning = true;
      try {
        let settlementReconciliation: Awaited<ReturnType<typeof reconcileAllDueTradesAwaitingConfirmation>> | null = null;
        let automaticMarketSettlement: Awaited<ReturnType<typeof processAutomaticMarketSettlements>> | null = null;
        let settlementCreditPosting: Awaited<ReturnType<typeof processConfirmedTradeCredits>> | null = null;
        try {
          settlementReconciliation = await runMonitoredWorkerCycle("settlement-reconciliation", () => reconcileAllDueTradesAwaitingConfirmation());
          if (settlementReconciliation.marked) console.log("[SettlementReconciliation] overdue trades marked for confirmation", settlementReconciliation);
        } catch (error) {
          console.error("[SettlementReconciliation] sweep failed", sanitizeWorkerErrorMessage(error));
        }
        try {
          automaticMarketSettlement = await runMonitoredWorkerCycle("automatic-market-settlement", () => processAutomaticMarketSettlements({ limit: 100 }));
          if (automaticMarketSettlement.settled) console.log("[AutomaticMarketSettlement] real market results recorded", automaticMarketSettlement);
        } catch (error) {
          console.error("[AutomaticMarketSettlement] sweep failed", sanitizeWorkerErrorMessage(error));
        }
        try {
          settlementCreditPosting = await runMonitoredWorkerCycle("settlement-credit-posting", () => processConfirmedTradeCredits({ limit: 100 }));
          if (settlementCreditPosting.credited) console.log("[TradeCreditPosting] confirmed wallet credits posted", settlementCreditPosting);
        } catch (error) {
          console.error("[TradeCreditPosting] confirmed wallet credit sweep failed", sanitizeWorkerErrorMessage(error));
        }
        const result = await runMonitoredWorkerCycle("trading-opportunities", async () => {
          const cycle = await runAutoTradeCycle();
          const outstandingTrades = await countOutstandingTrades();
          const marketReferenceOffers = await ensureMarketDrivenOpportunities(new Date());
          return { ...cycle, outstandingTrades, marketReferenceOffers };
        }, {
          degradedWhen: result => result.customerFailures > 0,
          degradedMessage: result => `Customer opportunity sub-cycle failures: ${result.customerFailures}`,
        });
        tradeCycleConsecutiveFailures = 0;
        tradeCycleRetryAfterMs = 0;
        console.log("[AutoTrade] cycle", { ...result, generationDiagnostics: result.generationDiagnostics, deliveryDiagnostics: result.deliveryDiagnostics, settlementReconciliation, automaticMarketSettlement, settlementCreditPosting });
      } catch (error) {
        tradeCycleConsecutiveFailures = Math.min(tradeCycleConsecutiveFailures + 1, 8);
        const backoffMs = Math.min(tradeCycleMaximumBackoffMs, tradeCycleBaseIntervalMs * (2 ** (tradeCycleConsecutiveFailures - 1)));
        tradeCycleRetryAfterMs = Date.now() + backoffMs;
        console.error("[AutoTrade] cycle failed; retry deferred", {
          event: "trading-cycle-failed",
          consecutiveFailures: tradeCycleConsecutiveFailures,
          retryDelayMs: backoffMs,
          retryAt: new Date(tradeCycleRetryAfterMs).toISOString(),
          error: sanitizeWorkerErrorMessage(error),
        });
        throw error;
      } finally {
        tradeCycleRunning = false;
      }
    };
    const autoTradeTimer = registerWorkerInterval(() => { void runTradeCycle().catch(() => undefined); }, 30_000);
    autoTradeTimer.unref();
    // Owner-directed opportunity delivery scheduling at scale. The 30-second
    // round-robin sweep above claims at most 250 customers per tick, which cannot
    // cover a million customers inside a day, so it cannot honour each customer's
    // daily entitlement on its own. This worker runs the fully automatic
    // maintenance cycle: it seeds/continues the day's per-customer due times in
    // bounded pages, delivers the slots whose scheduledAt has arrived, then
    // bounds the table. No administrator action is required — the day is seeded
    // automatically on the first tick after UTC rollover and the pass resumes on
    // every tick until every customer is covered. Both passes run the unchanged
    // generation path, so the per-customer serialisation gate, balance gate,
    // quota and settlement rules are untouched; a slot is only a trigger and is
    // deferred, never duplicated.
    let opportunityScheduleRunning = false;
    const runOpportunityScheduleCycle = async () => {
      if (opportunityScheduleRunning) return;
      opportunityScheduleRunning = true;
      try {
        const result = await runMonitoredWorkerCycle("opportunity-delivery-schedule", async () => runOpportunityDeliveryScheduleCycle(), {
          degradedWhen: result => result.delivery.failures > 0,
          degradedMessage: result => `Scheduled slot delivery failures: ${result.delivery.failures}`,
        });
        if (result.delivery.claimed || result.build.slots) console.log("[OpportunitySchedule] cycle", result);
      } catch (error) {
        console.error("[OpportunitySchedule]", sanitizeWorkerErrorMessage(error));
      } finally {
        opportunityScheduleRunning = false;
      }
    };
    const opportunityScheduleTimer = registerWorkerInterval(() => { void runOpportunityScheduleCycle(); }, 30_000);
    opportunityScheduleTimer.unref();
    void runOpportunityScheduleCycle();
    // Item 27: reads must not write. The repair of an invalid legacy
    // trade.settlementDelaySeconds value is an explicit one-time maintenance step that
    // runs once on startup (idempotent, lock-guarded), never from the policy read.
    void repairLegacyTradeSettlementPolicy()
      .then(repaired => { if (repaired) console.log("[TradeTimingPolicy] repaired invalid legacy settlement review delay to the immediate-settlement default of 0 seconds"); })
      .catch(error => console.error("[TradeTimingPolicy] startup repair failed", sanitizeWorkerErrorMessage(error)));
    // Item 19: one bounded startup catch-up clears any overdue automatic pop-up
    // trade before the periodic 30-second sweep takes over. It is idempotent
    // (row locks + unique settlement reference + walletUpdatedAt guard), so it is
    // safe alongside the immediate runTradeCycle() below and after any restart.
    void catchUpDueAutomaticSettlements({ limit: 250 })
      .then(result => {
        if (result.settlement.settled || result.credit.credited) {
          console.log("[SettlementCatchUp] credited overdue automatic trades on startup", result);
        }
      })
      .catch(error => console.error("[SettlementCatchUp] startup catch-up failed", sanitizeWorkerErrorMessage(error)));
    void runTradeCycle().catch(error => console.error("[AutoTrade]", sanitizeWorkerErrorMessage(error)));
    const refreshMinutes = Number(await getAppSetting("market.refreshIntervalMinutes", "120"));
    if (!Number.isFinite(refreshMinutes) || refreshMinutes < 1) { console.error("[MarketSync] Invalid market.refreshIntervalMinutes; using safe 120-minute fallback"); }
    const safeRefreshMinutes = Number.isFinite(refreshMinutes) && refreshMinutes >= 1 ? refreshMinutes : 120;
    const runMarketRefresh = async () => { const refreshed = await runMonitoredWorkerCycle("market-data-refresh", async () => { const result = await refreshMarketData(); const marketReferenceOffers = await ensureMarketDrivenOpportunities(result.refreshedAt); return { result, marketReferenceOffers }; }); console.log("[MarketSync] refreshed", { ...refreshed.result, marketReferenceOffers: refreshed.marketReferenceOffers }); };
    const marketSyncTimer = registerWorkerInterval(() => { void runMarketRefresh().catch(error => console.error("[MarketSync]", error instanceof Error ? error.message : error)); }, safeRefreshMinutes * 60_000);
    marketSyncTimer.unref();
    void runMarketRefresh().catch(error => console.error("[MarketSync]", error instanceof Error ? error.message : error));
    // Tender Bid: ingest the enabled government and private tender sources. Each
    // source is polled once a week (TENDER_INGEST_INTERVAL_MS), not continuously,
    // and the monitored cycle prevents overlapping ticks. The startup run and the
    // weekly tick both respect the per-source due check, so tenders are fetched at
    // most weekly; an administrator can force an immediate refresh from the
    // sources console. Per-source outcomes are recorded on `tender_sources.lastStatus`;
    // worker health is recorded in the health registry.
    //
    // The worker can be isolated into its own process: with TENDER_INGEST_WORKER=dedicated
    // this web process never starts the tender worker or fetches a provider page, so a
    // large source response can never grow the API's heap. The dedicated process
    // (server/_core/tender-ingest-worker.ts, run via `pnpm worker:tender`) owns the
    // schedule and writes the same health registry, so the desk's worker status is
    // unchanged. The default (unset/any other value) keeps the worker in-process.
    if (process.env.TENDER_INGEST_WORKER === "dedicated") {
      console.log("[TenderIngest] TENDER_INGEST_WORKER=dedicated; the tender ingestion worker runs in a dedicated process.");
    } else {
      const runTenderIngest = () => runMonitoredWorkerCycle("tender-ingest", () => runTenderIngestCycle(), {
        degradedWhen: result => result.sourcesFailed > 0,
        degradedMessage: result => `${result.sourcesFailed} tender source(s) failed during ingestion`,
      });
      const tenderIngestTimer = registerWorkerInterval(() => {
        void runTenderIngest()
          .then(result => { if (result.tendersUpserted || result.sourcesFailed) console.log("[TenderIngest] cycle", result); })
          .catch(error => console.error("[TenderIngest]", sanitizeWorkerErrorMessage(error)));
      }, TENDER_INGEST_INTERVAL_MS);
      tenderIngestTimer.unref();
      void runTenderIngest().catch(error => console.error("[TenderIngest]", sanitizeWorkerErrorMessage(error)));
    }
  } else {
    console.warn("[Database] DATABASE_URL is not configured; database workers are paused until production configuration is supplied.");
  }
  server.on("error", error => {
    console.error("[StartupDiagnostics] " + JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "error",
      event: "http-server-error",
      name: error.name,
      code: (error as NodeJS.ErrnoException).code,
      syscall: (error as NodeJS.ErrnoException).syscall,
      address: (error as NodeJS.ErrnoException & { address?: string }).address,
      port: (error as NodeJS.ErrnoException & { port?: number }).port,
      message: String(error.message || "HTTP server error").replace(/\b(?:mysql|mariadb):\/\/[^\s"'<>]+/gi, "[database-url-redacted]"),
      stack: String(error.stack || "").replace(/\b(?:mysql|mariadb):\/\/[^\s"'<>]+/gi, "[database-url-redacted]").slice(0, 12000),
    }));
    const details = error as NodeJS.ErrnoException & { address?: string; port?: number };
    void recordIncident({
      severity: "fatal",
      category: "startup_failure",
      eventCode: details.code,
      message: error.message || "HTTP server error",
      stack: error.stack ?? null,
      context: { syscall: details.syscall ?? null, address: details.address ?? null, port: details.port ?? null },
      sourceRevision: APP_SOURCE_REVISION,
    }).catch(() => undefined).finally(() => process.exit(1));
  });
  console.info("[StartupDiagnostics] " + JSON.stringify({ timestamp: new Date().toISOString(), event: "http-listener-starting", host: "0.0.0.0", port }));
  server.listen(port, "0.0.0.0", () => {
    console.log("[StartupDiagnostics] " + JSON.stringify({ timestamp: new Date().toISOString(), event: "http-listener-ready", host: "0.0.0.0", port, healthPath: "/api/health" }));
    console.log(`Server listening on port ${port}`);
  });
}

startServer().catch(async error => {
  const details = error && typeof error === "object" ? error as { name?: unknown; message?: unknown; code?: unknown; stack?: unknown } : {};
  const redact = (value: unknown) => String(value ?? "").replace(/\b(?:mysql|mariadb):\/\/[^\s"'<>]+/gi, "[database-url-redacted]");
  console.error("[StartupDiagnostics] " + JSON.stringify({
    timestamp: new Date().toISOString(),
    level: "error",
    event: "application-bootstrap-failed",
    name: typeof details.name === "string" ? details.name : "UnknownError",
    code: details.code == null ? undefined : String(details.code).replace(/[^A-Z0-9_]/gi, "").slice(0, 80),
    message: redact(details.message || "Startup failed without an error message").slice(0, 2000),
    stack: redact(details.stack || "").slice(0, 12000),
  }));
  // Persist the boot failure so it is still visible after the supervisor
  // restarts the application, then exit non-zero as before.
  await recordIncident({
    severity: "fatal",
    category: "startup_failure",
    eventCode: details.code == null ? (typeof details.name === "string" ? details.name : null) : String(details.code),
    message: String(details.message || "Startup failed without an error message"),
    stack: typeof details.stack === "string" ? details.stack : null,
    context: { code: details.code == null ? null : String(details.code) },
    sourceRevision: APP_SOURCE_REVISION,
  }).catch(() => undefined);
  process.exit(1);
});
