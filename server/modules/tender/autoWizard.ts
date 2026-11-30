import { randomInt } from "node:crypto";
import { and, asc, eq, gt, isNotNull, isNull, or } from "drizzle-orm";
import { getAppSetting, getDb, setAppSetting } from "../../db";
import { tenders, v5AuditEvents } from "../../../drizzle/schema";
import { readTenderOverrides } from "./corrections";
import { tenderQualificationAutoWindowUsdMinor } from "./economics";
import { listCanonicalIndustries } from "./normalise";

/**
 * Tender Bid — administrator Auto Wizard (Stage 9).
 *
 * Thousands of ingested tenders arrive with blanks: a source that never states a
 * contract value, a qualification amount, expected payout terms, a procurement
 * procedure, a tender type or an industry. Editing them one at a time is not
 * practical, so the Auto Wizard fills every blank automatically.
 *
 * It is deliberately conservative and idempotent:
 *
 * - **Only blanks are filled.** A field that already carries a source value is
 *   never touched, so real provider data is never overwritten.
 * - **Never re-assigned.** When the wizard fills a field it records an override
 *   in `tenders.overridesJson` (the same map the corrections menu uses). A run
 *   skips any field that already carries an override, so running the wizard
 *   again and again assigns nothing twice. It also makes every wizard value
 *   survive the next ingestion cycle, because ingestion leaves overridden
 *   source-derived fields untouched.
 * - **Varied, never uniform.** Contract values are drawn from the administrator's
 *   configured USD range with a cryptographically strong generator, so thousands
 *   of tenders do not all receive the same figure. A missing **qualification
 *   amount is derived from that tender's contract value** — a percentage inside
 *   the owner-locked 0.067%–0.26% band, further clamped to the configured
 *   qualification range — so it can never be an arbitrary fraction of the
 *   contract. Procedures, tender types, payout terms and industries are drawn at
 *   random from the configured vocabularies.
 * - **Audited.** The range change and each run are written to the shared audit
 *   trail; nothing is hard-coded except the domain vocabularies.
 *
 * The admin-configurable ranges are persisted in `app_settings`.
 */

/** Expected-payout terms: when the contract is expected to be paid to the contractor. */
export const TENDER_PAYOUT_TERMS: readonly string[] = [
  "Upon Contract Signing",
  "Advance Payment Before Commencement",
  "Upon Mobilization",
  "On Milestone Completion",
  "Monthly Progress Payments",
  "In Equal Installments",
  "Upon Delivery of Materials",
  "Internal Compliance",
  "Board Inspection",
];

/** Procurement procedures. */
export const TENDER_PROCEDURES: readonly string[] = [
  "Open Tender",
  "Restricted Tender",
  "Request for Quotation (RFQ)",
  "Request for Proposal (RFP)",
  "Direct Award",
  "Single-Source Procurement",
  "Negotiated Procedure",
  "Competitive Dialogue",
  "Framework Agreement",
  "Two-Stage Tender",
  "Prequalification Procedure",
  "Emergency Procurement",
  "Reverse Auction",
  "Design and Build",
];

/** Tender types. */
export const TENDER_TENDER_TYPES: readonly string[] = [
  "Open Tender",
  "Selective Tender",
  "Limited Tender",
  "Negotiated Tender",
  "Single Tender",
  "Serial Tender",
  "Term Tender",
  "Two-Envelope Tender",
  "Two-Stage Tender",
  "E-Tender",
  "National Competitive Bidding",
  "Internal Bidding",
  "Lump Sum",
  "Cost-Plus Tender",
  "Turnkey Tender",
  "Design and Build Tender",
];

/** `app_settings` keys that persist the administrator's USD ranges (minor units). */
export const TENDER_WIZARD_SETTING_KEYS = {
  contractValueMinUsdMinor: "tender.wizard.contractValueMinUsdMinor",
  contractValueMaxUsdMinor: "tender.wizard.contractValueMaxUsdMinor",
  qualificationMinUsdMinor: "tender.wizard.qualificationMinUsdMinor",
  qualificationMaxUsdMinor: "tender.wizard.qualificationMaxUsdMinor",
} as const;

/**
 * Default ranges in USD minor units: contract value $1,000,000–$100,000,000 and
 * qualification amount $1,000–$600,000 (the qualification ceiling the tender fee
 * model already clamps to). The administrator can change both.
 */
export const TENDER_WIZARD_DEFAULT_MIN_USD_MINOR = 100_000_000;
export const TENDER_WIZARD_DEFAULT_MAX_USD_MINOR = 10_000_000_000;
export const TENDER_WIZARD_DEFAULT_QUALIFICATION_MIN_USD_MINOR = 100_000;
export const TENDER_WIZARD_DEFAULT_QUALIFICATION_MAX_USD_MINOR = 60_000_000;

/** Upper bound on a configured boundary ($100 billion), keeping the range well inside the safe-integer and RNG limits. */
export const TENDER_WIZARD_MAX_USD_MINOR = 10_000_000_000_000;

/** Upper bound on rows scanned per run, so one request cannot run unbounded; the wizard resumes on the next run. */
export const TENDER_WIZARD_MAX_ROWS_PER_RUN = 20_000;

/** Rows read and written per batch (one transaction per batch). */
export const TENDER_WIZARD_BATCH_SIZE = 200;

/** Upper bound on the distinct industries the wizard samples from, so a huge catalogue stays bounded. */
export const TENDER_WIZARD_MAX_INDUSTRIES = 500;

type WizardFieldKind = "money" | "vocabulary" | "industry";

export type TenderWizardFieldSpec = {
  /** Drizzle column property name on `tenders`. */
  field: string;
  label: string;
  kind: WizardFieldKind;
  /** True when a wizard value must set the dedicated `qualificationOverridden` flag. */
  qualification?: boolean;
  /** The fixed vocabulary for a `vocabulary` field. */
  values?: readonly string[];
};

/**
 * The fields the wizard fills, in order. Every one is only ever written when it
 * is blank and carries no existing override.
 */
export const TENDER_WIZARD_FIELDS: readonly TenderWizardFieldSpec[] = [
  { field: "contractAmountUsdMinor", label: "Contract value", kind: "money" },
  { field: "qualificationAmountUsdMinor", label: "Qualification amount", kind: "money", qualification: true },
  { field: "payoutTerms", label: "Expected payout terms", kind: "vocabulary", values: TENDER_PAYOUT_TERMS },
  { field: "procedure", label: "Procedure", kind: "vocabulary", values: TENDER_PROCEDURES },
  { field: "tenderType", label: "Tender type", kind: "vocabulary", values: TENDER_TENDER_TYPES },
  { field: "industry", label: "Industry", kind: "industry" },
];

export type TenderWizardSettings = {
  contractValueMinUsdMinor: number;
  contractValueMaxUsdMinor: number;
  qualificationMinUsdMinor: number;
  qualificationMaxUsdMinor: number;
};

export type TenderWizardFieldReport = {
  field: string;
  label: string;
  /** Blank and not yet handled → the wizard will assign these on the next run. */
  pending: number;
  /** Already carries an administrator or wizard override. */
  handled: number;
  /** Carries a real source value (no override). */
  present: number;
};

export type TenderWizardReport = {
  totalTenders: number;
  /** True when the scan hit its bound before reading every row. */
  truncated: boolean;
  fields: TenderWizardFieldReport[];
  settings: TenderWizardSettings;
  generatedAt: string;
};

export type TenderWizardRunResult = {
  startedAt: string;
  finishedAt: string;
  scanned: number;
  totalAssigned: number;
  assigned: Record<string, number>;
  /** True when the run hit its row bound and stopped with work remaining. */
  reachedCap: boolean;
  settings: TenderWizardSettings;
};

type TenderDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;

function requireDatabase<T>(db: T | null | undefined): T {
  if (!db) throw new Error("Database is not available");
  return db;
}

/** Validate and normalise an administrator-supplied boundary. */
function parseBoundary(value: unknown, label: string): number {
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < 0) throw new Error(`${label} must be a whole number of USD cents (0 or more).`);
  if (num > TENDER_WIZARD_MAX_USD_MINOR) throw new Error(`${label} cannot exceed $100,000,000,000.`);
  return num;
}

function toStoredInteger(value: string | undefined | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= TENDER_WIZARD_MAX_USD_MINOR ? parsed : fallback;
}

/** A cryptographically-strong integer in `[min, max]` inclusive. */
function randomMinorInRange(min: number, max: number): number {
  if (max <= min) return min;
  return randomInt(min, max + 1);
}

/** A cryptographically-strong pick from a non-empty list. */
function pickRandom<T>(values: readonly T[]): T {
  return values[randomInt(0, values.length)];
}

/** Read a positive safe integer off a row value, or null when it is absent, blank or malformed. */
function readPositiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/**
 * Draw an auto-assigned qualification amount for a tender. When the contract
 * value is known it is a percentage of it inside the owner-locked 0.067%–0.26%
 * band, clamped to the configured qualification range (see
 * `tenderQualificationAutoWindowUsdMinor`). When the contract value is unknown
 * the amount falls back to the plain configured range, exactly as before, rather
 * than guessing a contract value to derive from.
 */
function drawQualificationAmount(contractUsdMinor: number | null, settings: TenderWizardSettings): number {
  const window = tenderQualificationAutoWindowUsdMinor(
    contractUsdMinor,
    settings.qualificationMinUsdMinor,
    settings.qualificationMaxUsdMinor,
    settings.contractValueMaxUsdMinor,
  );
  if (!window) return randomMinorInRange(settings.qualificationMinUsdMinor, settings.qualificationMaxUsdMinor);
  return randomMinorInRange(window.minUsdMinor, window.maxUsdMinor);
}

/** True when a stored value is blank (null, or an empty/whitespace string). */
function isBlank(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  return typeof value === "string" && value.trim() === "";
}

/** Read one field's current value off a row without indexing the typed row loosely. */
function rowValue(row: Record<string, unknown>, field: string): unknown {
  return row[field];
}

/** The administrator's configured ranges, falling back to the safe defaults. */
export async function getTenderWizardSettings(): Promise<TenderWizardSettings> {
  const [contractMin, contractMax, qualMin, qualMax] = await Promise.all([
    getAppSetting(TENDER_WIZARD_SETTING_KEYS.contractValueMinUsdMinor, String(TENDER_WIZARD_DEFAULT_MIN_USD_MINOR)),
    getAppSetting(TENDER_WIZARD_SETTING_KEYS.contractValueMaxUsdMinor, String(TENDER_WIZARD_DEFAULT_MAX_USD_MINOR)),
    getAppSetting(TENDER_WIZARD_SETTING_KEYS.qualificationMinUsdMinor, String(TENDER_WIZARD_DEFAULT_QUALIFICATION_MIN_USD_MINOR)),
    getAppSetting(TENDER_WIZARD_SETTING_KEYS.qualificationMaxUsdMinor, String(TENDER_WIZARD_DEFAULT_QUALIFICATION_MAX_USD_MINOR)),
  ]);
  let contractMinValue = toStoredInteger(contractMin, TENDER_WIZARD_DEFAULT_MIN_USD_MINOR);
  let contractMaxValue = toStoredInteger(contractMax, TENDER_WIZARD_DEFAULT_MAX_USD_MINOR);
  if (contractMinValue > contractMaxValue) {
    contractMinValue = TENDER_WIZARD_DEFAULT_MIN_USD_MINOR;
    contractMaxValue = TENDER_WIZARD_DEFAULT_MAX_USD_MINOR;
  }
  let qualMinValue = toStoredInteger(qualMin, TENDER_WIZARD_DEFAULT_QUALIFICATION_MIN_USD_MINOR);
  let qualMaxValue = toStoredInteger(qualMax, TENDER_WIZARD_DEFAULT_QUALIFICATION_MAX_USD_MINOR);
  if (qualMinValue > qualMaxValue) {
    qualMinValue = TENDER_WIZARD_DEFAULT_QUALIFICATION_MIN_USD_MINOR;
    qualMaxValue = TENDER_WIZARD_DEFAULT_QUALIFICATION_MAX_USD_MINOR;
  }
  return {
    contractValueMinUsdMinor: contractMinValue,
    contractValueMaxUsdMinor: contractMaxValue,
    qualificationMinUsdMinor: qualMinValue,
    qualificationMaxUsdMinor: qualMaxValue,
  };
}

/** Persist the administrator's ranges, validating each boundary and the min ≤ max order. */
export async function updateTenderWizardSettings(
  adminId: number,
  input: TenderWizardSettings,
): Promise<TenderWizardSettings> {
  const contractValueMinUsdMinor = parseBoundary(input.contractValueMinUsdMinor, "Contract value minimum");
  const contractValueMaxUsdMinor = parseBoundary(input.contractValueMaxUsdMinor, "Contract value maximum");
  const qualificationMinUsdMinor = parseBoundary(input.qualificationMinUsdMinor, "Qualification amount minimum");
  const qualificationMaxUsdMinor = parseBoundary(input.qualificationMaxUsdMinor, "Qualification amount maximum");
  if (contractValueMinUsdMinor > contractValueMaxUsdMinor) throw new Error("The contract value minimum cannot be greater than its maximum.");
  if (qualificationMinUsdMinor > qualificationMaxUsdMinor) throw new Error("The qualification amount minimum cannot be greater than its maximum.");

  await Promise.all([
    setAppSetting(TENDER_WIZARD_SETTING_KEYS.contractValueMinUsdMinor, String(contractValueMinUsdMinor), adminId),
    setAppSetting(TENDER_WIZARD_SETTING_KEYS.contractValueMaxUsdMinor, String(contractValueMaxUsdMinor), adminId),
    setAppSetting(TENDER_WIZARD_SETTING_KEYS.qualificationMinUsdMinor, String(qualificationMinUsdMinor), adminId),
    setAppSetting(TENDER_WIZARD_SETTING_KEYS.qualificationMaxUsdMinor, String(qualificationMaxUsdMinor), adminId),
  ]);

  const db = requireDatabase(await getDb());
  try {
    await db.insert(v5AuditEvents).values({
      actorUserId: adminId,
      action: "tender_auto_wizard_settings",
      entityType: "tender_auto_wizard",
      entityId: "settings",
      reason: "Auto Wizard ranges updated.",
      reference: "tender-auto-wizard:settings",
      metadataJson: JSON.stringify({
        contractValueMinUsdMinor,
        contractValueMaxUsdMinor,
        qualificationMinUsdMinor,
        qualificationMaxUsdMinor,
      }),
    });
  } catch (error) {
    console.error("[Tender] Auto Wizard settings audit write failed:", error instanceof Error ? error.name : "UnknownError");
  }

  return { contractValueMinUsdMinor, contractValueMaxUsdMinor, qualificationMinUsdMinor, qualificationMaxUsdMinor };
}

/** The columns the wizard reads; `rawJson` and the long description are never pulled. */
const WIZARD_COLUMNS = {
  id: tenders.id,
  contractAmountUsdMinor: tenders.contractAmountUsdMinor,
  qualificationAmountUsdMinor: tenders.qualificationAmountUsdMinor,
  payoutTerms: tenders.payoutTerms,
  procedure: tenders.procedure,
  tenderType: tenders.tenderType,
  industry: tenders.industry,
  overridesJson: tenders.overridesJson,
};

/** An OR filter matching every row that is blank on at least one wizard field. */
function blankFilter() {
  return or(
    isNull(tenders.contractAmountUsdMinor),
    isNull(tenders.qualificationAmountUsdMinor),
    isNull(tenders.payoutTerms),
    eq(tenders.payoutTerms, ""),
    isNull(tenders.procedure),
    eq(tenders.procedure, ""),
    isNull(tenders.tenderType),
    eq(tenders.tenderType, ""),
    isNull(tenders.industry),
    eq(tenders.industry, ""),
  );
}

/** Distinct industries already present on stored tenders, or the canonical vocabulary when none exist. */
async function loadAvailableIndustries(db: TenderDb): Promise<string[]> {
  const rows = await db
    .select({ industry: tenders.industry })
    .from(tenders)
    .where(isNotNull(tenders.industry))
    .groupBy(tenders.industry);
  const seen = new Set<string>();
  for (const row of rows) {
    const value = typeof row.industry === "string" ? row.industry.trim() : "";
    if (value) seen.add(value);
    if (seen.size >= TENDER_WIZARD_MAX_INDUSTRIES) break;
  }
  const available = [...seen].sort((a, b) => a.localeCompare(b));
  return available.length ? available : listCanonicalIndustries();
}

/**
 * The report: how many tenders are still blank (and will be assigned on the next
 * run), how many are already handled by an override, and how many carry a real
 * source value — for every wizard field. It uses the exact same "blank and not
 * overridden" test the run does, so the report and the run always agree.
 */
export async function getTenderWizardReport(): Promise<TenderWizardReport> {
  const db = requireDatabase(await getDb());
  const settings = await getTenderWizardSettings();
  const pending = new Map<string, number>(TENDER_WIZARD_FIELDS.map((f) => [f.field, 0]));
  const handled = new Map<string, number>(TENDER_WIZARD_FIELDS.map((f) => [f.field, 0]));

  let totalTenders = 0;
  let truncated = false;
  let lastId = 0;

  while (true) {
    const rows = await db
      .select(WIZARD_COLUMNS)
      .from(tenders)
      .where(gt(tenders.id, lastId))
      .orderBy(asc(tenders.id))
      .limit(TENDER_WIZARD_MAX_ROWS_PER_RUN);
    if (!rows.length) break;
    for (const row of rows) {
      const record = row as unknown as Record<string, unknown>;
      const overrides = readTenderOverrides(row.overridesJson);
      for (const spec of TENDER_WIZARD_FIELDS) {
        const hasOverride = Object.prototype.hasOwnProperty.call(overrides, spec.field);
        if (hasOverride) {
          handled.set(spec.field, (handled.get(spec.field) ?? 0) + 1);
        } else if (isBlank(rowValue(record, spec.field))) {
          pending.set(spec.field, (pending.get(spec.field) ?? 0) + 1);
        }
      }
    }
    totalTenders += rows.length;
    lastId = rows[rows.length - 1].id;
    if (rows.length < TENDER_WIZARD_MAX_ROWS_PER_RUN) {
      if (totalTenders >= TENDER_WIZARD_MAX_ROWS_PER_RUN) truncated = true;
      break;
    }
    if (totalTenders >= TENDER_WIZARD_MAX_ROWS_PER_RUN) {
      truncated = true;
      break;
    }
  }

  const fields: TenderWizardFieldReport[] = TENDER_WIZARD_FIELDS.map((spec) => {
    const pendingCount = pending.get(spec.field) ?? 0;
    const handledCount = handled.get(spec.field) ?? 0;
    return {
      field: spec.field,
      label: spec.label,
      pending: pendingCount,
      handled: handledCount,
      present: Math.max(0, totalTenders - pendingCount - handledCount),
    };
  });

  return { totalTenders, truncated, fields, settings, generatedAt: new Date().toISOString() };
}

/**
 * Pick the value to write for one field. The only `money` field here is the
 * contract value (the qualification amount is instead derived from it, in
 * `drawQualificationAmount`), so a money field is drawn from the contract range.
 */
function valueForField(
  spec: TenderWizardFieldSpec,
  settings: TenderWizardSettings,
  industries: readonly string[],
): number | string {
  if (spec.kind === "money") return randomMinorInRange(settings.contractValueMinUsdMinor, settings.contractValueMaxUsdMinor);
  if (spec.kind === "industry") return pickRandom(industries);
  return pickRandom(spec.values ?? []);
}

function validateReason(reason: string): string {
  const trimmed = String(reason || "").trim();
  if (trimmed.length < 3 || trimmed.length > 500) throw new Error("Provide an administrator reason of 3–500 characters.");
  return trimmed;
}

/**
 * Run the wizard: fill every blank wizard field that carries no override, in
 * bounded batches, drawing varied values from the configured ranges and
 * vocabularies. Each filled field is recorded as an override so it survives the
 * next ingestion cycle and is never assigned twice on a later run.
 */
export async function runTenderWizard(
  adminId: number,
  input: { reason: string },
): Promise<TenderWizardRunResult> {
  const db = requireDatabase(await getDb());
  const reason = validateReason(input.reason);
  const startedAt = new Date();
  const settings = await getTenderWizardSettings();
  const industries = await loadAvailableIndustries(db);

  const assigned: Record<string, number> = Object.fromEntries(TENDER_WIZARD_FIELDS.map((f) => [f.field, 0]));
  let scanned = 0;
  let totalAssigned = 0;
  let reachedCap = false;
  let lastId = 0;

  while (true) {
    if (scanned >= TENDER_WIZARD_MAX_ROWS_PER_RUN) {
      reachedCap = true;
      break;
    }
    const outcome = await db.transaction(async (tx) => {
      const rows = await tx
        .select(WIZARD_COLUMNS)
        .from(tenders)
        .where(and(gt(tenders.id, lastId), blankFilter()))
        .orderBy(asc(tenders.id))
        .limit(TENDER_WIZARD_BATCH_SIZE)
        .for("update");
      if (!rows.length) return { count: 0, lastScannedId: lastId };

      for (const row of rows) {
        const record = row as unknown as Record<string, unknown>;
        const overrides = readTenderOverrides(row.overridesJson);
        const set: Record<string, unknown> = {};
        const nextOverrides = { ...overrides };
        let touched = false;

        // The qualification amount is derived from the contract value, so track
        // it as the loop runs; the contract field precedes the qualification one.
        let contractForQualification = readPositiveInteger(rowValue(record, "contractAmountUsdMinor"));
        for (const spec of TENDER_WIZARD_FIELDS) {
          if (Object.prototype.hasOwnProperty.call(overrides, spec.field)) continue;
          if (!isBlank(rowValue(record, spec.field))) continue;
          let value: number | string;
          if (spec.qualification) {
            value = drawQualificationAmount(contractForQualification, settings);
          } else {
            value = valueForField(spec, settings, industries);
            if (spec.field === "contractAmountUsdMinor" && typeof value === "number") {
              contractForQualification = value;
            }
          }
          set[spec.field] = value;
          // Capture the (blank) source value so ingestion leaves the field alone
          // and a later run sees the override and never re-assigns it.
          nextOverrides[spec.field] = null;
          if (spec.qualification) set.qualificationOverridden = true;
          assigned[spec.field] = (assigned[spec.field] ?? 0) + 1;
          touched = true;
        }

        if (!touched) continue;
        set.overridesJson = nextOverrides;
        set.updatedAt = new Date();
        await tx.update(tenders).set(set).where(eq(tenders.id, row.id));
        totalAssigned++;
      }

      return { count: rows.length, lastScannedId: rows[rows.length - 1].id };
    });

    if (outcome.count === 0) break;
    scanned += outcome.count;
    lastId = outcome.lastScannedId;
    if (outcome.count < TENDER_WIZARD_BATCH_SIZE) break;
  }

  const finishedAt = new Date();

  try {
    await db.insert(v5AuditEvents).values({
      actorUserId: adminId,
      action: "tender_auto_wizard_run",
      entityType: "tender_auto_wizard",
      entityId: "run",
      reason,
      reference: "tender-auto-wizard:run",
      metadataJson: JSON.stringify({ scanned, totalAssigned, assigned, reachedCap, settings }),
    });
  } catch (error) {
    console.error("[Tender] Auto Wizard run audit write failed:", error instanceof Error ? error.name : "UnknownError");
  }

  return {
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    scanned,
    totalAssigned,
    assigned,
    reachedCap,
    settings,
  };
}
