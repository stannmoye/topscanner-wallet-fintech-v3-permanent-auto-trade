import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  TENDER_BID_DOCUMENT_CATALOGUE,
  TENDER_BID_DOCUMENT_LABELS,
  TENDER_BID_DOCUMENT_MAX_BYTES,
  TENDER_BID_DOCUMENT_MIME,
  TENDER_BID_DOCUMENT_TYPES,
  detectTenderBidDocumentMime,
  isValidTenderBidDocumentStorageKey,
  tenderBidDocumentLabel,
  tenderBidDocumentStorageKey,
  validateTenderBidDocumentUpload,
} from "./bidDocuments";
import {
  TENDER_DEADLINE_DEFAULT_EXTEND_DAYS,
  TENDER_DEADLINE_DEFAULT_WINDOW_DAYS,
  TENDER_DEADLINE_SETTING_KEYS,
} from "./deadlines";

/**
 * Stage 10 contract — tender deadline extension and customer bid documents.
 *
 * Two follow-up behaviours on top of the Auto Wizard:
 *
 * 1. **Deadlines** — the administrator extends the bidding-expiry date of every
 *    tender closing within a configured window by a configured number of days,
 *    on demand. Only the window is touched, the extension is override-safe (the
 *    original source date is captured so ingestion never reverts it and the
 *    correction menu can restore it), and every run is audited.
 * 2. **Bid documents** — a customer may optionally attach PDF-only supporting
 *    documents (proposal report, company licence, company bank statement, other)
 *    to their own bid, now or later; the bytes live in a private namespace, the
 *    administrator sees them in the bid queue and can download them.
 *
 * It pins the modules, the server→tRPC→storage-route wiring, the schema and the
 * forward-only migration/journal entry.
 */

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");

/** Strip comments so negative substring assertions test code, not prose. */
const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

const docs = read("./bidDocuments.ts");
const docsCode = stripComments(docs);
const deadlines = read("./deadlines.ts");
const deadlinesCode = stripComments(deadlines);
const routers = read("../../routers.ts");
const coreIndex = read("../../_core/index.ts");
const storageRoutes = read("../../_core/localStorageRoutes.ts");
const component = readFileSync(new URL("../../../client/src/components/AdminTenderBid.tsx", import.meta.url), "utf8");
const customerComponent = readFileSync(new URL("../../../client/src/components/CustomerTenderBid.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../../../client/src/components/admin-tender.css", import.meta.url), "utf8");
const navigation = readFileSync(new URL("../../../client/src/admin-navigation.ts", import.meta.url), "utf8");
const app = readFileSync(new URL("../../../client/src/App.tsx", import.meta.url), "utf8");
const schema = readFileSync(new URL("../../../drizzle/schema.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../../../drizzle/0132_tender_bid_documents.sql", import.meta.url), "utf8");
const journal = JSON.parse(readFileSync(new URL("../../../drizzle/meta/_journal.json", import.meta.url), "utf8"));

describe("Tender Bid Stage 10 — the bid-document catalogue", () => {
  it("offers exactly the four owner-supplied PDF categories", () => {
    expect(TENDER_BID_DOCUMENT_TYPES).toEqual(["proposal", "company_license", "bank_statement", "other"]);
    expect(TENDER_BID_DOCUMENT_LABELS).toEqual({
      proposal: "Proposal report",
      company_license: "Company licence",
      bank_statement: "Company bank statement",
      other: "Other document",
    });
    expect(TENDER_BID_DOCUMENT_CATALOGUE.map((entry) => entry.value)).toEqual([...TENDER_BID_DOCUMENT_TYPES]);
    expect(tenderBidDocumentLabel("nonsense")).toBe("Document");
  });

  it("accepts PDF only, bounded, measured from the bytes and never the declared type", () => {
    expect(TENDER_BID_DOCUMENT_MIME).toBe("application/pdf");
    expect(TENDER_BID_DOCUMENT_MAX_BYTES).toBe(25_000_000);
    expect(detectTenderBidDocumentMime(Buffer.from("%PDF-1.7 ..."))).toBe("application/pdf");
    expect(detectTenderBidDocumentMime(Buffer.from("PK\u0003\u0004 not a pdf"))).toBeNull();
    expect(docs).toContain('if (!detectTenderBidDocumentMime(input.content)) throw new Error("The file is not a valid PDF document");');
    expect(docs).toContain('if (declared !== TENDER_BID_DOCUMENT_MIME) throw new Error("Only PDF documents are accepted");');
    expect(docs).toContain('crypto.createHash("sha256")');
  });

  it("validates a real PDF upload and rejects anything else", () => {
    const pdf = Buffer.from("%PDF-1.4 hello");
    const ok = validateTenderBidDocumentUpload({ fileName: "proposal.pdf", declaredMimeType: "application/pdf", sizeBytes: pdf.length, content: pdf });
    expect(ok.mimeType).toBe("application/pdf");
    expect(ok.sha256).toHaveLength(64);
    expect(() => validateTenderBidDocumentUpload({ fileName: "x.pdf", declaredMimeType: "application/pdf", sizeBytes: 3, content: Buffer.from("abc") })).toThrow();
    expect(() => validateTenderBidDocumentUpload({ fileName: "x.pdf", declaredMimeType: "image/png", sizeBytes: pdf.length, content: pdf })).toThrow();
    expect(() => validateTenderBidDocumentUpload({ fileName: "x.pdf", declaredMimeType: "application/pdf", sizeBytes: 0, content: Buffer.alloc(0) })).toThrow();
  });

  it("mints a private, per-bid storage key and recognises only its own keys", () => {
    const key = tenderBidDocumentStorageKey(42, "proposal report.pdf");
    expect(key.startsWith("tender-bid-documents/42/")).toBe(true);
    expect(key.endsWith("-proposal_report.pdf")).toBe(true);
    expect(isValidTenderBidDocumentStorageKey(key, 42)).toBe(true);
    expect(isValidTenderBidDocumentStorageKey(key, 43)).toBe(false);
    expect(isValidTenderBidDocumentStorageKey("settlement-evidence/x", 42)).toBe(false);
  });
});

describe("Tender Bid Stage 10 — bid documents stay optional and are stored + shown", () => {
  it("registers a document only for the customer's own bid and re-validates the stored bytes", () => {
    expect(docs).toContain("export async function getCustomerTenderBid");
    expect(docs).toContain("if (!bid || Number(bid.userId) !== Number(userId)) throw new Error(\"This bid does not belong to you.\");");
    expect(docs).toContain("if (!isValidTenderBidDocumentStorageKey(storageKey, bidId)) throw new Error(\"Invalid document storage key.\");");
    expect(docs).toContain("const stored = await readStorageObject(storageKey);");
    expect(docs).toContain("validateTenderBidDocumentUpload({");
  });

  it("records a bid event and alerts the administrators after the document lands", () => {
    expect(docs).toContain('type: "document_added",');
    expect(docs).toContain("await notifyAdminsOfBidDocument(");
    expect(docs).toContain('createNotification(admin.id, "Tender bid document"');
  });

  it("lists a customer's documents and maps a page of bids' documents for the queue", () => {
    expect(docs).toContain("export async function listTenderBidDocumentsForCustomer");
    expect(docs).toContain("export async function mapTenderBidDocuments");
    expect(docs).toContain("storageUrl: `/storage/${row.storageKey}`");
  });

  it("exposes a download guard that fails closed to the owner or an administrator only", () => {
    expect(docs).toContain("export async function getTenderBidDocumentAccess");
    expect(docs).toContain("if (rows.length !== 1) return null;");
    expect(storageRoutes).toContain('import { getTenderBidDocumentAccess } from "../modules/tender/bidDocuments";');
    expect(storageRoutes).toContain('} else if (key.startsWith("tender-bid-documents/")) {');
    expect(storageRoutes).toContain('if (!document || (user.role !== "admin" && Number(document.userId) !== Number(user.id))) {');
  });

  it("keeps the queue reading documents but never blocks the bid on them", () => {
    expect(docsCode).not.toContain("throw new Error(\"Documents are required");
    // The bid module lists the queue with its documents attached.
    const bidding = read("./bidding.ts");
    expect(bidding).toContain('import { mapTenderBidDocuments, type TenderBidDocumentView } from "./bidDocuments";');
    expect(bidding).toContain("documents: TenderBidDocumentView[];");
    expect(bidding).toContain("const documentsByBid = await mapTenderBidDocuments(ids);");
  });
});

describe("Tender Bid Stage 10 — the two-phase PDF upload routes", () => {
  it("prepares an upload only for the customer's own bid, PDF and size checked", () => {
    expect(coreIndex).toContain('import { TENDER_BID_DOCUMENT_MAX_BYTES, TENDER_BID_DOCUMENT_MIME, getCustomerTenderBid, isValidTenderBidDocumentStorageKey, tenderBidDocumentStorageKey, validateTenderBidDocumentUpload } from "../modules/tender/bidDocuments";');
    expect(coreIndex).toContain('app.post("/api/tender/bid-documents/prepare-upload", async (req, res) => {');
    expect(coreIndex).toContain("if (!(await getCustomerTenderBid(user.id, bidId))) return res.status(404).json({ error: \"Bid not found\" });");
    expect(coreIndex).toContain("const key = tenderBidDocumentStorageKey(bidId, fileName);");
  });

  it("writes the raw bytes with the strong validator and rate limiting before the JSON parser", () => {
    expect(coreIndex).toContain('app.put("/api/tender/bid-documents/upload", tenderBidDocumentUploadRateLimit, express.raw({ type: "*/*", limit: "30mb" }), async (req, res) => {');
    expect(coreIndex).toContain("const validated = validateTenderBidDocumentUpload({ fileName: match[3], declaredMimeType: mimeType, sizeBytes: req.body.length, content: req.body });");
    expect(coreIndex).toContain("await writeStorageObject(key, req.body, validated.mimeType);");
    expect(coreIndex).toContain('const tenderBidDocumentPrepareUploadRateLimit = createAuthRateLimiter({');
    expect(coreIndex).toContain('if (req.method === "POST" && req.path === "/api/tender/bid-documents/prepare-upload") {');
  });
});

describe("Tender Bid Stage 10 — the deadline extension follows the Auto Wizard template", () => {
  it("persists the window and extension under stable keys with safe defaults", () => {
    expect(TENDER_DEADLINE_SETTING_KEYS).toEqual({
      windowDays: "tender.deadline.windowDays",
      extendDays: "tender.deadline.extendDays",
    });
    expect(deadlines).toContain("TENDER_DEADLINE_DEFAULT_WINDOW_DAYS = 14;");
    expect(deadlines).toContain("TENDER_DEADLINE_DEFAULT_EXTEND_DAYS = 30;");
    expect(TENDER_DEADLINE_DEFAULT_WINDOW_DAYS).toBe(14);
    expect(TENDER_DEADLINE_DEFAULT_EXTEND_DAYS).toBe(30);
    expect(deadlines).toContain('import { getAppSetting, getDb, setAppSetting } from "../../db";');
  });

  it("touches only the expiring window and only still-biddable tenders", () => {
    expect(deadlines).toContain("function isExpiringSoon(");
    expect(deadlines).toContain("function isExtendable(");
    expect(deadlines).toContain('return status !== "awarded" && status !== "closed";');
    expect(deadlines).toContain("gte(tenders.bidCloseAt, startedAt),");
    expect(deadlines).toContain("lte(tenders.bidCloseAt, windowUpper),");
  });

  it("captures the original source date as an override so ingestion and reverts behave", () => {
    expect(deadlines).toContain("const overrides = readTenderOverrides(row.overridesJson);");
    expect(deadlines).toContain('if (!Object.prototype.hasOwnProperty.call(overrides, "bidCloseAt")) {');
    expect(deadlines).toContain("nextOverrides.bidCloseAt = previousClose.toISOString();");
    expect(deadlines).toContain("const nextClose = new Date(previousClose.getTime() + extendMs);");
  });

  it("locks rows, batches by id and audits the settings change and the run", () => {
    expect(deadlines).toContain('.for("update")');
    expect(deadlines).toContain("gt(tenders.id, lastId),");
    expect(deadlines).toContain("TENDER_DEADLINE_BATCH_SIZE = 200;");
    expect(deadlines).toContain('action: "tender_deadline_settings",');
    expect(deadlines).toContain('action: "tender_deadline_extension_run",');
    expect(deadlinesCode).not.toContain("Math.random");
  });
});

describe("Tender Bid Stage 10 — server wiring", () => {
  it("exposes the customer document catalogue, listing and registration, all protected", () => {
    expect(routers).toContain('import { TENDER_BID_DOCUMENT_CATALOGUE, TENDER_BID_DOCUMENT_TYPES, addTenderBidDocument, listTenderBidDocumentsForCustomer } from "./modules/tender/bidDocuments";');
    expect(routers).toContain("documentTypes: protectedProcedure.query(() => TENDER_BID_DOCUMENT_CATALOGUE)");
    expect(routers).toContain("documents: protectedProcedure.query(({ ctx }) => listTenderBidDocumentsForCustomer(ctx.user.id))");
    expect(routers).toContain("documentType: z.enum(TENDER_BID_DOCUMENT_TYPES),");
    expect(routers).toContain("mutation(({ ctx, input }) => addTenderBidDocument(ctx.user.id, input))");
  });

  it("exposes the admin deadline report, settings and run, all admin-gated", () => {
    expect(routers).toContain('import { extendTenderDeadlines, getTenderDeadlineReport, updateTenderDeadlineSettings } from "./modules/tender/deadlines";');
    expect(routers).toContain("tenderDeadlines: router({");
    expect(routers).toContain("report: adminProcedure.query(() => getTenderDeadlineReport())");
    expect(routers).toContain("mutation(({ ctx, input }) => updateTenderDeadlineSettings(ctx.user.id, input))");
    expect(routers).toContain("mutation(({ ctx, input }) => extendTenderDeadlines(ctx.user.id, input))");
    const block = routers.slice(routers.indexOf("tenderDeadlines: router({"), routers.indexOf("tenderApiKeys: router({"));
    expect(block).toContain("adminProcedure");
    expect(block).not.toContain("publicProcedure");
    expect(block).not.toContain("protectedProcedure");
  });
});

describe("Tender Bid Stage 10 — schema and forward-only migration", () => {
  it("adds a tender_bid_documents table keyed to the bid, with a unique storage key", () => {
    expect(schema).toContain('export const tenderBidDocuments = mysqlTable("tender_bid_documents"');
    expect(schema).toContain('storageKey: varchar("storageKey", { length: 512 }).notNull()');
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS `tender_bid_documents`");
    expect(migration).toContain("UNIQUE KEY `tender_bid_documents_storage_uq`");
  });

  it("registers a hash-verified journal entry", () => {
    const tags = (journal.entries as Array<{ tag: string }>).map((entry) => entry.tag);
    expect(tags).toContain("0132_tender_bid_documents");
  });
});

describe("Tender Bid Stage 10 — customer console uploader", () => {
  it("renders an optional, PDF-only uploader on a placed bid", () => {
    expect(customerComponent).toContain("function BidDocumentsPanel({ bidId }: { bidId: number }) {");
    expect(customerComponent).toContain("trpc.customer.tender.documentTypes.useQuery");
    expect(customerComponent).toContain("trpc.customer.tender.addDocument.useMutation");
    expect(customerComponent).toContain('accept="application/pdf,.pdf"');
    expect(customerComponent).toContain("Optional");
  });

  it("uploads through the two-phase route and registers the metadata", () => {
    expect(customerComponent).toContain('fetch("/api/tender/bid-documents/prepare-upload"');
    expect(customerComponent).toContain("await addDocument.mutateAsync({ bidId, documentType, storageKey: meta.storageKey, fileName: file.name });");
    expect(customerComponent).toContain("Only PDF files are accepted.");
  });
});

describe("Tender Bid Stage 10 — admin console documents and deadlines", () => {
  it("renders each bid's documents with a download link in the queue", () => {
    expect(component).toContain("documents: TenderBidDocument[];");
    expect(component).toContain("bid.documents.map((document) => (");
    expect(component).toContain("href={document.storageUrl}");
    expect(component).toContain("download={document.fileName}");
  });

  it("exposes the Tender Deadlines surface reading the report and running the extension", () => {
    expect(component).toContain("export function AdminTenderDeadlines");
    expect(component).toContain("trpc.adminOperations.tenderDeadlines.report.useQuery");
    expect(component).toContain("trpc.adminOperations.tenderDeadlines.updateSettings.useMutation");
    expect(component).toContain("trpc.adminOperations.tenderDeadlines.run.useMutation");
    expect(component).toContain("Enter an administrator reason of at least 3 characters.");
  });
});

describe("Tender Bid Stage 10 — navigation, render wiring and styles", () => {
  it("registers the Tender Deadlines destination in the admin nav registry", () => {
    expect(navigation).toContain('target: "tenderDeadlines"');
    expect(navigation).toContain('label: "Tender Deadlines"');
  });

  it("lazy-loads, whitelists and renders the console", () => {
    expect(app).toContain('import("@/components/AdminTenderBid").then((module) => ({ default: module.AdminTenderDeadlines }))');
    expect(app).toContain('"tenderAutoWizard","tenderDeadlines"');
    expect(app).toContain('section==="tenderDeadlines"&&');
  });

  it("themes the deadline stats and the document list on the portal tokens", () => {
    expect(css).toContain(".tb-deadline-stats");
    expect(css).toContain(".tb-admin-doc-list");
    expect(css).toContain(".tb-admin-doc-link");
  });
});
