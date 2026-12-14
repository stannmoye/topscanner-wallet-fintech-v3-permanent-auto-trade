import crypto from "node:crypto";
import { sendRenderedEmail } from "./email";
import { resolveCustomerPackageNames, createNotification } from "./db";
import { type RowDataPacket, type ResultSetHeader } from "mysql2/promise";
import { getSharedMysqlPool } from "./_core/mysql";
import {
  KYC_LEVEL_CODES,
  KYC_LEVEL_LABELS,
  KYC_WITHDRAWAL_FALLBACK_CURRENCY,
  assertValidWithdrawalLimitRow,
  normalizeKycLevel,
} from "@shared/kyc-withdrawal-limits";
import { DEFAULT_LIVENESS_THRESHOLDS, evaluateLiveness } from "@shared/kyc-liveness";
import { parseMrzText } from "@shared/kyc-mrz";
import { compareDocumentFields, normalizeDocumentNumber, normalizeDocumentType } from "@shared/kyc-document";
import { DEFAULT_FACE_MATCH_THRESHOLDS, matchFaceDescriptors, type FaceMatchOutcome } from "@shared/kyc-face-match";
import { screenAgainstLists, scoreRisk, type RiskRuleWeight, type RiskSignal, type ScreeningEntry } from "@shared/kyc-screening";

const STAGES = ["EMAIL", "PHONE", "ADDRESS", "IDENTITY_DOCUMENT", "FACE_LIVENESS"] as const;
const stageNames: Record<string, string> = { EMAIL: "Email", PHONE: "Phone", ADDRESS: "Address", IDENTITY_DOCUMENT: "Identity document", FACE_LIVENESS: "Live face & liveness" };
// KYC reuses the process-wide bounded pool instead of opening (and leaking) its
// own pool, so a burst of KYC requests cannot multiply MySQL sockets and packet
// buffers. See docs/MEMORY_AND_RESPONSIVENESS_TUNING_PLAN.md (Stage 2).
function db() { return getSharedMysqlPool(); }
async function rows<T extends RowDataPacket = RowDataPacket>(sql: string, params: unknown[] = []) { const [result] = await db().query<T[]>(sql, params); return result; }
async function exec(sql: string, params: unknown[] = []) { const [result] = await db().execute<ResultSetHeader>(sql, params); return result; }
function hmac(value: string) { return crypto.createHmac("sha256", process.env.PASSWORD_PEPPER || process.env.SESSION_SECRET || "development-only").update(value).digest("hex"); }
function hash(value: string) { return crypto.createHash("sha256").update(value).digest("hex"); }
function id() { return crypto.randomBytes(24).toString("hex"); }
function safeJson(value: unknown) { return JSON.stringify(value).slice(0, 100000); }
function parseJson<T = unknown>(value: unknown, fallback: T): T { try { return value ? JSON.parse(String(value)) as T : fallback; } catch { return fallback; } }
async function audit(event: string, profileId: number | null, customerId: number | null, actorId: number | null, actorType: string, result?: string, reason?: string, sessionId?: string, provider?: string, providerVersion?: string, payload?: unknown) {
  const connection = await db().getConnection();
  try {
    await connection.beginTransaction();
    await connection.query("SET time_zone = '+00:00'");
    const [previousRows] = await connection.query("SELECT recordHash FROM kyc_audit_logs ORDER BY id DESC LIMIT 1 FOR UPDATE");
    const previousHash = (previousRows as any[])[0]?.recordHash || "GENESIS";
    const [timeRows] = await connection.query("SELECT DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%dT%H:%i:%s.000Z') AS createdAt");
    const createdAt = String((timeRows as any[])[0]?.createdAt || new Date().toISOString().replace(/\.\d{3}Z$/, ".000Z"));
    const payloadJson = safeJson(payload || {});
    const recordHash = hash([previousHash, event, profileId, customerId, actorId, actorType, result || "", reason || "", sessionId || "", createdAt, payloadJson].join("|"));
    const sqlTimestamp = createdAt.replace("T", " ").replace(".000Z", "");
    await connection.execute("INSERT INTO kyc_audit_logs (event,profileId,customerId,actorId,actorType,result,reason,sessionId,provider,providerVersion,payloadJson,previousHash,recordHash,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [event, profileId, customerId, actorId, actorType, result || null, reason || null, sessionId || null, provider || null, providerVersion || null, payloadJson, previousHash, recordHash, sqlTimestamp]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
async function profileFor(userId: number) {
  const found = await rows<{ id: number; userId: number; currentLevel: string; overallStatus: string; riskLevel: string; grandfathered: number } & RowDataPacket>("SELECT * FROM kyc_profiles WHERE userId=? LIMIT 1", [userId]);
  if (found[0]) return found[0];
  const result = await exec("INSERT INTO kyc_profiles (userId) VALUES (?)", [userId]);
  const profileId = result.insertId;
  for (const stage of STAGES) await exec("INSERT INTO kyc_stage_states (profileId,stageCode) VALUES (?,?)", [profileId, stage]);
  await audit("KYC_STARTED", Number(profileId), userId, userId, "CUSTOMER", "PASS");
  return (await rows<any>("SELECT * FROM kyc_profiles WHERE id=?", [profileId]))[0];
}
async function stageRows(profileId: number) { return rows<any>("SELECT s.stageCode,s.state,s.source,s.verifiedAt,s.failureReason, k.name,k.description,k.whyRequired,k.rank FROM kyc_stage_states s JOIN kyc_stages k ON k.code=s.stageCode WHERE s.profileId=? ORDER BY k.rank", [profileId]); }
function levelFor(stages: any[]) { const verified = new Set(stages.filter(s => s.state === "VERIFIED").map(s => s.stageCode)); if (verified.has("FACE_LIVENESS")) return "L4"; if (verified.has("IDENTITY_DOCUMENT")) return "L3"; if (verified.has("ADDRESS")) return "L2"; if (verified.has("PHONE")) return "L1"; return verified.has("EMAIL") ? "L0" : "L0"; }
function overall(stages: any[]) { if (stages.some(s => s.state === "REVIEW_REQUIRED")) return "REVIEW_REQUIRED"; if (stages.some(s => s.state === "REJECTED")) return "REJECTED"; if (stages.some(s => s.state === "FAILED")) return "RETRY_AVAILABLE"; if (stages.every(s => s.state === "VERIFIED")) return "VERIFIED"; if (stages.some(s => ["IN_PROGRESS", "PROCESSING"].includes(s.state))) return "IN_PROGRESS"; return "NOT_STARTED"; }
async function syncProfile(profileId: number) { const stages = await stageRows(profileId); const level = levelFor(stages); const status = overall(stages); await exec("UPDATE kyc_profiles SET currentLevel=?,overallStatus=? WHERE id=?", [level, status, profileId]); return { level, status, stages }; }
function ensureTransition(from: string, to: string) { const allowed: Record<string, string[]> = { NOT_STARTED: ["IN_PROGRESS"], IN_PROGRESS: ["PROCESSING", "FAILED", "REVIEW_REQUIRED"], PROCESSING: ["VERIFIED", "FAILED", "REVIEW_REQUIRED"], REVIEW_REQUIRED: ["VERIFIED", "REJECTED"], FAILED: ["RETRY_AVAILABLE"], RETRY_AVAILABLE: ["IN_PROGRESS"], VERIFIED: ["EXPIRED"], EXPIRED: ["IN_PROGRESS"] }; if (!allowed[from]?.includes(to)) throw new Error(`Illegal KYC transition ${from} → ${to}`); }
async function assertStageReady(profileId: number, stage: string) {
  const index = STAGES.indexOf(stage as any);
  if (index < 0) throw new Error("Unknown KYC stage");
  // The required prerequisites are administrator-controlled: the stage builder
  // maintains kyc_stage_dependencies (falling back to the static order) and can
  // disable a stage entirely, in which case it no longer blocks anything.
  const [dependencyRows, disabledRows] = await Promise.all([
    rows<any>("SELECT dependsOnStageCode FROM kyc_stage_dependencies WHERE stageCode=?", [stage]),
    rows<any>("SELECT code FROM kyc_stages WHERE enabled=0"),
  ]);
  const disabled = new Set(disabledRows.map((row: any) => String(row.code)));
  const required = (dependencyRows.length ? dependencyRows.map((row: any) => String(row.dependsOnStageCode)) : STAGES.slice(0, index))
    .filter((code: string) => !disabled.has(code));
  if (!required.length) return;
  const states = await rows<any>(`SELECT stageCode,state FROM kyc_stage_states WHERE profileId=? AND stageCode IN (${required.map(() => "?").join(",")})`, [profileId, ...required]);
  const stateByStage = new Map(states.map((x: any) => [x.stageCode, x.state]));
  const blocked = required.find((code) => stateByStage.get(code) !== "VERIFIED");
  if (blocked) throw new Error(`Complete ${stageNames[blocked] || blocked} before continuing to ${stageNames[stage] || stage}.`);
}
async function prepareStage(profileId: number, userId: number, stage: string) { await assertStageReady(profileId, stage); const current = (await rows<any>("SELECT state FROM kyc_stage_states WHERE profileId=? AND stageCode=?", [profileId, stage]))[0]; if (current?.state === "NOT_STARTED" || current?.state === "RETRY_AVAILABLE") await transition(profileId, userId, stage, "IN_PROGRESS", "AUTOMATED"); }
async function transition(profileId: number, userId: number, stage: string, next: string, source: string, reason?: string, sessionId?: string) {
  const current = (await rows<any>("SELECT state FROM kyc_stage_states WHERE profileId=? AND stageCode=? FOR UPDATE", [profileId, stage]))[0];
  if (!current) throw new Error("Unknown KYC stage");
  ensureTransition(current.state, next);
  await exec("UPDATE kyc_stage_states SET state=?,source=?,verifiedAt=?,failureReason=?,lastAttemptAt=NOW() WHERE profileId=? AND stageCode=?", [next, source, next === "VERIFIED" ? new Date() : null, reason || null, profileId, stage]);
  if (next === "REVIEW_REQUIRED") await exec("INSERT INTO kyc_manual_reviews (profileId,stageCode,status,reason) VALUES (?,?,?,?)", [profileId, stage, "OPEN", reason || "Evidence requires manual review"]);
  await audit(next === "VERIFIED" ? "STAGE_APPROVED" : next === "REJECTED" ? "STAGE_REJECTED" : `${stage}_STATE_CHANGED`, profileId, userId, source === "ADMIN" ? null : userId, source === "ADMIN" ? "ADMIN" : "CUSTOMER", next, reason, sessionId);
  return syncProfile(profileId);
}
export async function getCenter(userId: number) { const profile = await profileFor(userId); const current = await syncProfile(profile.id); const consent = await rows<any>("SELECT purpose,version,consentedAt FROM kyc_consents WHERE profileId=? ORDER BY id DESC LIMIT 1", [profile.id]); return { profile: { ...profile, overallStatus: current.status, currentLevel: current.level }, stages: current.stages, consent: consent[0] || null, customerMessages: { email: "Verify your email address so we can confirm that you control this account.", phone: "Verify your phone number to protect your account and enable secure account recovery.", address: "Provide your residential address so we can establish where you live." } }; }
export async function startStage(userId: number, stage: string, idempotencyKey: string, deviceMetadata?: unknown) { if (!STAGES.includes(stage as any)) throw new Error("Unknown KYC stage"); const profile = await profileFor(userId); await assertStageReady(profile.id, stage); const prior = await rows<any>("SELECT * FROM kyc_attempts WHERE idempotencyKey=? LIMIT 1", [idempotencyKey]); if (prior[0]) return prior[0]; const sessionId = id(); await exec("INSERT INTO kyc_verification_sessions (id,profileId,expiresAt,deviceMetadata) VALUES (?,?,DATE_ADD(NOW(),INTERVAL 20 MINUTE),?)", [sessionId, profile.id, safeJson(deviceMetadata || {})]); const attempt = await exec("INSERT INTO kyc_attempts (sessionId,profileId,stageCode,idempotencyKey) VALUES (?,?,?,?)", [sessionId, profile.id, stage, idempotencyKey]); const current = (await rows<any>("SELECT state FROM kyc_stage_states WHERE profileId=? AND stageCode=?", [profile.id, stage]))[0]; if (current.state === "NOT_STARTED" || current.state === "RETRY_AVAILABLE") await transition(profile.id, userId, stage, "IN_PROGRESS", "AUTOMATED", undefined, sessionId); await audit("KYC_STAGE_STARTED", profile.id, userId, userId, "CUSTOMER", "PROCESSING", undefined, sessionId); return { sessionId, attemptId: Number(attempt.insertId), stage, expiresInSeconds: 1200 }; }
export async function issueEmail(userId: number) { const profile = await profileFor(userId); const token = crypto.randomBytes(24).toString("hex"); await exec("UPDATE kyc_email_verifications SET usedAt=NOW() WHERE profileId=? AND usedAt IS NULL", [profile.id]); await exec("INSERT INTO kyc_email_verifications (profileId,tokenHash,expiresAt) VALUES (?,?,DATE_ADD(NOW(),INTERVAL 15 MINUTE))", [profile.id, hash(token)]); const userRows = await rows<any>("SELECT u.email,u.name FROM users u JOIN kyc_profiles p ON p.userId=u.id WHERE p.id=? LIMIT 1", [profile.id]);
  const recipient = userRows[0]?.email;
  if (recipient) { const base = (process.env.PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, ""); const link = `${base}/customer?kyc_token=${token}`; try { await sendRenderedEmail(recipient, { subject: "Verify your WiseBond email", text: `Hello ${userRows[0]?.name || "Customer"}, use this secure link to continue your KYC verification: ${link}. It expires in 15 minutes.`, html: `<div style="font-family:Arial,sans-serif"><h2>Verify your email address</h2><p>Hello ${userRows[0]?.name || "Customer"}, use the secure link below to continue your KYC verification.</p><p><a href="${link}">Verify my email</a></p><p>This link expires in 15 minutes.</p></div>` }); } catch (error) { if (process.env.NODE_ENV === "production") throw error; console.warn("[KYC DEV EMAIL] transport unavailable; use the returned development token", error instanceof Error ? error.message : error); } }
  if (process.env.NODE_ENV !== "production") console.log(`[KYC DEV EMAIL] ${userId}: ${token}`); return { sent: true, developmentToken: process.env.NODE_ENV === "production" ? undefined : token }; }
export async function verifyEmail(userId: number, token: string) { const profile = await profileFor(userId); const found = await rows<any>("SELECT * FROM kyc_email_verifications WHERE profileId=? AND tokenHash=? AND usedAt IS NULL AND expiresAt>NOW() ORDER BY id DESC LIMIT 1", [profile.id, hash(token)]); if (!found[0]) throw new Error("Invalid or expired email verification token"); await exec("UPDATE kyc_email_verifications SET usedAt=NOW() WHERE id=?", [found[0].id]); await exec("UPDATE customer_controls SET emailVerified=1 WHERE userId=?", [userId]); return transition(profile.id, userId, "EMAIL", "VERIFIED", "AUTOMATED"); }
export async function issuePhone(userId: number, phone: string) { const profile = await profileFor(userId); const otp = String(crypto.randomInt(100000, 1000000)); await exec("UPDATE kyc_phone_verifications SET usedAt=NOW() WHERE profileId=? AND usedAt IS NULL", [profile.id]); await exec("INSERT INTO kyc_phone_verifications (profileId,phone,otpHmac,expiresAt,resendAfter) VALUES (?,?,?,DATE_ADD(NOW(),INTERVAL 10 MINUTE),DATE_ADD(NOW(),INTERVAL 60 SECOND))", [profile.id, phone, hmac(`${profile.id}:${otp}`)]); if (process.env.NODE_ENV !== "production") console.log(`[KYC DEV SMS] ${phone}: ${otp}`); return { sent: true, developmentOtp: process.env.NODE_ENV === "production" ? undefined : otp }; }
export async function verifyPhone(userId: number, otp: string) { const profile = await profileFor(userId); await assertStageReady(profile.id, "PHONE"); const found = await rows<any>("SELECT * FROM kyc_phone_verifications WHERE profileId=? AND usedAt IS NULL AND expiresAt>NOW() ORDER BY id DESC LIMIT 1", [profile.id]); if (!found[0] || found[0].attempts >= 5) throw new Error("Invalid or expired phone verification code"); const supplied = hmac(`${profile.id}:${otp}`); if (!crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(found[0].otpHmac))) { await exec("UPDATE kyc_phone_verifications SET attempts=attempts+1 WHERE id=?", [found[0].id]); throw new Error("Invalid or expired phone verification code"); } await exec("UPDATE kyc_phone_verifications SET usedAt=NOW() WHERE id=?", [found[0].id]); return transition(profile.id, userId, "PHONE", "VERIFIED", "AUTOMATED"); }
export async function submitAddress(userId: number, input: any) { const profile = await profileFor(userId); await prepareStage(profile.id, userId, "ADDRESS"); await exec("INSERT INTO kyc_address_verifications (profileId,countryCode,stateProvince,city,district,addressLine,postalCode,method,status) VALUES (?,?,?,?,?,?,?,?,?)", [profile.id,input.countryCode,input.stateProvince || null,input.city,input.district || null,input.addressLine,input.postalCode || null,input.method || "DECLARATION", "MANUAL_REVIEW"]); await transition(profile.id, userId, "ADDRESS", "REVIEW_REQUIRED", "AUTOMATED", "Address declarations require verification"); await audit("ADDRESS_SUBMITTED", profile.id, userId, userId, "CUSTOMER", "REVIEW_REQUIRED"); return getCenter(userId); }
export async function recordConsent(userId: number, purpose: string, version: string, ip?: string) { const profile = await profileFor(userId); await exec("INSERT INTO kyc_consents (profileId,purpose,version,ipAddress) VALUES (?,?,?,?)", [profile.id,purpose,version,ip || null]); await audit("CONSENT_RECORDED", profile.id, userId, userId, "CUSTOMER", "PASS", undefined, undefined, undefined, undefined, { purpose, version }); return { success: true }; }
const DOCUMENT_OCR_PROVIDER = "ON_DEVICE_TESSERACT";
const DOCUMENT_OCR_PROVIDER_VERSION = "tesseract-7";

export type DocumentCaptureInput = {
  documentType: string;
  countryCode: string;
  frontStorageKey: string;
  backStorageKey?: string;
  captureMode?: string;
  /** Raw OCR text from the on-device tesseract.js worker; parsed server-side. */
  ocrText?: string;
  documentNumber?: string;
  /** The on-device face-api 128-D descriptor of the document portrait. */
  portraitDescriptor?: unknown;
  quality?: unknown;
  fields?: Record<string, unknown>;
};

export async function submitDocument(userId: number, input: DocumentCaptureInput) {
  const profile = await profileFor(userId);
  await prepareStage(profile.id, userId, "IDENTITY_DOCUMENT");
  const documentType = normalizeDocumentType(input.documentType) || String(input.documentType || "").trim().toUpperCase().slice(0, 80);
  const countryCode = String(input.countryCode || "").trim().toUpperCase().slice(0, 8);
  const captureMode = String(input.captureMode || "UPLOAD").trim().toUpperCase() === "CAMERA" ? "CAMERA" : "UPLOAD";

  // The server never trusts a client reading: it re-derives the MRZ (including
  // every ICAO 9303 check digit) from the raw OCR text it was given.
  const mrz = parseMrzText(input.ocrText);
  const mrzNumber = normalizeDocumentNumber(mrz.documentNumber);
  const declaredNumber = normalizeDocumentNumber(input.documentNumber);
  const numberForHash = mrzNumber || declaredNumber;
  const numberHash = numberForHash ? hmac(numberForHash) : null;
  const duplicate = numberHash
    ? await rows<any>("SELECT profileId FROM kyc_documents WHERE documentNumberHash=? AND profileId<>? LIMIT 1", [numberHash, profile.id])
    : [];

  const comparison = compareDocumentFields({
    mrz: {
      parsed: mrz.parsed,
      checkDigitsValid: mrz.checkDigitsValid,
      documentNumber: mrz.documentNumber,
      issuingState: mrz.issuingState,
      nationality: mrz.nationality,
      dateOfExpiry: mrz.dateOfExpiry,
      format: mrz.format,
    },
    declared: { documentType, countryCode, documentNumber: input.documentNumber },
  });

  const portraitDescriptor = Array.isArray(input.portraitDescriptor) ? input.portraitDescriptor : null;
  const quality = input.quality && typeof input.quality === "object" ? input.quality : {};
  const flagged = duplicate.length > 0 || !comparison.consistent;
  const status = flagged ? "REVIEW_REQUIRED" : "PROCESSING";

  const result = await exec(
    "INSERT INTO kyc_documents (profileId,documentType,countryCode,frontStorageKey,backStorageKey,documentNumberHash,status,captureMode,ocrJson,mrzJson,qualityJson,portraitDescriptorJson) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
    [profile.id, documentType, countryCode, input.frontStorageKey, input.backStorageKey || null, numberHash, status, captureMode,
      safeJson({ text: String(input.ocrText || "").slice(0, 20000) }), safeJson(mrz), safeJson(quality),
      portraitDescriptor ? safeJson(portraitDescriptor) : null],
  );
  const documentId = Number(result.insertId);

  await exec(
    "INSERT INTO kyc_document_extractions (documentId,fieldsJson,mrzJson,qualityJson,provider,providerVersion,outcome,confidence) VALUES (?,?,?,?,?,?,?,?)",
    [documentId,
      safeJson({ declared: { documentType, countryCode, documentNumber: declaredNumber }, mrzNumber, fields: input.fields || {} }),
      safeJson(mrz),
      safeJson({ captureMode, ...quality }),
      DOCUMENT_OCR_PROVIDER, DOCUMENT_OCR_PROVIDER_VERSION,
      flagged ? "REVIEW_REQUIRED" : mrz.valid ? "EXTRACTED" : "EXTRACTED_PARTIAL",
      mrz.valid ? 0.9 : null],
  );

  if (comparison.codes.length === 0) {
    await exec("INSERT INTO kyc_consistency_results (documentId,checkCode,outcome,score,details) VALUES (?,?,?,?,?)", [documentId, "DOCUMENT_CONSISTENCY", "PASS", null, safeJson({ mismatches: [] })]);
  } else {
    for (const code of comparison.codes) {
      const outcome = code === "MRZ_UNAVAILABLE" ? "REVIEW_REQUIRED" : "MISMATCH";
      await exec("INSERT INTO kyc_consistency_results (documentId,checkCode,outcome,score,details) VALUES (?,?,?,?,?)", [documentId, code, outcome, null, safeJson({ mismatches: comparison.mismatches })]);
    }
  }

  if (duplicate.length) await audit("DUPLICATE_IDENTITY_FLAGGED", profile.id, userId, userId, "SYSTEM", "REVIEW_REQUIRED");
  await transition(profile.id, userId, "IDENTITY_DOCUMENT", "REVIEW_REQUIRED", "AUTOMATED",
    duplicate.length ? "Duplicate identity detected" : flagged ? "Document data could not be fully reconciled" : "Document queued for manual review");
  await audit("DOCUMENT_SUBMITTED", profile.id, userId, userId, "CUSTOMER", "REVIEW_REQUIRED", undefined, undefined,
    DOCUMENT_OCR_PROVIDER, DOCUMENT_OCR_PROVIDER_VERSION,
    { documentType, captureMode, mrzParsed: mrz.parsed, mrzFormat: mrz.format, mrzValid: mrz.valid, codes: comparison.codes, duplicate: duplicate.length > 0 });
  return {
    documentId,
    outcome: "REVIEW_REQUIRED",
    mrz: { parsed: mrz.parsed, format: mrz.format, valid: mrz.valid, checkDigitsValid: mrz.checkDigitsValid, documentNumber: mrzNumber },
    consistency: { consistent: comparison.consistent, codes: comparison.codes, mismatches: comparison.mismatches },
    note: "A valid machine-readable zone is one signal among capture quality, duplicate checks and manual review; this upload is not automatically authentic.",
  };
}
const LIVENESS_PROVIDER = "ON_DEVICE_MEDIAPIPE";
const LIVENESS_PROVIDER_VERSION = "tasks-vision-1.4";
const FACE_MATCH_PROVIDER = "ON_DEVICE_FACEAPI";
const FACE_MATCH_PROVIDER_VERSION = "face-api-1.7";

type LivenessResultInput = {
  code: string;
  passed?: boolean;
  confidence?: number;
  durationMs?: number;
  metrics?: unknown;
};

type FaceMatchInput = {
  /** The on-device 128-D descriptor of the live selfie. */
  selfieDescriptor?: unknown;
  /** Storage key of the captured selfie, retained per the raw-capture policy. */
  selfieStorageKey?: string;
};

async function faceMatchThresholds() {
  const settingRows = await rows<any>("SELECT settingKey,settingValue FROM kyc_settings WHERE settingKey IN ('face_match_pass_threshold','face_match_review_threshold')");
  const raw = Object.fromEntries(settingRows.map((row: any) => [String(row.settingKey), row.settingValue]));
  return {
    pass: Number(raw.face_match_pass_threshold ?? DEFAULT_FACE_MATCH_THRESHOLDS.pass),
    review: Number(raw.face_match_review_threshold ?? DEFAULT_FACE_MATCH_THRESHOLDS.review),
  };
}

// The liveness verdict and the optional 1:1 face match combine into one stage
// outcome. A missing descriptor (UNAVAILABLE) is never a silent pass: it routes
// to manual review, because identity is exactly what could not be proven.
function combineLivenessAndFace(liveness: string, face: FaceMatchOutcome | null): "PASS" | "FAIL" | "REVIEW" {
  if (liveness === "FAIL" || face === "FAIL") return "FAIL";
  if (liveness === "REVIEW") return "REVIEW";
  if (face === "REVIEW_REQUIRED" || face === "UNAVAILABLE") return "REVIEW";
  return "PASS";
}

export async function submitLiveness(userId: number, input: { sessionId: string; singleFace: boolean; results: LivenessResultInput[]; faceMatch?: FaceMatchInput }) {
  const profile = await profileFor(userId);
  await assertStageReady(profile.id, "FACE_LIVENESS");
  const session = await rows<any>("SELECT * FROM kyc_verification_sessions WHERE id=? AND profileId=? AND status='ACTIVE' AND expiresAt>NOW()", [input.sessionId, profile.id]);
  if (!session[0]) throw new Error("Verification session expired");
  // Phase 6 hardening (anti-replay): consume the session atomically before any
  // verdict is written. A replayed submission, or two concurrent double-submits,
  // can therefore never record a second liveness verdict from the same session.
  const claimed = await exec("UPDATE kyc_verification_sessions SET status='COMPLETE',attemptCount=attemptCount+1 WHERE id=? AND profileId=? AND status='ACTIVE'", [input.sessionId, profile.id]);
  if (Number(claimed.affectedRows) !== 1) throw new Error("This verification session has already been used. Please start a new live check.");
  // The required challenge set is server-owned: the browser cannot pick or
  // reorder prompts, and an administrator can disable a challenge at any time.
  const challengeRows = await rows<any>("SELECT code FROM kyc_liveness_challenges WHERE enabled=1 ORDER BY rank,code");
  const requiredChallenges = challengeRows.map((row: any) => String(row.code));
  const verdict = evaluateLiveness({
    requiredChallenges,
    singleFace: Boolean(input.singleFace),
    results: (input.results || []).map((row) => ({
      code: String(row.code || "").toUpperCase(),
      passed: row.passed,
      confidence: row.confidence,
      durationMs: row.durationMs,
      metrics: (row.metrics || undefined) as any,
    })),
    thresholds: DEFAULT_LIVENESS_THRESHOLDS,
  });
  await exec("INSERT INTO kyc_liveness_checks (profileId,sessionId,challengeJson,outcome,provider,providerVersion,confidence) VALUES (?,?,?,?,?,?,?)", [
    profile.id, input.sessionId,
    safeJson({ requiredChallenges, code: verdict.code, reasons: verdict.reasons, detail: verdict.detail, submitted: input.results }),
    verdict.outcome, LIVENESS_PROVIDER, LIVENESS_PROVIDER_VERSION, verdict.confidence,
  ]);
  // 1:1 face match. The browser derives both 128-D descriptors on-device; the
  // server recomputes the similarity and applies the admin-configured thresholds
  // so a client verdict is never trusted.
  let faceOutcome: FaceMatchOutcome | null = null;
  let faceSimilarity: number | null = null;
  if (input.faceMatch) {
    const documentRow = (await rows<any>("SELECT id,portraitDescriptorJson FROM kyc_documents WHERE profileId=? ORDER BY id DESC LIMIT 1", [profile.id]))[0];
    let reference: unknown = null;
    if (documentRow?.portraitDescriptorJson) {
      try { reference = JSON.parse(documentRow.portraitDescriptorJson); } catch { reference = null; }
    }
    const faceVerdict = matchFaceDescriptors({ reference, probe: input.faceMatch.selfieDescriptor, thresholds: await faceMatchThresholds() });
    faceOutcome = faceVerdict.outcome;
    faceSimilarity = faceVerdict.similarity;
    await exec(
      "INSERT INTO kyc_face_verifications (profileId,sessionId,documentId,similarity,thresholdUsed,outcome,provider,providerVersion,selfieStorageKey) VALUES (?,?,?,?,?,?,?,?,?)",
      [profile.id, input.sessionId, documentRow?.id ?? null, faceVerdict.similarity, faceVerdict.thresholdUsed, faceVerdict.outcome, FACE_MATCH_PROVIDER, FACE_MATCH_PROVIDER_VERSION, input.faceMatch.selfieStorageKey || null],
    );
    await audit("FACE_MATCH_COMPLETED", profile.id, userId, userId, "CUSTOMER", faceVerdict.outcome, faceVerdict.code, input.sessionId, FACE_MATCH_PROVIDER, FACE_MATCH_PROVIDER_VERSION, { similarity: faceVerdict.similarity, thresholdUsed: faceVerdict.thresholdUsed });
  }
  const finalOutcome = combineLivenessAndFace(verdict.outcome, faceOutcome);
  const current = (await rows<any>("SELECT state FROM kyc_stage_states WHERE profileId=? AND stageCode='FACE_LIVENESS'", [profile.id]))[0];
  if (current?.state === "IN_PROGRESS") await transition(profile.id, userId, "FACE_LIVENESS", "PROCESSING", "AUTOMATED");
  if (finalOutcome === "PASS") await transition(profile.id, userId, "FACE_LIVENESS", "VERIFIED", "PROVIDER", undefined, input.sessionId);
  else if (finalOutcome === "FAIL") await transition(profile.id, userId, "FACE_LIVENESS", "FAILED", "PROVIDER", "Liveness or face match failed", input.sessionId);
  else await transition(profile.id, userId, "FACE_LIVENESS", "REVIEW_REQUIRED", "PROVIDER", verdict.reasons.join(" ") || "Liveness or face match requires manual review", input.sessionId);
  await audit("FACE_LIVENESS_COMPLETED", profile.id, userId, userId, "CUSTOMER", finalOutcome, verdict.code, input.sessionId, LIVENESS_PROVIDER, LIVENESS_PROVIDER_VERSION, { confidence: verdict.confidence, passedRequired: verdict.passedRequired, requiredTotal: verdict.requiredTotal, faceOutcome, faceSimilarity });
  return { outcome: finalOutcome, code: verdict.code, livenessOutcome: verdict.outcome, faceMatchOutcome: faceOutcome, reasons: verdict.reasons, center: await getCenter(userId) };
}
const CORE_STAGES = ["EMAIL", "PHONE", "ADDRESS", "IDENTITY_DOCUMENT"] as const;

export async function adminQueue() {
  const profiles = await rows<any>(`SELECT p.id profileId,p.userId,p.overallStatus,p.currentLevel,p.riskLevel,p.updatedAt,u.email,u.name
    FROM kyc_profiles p JOIN users u ON u.id=p.userId
    WHERE u.role='user' AND EXISTS (SELECT 1 FROM kyc_stage_states s WHERE s.profileId=p.id AND s.state='REVIEW_REQUIRED')
    ORDER BY p.updatedAt DESC LIMIT 200`);
  const queue: any[] = [];
  for (const profile of profiles) {
    const stages = await stageRows(Number(profile.profileId));
    for (const stage of stages.filter((item: any) => item.state === "REVIEW_REQUIRED")) {
      let evidence: any = null;
      if (stage.stageCode === "ADDRESS") {
        evidence = (await rows<any>("SELECT countryCode,stateProvince,city,method,status,createdAt FROM kyc_address_verifications WHERE profileId=? ORDER BY id DESC LIMIT 1", [profile.profileId]))[0] || null;
      } else if (stage.stageCode === "IDENTITY_DOCUMENT") {
        evidence = (await rows<any>("SELECT documentType,countryCode,status,createdAt FROM kyc_documents WHERE profileId=? ORDER BY id DESC LIMIT 1", [profile.profileId]))[0] || null;
      } else if (stage.stageCode === "FACE_LIVENESS") {
        evidence = (await rows<any>("SELECT outcome,provider,confidence,createdAt FROM kyc_liveness_checks WHERE profileId=? ORDER BY id DESC LIMIT 1", [profile.profileId]))[0] || null;
      }
      queue.push({
        profileId: Number(profile.profileId),
        userId: Number(profile.userId),
        name: profile.name,
        email: profile.email,
        overallStatus: profile.overallStatus,
        currentLevel: profile.currentLevel,
        riskLevel: profile.riskLevel,
        updatedAt: profile.updatedAt,
        stageCode: stage.stageCode,
        stageName: stage.name || stageNames[stage.stageCode],
        stageState: stage.state,
        reviewEvidence: evidence,
      });
    }
  }
  return queue;
}

export async function adminDashboard() {
  const [countRows, reviewRows, stageMetrics] = await Promise.all([
    rows<any>(`SELECT COUNT(*) total,
      SUM(CASE WHEN COALESCE(p.overallStatus,'NOT_STARTED')='NOT_STARTED' THEN 1 ELSE 0 END) notStarted,
      SUM(CASE WHEN p.overallStatus='IN_PROGRESS' THEN 1 ELSE 0 END) inProgress,
      SUM(CASE WHEN p.overallStatus='VERIFIED' THEN 1 ELSE 0 END) verified,
      SUM(CASE WHEN p.riskLevel IN ('HIGH_RISK','CRITICAL_REVIEW') THEN 1 ELSE 0 END) highRisk
      FROM users u LEFT JOIN kyc_profiles p ON p.userId=u.id WHERE u.role='user'`),
    rows<any>(`SELECT COUNT(*) manualReview FROM kyc_stage_states s
      JOIN kyc_profiles p ON p.id=s.profileId JOIN users u ON u.id=p.userId
      WHERE u.role='user' AND s.state='REVIEW_REQUIRED'`),
    rows<any>(`SELECT s.stageCode,COUNT(*) started,
      SUM(CASE WHEN s.state='VERIFIED' THEN 1 ELSE 0 END) verified,
      SUM(CASE WHEN s.state='REVIEW_REQUIRED' THEN 1 ELSE 0 END) inReview,
      SUM(CASE WHEN s.state IN ('IN_PROGRESS','PROCESSING') THEN 1 ELSE 0 END) inProgress
      FROM kyc_stage_states s JOIN kyc_profiles p ON p.id=s.profileId
      JOIN users u ON u.id=p.userId WHERE u.role='user' GROUP BY s.stageCode`),
  ]);
  const count = countRows[0] || {};
  return { ...count, manualReview: Number(reviewRows[0]?.manualReview || 0), stageMetrics };
}

export async function adminCustomerDirectory(input: { page?: number; pageSize?: number; search?: string; status?: string } = {}) {
  const page = Math.max(1, Math.floor(Number(input.page) || 1));
  const pageSize = Math.min(100, Math.max(10, Math.floor(Number(input.pageSize) || 25)));
  const search = String(input.search || "").trim().slice(0, 100);
  const allowedStatuses = new Set(["NOT_STARTED", "IN_PROGRESS", "VERIFIED", "REVIEW_REQUIRED", "RETRY_AVAILABLE", "REJECTED"]);
  const status = input.status && allowedStatuses.has(input.status) ? input.status : "";
  let where = "WHERE u.role='user'";
  const params: unknown[] = [];
  if (search) {
    const escaped = search.replace(/[\\%_]/g, "\\$&");
    where += " AND (COALESCE(u.name,'') LIKE ? OR COALESCE(u.email,'') LIKE ?)";
    params.push(`%${escaped}%`, `%${escaped}%`);
  }
  if (status) { where += " AND COALESCE(p.overallStatus,'NOT_STARTED')=?"; params.push(status); }
  const [countRows, customers] = await Promise.all([
    rows<any>(`SELECT COUNT(*) total FROM users u LEFT JOIN kyc_profiles p ON p.userId=u.id ${where}`, params),
    rows<any>(`SELECT u.id customerId,u.email,u.name,p.id profileId,
      COALESCE(p.overallStatus,'NOT_STARTED') overallStatus,COALESCE(p.currentLevel,'L0') currentLevel,
      p.riskLevel,p.updatedAt FROM users u LEFT JOIN kyc_profiles p ON p.userId=u.id ${where}
      ORDER BY u.id DESC LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]),
  ]);
  // Item 64: derive the display package name from the single server source of truth
  // instead of the stored users.packageName column.
  const packageNames = await resolveCustomerPackageNames(customers.map((item: any) => Number(item.customerId)));
  const profileIds = customers.map((item: any) => Number(item.profileId)).filter((id: number) => id > 0);
  const stateRows = profileIds.length ? await rows<any>(`SELECT p.userId,s.stageCode,s.state,s.verifiedAt
    FROM kyc_profiles p JOIN kyc_stage_states s ON s.profileId=p.id
    WHERE p.id IN (${profileIds.map(() => "?").join(",")})`, profileIds) : [];
  const byUser = new Map<number, Map<string, any>>();
  for (const item of stateRows) {
    const userId = Number(item.userId);
    if (!byUser.has(userId)) byUser.set(userId, new Map());
    byUser.get(userId)!.set(item.stageCode, item);
  }
  const items = customers.map((customer: any) => {
    const states = byUser.get(Number(customer.customerId));
    const stages = STAGES.map(stageCode => ({
      stageCode,
      name: stageNames[stageCode],
      state: states?.get(stageCode)?.state || "NOT_STARTED",
      verifiedAt: states?.get(stageCode)?.verifiedAt || null,
      required: (CORE_STAGES as readonly string[]).includes(stageCode),
    }));
    const coreCompleted = stages.filter(stage => stage.required && stage.state === "VERIFIED").length;
    const nextStage = stages.find(stage => stage.required && stage.state !== "VERIFIED")?.stageCode || null;
    return {
      customerId: Number(customer.customerId),
      profileId: customer.profileId ? Number(customer.profileId) : null,
      email: customer.email,
      name: customer.name,
      packageName: packageNames.get(Number(customer.customerId)) || "No active package",
      overallStatus: customer.overallStatus,
      currentLevel: customer.currentLevel,
      riskLevel: customer.riskLevel || "LOW_RISK",
      updatedAt: customer.updatedAt || null,
      stages,
      coreCompleted,
      coreRequired: CORE_STAGES.length,
      nextStage,
    };
  });
  const total = Number(countRows[0]?.total || 0);
  return { items, total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) };
}

export async function getAdminKycSettings(smtpConfigured: boolean) {
  const [stages, settingRows, providerRows] = await Promise.all([
    rows<any>("SELECT code,name,description,whyRequired,rank,enabled FROM kyc_stages ORDER BY rank"),
    rows<any>("SELECT settingKey,settingValue,updatedAt FROM kyc_settings ORDER BY settingKey"),
    rows<any>("SELECT capability,provider,enabled,healthStatus FROM kyc_provider_configs ORDER BY capability,priority"),
  ]);
  const raw = Object.fromEntries(settingRows.map((item: any) => [item.settingKey, item.settingValue]));
  const numberSetting = (key: string, fallback: number) => Number(raw[key] ?? fallback);
  return {
    stages: stages.map((stage: any) => ({ ...stage, required: (CORE_STAGES as readonly string[]).includes(stage.code), enabled: Boolean(stage.enabled) })),
    settings: {
      emailExpiryMinutes: numberSetting("email_expiry_minutes", 15),
      phoneExpiryMinutes: numberSetting("phone_expiry_minutes", 10),
      rawRetentionDays: numberSetting("retention_raw_days", 1),
      extractedRetentionDays: numberSetting("retention_extracted_days", 365),
      resultRetentionDays: numberSetting("retention_results_days", 2555),
      faceMatchPassThreshold: numberSetting("face_match_pass_threshold", 0.82),
      faceMatchReviewThreshold: numberSetting("face_match_review_threshold", 0.68),
      reviewSlaHours: numberSetting("review_sla_hours", 24),
    },
    providers: {
      email: { configured: smtpConfigured, label: smtpConfigured ? "Configured" : "Not configured" },
      phone: { configured: false, label: "SMS provider not configured" },
      identityDocument: { configured: false, label: "Secure capture provider not configured" },
      faceLiveness: { configured: false, label: "Liveness provider not configured" },
      screening: { configured: providerRows.some((item: any) => item.enabled && item.healthStatus === "HEALTHY"), label: providerRows.length ? "Provider registry present; verify health before activation" : "Screening provider not configured" },
      registry: providerRows.map((item: any) => ({ capability: item.capability, provider: item.provider, enabled: Boolean(item.enabled), healthStatus: item.healthStatus })),
    },
  };
}

export async function updateAdminKycSettings(adminId: number, input: {
  emailExpiryMinutes: number;
  phoneExpiryMinutes: number;
  rawRetentionDays: number;
  extractedRetentionDays: number;
  resultRetentionDays: number;
  faceMatchPassThreshold: number;
  faceMatchReviewThreshold: number;
  reviewSlaHours: number;
}) {
  if (input.faceMatchReviewThreshold >= input.faceMatchPassThreshold) throw new Error("The review threshold must be lower than the pass threshold.");
  const values: Record<string, number> = {
    email_expiry_minutes: input.emailExpiryMinutes,
    phone_expiry_minutes: input.phoneExpiryMinutes,
    retention_raw_days: input.rawRetentionDays,
    retention_extracted_days: input.extractedRetentionDays,
    retention_results_days: input.resultRetentionDays,
    face_match_pass_threshold: input.faceMatchPassThreshold,
    face_match_review_threshold: input.faceMatchReviewThreshold,
    review_sla_hours: input.reviewSlaHours,
  };
  for (const [settingKey, value] of Object.entries(values)) {
    await exec(`INSERT INTO kyc_settings (settingKey,settingValue,updatedBy) VALUES (?,?,?)
      ON DUPLICATE KEY UPDATE settingValue=VALUES(settingValue),updatedBy=VALUES(updatedBy),updatedAt=NOW()`, [settingKey, String(value), adminId]);
  }
  await audit("KYC_POLICY_UPDATED", null, null, adminId, "ADMIN", "SAVED", "Saved KYC thresholds and retention policy", undefined, undefined, undefined, values);
  return { success: true };
}

// --- Administrator KYC access & capture configuration -------------------------

type WithdrawalLimitInput = {
  levelCode: string;
  currency: string;
  perTransactionMinor: number;
  dailyMinor: number;
  monthlyMinor: number;
  enabled: boolean;
};

function normalizeLimitRow(row: WithdrawalLimitInput) {
  return {
    levelCode: normalizeKycLevel(row.levelCode),
    currency: String(row.currency ?? "").trim().toUpperCase() || KYC_WITHDRAWAL_FALLBACK_CURRENCY,
    perTransactionMinor: Math.trunc(Number(row.perTransactionMinor)),
    dailyMinor: Math.trunc(Number(row.dailyMinor)),
    monthlyMinor: Math.trunc(Number(row.monthlyMinor)),
    enabled: Boolean(row.enabled),
  };
}

export async function getKycAccessConfig() {
  const [limitRows, challengeRows, instructionRows, settingRows] = await Promise.all([
    rows<any>("SELECT levelCode,currency,perTransactionMinor,dailyMinor,monthlyMinor,enabled FROM kyc_withdrawal_limits ORDER BY levelCode,currency"),
    rows<any>("SELECT code,label,instruction,enabled,rank FROM kyc_liveness_challenges ORDER BY rank,code"),
    rows<any>("SELECT step,locale,title,body,enabled FROM kyc_capture_instructions ORDER BY step,locale"),
    rows<any>("SELECT settingValue FROM kyc_settings WHERE settingKey='withdrawal_limit_enforced' LIMIT 1"),
  ]);
  return {
    enforcementEnabled: String(settingRows[0]?.settingValue ?? "0") === "1",
    levels: KYC_LEVEL_CODES.map((code) => ({ code, label: KYC_LEVEL_LABELS[code] })),
    withdrawalLimits: limitRows.map((row: any) => ({
      levelCode: normalizeKycLevel(row.levelCode),
      currency: String(row.currency ?? KYC_WITHDRAWAL_FALLBACK_CURRENCY),
      perTransactionMinor: Number(row.perTransactionMinor) || 0,
      dailyMinor: Number(row.dailyMinor) || 0,
      monthlyMinor: Number(row.monthlyMinor) || 0,
      enabled: Boolean(row.enabled),
    })),
    challenges: challengeRows.map((row: any) => ({ code: row.code, label: row.label, instruction: row.instruction, enabled: Boolean(row.enabled), rank: Number(row.rank) || 0 })),
    instructions: instructionRows.map((row: any) => ({ step: row.step, locale: row.locale, title: row.title, body: row.body, enabled: Boolean(row.enabled) })),
  };
}

export async function getCustomerCaptureConfig() {
  const [challengeRows, instructionRows] = await Promise.all([
    rows<any>("SELECT code,label,instruction FROM kyc_liveness_challenges WHERE enabled=1 ORDER BY rank,code"),
    rows<any>("SELECT step,locale,title,body FROM kyc_capture_instructions WHERE enabled=1 ORDER BY step,locale"),
  ]);
  return {
    challenges: challengeRows.map((row: any) => ({ code: String(row.code), label: String(row.label), instruction: String(row.instruction) })),
    instructions: instructionRows.map((row: any) => ({ step: String(row.step), locale: String(row.locale), title: String(row.title), body: String(row.body) })),
  };
}

export async function updateKycWithdrawalLimits(
  adminId: number,
  input: { enforcementEnabled?: boolean; rows?: WithdrawalLimitInput[] },
) {
  const enforcementEnabled = Boolean(input.enforcementEnabled);
  const normalized = (input.rows || []).map(normalizeLimitRow);
  const seen = new Set<string>();
  for (const row of normalized) {
    assertValidWithdrawalLimitRow(row);
    const key = `${row.levelCode}::${row.currency}`;
    if (seen.has(key)) throw new Error(`Duplicate limit row for ${row.levelCode} / ${row.currency}.`);
    seen.add(key);
  }
  const connection = await db().getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute("DELETE FROM kyc_withdrawal_limits");
    for (const row of normalized) {
      await connection.execute(
        "INSERT INTO kyc_withdrawal_limits (levelCode,currency,perTransactionMinor,dailyMinor,monthlyMinor,enabled,updatedBy) VALUES (?,?,?,?,?,?,?)",
        [row.levelCode, row.currency, row.perTransactionMinor, row.dailyMinor, row.monthlyMinor, row.enabled ? 1 : 0, adminId],
      );
    }
    await connection.execute(
      "INSERT INTO kyc_settings (settingKey,settingValue,updatedBy) VALUES ('withdrawal_limit_enforced',?,?) ON DUPLICATE KEY UPDATE settingValue=VALUES(settingValue),updatedBy=VALUES(updatedBy),updatedAt=NOW()",
      [enforcementEnabled ? "1" : "0", adminId],
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await audit("KYC_WITHDRAWAL_LIMITS_UPDATED", null, null, adminId, "ADMIN", "SAVED",
    enforcementEnabled ? "Withdrawal limits enforced" : "Withdrawal limits disabled", undefined, undefined, undefined,
    { enforcementEnabled, rows: normalized });
  return getKycAccessConfig();
}

const CHALLENGE_CODE = /^[A-Z0-9_]{2,32}$/;
const INSTRUCTION_STEP = /^[A-Z0-9_]{2,48}$/;

export async function updateKycCaptureConfig(
  adminId: number,
  input: {
    challenges?: Array<{ code: string; label: string; instruction: string; enabled: boolean; rank: number }>;
    instructions?: Array<{ step: string; locale: string; title: string; body: string; enabled: boolean }>;
  },
) {
  const challenges = (input.challenges || []).map((row) => ({
    code: String(row.code ?? "").trim().toUpperCase(),
    label: String(row.label ?? "").trim(),
    instruction: String(row.instruction ?? "").trim(),
    enabled: Boolean(row.enabled),
    rank: Math.trunc(Number(row.rank)) || 0,
  }));
  const instructions = (input.instructions || []).map((row) => ({
    step: String(row.step ?? "").trim().toUpperCase(),
    locale: (String(row.locale ?? "").trim() || "en").toLowerCase(),
    title: String(row.title ?? "").trim(),
    body: String(row.body ?? "").trim(),
    enabled: Boolean(row.enabled),
  }));
  const seenChallenge = new Set<string>();
  for (const row of challenges) {
    if (!CHALLENGE_CODE.test(row.code)) throw new Error(`Invalid liveness challenge code "${row.code}".`);
    if (!row.label || row.label.length > 120) throw new Error(`Challenge ${row.code} needs a label of 1–120 characters.`);
    if (!row.instruction || row.instruction.length > 240) throw new Error(`Challenge ${row.code} needs an instruction of 1–240 characters.`);
    if (seenChallenge.has(row.code)) throw new Error(`Duplicate liveness challenge ${row.code}.`);
    seenChallenge.add(row.code);
  }
  const seenInstruction = new Set<string>();
  for (const row of instructions) {
    if (!INSTRUCTION_STEP.test(row.step)) throw new Error(`Invalid capture instruction step "${row.step}".`);
    if (!row.locale || row.locale.length > 12) throw new Error(`Instruction ${row.step} needs a locale of 1–12 characters.`);
    if (!row.title || row.title.length > 160) throw new Error(`Instruction ${row.step} needs a title of 1–160 characters.`);
    if (!row.body || row.body.length > 400) throw new Error(`Instruction ${row.step} needs a body of 1–400 characters.`);
    const key = `${row.step}::${row.locale}`;
    if (seenInstruction.has(key)) throw new Error(`Duplicate capture instruction ${row.step} / ${row.locale}.`);
    seenInstruction.add(key);
  }
  const connection = await db().getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute("DELETE FROM kyc_liveness_challenges");
    for (const row of challenges) {
      await connection.execute(
        "INSERT INTO kyc_liveness_challenges (code,label,instruction,enabled,rank,updatedBy) VALUES (?,?,?,?,?,?)",
        [row.code, row.label, row.instruction, row.enabled ? 1 : 0, row.rank, adminId],
      );
    }
    await connection.execute("DELETE FROM kyc_capture_instructions");
    for (const row of instructions) {
      await connection.execute(
        "INSERT INTO kyc_capture_instructions (step,locale,title,body,enabled,updatedBy) VALUES (?,?,?,?,?,?)",
        [row.step, row.locale, row.title, row.body, row.enabled ? 1 : 0, adminId],
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await audit("KYC_CAPTURE_CONFIG_UPDATED", null, null, adminId, "ADMIN", "SAVED",
    "Saved liveness challenges and capture instructions", undefined, undefined, undefined,
    { challenges: challenges.length, instructions: instructions.length });
  return getKycAccessConfig();
}

// --- Administrator KYC configuration: stages, providers, risk and rejection ---

/** Capabilities the provider registry can hold a strategy for. */
const KYC_CAPABILITIES = ["email", "phone", "address", "identityDocument", "faceLiveness", "screening"] as const;

export async function getKycAdminConfig() {
  const [stageList, dependencyRows, requirementRows, riskRows, reasonRows, providerRows, retentionRows] = await Promise.all([
    rows<any>("SELECT code,name,description,whyRequired,rank,enabled FROM kyc_stages ORDER BY rank"),
    rows<any>("SELECT stageCode,dependsOnStageCode FROM kyc_stage_dependencies ORDER BY stageCode,dependsOnStageCode"),
    rows<any>("SELECT stageCode,levelCode,countryCode,accountType,riskLevel,product,required FROM kyc_stage_requirements ORDER BY stageCode,levelCode"),
    rows<any>("SELECT ruleCode,description,weight,enabled FROM kyc_risk_rules ORDER BY ruleCode"),
    rows<any>("SELECT code,label,enabled FROM kyc_rejection_reasons ORDER BY code"),
    rows<any>("SELECT capability,provider,priority,enabled,healthStatus FROM kyc_provider_configs ORDER BY capability,priority"),
    rows<any>("SELECT dataType,retentionDays,deletionMode FROM kyc_retention_policies ORDER BY dataType"),
  ]);
  return {
    stages: stageList.map((s: any) => ({ code: s.code, name: s.name, description: s.description, whyRequired: s.whyRequired, rank: Number(s.rank) || 0, enabled: Boolean(s.enabled) })),
    dependencies: dependencyRows.map((d: any) => ({ stageCode: d.stageCode, dependsOnStageCode: d.dependsOnStageCode })),
    stageRequirements: requirementRows.map((r: any) => ({ stageCode: r.stageCode, levelCode: r.levelCode, countryCode: r.countryCode || "", accountType: r.accountType || "", riskLevel: r.riskLevel || "", required: Boolean(r.required) })),
    riskRules: riskRows.map((r: any) => ({ ruleCode: r.ruleCode, description: r.description, weight: Number(r.weight) || 0, enabled: Boolean(r.enabled) })),
    rejectionReasons: reasonRows.map((r: any) => ({ code: r.code, label: r.label, enabled: Boolean(r.enabled) })),
    providerConfigs: providerRows.map((p: any) => ({ capability: p.capability, provider: p.provider, priority: Number(p.priority) || 1, enabled: Boolean(p.enabled), healthStatus: p.healthStatus })),
    retentionPolicies: retentionRows.map((r: any) => ({ dataType: r.dataType, retentionDays: Number(r.retentionDays) || 0, deletionMode: r.deletionMode })),
    capabilities: KYC_CAPABILITIES,
  };
}

/** Reject a dependency graph that contains a cycle, so stage gating can never deadlock. */
function assertAcyclicDependencies(edges: Array<{ stageCode: string; dependsOnStageCode: string }>) {
  const graph = new Map<string, string[]>();
  for (const edge of edges) graph.set(edge.stageCode, [...(graph.get(edge.stageCode) || []), edge.dependsOnStageCode]);
  const visiting = new Set<string>();
  const done = new Set<string>();
  const walk = (node: string) => {
    if (done.has(node)) return;
    if (visiting.has(node)) throw new Error(`KYC stage dependencies contain a cycle through ${node}.`);
    visiting.add(node);
    for (const next of graph.get(node) || []) walk(next);
    visiting.delete(node);
    done.add(node);
  };
  for (const node of graph.keys()) walk(node);
}

export async function updateKycStageConfig(adminId: number, input: {
  stages: Array<{ code: string; enabled: boolean }>;
  dependencies: Array<{ stageCode: string; dependsOnStageCode: string }>;
}) {
  const knownStages = new Set((await rows<any>("SELECT code FROM kyc_stages")).map((row: any) => String(row.code)));
  const stages = (input.stages || []).map(row => ({ code: String(row.code).trim().toUpperCase(), enabled: Boolean(row.enabled) }));
  const dependencies = (input.dependencies || []).map(row => ({
    stageCode: String(row.stageCode).trim().toUpperCase(),
    dependsOnStageCode: String(row.dependsOnStageCode).trim().toUpperCase(),
  }));
  for (const row of stages) if (!knownStages.has(row.code)) throw new Error(`Unknown KYC stage ${row.code}.`);
  for (const edge of dependencies) {
    if (!knownStages.has(edge.stageCode) || !knownStages.has(edge.dependsOnStageCode)) throw new Error(`Unknown KYC stage dependency ${edge.stageCode} → ${edge.dependsOnStageCode}.`);
    if (edge.stageCode === edge.dependsOnStageCode) throw new Error("A KYC stage cannot depend on itself.");
  }
  assertAcyclicDependencies(dependencies);
  const connection = await db().getConnection();
  try {
    await connection.beginTransaction();
    for (const row of stages) await connection.execute("UPDATE kyc_stages SET enabled=? WHERE code=?", [row.enabled ? 1 : 0, row.code]);
    await connection.execute("DELETE FROM kyc_stage_dependencies");
    for (const edge of dependencies) await connection.execute("INSERT INTO kyc_stage_dependencies (stageCode,dependsOnStageCode) VALUES (?,?)", [edge.stageCode, edge.dependsOnStageCode]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await audit("KYC_STAGE_CONFIG_UPDATED", null, null, adminId, "ADMIN", "SAVED", "Saved KYC stage enablement and dependency graph", undefined, undefined, undefined, { stages: stages.length, dependencies: dependencies.length });
  return getKycAdminConfig();
}

export async function updateKycProviderStrategies(adminId: number, input: {
  rows: Array<{ capability: string; provider: string; priority: number; enabled: boolean }>;
}) {
  const allowed = new Set<string>(KYC_CAPABILITIES);
  const rowsIn = (input.rows || []).map(row => ({
    capability: String(row.capability).trim(),
    provider: String(row.provider).trim(),
    priority: Math.max(1, Math.trunc(Number(row.priority)) || 1),
    enabled: Boolean(row.enabled),
  }));
  for (const row of rowsIn) {
    if (!allowed.has(row.capability)) throw new Error(`Unknown KYC capability ${row.capability}.`);
    if (!row.provider) throw new Error("Every provider strategy needs a provider name.");
  }
  const connection = await db().getConnection();
  try {
    await connection.beginTransaction();
    for (const row of rowsIn) {
      await connection.execute(
        `INSERT INTO kyc_provider_configs (capability,provider,priority,enabled) VALUES (?,?,?,?)
         ON DUPLICATE KEY UPDATE priority=VALUES(priority),enabled=VALUES(enabled)`,
        [row.capability, row.provider, row.priority, row.enabled ? 1 : 0],
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await audit("KYC_PROVIDER_STRATEGY_UPDATED", null, null, adminId, "ADMIN", "SAVED", "Saved KYC provider strategies", undefined, undefined, undefined, { rows: rowsIn.length });
  return getKycAdminConfig();
}

export async function updateKycRiskRules(adminId: number, input: {
  rows: Array<{ ruleCode: string; weight: number; enabled: boolean }>;
}) {
  const rowsIn = (input.rows || []).map(row => ({
    ruleCode: String(row.ruleCode).trim(),
    weight: Math.min(1, Math.max(0, Number(row.weight) || 0)),
    enabled: Boolean(row.enabled),
  }));
  for (const row of rowsIn) if (!row.ruleCode) throw new Error("Every risk rule needs a rule code.");
  const connection = await db().getConnection();
  try {
    await connection.beginTransaction();
    for (const row of rowsIn) await connection.execute("UPDATE kyc_risk_rules SET weight=?,enabled=? WHERE ruleCode=?", [row.weight, row.enabled ? 1 : 0, row.ruleCode]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await audit("KYC_RISK_RULES_UPDATED", null, null, adminId, "ADMIN", "SAVED", "Saved KYC risk rule weights", undefined, undefined, undefined, { rows: rowsIn.length });
  return getKycAdminConfig();
}

export async function updateKycRejectionReasons(adminId: number, input: {
  rows: Array<{ code: string; label: string; enabled: boolean }>;
}) {
  const rowsIn = (input.rows || []).map(row => ({
    code: String(row.code).trim(),
    label: String(row.label).trim(),
    enabled: Boolean(row.enabled),
  }));
  for (const row of rowsIn) {
    if (!row.code) throw new Error("Every rejection reason needs a code.");
    if (!row.label) throw new Error(`Rejection reason ${row.code} needs a label.`);
  }
  const connection = await db().getConnection();
  try {
    await connection.beginTransaction();
    for (const row of rowsIn) await connection.execute("UPDATE kyc_rejection_reasons SET label=?,enabled=? WHERE code=?", [row.label, row.enabled ? 1 : 0, row.code]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await audit("KYC_REJECTION_REASONS_UPDATED", null, null, adminId, "ADMIN", "SAVED", "Saved KYC rejection reasons", undefined, undefined, undefined, { rows: rowsIn.length });
  return getKycAdminConfig();
}

// --- Screening & risk scoring (Phase 5) --------------------------------------

const SCREENING_PROVIDER = "GOVERNMENT_LIST_OFFLINE";
const SCREENING_LIST_CODE = /^[A-Z0-9_]{2,80}$/;

type ScreeningEntryInput = {
  listCode: string;
  name: string;
  dateOfBirth?: string;
  countryCode?: string;
  source?: string;
  enabled: boolean;
};

/** Watchlist entries plus the most recent screening outcomes, for the admin portal. */
export async function getKycScreeningConfig() {
  const [entryRows, resultRows] = await Promise.all([
    rows<any>("SELECT listCode,name,dateOfBirth,countryCode,source,enabled FROM kyc_screening_entries ORDER BY listCode,name LIMIT 20000"),
    rows<any>(`SELECT r.id,r.profileId,r.provider,r.outcome,r.matchesJson,r.createdAt,u.email,u.name customerName
      FROM kyc_screening_results r
      LEFT JOIN kyc_profiles p ON p.id=r.profileId
      LEFT JOIN users u ON u.id=p.userId
      ORDER BY r.id DESC LIMIT 100`),
  ]);
  return {
    provider: SCREENING_PROVIDER,
    entries: entryRows.map((row: any) => ({
      listCode: String(row.listCode),
      name: String(row.name),
      dateOfBirth: row.dateOfBirth ? String(row.dateOfBirth) : "",
      countryCode: row.countryCode ? String(row.countryCode) : "",
      source: row.source ? String(row.source) : "",
      enabled: Boolean(row.enabled),
    })),
    results: resultRows.map((row: any) => ({
      id: Number(row.id),
      profileId: Number(row.profileId),
      provider: String(row.provider),
      outcome: String(row.outcome),
      matches: parseJson<unknown[]>(row.matchesJson, []),
      customerName: row.customerName ? String(row.customerName) : null,
      email: row.email ? String(row.email) : null,
      createdAt: row.createdAt,
    })),
  };
}

export async function updateKycScreeningConfig(adminId: number, input: { entries: ScreeningEntryInput[] }) {
  const entries = (input.entries || []).map((row) => ({
    listCode: String(row.listCode ?? "").trim().toUpperCase(),
    name: String(row.name ?? "").trim(),
    dateOfBirth: String(row.dateOfBirth ?? "").trim(),
    countryCode: String(row.countryCode ?? "").trim().toUpperCase(),
    source: String(row.source ?? "").trim(),
    enabled: Boolean(row.enabled),
  }));
  for (const row of entries) {
    if (!SCREENING_LIST_CODE.test(row.listCode)) throw new Error(`Invalid screening list code "${row.listCode}".`);
    if (!row.name || row.name.length > 255) throw new Error(`Screening entry on ${row.listCode} needs a name of 1–255 characters.`);
    if (row.dateOfBirth.length > 16) throw new Error("Screening entry date of birth must be 16 characters or fewer.");
    if (row.countryCode.length > 8) throw new Error("Screening entry country code must be 8 characters or fewer.");
    if (row.source.length > 255) throw new Error("Screening entry source must be 255 characters or fewer.");
  }
  const connection = await db().getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute("DELETE FROM kyc_screening_entries");
    for (const row of entries) {
      await connection.execute(
        "INSERT INTO kyc_screening_entries (listCode,name,dateOfBirth,countryCode,source,enabled,updatedBy) VALUES (?,?,?,?,?,?,?)",
        [row.listCode, row.name, row.dateOfBirth || null, row.countryCode || null, row.source || null, row.enabled ? 1 : 0, adminId],
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await audit("KYC_SCREENING_ENTRIES_UPDATED", null, null, adminId, "ADMIN", "SAVED", "Replaced the screening watchlist entries", undefined, SCREENING_PROVIDER, undefined, { entries: entries.length });
  return getKycScreeningConfig();
}

/** Build the explainable risk signals that feed the administrator-configured rules. */
async function riskSignalsFor(profileId: number, screening: { outcome: string; matches: unknown[] }): Promise<RiskSignal[]> {
  const [failedRows, duplicateRows, deviceRows, manualRows] = await Promise.all([
    rows<any>("SELECT COUNT(*) total FROM kyc_stage_states WHERE profileId=? AND state IN ('FAILED','RETRY_AVAILABLE')", [profileId]),
    rows<any>("SELECT COUNT(*) total FROM kyc_documents d JOIN kyc_documents o ON o.documentNumberHash=d.documentNumberHash AND o.profileId<>d.profileId WHERE d.profileId=? AND d.documentNumberHash IS NOT NULL", [profileId]),
    rows<any>("SELECT COUNT(DISTINCT deviceMetadata) total FROM kyc_verification_sessions WHERE profileId=? AND deviceMetadata IS NOT NULL AND deviceMetadata<>''", [profileId]),
    rows<any>("SELECT COUNT(*) total FROM kyc_manual_reviews WHERE profileId=? AND status='REJECTED'", [profileId]),
  ]);
  const failed = Number(failedRows[0]?.total || 0);
  const duplicate = Number(duplicateRows[0]?.total || 0);
  const devices = Number(deviceRows[0]?.total || 0);
  const manual = Number(manualRows[0]?.total || 0);
  const signals: RiskSignal[] = [];
  if (screening.outcome !== "CLEAR") signals.push({ ruleCode: "SCREENING_HIT", triggered: true, detail: `${screening.outcome}: ${screening.matches.length} candidate match(es)` });
  if (duplicate > 0) signals.push({ ruleCode: "DUPLICATE_IDENTITY", triggered: true, detail: `${duplicate} document(s) shared with another profile` });
  if (failed >= 2) signals.push({ ruleCode: "FAILED_ATTEMPTS", triggered: true, detail: `${failed} failed verification attempt(s)` });
  if (devices > 2) signals.push({ ruleCode: "DEVICE_CHANGES", triggered: true, detail: `${devices} distinct device signature(s)` });
  if (manual > 0) signals.push({ ruleCode: "MANUAL_HISTORY", triggered: true, detail: `${manual} rejected manual review(s)` });
  return signals;
}

/**
 * Screen a profile against the administrator-imported watchlist entries and
 * re-derive its risk score from the administrator-configured rule weights. The
 * match and the score are fully explainable: every stored factor names the rule
 * that fired and its weight. Each run appends a new result row, so the history
 * is preserved rather than overwritten.
 */
export async function runScreening(profileId: number, actorId: number | null = null) {
  const profileRows = await rows<any>("SELECT p.id,p.userId,u.name FROM kyc_profiles p JOIN users u ON u.id=p.userId WHERE p.id=? LIMIT 1", [profileId]);
  const profile = profileRows[0];
  if (!profile) throw new Error("KYC profile not found");
  const [entryRows, ruleRows, documentRows] = await Promise.all([
    rows<any>("SELECT listCode,name,dateOfBirth,countryCode,source FROM kyc_screening_entries WHERE enabled=1"),
    rows<any>("SELECT ruleCode,weight,enabled FROM kyc_risk_rules"),
    rows<any>("SELECT countryCode FROM kyc_documents WHERE profileId=? ORDER BY id DESC LIMIT 1", [profileId]),
  ]);
  const entries: ScreeningEntry[] = entryRows.map((row: any) => ({ listCode: String(row.listCode), name: String(row.name), dateOfBirth: row.dateOfBirth || null, countryCode: row.countryCode || null, source: row.source || null }));
  const subject = { name: String(profile.name || ""), dateOfBirth: null, countryCode: documentRows[0]?.countryCode || null };
  const screening = screenAgainstLists(subject, entries);
  await exec("INSERT INTO kyc_screening_results (profileId,provider,outcome,matchesJson) VALUES (?,?,?,?)", [profileId, SCREENING_PROVIDER, screening.outcome, safeJson(screening.matches)]);
  const signals = await riskSignalsFor(profileId, screening);
  const rules: RiskRuleWeight[] = ruleRows.map((row: any) => ({ ruleCode: String(row.ruleCode), weight: Number(row.weight) || 0, enabled: Boolean(row.enabled) }));
  const scored = scoreRisk(rules, signals);
  await exec("INSERT INTO kyc_risk_scores (profileId,riskLevel,score,factorsJson) VALUES (?,?,?,?)", [profileId, scored.riskLevel, scored.score, safeJson(scored.factors)]);
  await exec("UPDATE kyc_profiles SET riskLevel=? WHERE id=?", [scored.riskLevel, profileId]);
  await audit("SCREENING_COMPLETED", profileId, Number(profile.userId), actorId, actorId ? "ADMIN" : "SYSTEM", screening.outcome, undefined, undefined, SCREENING_PROVIDER, undefined, { outcome: screening.outcome, matches: screening.matches.length, riskLevel: scored.riskLevel, score: scored.score });
  return { profileId, outcome: screening.outcome, matches: screening.matches, riskLevel: scored.riskLevel, score: scored.score, factors: scored.factors };
}

export async function adminAuditEvents() {
  return rows<any>(`SELECT l.id,l.event,l.profileId,l.customerId,l.actorId,l.actorType,l.result,l.reason,l.createdAt,
    actor.email actorEmail,customer.email customerEmail
    FROM kyc_audit_logs l LEFT JOIN users actor ON actor.id=l.actorId
    LEFT JOIN users customer ON customer.id=l.customerId
    ORDER BY l.id DESC LIMIT 100`);
}

export async function adminDecision(adminId: number, profileId: number, stage: string, decision: "APPROVE" | "REJECT", reason: string) {
  const rationale = String(reason || "").trim();
  if (rationale.length < 5 || rationale.length > 2000) throw new Error("Enter a review reason between 5 and 2000 characters.");
  if (!STAGES.includes(stage as any)) throw new Error("Unknown KYC stage");
  if (!["ADDRESS", "IDENTITY_DOCUMENT", "FACE_LIVENESS"].includes(stage)) throw new Error("This stage is verified by its provider, not through manual evidence review.");
  const profile = (await rows<any>("SELECT userId FROM kyc_profiles WHERE id=?", [profileId]))[0];
  if (!profile) throw new Error("KYC profile not found");
  await assertStageReady(profileId, stage);
  const current = (await rows<any>("SELECT state FROM kyc_stage_states WHERE profileId=? AND stageCode=?", [profileId, stage]))[0];
  if (current?.state !== "REVIEW_REQUIRED") throw new Error("Only a stage in manual review can be approved or rejected.");
  let evidence: any[] = [];
  if (stage === "ADDRESS") evidence = await rows<any>("SELECT id FROM kyc_address_verifications WHERE profileId=? ORDER BY id DESC LIMIT 1", [profileId]);
  if (stage === "IDENTITY_DOCUMENT") evidence = await rows<any>("SELECT id FROM kyc_documents WHERE profileId=? ORDER BY id DESC LIMIT 1", [profileId]);
  if (stage === "FACE_LIVENESS") evidence = await rows<any>("SELECT id FROM kyc_liveness_checks WHERE profileId=? ORDER BY id DESC LIMIT 1", [profileId]);
  if (!evidence.length) throw new Error("A review decision cannot be recorded without stage evidence.");
  if (decision === "APPROVE") await exec("INSERT INTO kyc_admin_overrides (profileId,stageCode,requestedBy,status,reason) VALUES (?,?,?,?,?)", [profileId, stage, adminId, "APPLIED", rationale]);
  const nextState = decision === "APPROVE" ? "VERIFIED" : "REJECTED";
  await transition(profileId, Number(profile.userId), stage, nextState, "ADMIN", rationale);
  const reviewStatus = decision === "APPROVE" ? "APPROVED" : "REJECTED";
  const update = await exec("UPDATE kyc_manual_reviews SET status=?,assignedAdminId=?,reason=?,updatedAt=NOW() WHERE profileId=? AND stageCode=? AND status='OPEN'", [reviewStatus, adminId, rationale, profileId, stage]);
  if (!update.affectedRows) await exec("INSERT INTO kyc_manual_reviews (profileId,stageCode,status,assignedAdminId,reason) VALUES (?,?,?,?,?)", [profileId, stage, reviewStatus, adminId, rationale]);
  await audit("MANUAL_REVIEW_DECISION", profileId, Number(profile.userId), adminId, "ADMIN", nextState, rationale, undefined, undefined, undefined, { stage, decision });
  try {
    await createNotification(
      Number(profile.userId),
      decision === "APPROVE" ? "Identity verification approved" : "Identity verification needs attention",
      decision === "APPROVE"
        ? "Your identity verification (KYC) has been approved. Your account now has verified-customer access for eligible deposit and withdrawal features."
        : `Your identity verification could not be approved. ${rationale}`,
      {
        eventKey: `kyc-decision:${profileId}:${stage}`,
        category: "account",
        priority: decision === "APPROVE" ? "normal" : "high",
        href: "/customer",
        emailEventKey: decision === "APPROVE" ? "kyc_approved" : "kyc_rejected",
        emailValues: { reason: rationale, status: nextState },
      },
    );
  } catch (error) {
    console.error("[Notifications] KYC decision notice failed after commit:", error instanceof Error ? error.name : "UnknownError");
  }
  return getCenter(Number(profile.userId));
}

export async function adminOverride(adminId: number, profileId: number, stage: string, reason: string) {
  return adminDecision(adminId, profileId, stage, "APPROVE", reason);
}

export async function verifyAuditChain() {
  const connection = await db().getConnection();
  try {
    await connection.query("SET time_zone = '+00:00'");
    const [auditRows] = await connection.query("SELECT id,event,profileId,customerId,actorId,actorType,result,reason,sessionId,payloadJson,previousHash,recordHash,DATE_FORMAT(createdAt, '%Y-%m-%dT%H:%i:%s.000Z') AS createdAtIso FROM kyc_audit_logs ORDER BY id ASC");
    const items = auditRows as any[];
    let previous = "GENESIS";
    for (const item of items) {
      const expected = hash([previous,item.event,item.profileId,item.customerId,item.actorId,item.actorType,item.result || "",item.reason || "",item.sessionId || "",item.createdAtIso,item.payloadJson || "{}"].join("|"));
      if (item.previousHash !== previous || item.recordHash !== expected) return { valid: false, brokenAt: item.id };
      previous = item.recordHash;
    }
    return { valid: true, records: items.length };
  } finally {
    connection.release();
  }
}
