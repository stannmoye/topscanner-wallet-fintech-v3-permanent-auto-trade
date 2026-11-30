import { and, asc, eq, gte, isNotNull, lte, gt } from "drizzle-orm";
import { getAppSetting, getDb, setAppSetting } from "../../db";
import { tenderFieldHistory, tenders, v5AuditEvents } from "../../../drizzle/schema";
import { hasTenderFieldOverride, readTenderOverrides } from "./corrections";
import { deriveTenderStatus } from "./normalise";

/**
 * Tender Bid — deadline extension (follow-up).
 *
 * Ingestion dates a tender's bidding window from the source, but real notices
 * are routinely extended by the buyer. Rather than editing each one, the
 * administrator sets how far ahead counts as "expiring soon" and how many days
 * to add, then extends every tender in that window in one audited action.
 *
 * It is deliberately conservative and idempotent, mirroring the Auto Wizard:
 *
 * - **Only the window is touched.** A tender whose bidding window closes within
 *   the configured number of days (and is not already awarded or closed) is
 *   extended by the configured number of days; everything else is left alone.
 * - **The deadline date is updated in place.** The tender's bidding-expiry date
 *   (`bidCloseAt`) — the date shown to customers as "Bidding expires" — is moved
 *   forward, so the customer desk reflects the extension immediately.
 * - **Override-safe.** The first time a tender's date is extended, the original
 *   source date is captured in `tenders.overridesJson`, exactly like an
 *   administrator correction. Ingestion then leaves the extended date untouched,
 *   and the corrections menu can revert it to the source value. Extending again
 *   keeps the captured source value, so a revert always restores the real date.
 * - **Audited.** Each extension writes a `tender_field_history` row (old → new,
 *   the acting administrator, the reason) and the run is written to the shared
 *   audit trail.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** `app_settings` keys that persist the administrator's window and extension. */
export const TENDER_DEADLINE_SETTING_KEYS = {
  windowDays: "tender.deadline.windowDays",
  extendDays: "tender.deadline.extendDays",
} as const;

/** Defaults: extend tenders closing within 14 days by 30 days. */
export const TENDER_DEADLINE_DEFAULT_WINDOW_DAYS = 14;
export const TENDER_DEADLINE_DEFAULT_EXTEND_DAYS = 30;

/** Bounds on the configured values. */
export const TENDER_DEADLINE_MIN_WINDOW_DAYS = 1;
export const TENDER_DEADLINE_MAX_WINDOW_DAYS = 365;
export const TENDER_DEADLINE_MIN_EXTEND_DAYS = 1;
export const TENDER_DEADLINE_MAX_EXTEND_DAYS = 3_650;

/** Upper bound on rows read in one report scan / written per run. */
export const TENDER_DEADLINE_MAX_ROWS_PER_RUN = 20_000;
export const TENDER_DEADLINE_BATCH_SIZE = 200;

/** How many expiring-soon tenders the report previews before the run. */
export const TENDER_DEADLINE_PREVIEW_LIMIT = 50;

export type TenderDeadlineSettings = {
  /** Tenders whose bidding window closes within this many days count as "expiring soon". */
  windowDays: number;
  /** How many days to add to each expiring-soon tender's bidding-expiry date. */
  extendDays: number;
};

export type TenderDeadlinePreviewRow = {
  id: number;
  title: string;
  countryCode: string;
  status: string;
  bidCloseAt: string;
  /** True when the date already carries an administrator override (previously extended). */
  alreadyOverridden: boolean;
};

export type TenderDeadlineReport = {
  generatedAt: string;
  settings: TenderDeadlineSettings;
  /** Tenders whose window closes within the configured window and are still biddable. */
  expiringSoon: number;
  /** Of those, how many already carry a deadline override from a previous extension. */
  alreadyExtended: number;
  /** Every scanned tender with a future close date, regardless of horizon. */
  openForBidding: number;
  /** True when the scan hit its bound before reading every future-dated row. */
  truncated: boolean;
  preview: TenderDeadlinePreviewRow[];
};

export type TenderDeadlineRunResult = {
  startedAt: string;
  finishedAt: string;
  scanned: number;
  extended: number;
  /** True when the run hit its row bound and stopped with work remaining. */
  reachedCap: boolean;
  windowDays: number;
  extendDays: number;
};

type TenderDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;

function requireDatabase<T>(db: T | null | undefined): T {
  if (!db) throw new Error("Database is not available");
  return db;
}

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toDayInteger(value: string | undefined | null, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function parseDayCount(value: unknown, label: string, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < min || num > max) throw new Error(`${label} must be a whole number between ${min} and ${max} days.`);
  return num;
}

/** The administrator's configured window and extension, falling back to the safe defaults. */
export async function getTenderDeadlineSettings(): Promise<TenderDeadlineSettings> {
  const [windowDays, extendDays] = await Promise.all([
    getAppSetting(TENDER_DEADLINE_SETTING_KEYS.windowDays, String(TENDER_DEADLINE_DEFAULT_WINDOW_DAYS)),
    getAppSetting(TENDER_DEADLINE_SETTING_KEYS.extendDays, String(TENDER_DEADLINE_DEFAULT_EXTEND_DAYS)),
  ]);
  return {
    windowDays: toDayInteger(windowDays, TENDER_DEADLINE_DEFAULT_WINDOW_DAYS, TENDER_DEADLINE_MIN_WINDOW_DAYS, TENDER_DEADLINE_MAX_WINDOW_DAYS),
    extendDays: toDayInteger(extendDays, TENDER_DEADLINE_DEFAULT_EXTEND_DAYS, TENDER_DEADLINE_MIN_EXTEND_DAYS, TENDER_DEADLINE_MAX_EXTEND_DAYS),
  };
}

/** Persist the administrator's window and extension, validating both and auditing the change. */
export async function updateTenderDeadlineSettings(adminId: number, input: TenderDeadlineSettings): Promise<TenderDeadlineSettings> {
  const windowDays = parseDayCount(input.windowDays, "The “expiring soon” window", TENDER_DEADLINE_MIN_WINDOW_DAYS, TENDER_DEADLINE_MAX_WINDOW_DAYS);
  const extendDays = parseDayCount(input.extendDays, "The extension", TENDER_DEADLINE_MIN_EXTEND_DAYS, TENDER_DEADLINE_MAX_EXTEND_DAYS);

  await Promise.all([
    setAppSetting(TENDER_DEADLINE_SETTING_KEYS.windowDays, String(windowDays), adminId),
    setAppSetting(TENDER_DEADLINE_SETTING_KEYS.extendDays, String(extendDays), adminId),
  ]);

  const db = requireDatabase(await getDb());
  try {
    await db.insert(v5AuditEvents).values({
      actorUserId: adminId,
      action: "tender_deadline_settings",
      entityType: "tender_deadline",
      entityId: "settings",
      reason: "Tender deadline window and extension updated.",
      reference: "tender-deadline:settings",
      metadataJson: JSON.stringify({ windowDays, extendDays }),
    });
  } catch (error) {
    console.error("[Tender] Deadline settings audit write failed:", error instanceof Error ? error.name : "UnknownError");
  }

  return { windowDays, extendDays };
}

/** The columns the deadline report/run reads; the long description and raw payload are never pulled. */
const DEADLINE_COLUMNS = {
  id: tenders.id,
  title: tenders.title,
  countryCode: tenders.countryCode,
  status: tenders.status,
  bidOpenAt: tenders.bidOpenAt,
  bidCloseAt: tenders.bidCloseAt,
  overridesJson: tenders.overridesJson,
};

type DeadlineRow = {
  id: number;
  title: string;
  countryCode: string;
  status: string;
  bidOpenAt: Date | null;
  bidCloseAt: Date | null;
  overridesJson: unknown;
};

/**
 * The tender's live status: an administrator-pinned status wins; otherwise it is
 * derived from the bidding window (an awarded record always survives).
 */
function effectiveStatus(row: DeadlineRow): string {
  if (hasTenderFieldOverride(row.overridesJson, "status")) return row.status;
  if (row.status === "awarded") return "awarded";
  return deriveTenderStatus({ bidOpenAt: iso(row.bidOpenAt), bidCloseAt: iso(row.bidCloseAt) });
}

/** True when the tender is still biddable, so extending its window is meaningful. */
function isExtendable(row: DeadlineRow): boolean {
  const status = effectiveStatus(row);
  return status !== "awarded" && status !== "closed";
}

/** True when the close date falls in `[now, now + windowDays]`. */
function isExpiringSoon(row: DeadlineRow, nowMs: number, windowDays: number): boolean {
  if (!row.bidCloseAt) return false;
  const closeMs = row.bidCloseAt.getTime();
  return closeMs >= nowMs && closeMs <= nowMs + windowDays * DAY_MS;
}

/**
 * The report: how many tenders are expiring within the configured window, how
 * many already carry a deadline override, and a preview of the soonest. Reads a
 * bounded, future-dated slice so the page never scans the whole catalogue.
 */
export async function getTenderDeadlineReport(): Promise<TenderDeadlineReport> {
  const db = requireDatabase(await getDb());
  const settings = await getTenderDeadlineSettings();
  const now = new Date();
  const nowMs = now.getTime();

  const rows = (await db
    .select(DEADLINE_COLUMNS)
    .from(tenders)
    .where(and(isNotNull(tenders.bidCloseAt), gte(tenders.bidCloseAt, now)))
    .orderBy(asc(tenders.bidCloseAt), asc(tenders.id))
    .limit(TENDER_DEADLINE_MAX_ROWS_PER_RUN)) as unknown as DeadlineRow[];

  let expiringSoon = 0;
  let alreadyExtended = 0;
  let openForBidding = 0;
  const preview: TenderDeadlinePreviewRow[] = [];

  for (const row of rows) {
    if (!isExtendable(row)) continue;
    openForBidding++;
    if (!isExpiringSoon(row, nowMs, settings.windowDays)) continue;
    const overridden = hasTenderFieldOverride(row.overridesJson, "bidCloseAt");
    expiringSoon++;
    if (overridden) alreadyExtended++;
    if (preview.length < TENDER_DEADLINE_PREVIEW_LIMIT) {
      preview.push({
        id: Number(row.id),
        title: row.title,
        countryCode: row.countryCode,
        status: effectiveStatus(row),
        bidCloseAt: row.bidCloseAt ? row.bidCloseAt.toISOString() : "",
        alreadyOverridden: overridden,
      });
    }
  }

  return {
    generatedAt: now.toISOString(),
    settings,
    expiringSoon,
    alreadyExtended,
    openForBidding,
    truncated: rows.length >= TENDER_DEADLINE_MAX_ROWS_PER_RUN,
    preview,
  };
}

function validateReason(reason: string): string {
  const trimmed = String(reason || "").trim();
  if (trimmed.length < 3 || trimmed.length > 500) throw new Error("Provide an administrator reason of 3–500 characters.");
  return trimmed;
}

/**
 * Extend every tender whose bidding window closes within the configured window
 * by the configured number of days, in bounded batches. The original source date
 * is captured as an override on the first extension so ingestion never
 * overwrites the extended date and the correction menu can revert it; each
 * extension is written to the tender's field history.
 */
export async function extendTenderDeadlines(adminId: number, input: { reason: string }): Promise<TenderDeadlineRunResult> {
  const db = requireDatabase(await getDb());
  const reason = validateReason(input.reason);
  const settings = await getTenderDeadlineSettings();
  const startedAt = new Date();
  const nowMs = startedAt.getTime();
  const windowUpper = new Date(nowMs + settings.windowDays * DAY_MS);
  const extendMs = settings.extendDays * DAY_MS;

  let scanned = 0;
  let extended = 0;
  let reachedCap = false;
  let lastId = 0;

  while (true) {
    if (scanned >= TENDER_DEADLINE_MAX_ROWS_PER_RUN) {
      reachedCap = true;
      break;
    }
    const outcome = await db.transaction(async (tx) => {
      const rows = (await tx
        .select(DEADLINE_COLUMNS)
        .from(tenders)
        .where(and(
          gt(tenders.id, lastId),
          isNotNull(tenders.bidCloseAt),
          gte(tenders.bidCloseAt, startedAt),
          lte(tenders.bidCloseAt, windowUpper),
        ))
        .orderBy(asc(tenders.id))
        .limit(TENDER_DEADLINE_BATCH_SIZE)
        .for("update")) as unknown as DeadlineRow[];
      if (!rows.length) return { count: 0, lastScannedId: lastId, extendedInBatch: 0 };

      let extendedInBatch = 0;
      for (const row of rows) {
        if (!row.bidCloseAt || !isExtendable(row)) continue;
        const previousClose = row.bidCloseAt;
        const nextClose = new Date(previousClose.getTime() + extendMs);
        const overrides = readTenderOverrides(row.overridesJson);
        const nextOverrides = { ...overrides };
        // Capture the original source date the first time this tender is extended;
        // a later extension keeps that captured value so a revert restores it.
        if (!Object.prototype.hasOwnProperty.call(overrides, "bidCloseAt")) {
          nextOverrides.bidCloseAt = previousClose.toISOString();
        }
        await tx.update(tenders)
          .set({ bidCloseAt: nextClose, overridesJson: nextOverrides, updatedAt: new Date() })
          .where(eq(tenders.id, row.id));
        await tx.insert(tenderFieldHistory).values({
          tenderId: Number(row.id),
          adminUserId: adminId,
          field: "bidCloseAt",
          oldValue: previousClose.toISOString(),
          newValue: nextClose.toISOString(),
          note: reason,
        });
        extendedInBatch++;
      }

      return { count: rows.length, lastScannedId: rows[rows.length - 1].id, extendedInBatch };
    });

    if (outcome.count === 0) break;
    scanned += outcome.count;
    extended += outcome.extendedInBatch;
    lastId = outcome.lastScannedId;
    if (outcome.count < TENDER_DEADLINE_BATCH_SIZE) break;
  }

  const finishedAt = new Date();

  try {
    await db.insert(v5AuditEvents).values({
      actorUserId: adminId,
      action: "tender_deadline_extension_run",
      entityType: "tender_deadline",
      entityId: "run",
      reason,
      reference: "tender-deadline:run",
      metadataJson: JSON.stringify({ scanned, extended, reachedCap, windowDays: settings.windowDays, extendDays: settings.extendDays }),
    });
  } catch (error) {
    console.error("[Tender] Deadline extension audit write failed:", error instanceof Error ? error.name : "UnknownError");
  }

  return {
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    scanned,
    extended,
    reachedCap,
    windowDays: settings.windowDays,
    extendDays: settings.extendDays,
  };
}
