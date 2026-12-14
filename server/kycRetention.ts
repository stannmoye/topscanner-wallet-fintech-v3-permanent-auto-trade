import { type RowDataPacket, type ResultSetHeader } from "mysql2/promise";
import { getSharedMysqlPool } from "./_core/mysql";
import { deleteStorageObject } from "./storage";

/**
 * KYC Phase 6 (hardening): retention job for the short-lived raw biometric
 * captures. The administrator-configured policy (`kyc_settings.retention_raw_days`,
 * default 1 day) is the *only* thing that governs how long the raw selfie /
 * document images are kept, exactly as the KYC roadmap §4.6 requires. This job
 * removes those bytes on that schedule while keeping the (non-biometric) record
 * and its audit-chain entries intact — the storage key is nulled, never the row.
 *
 * Long-lived evidence (extraction/consistency results, verdicts, risk scores) is
 * intentionally untouched here; it follows the extended retention windows.
 */

export const KYC_RETENTION_DEFAULT_RAW_DAYS = 1;
const DAY_MS = 24 * 60 * 60 * 1000;
// Bounded per run so a large backlog can never hold a connection or scan an
// unbounded result set; the timer simply catches up on the next pass.
const PURGE_BATCH = 500;

export type KycRetentionResult = {
  cutoffRaw: string;
  rawDocuments: number;
  rawSelfies: number;
  sessions: number;
  emailVerifications: number;
  phoneVerifications: number;
};

/** Pure: resolves the raw-capture cutoff, tolerating a missing/invalid setting. */
export function resolveRawRetentionCutoff(now: Date, rawDays: number): Date {
  const safeDays = Number.isFinite(rawDays) && rawDays >= 0 ? Math.floor(rawDays) : KYC_RETENTION_DEFAULT_RAW_DAYS;
  return new Date(now.getTime() - safeDays * DAY_MS);
}

function mysqlDateTime(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function affectedRows(result: ResultSetHeader): number {
  return Number(result?.affectedRows ?? 0);
}

async function readRawRetentionDays(): Promise<number> {
  const [settingRows] = await getSharedMysqlPool().query<(RowDataPacket & { settingKey: string; settingValue: string })[]>(
    "SELECT settingKey,settingValue FROM kyc_settings WHERE settingKey='retention_raw_days' LIMIT 1",
  );
  const raw = settingRows[0]?.settingValue;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : KYC_RETENTION_DEFAULT_RAW_DAYS;
}

/** Purges KYC raw captures and expired ephemeral verification rows. Idempotent. */
export async function purgeKycRetention(now = new Date()): Promise<KycRetentionResult> {
  const pool = getSharedMysqlPool();
  const cutoff = resolveRawRetentionCutoff(now, await readRawRetentionDays());
  const cutoffSql = mysqlDateTime(cutoff);
  const result: KycRetentionResult = {
    cutoffRaw: cutoff.toISOString(),
    rawDocuments: 0,
    rawSelfies: 0,
    sessions: 0,
    emailVerifications: 0,
    phoneVerifications: 0,
  };

  // 1. Document captures: delete the stored bytes, then null the key so the row
  //    (and its hash-chained audit entries) survives without the image.
  const [documentRows] = await pool.query<(RowDataPacket & { id: number; frontStorageKey: string | null; backStorageKey: string | null })[]>(
    "SELECT id,frontStorageKey,backStorageKey FROM kyc_documents WHERE createdAt < ? AND (frontStorageKey IS NOT NULL OR backStorageKey IS NOT NULL) LIMIT ?",
    [cutoffSql, PURGE_BATCH],
  );
  for (const row of documentRows) {
    for (const key of [row.frontStorageKey, row.backStorageKey]) {
      if (key) await deleteStorageObject(String(key)).catch(() => undefined);
    }
    await pool.execute("UPDATE kyc_documents SET frontStorageKey=NULL,backStorageKey=NULL WHERE id=?", [row.id]);
    result.rawDocuments += 1;
  }

  // 2. Reference selfies captured for the 1:1 face match.
  const [selfieRows] = await pool.query<(RowDataPacket & { id: number; selfieStorageKey: string | null })[]>(
    "SELECT id,selfieStorageKey FROM kyc_face_verifications WHERE createdAt < ? AND selfieStorageKey IS NOT NULL LIMIT ?",
    [cutoffSql, PURGE_BATCH],
  );
  for (const row of selfieRows) {
    if (row.selfieStorageKey) await deleteStorageObject(String(row.selfieStorageKey)).catch(() => undefined);
    await pool.execute("UPDATE kyc_face_verifications SET selfieStorageKey=NULL WHERE id=?", [row.id]);
    result.rawSelfies += 1;
  }

  // 3. Expired verification sessions and expired one-time email/phone codes.
  const [sessionResult] = await pool.execute<ResultSetHeader>("DELETE FROM kyc_verification_sessions WHERE expiresAt < ?", [cutoffSql]);
  result.sessions = affectedRows(sessionResult);
  const [emailResult] = await pool.execute<ResultSetHeader>("DELETE FROM kyc_email_verifications WHERE createdAt < ?", [cutoffSql]);
  result.emailVerifications = affectedRows(emailResult);
  const [phoneResult] = await pool.execute<ResultSetHeader>("DELETE FROM kyc_phone_verifications WHERE expiresAt < ?", [cutoffSql]);
  result.phoneVerifications = affectedRows(phoneResult);

  return result;
}
