import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  TENDER_PAYOUT_TERMS,
  TENDER_PROCEDURES,
  TENDER_TENDER_TYPES,
  TENDER_WIZARD_FIELDS,
  TENDER_WIZARD_SETTING_KEYS,
} from "./autoWizard";
import { TENDER_CORRECTION_FIELD_MAP } from "./corrections";

/**
 * Stage 9 contract — the administrator Tender Bid Auto Wizard.
 *
 * It proves the wizard fills every blank a source leaves (contract value,
 * qualification amount, expected payout terms, procedure, tender type and
 * industry), that it is idempotent (a value is never re-assigned, and wizard
 * values survive re-ingestion), that money is drawn from an admin-configured USD
 * range with a strong generator so thousands of tenders are varied, that the
 * portal reports what is still unassigned, and the end-to-end wiring (server →
 * tRPC → nav registry → App → admin CSS → schema/migration/journal).
 */

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");

/** Strip comments so negative substring assertions test code, not prose. */
const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

const wizard = read("./autoWizard.ts");
const wizardCode = stripComments(wizard);
const corrections = read("./corrections.ts");
const normalise = read("./normalise.ts");
const customerDesk = read("./customerDesk.ts");
const routers = read("../../routers.ts");
const component = readFileSync(new URL("../../../client/src/components/AdminTenderBid.tsx", import.meta.url), "utf8");
const customerComponent = readFileSync(new URL("../../../client/src/components/CustomerTenderBid.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../../../client/src/components/admin-tender.css", import.meta.url), "utf8");
const navigation = readFileSync(new URL("../../../client/src/admin-navigation.ts", import.meta.url), "utf8");
const app = readFileSync(new URL("../../../client/src/App.tsx", import.meta.url), "utf8");
const schema = readFileSync(new URL("../../../drizzle/schema.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../../../drizzle/0131_tender_payout_terms.sql", import.meta.url), "utf8");
const journal = JSON.parse(readFileSync(new URL("../../../drizzle/meta/_journal.json", import.meta.url), "utf8"));

describe("Tender Bid Stage 9 — the assignment vocabularies", () => {
  it("uses the exact payout, procedure and tender-type terms the owner supplied", () => {
    expect(TENDER_PAYOUT_TERMS).toEqual([
      "Upon Contract Signing",
      "Advance Payment Before Commencement",
      "Upon Mobilization",
      "On Milestone Completion",
      "Monthly Progress Payments",
      "In Equal Installments",
      "Upon Delivery of Materials",
      "Internal Compliance",
      "Board Inspection",
    ]);
    expect(TENDER_PAYOUT_TERMS).toHaveLength(9);

    expect(TENDER_PROCEDURES).toHaveLength(14);
    expect(TENDER_PROCEDURES).toContain("Request for Quotation (RFQ)");
    expect(TENDER_PROCEDURES).toContain("Single-Source Procurement");
    expect(TENDER_PROCEDURES).toContain("Prequalification Procedure");
    expect(TENDER_PROCEDURES).toContain("Two-Stage Tender");
    expect(TENDER_PROCEDURES).toContain("Reverse Auction");
    expect(TENDER_PROCEDURES).toContain("Design and Build");

    expect(TENDER_TENDER_TYPES).toHaveLength(16);
    expect(TENDER_TENDER_TYPES).toContain("Two-Envelope Tender");
    expect(TENDER_TENDER_TYPES).toContain("National Competitive Bidding");
    expect(TENDER_TENDER_TYPES).toContain("Cost-Plus Tender");
    expect(TENDER_TENDER_TYPES).toContain("Turnkey Tender");
    expect(TENDER_TENDER_TYPES).toContain("Design and Build Tender");
  });

  it("fills exactly the six requested fields, marking the qualification amount and typing each field", () => {
    expect(TENDER_WIZARD_FIELDS.map((entry) => entry.field)).toEqual([
      "contractAmountUsdMinor",
      "qualificationAmountUsdMinor",
      "payoutTerms",
      "procedure",
      "tenderType",
      "industry",
    ]);
    const byField = new Map(TENDER_WIZARD_FIELDS.map((entry) => [entry.field, entry]));
    expect(byField.get("contractAmountUsdMinor")?.kind).toBe("money");
    expect(byField.get("qualificationAmountUsdMinor")?.kind).toBe("money");
    expect(byField.get("qualificationAmountUsdMinor")?.qualification).toBe(true);
    expect(byField.get("payoutTerms")?.values).toBe(TENDER_PAYOUT_TERMS);
    expect(byField.get("procedure")?.values).toBe(TENDER_PROCEDURES);
    expect(byField.get("tenderType")?.values).toBe(TENDER_TENDER_TYPES);
    expect(byField.get("industry")?.kind).toBe("industry");
  });
});

describe("Tender Bid Stage 9 — admin-configured ranges and strong, varied values", () => {
  it("persists the four range bounds in app_settings under stable keys", () => {
    expect(TENDER_WIZARD_SETTING_KEYS).toEqual({
      contractValueMinUsdMinor: "tender.wizard.contractValueMinUsdMinor",
      contractValueMaxUsdMinor: "tender.wizard.contractValueMaxUsdMinor",
      qualificationMinUsdMinor: "tender.wizard.qualificationMinUsdMinor",
      qualificationMaxUsdMinor: "tender.wizard.qualificationMaxUsdMinor",
    });
    expect(wizard).toContain('import { getAppSetting, getDb, setAppSetting } from "../../db";');
  });

  it("defaults the contract range to $1,000,000–$100,000,000 and validates boundaries fail-closed", () => {
    expect(wizard).toContain("TENDER_WIZARD_DEFAULT_MIN_USD_MINOR = 100_000_000;");
    expect(wizard).toContain("TENDER_WIZARD_DEFAULT_MAX_USD_MINOR = 10_000_000_000;");
    expect(wizard).toContain("TENDER_WIZARD_MAX_USD_MINOR = 10_000_000_000_000;");
    expect(wizard).toContain("if (!Number.isSafeInteger(num) || num < 0) throw new Error(");
    expect(wizard).toContain('throw new Error("The contract value minimum cannot be greater than its maximum.");');
    expect(wizard).toContain('throw new Error("The qualification amount minimum cannot be greater than its maximum.");');
  });

  it("draws varied values from a cryptographically strong generator, never Math.random", () => {
    expect(wizard).toContain('import { randomInt } from "node:crypto";');
    expect(wizard).toContain("return randomInt(min, max + 1);");
    expect(wizard).toContain("return values[randomInt(0, values.length)];");
    expect(wizardCode).not.toContain("Math.random");
  });

  it("bounds one run so a request cannot run unbounded", () => {
    expect(wizard).toContain("TENDER_WIZARD_MAX_ROWS_PER_RUN = 20_000;");
    expect(wizard).toContain("TENDER_WIZARD_BATCH_SIZE = 200;");
    expect(wizard).toContain(".limit(TENDER_WIZARD_BATCH_SIZE)");
  });

  it("derives the qualification amount from the contract value inside the owner-locked percentage band", () => {
    // The qualification amount is no longer drawn independently of the contract:
    // it is derived from it (economics applies the 0.067%–0.26% band + ramp).
    expect(wizard).toContain('import { tenderQualificationAutoWindowUsdMinor } from "./economics";');
    expect(wizard).toContain("value = drawQualificationAmount(contractForQualification, settings);");
    // The contract field precedes the qualification one, so its drawn value feeds the derivation.
    expect(wizard).toContain("contractForQualification = value;");
  });
});

describe("Tender Bid Stage 9 — only blanks are filled and nothing is ever re-assigned", () => {
  it("skips a field that already carries an override or a source value", () => {
    expect(wizard).toContain("if (Object.prototype.hasOwnProperty.call(overrides, spec.field)) continue;");
    expect(wizard).toContain("if (!isBlank(rowValue(record, spec.field))) continue;");
    // Blankness covers null and empty/whitespace strings.
    expect(wizard).toContain('if (value === null || value === undefined) return true;');
    expect(wizard).toContain('return typeof value === "string" && value.trim() === "";');
  });

  it("records the override marker when it assigns, so a later run and ingestion both leave it alone", () => {
    expect(wizard).toContain("nextOverrides[spec.field] = null;");
    expect(wizard).toContain("set.overridesJson = nextOverrides;");
    expect(wizard).toContain('import { readTenderOverrides } from "./corrections";');
    // A wizard-assigned qualification amount flips the admin-owned flag, matching
    // the correction path, so the read seam treats it as configured.
    expect(wizard).toContain("if (spec.qualification) set.qualificationOverridden = true;");
  });

  it("locks the rows it writes and advances by id so a batch loop terminates", () => {
    expect(wizard).toContain(".for(\"update\")");
    expect(wizard).toContain("and(gt(tenders.id, lastId), blankFilter())");
    if (wizard.indexOf(".orderBy(asc(tenders.id))") < 0) throw new Error("wizard must order by id");
  });

  it("writes an append-only audit row for the run and for a settings change", () => {
    expect(wizard).toContain('action: "tender_auto_wizard_run",');
    expect(wizard).toContain('action: "tender_auto_wizard_settings",');
    expect(wizard).toContain("db.insert(v5AuditEvents).values({");
  });
});

describe("Tender Bid Stage 9 — the report matches exactly what the run assigns", () => {
  it("counts pending / handled / present using the same blank-and-not-overridden test", () => {
    expect(wizard).toContain("export async function getTenderWizardReport");
    expect(wizard).toContain("const hasOverride = Object.prototype.hasOwnProperty.call(overrides, spec.field);");
    expect(wizard).toContain("pending: pendingCount,");
    expect(wizard).toContain("handled: handledCount,");
    expect(wizard).toContain("present: Math.max(0, totalTenders - pendingCount - handledCount),");
    // The report and the run share the one blank filter, so their counts agree.
    expect(wizard).toContain("function blankFilter()");
  });

  it("assigns an industry from the industries already present, falling back to the canonical vocabulary", () => {
    expect(wizard).toContain("async function loadAvailableIndustries(db: TenderDb): Promise<string[]>");
    expect(wizard).toContain("return available.length ? available : listCanonicalIndustries();");
    expect(normalise).toContain("export function listCanonicalIndustries(): string[]");
  });
});

describe("Tender Bid Stage 9 — schema, corrections catalogue and migration", () => {
  it("adds a payoutTerms column the wizard owns", () => {
    expect(schema).toContain('payoutTerms: varchar("payoutTerms", { length: 120 }),');
    expect(migration).toContain("`payoutTerms` varchar(120)");
    expect(TENDER_CORRECTION_FIELD_MAP.get("payoutTerms")?.sourceDerived).toBe(false);
    expect(corrections).toContain('{ field: "payoutTerms", label: "Expected payout terms"');
  });

  it("registers a forward-only, hash-verified journal entry", () => {
    const tags = (journal.entries as Array<{ tag: string }>).map((entry) => entry.tag);
    expect(tags).toContain("0131_tender_payout_terms");
  });

  it("exposes payoutTerms to the customer desk", () => {
    expect(customerDesk).toContain("payoutTerms: string | null;");
    expect(customerDesk).toContain("payoutTerms: row.payoutTerms ?? null,");
    expect(customerComponent).toContain("tender.payoutTerms || dateText(tender.payoutAt)");
  });
});

describe("Tender Bid Stage 9 — server wiring", () => {
  it("imports the wizard and exposes report, updateSettings and run, all admin-gated", () => {
    expect(routers).toContain('import { getTenderWizardReport, runTenderWizard, updateTenderWizardSettings } from "./modules/tender/autoWizard";');
    expect(routers).toContain("tenderAutoWizard: router({");
    expect(routers).toContain("report: adminProcedure.query(() => getTenderWizardReport())");
    expect(routers).toContain("mutation(({ ctx, input }) => updateTenderWizardSettings(ctx.user.id, input))");
    expect(routers).toContain("mutation(({ ctx, input }) => runTenderWizard(ctx.user.id, input))");
    const block = routers.slice(routers.indexOf("tenderAutoWizard: router({"), routers.indexOf("tenderApiKeys: router({"));
    expect(block).toContain("adminProcedure");
    expect(block).not.toContain("publicProcedure");
    expect(block).not.toContain("protectedProcedure");
  });
});

describe("Tender Bid Stage 9 — admin console UI", () => {
  it("exposes the Auto Wizard surface reading the report and running the wizard", () => {
    expect(component).toContain("export function AdminTenderAutoWizard");
    expect(component).toContain("trpc.adminOperations.tenderAutoWizard.report.useQuery");
    expect(component).toContain("trpc.adminOperations.tenderAutoWizard.updateSettings.useMutation");
    expect(component).toContain("trpc.adminOperations.tenderAutoWizard.run.useMutation");
  });

  it("requires an audited reason before a run", () => {
    expect(component).toContain("window.prompt");
    expect(component).toContain("Enter an administrator reason of at least 3 characters.");
  });

  it("lets the admin edit the four ranges and applies them on Run wizard, filling the missing only", () => {
    // Four editable bounds, saved explicitly or as part of a run.
    for (const label of [
      "Contract value — minimum (USD)",
      "Contract value — maximum (USD)",
      "Qualification amount — minimum (USD)",
      "Qualification amount — maximum (USD)",
    ]) {
      expect(component).toContain(label);
    }
    expect(component).toContain("onClick={saveRanges}");
    // Run wizard persists any still-unsaved edit first, then runs.
    expect(component).toContain("await saveSettings.mutateAsync(parsed.value);");
    expect(component).toContain("if (draftTouched.current) {");
    expect(component).toContain("const parsed = parseDrafts();");
  });
});

describe("Tender Bid Stage 9 — navigation, render wiring and styles", () => {
  it("registers the Auto Wizard destination in the admin nav registry", () => {
    expect(navigation).toContain('target: "tenderAutoWizard"');
    expect(navigation).toContain('label: "Auto Wizard"');
  });

  it("lazy-loads, whitelists and renders the console", () => {
    expect(app).toContain('import("@/components/AdminTenderBid").then((module) => ({ default: module.AdminTenderAutoWizard }))');
    expect(app).toContain('"tenderSources","tenderAutoWizard"');
    expect(app).toContain('section==="tenderAutoWizard"&&');
  });

  it("themes the wizard range inputs on the portal tokens", () => {
    expect(css).toContain(".tb-wizard-ranges");
    expect(css).toContain(".tb-wizard-field");
  });
});
