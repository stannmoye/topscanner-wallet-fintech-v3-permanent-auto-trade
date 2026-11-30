import crypto from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { createNotification, getDb } from "../../db";
import { tenderBidDocuments, tenderBidEvents, tenderBids, tenders, users } from "../../../drizzle/schema";
import { readStorageObject } from "../../storage";

/**
 * Tender Bid — customer bid documents (follow-up).
 *
 * When a customer commits to (or has committed to) a tender, they may attach
 * supporting documents to their own bid: a proposal report, the company licence,
 * a company bank statement, or anything else. The documents are **optional** —
 * a customer who does not yet have one can commit anyway and add it later, so
 * nothing about uploading ever blocks the bid.
 *
 * Only PDFs are accepted. The declared type is not trusted: the bytes are
 * re-validated (magic-byte `%PDF-` prefix) both when they land in storage and
 * again when the row is registered, and a SHA-256 is computed server-side. The
 * bytes live in the private `tender-bid-documents` storage namespace, readable
 * only by the owning customer and by administrators; the metadata row here lets
 * the administrator desk list each bid's documents and download them.
 */

/** The fixed document categories the customer chooses from. */
export const TENDER_BID_DOCUMENT_TYPES = ["proposal", "company_license", "bank_statement", "other"] as const;
export type TenderBidDocumentType = typeof TENDER_BID_DOCUMENT_TYPES[number];

export const TENDER_BID_DOCUMENT_LABELS: Record<TenderBidDocumentType, string> = {
  proposal: "Proposal report",
  company_license: "Company licence",
  bank_statement: "Company bank statement",
  other: "Other document",
};

/** The customer-facing catalogue, in display order. */
export const TENDER_BID_DOCUMENT_CATALOGUE: ReadonlyArray<{ value: TenderBidDocumentType; label: string }> =
  TENDER_BID_DOCUMENT_TYPES.map((value) => ({ value, label: TENDER_BID_DOCUMENT_LABELS[value] }));

/** Every accepted document is a PDF. */
export const TENDER_BID_DOCUMENT_MIME = "application/pdf";

/** Maximum size of one document (25 MB), matching the settlement-evidence ceiling. */
export const TENDER_BID_DOCUMENT_MAX_BYTES = 25_000_000;

/** Upper bound on the rows read in one listing request. */
export const TENDER_BID_DOCUMENT_MAX_ROWS = 1_000;

export function isTenderBidDocumentType(value: unknown): value is TenderBidDocumentType {
  return typeof value === "string" && (TENDER_BID_DOCUMENT_TYPES as readonly string[]).includes(value);
}

export function tenderBidDocumentLabel(value: unknown): string {
  return isTenderBidDocumentType(value) ? TENDER_BID_DOCUMENT_LABELS[value] : "Document";
}

export function sanitizeTenderBidDocumentFilename(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "_").slice(-120) || "document";
}

/** The private storage key for one bid document: `tender-bid-documents/<bidId>/<nonce>-<name>`. */
export function tenderBidDocumentStorageKey(bidId: number, filename: string, nonce = crypto.randomBytes(24).toString("hex")): string {
  if (!Number.isSafeInteger(bidId) || bidId < 1 || !/^[a-f0-9]{48}$/.test(nonce)) throw new Error("Invalid tender bid document storage identity");
  return `tender-bid-documents/${bidId}/${nonce}-${sanitizeTenderBidDocumentFilename(filename)}`;
}

export function isValidTenderBidDocumentStorageKey(value: string, bidId?: number): boolean {
  const bidPart = bidId === undefined ? "[1-9][0-9]*" : String(bidId);
  return new RegExp(`^tender-bid-documents/${bidPart}/[a-f0-9]{48}-[A-Za-z0-9._-]{1,120}$`).test(value);
}

/** Only a real PDF is accepted — detected from the `%PDF-` magic bytes, never the declared type. */
export function detectTenderBidDocumentMime(buffer: Buffer): typeof TENDER_BID_DOCUMENT_MIME | null {
  return buffer.subarray(0, 5).toString("ascii") === "%PDF-" ? TENDER_BID_DOCUMENT_MIME : null;
}

/** Validate a bid-document upload: PDF only, bounded size, and the bytes must actually be a PDF. */
export function validateTenderBidDocumentUpload(input: {
  fileName: string;
  declaredMimeType: string;
  sizeBytes: number;
  content: Buffer;
}): { mimeType: typeof TENDER_BID_DOCUMENT_MIME; sha256: string } {
  const fileName = input.fileName.trim();
  if (!fileName || fileName.length > 255 || /[\x00-\x1f\x7f]/.test(fileName)) throw new Error("Invalid document filename");
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > TENDER_BID_DOCUMENT_MAX_BYTES) throw new Error("The document exceeds the maximum allowed size");
  if (!Buffer.isBuffer(input.content) || input.content.length !== input.sizeBytes || input.content.length < 1) throw new Error("Document content is missing or has an invalid size");
  const declared = input.declaredMimeType.trim().toLowerCase().split(";", 1)[0];
  if (declared !== TENDER_BID_DOCUMENT_MIME) throw new Error("Only PDF documents are accepted");
  if (!detectTenderBidDocumentMime(input.content)) throw new Error("The file is not a valid PDF document");
  return { mimeType: TENDER_BID_DOCUMENT_MIME, sha256: crypto.createHash("sha256").update(input.content).digest("hex") };
}

export type TenderBidDocumentView = {
  id: number;
  bidId: number;
  tenderId: number;
  documentType: TenderBidDocumentType;
  documentLabel: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  /** Private, session-gated download URL. */
  storageUrl: string;
  uploadedAt: string;
};

type DocumentRow = typeof tenderBidDocuments.$inferSelect;

function toView(row: DocumentRow): TenderBidDocumentView {
  return {
    id: Number(row.id),
    bidId: Number(row.bidId),
    tenderId: Number(row.tenderId),
    documentType: (isTenderBidDocumentType(row.documentType) ? row.documentType : "other") as TenderBidDocumentType,
    documentLabel: tenderBidDocumentLabel(row.documentType),
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: Number(row.sizeBytes),
    sha256: row.sha256,
    storageUrl: `/storage/${row.storageKey}`,
    uploadedAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : new Date(row.createdAt).toISOString(),
  };
}

/**
 * The bid a customer is attaching to, provided it belongs to them. Fails closed
 * (returns null) so the preparation route cannot mint a key for someone else's
 * bid.
 */
export async function getCustomerTenderBid(userId: number, bidId: number): Promise<{ id: number; tenderId: number; userId: number } | null> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  if (!Number.isSafeInteger(bidId) || bidId < 1) return null;
  const row = (await db.select({ id: tenderBids.id, tenderId: tenderBids.tenderId, userId: tenderBids.userId })
    .from(tenderBids)
    .where(and(eq(tenderBids.id, bidId), eq(tenderBids.userId, userId)))
    .limit(1))[0];
  return row ? { id: Number(row.id), tenderId: Number(row.tenderId), userId: Number(row.userId) } : null;
}

// Best-effort, post-commit administrator alert so a new document is noticed in
// the desk even before the bid is re-opened.
async function notifyAdminsOfBidDocument(bidId: number, tenderId: number, customerId: number, label: string, fileName: string, sizeBytes: number) {
  try {
    const db = await getDb();
    if (!db) return;
    const [customer, tender] = await Promise.all([
      db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, customerId)).limit(1),
      db.select({ title: tenders.title }).from(tenders).where(eq(tenders.id, tenderId)).limit(1),
    ]);
    const body = `${customer[0]?.name || "A customer"} (${customer[0]?.email || "no email on file"}) attached a ${label.toLowerCase()} to tender bid #${bidId} on “${tender[0]?.title || "a tender"}”. File: ${fileName} (${Math.max(1, Math.round(sizeBytes / 1024)).toLocaleString()} KB). Open the Tender Bids queue to download it.`;
    const admins = await db.select({ id: users.id }).from(users).where(eq(users.role, "admin")).limit(500);
    const results = await Promise.allSettled(admins.map((admin) => createNotification(admin.id, "Tender bid document", body, {
      eventKey: `tender-bid-document:${bidId}:${fileName}:admin:${admin.id}`,
      category: "transaction",
      priority: "normal",
      href: "/admin",
    })));
    if (results.some((result) => result.status === "rejected")) console.error("[Notifications] One or more admin bid-document notices failed after commit.");
  } catch (error) {
    console.error("[Notifications] Admin bid-document notices failed after commit:", error instanceof Error ? error.name : "UnknownError");
  }
}

/**
 * Register a document the customer has already uploaded to the private store.
 *
 * The row is created only after the bid is confirmed to belong to the customer,
 * the storage key is confirmed to be scoped to that bid, and the stored bytes
 * are re-read and re-validated as a real PDF (so the DB metadata can never drift
 * from the bytes, and a non-PDF that slipped past the client cannot be
 * registered). Records a `document_added` bid event and alerts the administrators.
 */
export async function addTenderBidDocument(
  userId: number,
  input: { bidId: number; documentType: string; storageKey: string; fileName: string },
): Promise<TenderBidDocumentView> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const bidId = Number(input.bidId);
  if (!Number.isSafeInteger(bidId) || bidId <= 0) throw new Error("Select a bid to attach documents to.");
  if (!isTenderBidDocumentType(input.documentType)) throw new Error("Select a valid document type.");
  const fileName = String(input.fileName || "").trim();
  if (!fileName || fileName.length > 255 || /[\x00-\x1f\x7f]/.test(fileName)) throw new Error("Invalid document filename.");
  const storageKey = String(input.storageKey || "");
  if (!isValidTenderBidDocumentStorageKey(storageKey, bidId)) throw new Error("Invalid document storage key.");

  // Ownership: the bid must belong to this customer.
  const bid = (await db.select({ id: tenderBids.id, tenderId: tenderBids.tenderId, userId: tenderBids.userId })
    .from(tenderBids).where(eq(tenderBids.id, bidId)).limit(1))[0];
  if (!bid || Number(bid.userId) !== Number(userId)) throw new Error("This bid does not belong to you.");

  // A storage key identifies exactly one private object.
  const existing = (await db.select({ id: tenderBidDocuments.id }).from(tenderBidDocuments)
    .where(eq(tenderBidDocuments.storageKey, storageKey)).limit(1))[0];
  if (existing) throw new Error("This document has already been registered.");

  // Re-read the stored bytes and validate them (real PDF, bounded size, sha256).
  const stored = await readStorageObject(storageKey);
  const validated = validateTenderBidDocumentUpload({
    fileName,
    declaredMimeType: stored.contentType || TENDER_BID_DOCUMENT_MIME,
    sizeBytes: stored.buffer.length,
    content: stored.buffer,
  });

  const inserted = await db.insert(tenderBidDocuments).values({
    bidId,
    tenderId: Number(bid.tenderId),
    userId,
    documentType: input.documentType,
    fileName: fileName.slice(0, 255),
    mimeType: validated.mimeType,
    sizeBytes: stored.buffer.length,
    storageKey: storageKey.slice(0, 512),
    sha256: validated.sha256,
  });
  const id = Number(inserted[0].insertId);

  try {
    await db.insert(tenderBidEvents).values({
      bidId,
      type: "document_added",
      payloadJson: JSON.stringify({
        documentId: id,
        documentType: input.documentType,
        fileName,
        sizeBytes: stored.buffer.length,
        sha256: validated.sha256,
      }),
    });
  } catch (error) {
    console.error("[Tender] Bid-document event write failed:", error instanceof Error ? error.name : "UnknownError");
  }

  await notifyAdminsOfBidDocument(bidId, Number(bid.tenderId), userId, tenderBidDocumentLabel(input.documentType), fileName, stored.buffer.length);

  return {
    id,
    bidId,
    tenderId: Number(bid.tenderId),
    documentType: input.documentType,
    documentLabel: tenderBidDocumentLabel(input.documentType),
    fileName,
    mimeType: validated.mimeType,
    sizeBytes: stored.buffer.length,
    sha256: validated.sha256,
    storageUrl: `/storage/${storageKey}`,
    uploadedAt: new Date().toISOString(),
  };
}

/** Every document the customer has attached, newest first. */
export async function listTenderBidDocumentsForCustomer(userId: number): Promise<TenderBidDocumentView[]> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select().from(tenderBidDocuments)
    .where(eq(tenderBidDocuments.userId, userId))
    .orderBy(desc(tenderBidDocuments.createdAt), desc(tenderBidDocuments.id))
    .limit(TENDER_BID_DOCUMENT_MAX_ROWS);
  return rows.map(toView);
}

/** The documents for a page of bids, keyed by bid id, for the administrator queue. */
export async function mapTenderBidDocuments(bidIds: number[]): Promise<Map<number, TenderBidDocumentView[]>> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const map = new Map<number, TenderBidDocumentView[]>();
  const ids = bidIds.filter((id) => Number.isSafeInteger(id) && id > 0);
  if (!ids.length) return map;
  const rows = await db.select().from(tenderBidDocuments)
    .where(inArray(tenderBidDocuments.bidId, ids))
    .orderBy(desc(tenderBidDocuments.createdAt), desc(tenderBidDocuments.id));
  for (const row of rows) {
    const list = map.get(Number(row.bidId)) ?? [];
    list.push(toView(row));
    map.set(Number(row.bidId), list);
  }
  return map;
}

/** Resolve the owner of a private bid-document object for the `/storage` guard. */
export async function getTenderBidDocumentAccess(storageKey: string): Promise<{ userId: number; bidId: number } | null> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select({ userId: tenderBidDocuments.userId, bidId: tenderBidDocuments.bidId })
    .from(tenderBidDocuments)
    .where(eq(tenderBidDocuments.storageKey, storageKey));
  // Fail closed if duplicate claims ever exist; never pick an arbitrary owner.
  if (rows.length !== 1) return null;
  return { userId: Number(rows[0].userId), bidId: Number(rows[0].bidId) };
}
