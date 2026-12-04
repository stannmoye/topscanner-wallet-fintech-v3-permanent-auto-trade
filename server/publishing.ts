/**
 * Administrator "Publish" command centre — server service.
 *
 * Customers reach the information pages through the right-hand customer drawer
 * (White Paper, Roadmap, Research, Knowledge Base, Documentation, FAQs, Trading
 * Guide, Risk Disclosure, Legal Documents, News & Updates). This module owns the
 * database-backed authoring workflow: draft/publish versioning, the sub-page
 * tree, the append-only audit trail and the published-only reads the customer
 * workspace performs.
 */
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { contentAuditEvents, contentPageVersions, contentPages } from "../drizzle/schema";
import {
  CONTENT_COLLECTION_KEYS,
  contentPageHasBody,
  defaultContentBlocks,
  getContentCollection,
  isContentCollectionKey,
  isValidContentSlug,
  nextContentVersionLabel,
  normalizeBlocks,
  normalizeTheme,
  slugify,
  type ContentBlock,
  type ContentAuditEvent,
  type ContentCollectionKey,
  type ContentPageDocument,
  type ContentPageNode,
  type ContentPageTheme,
  type ContentPageVersion,
  type SaveContentPageInput,
} from "../shared/publishing";
import { getDb, getRawDbPool } from "./db";

// ---------------------------------------------------------------------------
// Schema (defensive, memoized)
// ---------------------------------------------------------------------------

const CREATE_PAGES_SQL = `CREATE TABLE IF NOT EXISTS content_pages (
  id int NOT NULL AUTO_INCREMENT,
  collection varchar(40) NOT NULL,
  slug varchar(96) NOT NULL,
  title varchar(200) NOT NULL,
  parentId int NULL,
  sortOrder int NOT NULL DEFAULT 0,
  icon varchar(40) NOT NULL DEFAULT '',
  showInMenu tinyint(1) NOT NULL DEFAULT 1,
  status enum('draft','published') NOT NULL DEFAULT 'draft',
  currentVersionId int NULL,
  createdBy int NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY content_pages_collection_slug_unique (collection, slug),
  KEY content_pages_collection_order_idx (collection, parentId, sortOrder)
) ENGINE=InnoDB`;

const CREATE_VERSIONS_SQL = `CREATE TABLE IF NOT EXISTS content_page_versions (
  id int NOT NULL AUTO_INCREMENT,
  pageId int NOT NULL,
  versionLabel varchar(40) NOT NULL,
  status enum('draft','published','archived') NOT NULL DEFAULT 'draft',
  title varchar(200) NOT NULL,
  summary text NULL,
  blocksJson longtext NOT NULL,
  themeJson text NOT NULL,
  htmlContent longtext NULL,
  seoTitle varchar(200) NOT NULL DEFAULT '',
  seoDescription text NULL,
  createdBy int NULL,
  publishedBy int NULL,
  publishedAt timestamp NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY content_page_versions_page_status_idx (pageId, status)
) ENGINE=InnoDB`;

const CREATE_AUDIT_SQL = `CREATE TABLE IF NOT EXISTS content_audit_events (
  id int NOT NULL AUTO_INCREMENT,
  actorUserId int NULL,
  action varchar(80) NOT NULL,
  collection varchar(40) NULL,
  pageId int NULL,
  entityId varchar(80) NULL,
  metadataJson text NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY content_audit_events_action_idx (collection, createdAt)
) ENGINE=InnoDB`;

let contentSchemaReady: Promise<void> | null = null;

/** Idempotently ensure the publish tables exist and the ten collections are seeded (memoized). */
export function ensureContentPublishingSchema(): Promise<void> {
  if (contentSchemaReady) return contentSchemaReady;
  contentSchemaReady = (async () => {
    try {
      if (!process.env.DATABASE_URL) return;
      const pool = await getRawDbPool();
      if (!pool) return;
      await pool.query(CREATE_PAGES_SQL);
      await pool.query(CREATE_VERSIONS_SQL);
      await pool.query(CREATE_AUDIT_SQL);
      await seedDefaultContentPages();
      console.log("[Publishing] Ensured content publishing schema.");
    } catch (error) {
      contentSchemaReady = null;
      console.error("[Publishing] Failed to ensure schema:", error instanceof Error ? error.message : "UnknownError");
    }
  })();
  return contentSchemaReady;
}

async function requireDb() {
  await ensureContentPublishingSchema();
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Content publishing is temporarily unavailable." });
  return db;
}

/**
 * Create one draft home page per collection the first time the schema is
 * provisioned, so the publish centre always has a ready starting point for all
 * ten customer-drawer menus without overwriting anything an administrator has
 * already created.
 */
async function seedDefaultContentPages(): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const existing = await db.select({ collection: contentPages.collection }).from(contentPages);
  const present = new Set(existing.map((row) => row.collection));
  const missing = CONTENT_COLLECTION_KEYS.filter((key) => !present.has(key));
  if (!missing.length) return;
  for (const key of missing) {
    const meta = getContentCollection(key);
    if (!meta) continue;
    const result = await db.insert(contentPages).values({
      collection: key,
      slug: meta.homeSlug,
      title: meta.label,
      parentId: null,
      sortOrder: 0,
      icon: "",
      showInMenu: true,
      status: "draft",
    });
    const pageId = Number(result[0].insertId);
    await db.insert(contentPageVersions).values({
      pageId,
      versionLabel: "draft",
      status: "draft",
      title: meta.label,
      summary: meta.description,
      blocksJson: JSON.stringify(defaultContentBlocks(key)),
      themeJson: JSON.stringify(normalizeTheme({})),
      htmlContent: "",
      seoTitle: meta.label,
      seoDescription: meta.description,
    });
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function cleanText(value: unknown, maxLength: number): string {
  return String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, maxLength);
}

function parseBlocks(value: string | null | undefined): ContentBlock[] {
  try {
    return normalizeBlocks(JSON.parse(value || "[]"));
  } catch {
    return [];
  }
}

function parseTheme(value: string | null | undefined): ContentPageTheme {
  try {
    return normalizeTheme(JSON.parse(value || "{}"));
  } catch {
    return normalizeTheme({});
  }
}

function asPageNode(row: typeof contentPages.$inferSelect, hasDraft: boolean): ContentPageNode {
  return {
    id: row.id,
    collection: row.collection as ContentCollectionKey,
    slug: row.slug,
    title: row.title,
    parentId: row.parentId,
    sortOrder: row.sortOrder,
    icon: row.icon,
    showInMenu: Boolean(row.showInMenu),
    status: row.status as ContentPageNode["status"],
    hasDraft,
    updatedAt: row.updatedAt,
    publishedAt: null,
  };
}

function asVersion(row: typeof contentPageVersions.$inferSelect): ContentPageVersion {
  return {
    id: row.id,
    pageId: row.pageId,
    versionLabel: row.versionLabel,
    status: row.status as ContentPageVersion["status"],
    title: row.title,
    summary: row.summary || "",
    blocks: parseBlocks(row.blocksJson),
    theme: parseTheme(row.themeJson),
    htmlContent: row.htmlContent || "",
    seoTitle: row.seoTitle || "",
    seoDescription: row.seoDescription || "",
    publishedAt: row.publishedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
// The drizzle transaction handle is threaded through helpers purely to run
// inserts/updates inside the caller's transaction; a loose type keeps the
// helper reusable for both the pool and a transaction.
async function logAudit(
  db: any,
  entry: { actorUserId: number | null; action: string; collection?: string | null; pageId?: number | null; entityId?: string | null; metadata?: Record<string, unknown> },
) {
  if (!db) return;
  await db.insert(contentAuditEvents).values({
    actorUserId: entry.actorUserId,
    action: entry.action,
    collection: entry.collection ?? null,
    pageId: entry.pageId ?? null,
    entityId: entry.entityId ?? null,
    metadataJson: entry.metadata ? JSON.stringify(entry.metadata) : null,
  });
}

// ---------------------------------------------------------------------------
// Administrator reads
// ---------------------------------------------------------------------------

export async function listAdminContentState(collection: ContentCollectionKey) {
  const db = await requireDb();
  const pageRows = await db.select().from(contentPages)
    .where(eq(contentPages.collection, collection))
    .orderBy(asc(contentPages.parentId), asc(contentPages.sortOrder), asc(contentPages.id));
  const pageIds = pageRows.map((row) => row.id);
  const draftPageIds = new Set<number>();
  const publishedAtByPage = new Map<number, Date | null>();
  if (pageIds.length) {
    const versions = await db.select({ pageId: contentPageVersions.pageId, status: contentPageVersions.status, publishedAt: contentPageVersions.publishedAt })
      .from(contentPageVersions).where(inArray(contentPageVersions.pageId, pageIds));
    for (const version of versions) {
      if (version.status === "draft") draftPageIds.add(version.pageId);
      if (version.status === "published") publishedAtByPage.set(version.pageId, version.publishedAt);
    }
  }
  const pages = pageRows.map((row) => ({ ...asPageNode(row, draftPageIds.has(row.id)), publishedAt: publishedAtByPage.get(row.id) ?? null }));
  const audit = await db.select().from(contentAuditEvents)
    .where(eq(contentAuditEvents.collection, collection))
    .orderBy(desc(contentAuditEvents.createdAt), desc(contentAuditEvents.id)).limit(30);
  return { collection, pages, audit: audit.map(asAuditEvent) };
}

function asAuditEvent(row: typeof contentAuditEvents.$inferSelect): ContentAuditEvent {
  return {
    id: row.id,
    actorUserId: row.actorUserId,
    action: row.action,
    collection: row.collection,
    pageId: row.pageId,
    entityId: row.entityId,
    metadataJson: row.metadataJson,
    createdAt: row.createdAt,
  };
}

export async function getAdminContentPage(pageId: number) {
  const db = await requireDb();
  const page = (await db.select().from(contentPages).where(eq(contentPages.id, pageId)).limit(1))[0];
  if (!page) throw new TRPCError({ code: "NOT_FOUND", message: "That page no longer exists. Refresh the publish centre." });
  const versions = await db.select().from(contentPageVersions).where(eq(contentPageVersions.pageId, pageId))
    .orderBy(desc(contentPageVersions.updatedAt), desc(contentPageVersions.id));
  const draft = versions.find((row) => row.status === "draft");
  const published = versions.find((row) => row.status === "published");
  const children = await db.select().from(contentPages).where(and(eq(contentPages.collection, page.collection), eq(contentPages.parentId, pageId)))
    .orderBy(asc(contentPages.sortOrder), asc(contentPages.id));
  return {
    page: asPageNode(page, Boolean(draft)),
    draft: draft ? asVersion(draft) : null,
    published: published ? asVersion(published) : null,
    versions: versions.filter((row) => row.status !== "draft").map(asVersion),
    children: children.map((row) => ({ id: row.id, title: row.title, slug: row.slug, status: row.status as ContentPageNode["status"], parentId: row.parentId, sortOrder: row.sortOrder })),
  };
}

export async function listContentAudit(collection?: ContentCollectionKey) {
  const db = await requireDb();
  const rows = collection
    ? await db.select().from(contentAuditEvents).where(eq(contentAuditEvents.collection, collection)).orderBy(desc(contentAuditEvents.createdAt), desc(contentAuditEvents.id)).limit(60)
    : await db.select().from(contentAuditEvents).orderBy(desc(contentAuditEvents.createdAt), desc(contentAuditEvents.id)).limit(60);
  return rows.map(asAuditEvent);
}

// ---------------------------------------------------------------------------
// Administrator writes
// ---------------------------------------------------------------------------

function normalizeSaveInput(input: SaveContentPageInput) {
  if (!isContentCollectionKey(input.collection)) throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown publish collection." });
  const title = cleanText(input.title, 200);
  if (title.length < 2) throw new TRPCError({ code: "BAD_REQUEST", message: "Give the page a title of at least two characters." });
  const slug = slugify(input.slug || title);
  if (!isValidContentSlug(slug)) throw new TRPCError({ code: "BAD_REQUEST", message: "The page key must use lowercase letters, numbers and hyphens." });
  const blocks = normalizeBlocks(input.blocks);
  const htmlContent = cleanText(input.htmlContent, 60000);
  const summary = cleanText(input.summary, 500);
  const seoTitle = cleanText(input.seoTitle, 200);
  const seoDescription = cleanText(input.seoDescription, 320);
  return { title, slug, blocks, htmlContent, summary, seoTitle, seoDescription, theme: normalizeTheme(input.theme), icon: cleanText(input.icon, 40), showInMenu: input.showInMenu !== false, parentId: input.parentId ?? null };
}

/**
 * Create or update a page identity and upsert its single mutable draft version.
 * Pass `publish: true` (with `reviewAcknowledged`) to immediately publish the
 * saved state — the same review gate used by the Publish button.
 */
export async function saveContentPageDraft(adminId: number, input: SaveContentPageInput) {
  const db = await requireDb();
  const normalized = normalizeSaveInput(input);
  const now = new Date();
  return db.transaction(async (tx) => {
    let pageId = input.pageId ?? 0;
    if (pageId) {
      const existing = (await tx.select().from(contentPages).where(eq(contentPages.id, pageId)).limit(1).for("update"))[0];
      if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "That page no longer exists. Refresh the publish centre." });
      if (existing.collection !== input.collection) throw new TRPCError({ code: "BAD_REQUEST", message: "A page cannot change its publish collection." });
      const duplicate = (await tx.select({ id: contentPages.id }).from(contentPages)
        .where(and(eq(contentPages.collection, input.collection), eq(contentPages.slug, normalized.slug))).limit(1))[0];
      if (duplicate && duplicate.id !== pageId) throw new TRPCError({ code: "CONFLICT", message: "Another page in this collection already uses that key." });
      await tx.update(contentPages).set({
        slug: normalized.slug,
        title: normalized.title,
        parentId: normalized.parentId,
        icon: normalized.icon,
        showInMenu: normalized.showInMenu,
      }).where(eq(contentPages.id, pageId));
    } else {
      const duplicate = (await tx.select({ id: contentPages.id }).from(contentPages)
        .where(and(eq(contentPages.collection, input.collection), eq(contentPages.slug, normalized.slug))).limit(1))[0];
      if (duplicate) throw new TRPCError({ code: "CONFLICT", message: "A page with that key already exists in this collection." });
      const siblings = await tx.select({ sortOrder: contentPages.sortOrder }).from(contentPages)
        .where(eq(contentPages.collection, input.collection));
      const nextOrder = siblings.reduce((max, row) => Math.max(max, row.sortOrder), -1) + 1;
      const inserted = await tx.insert(contentPages).values({
        collection: input.collection,
        slug: normalized.slug,
        title: normalized.title,
        parentId: normalized.parentId,
        sortOrder: nextOrder,
        icon: normalized.icon,
        showInMenu: normalized.showInMenu,
        status: "draft",
        createdBy: adminId,
      });
      pageId = Number(inserted[0].insertId);
    }

    await tx.select({ id: contentPages.id }).from(contentPages).where(eq(contentPages.id, pageId)).for("update");
    const draft = (await tx.select().from(contentPageVersions)
      .where(and(eq(contentPageVersions.pageId, pageId), eq(contentPageVersions.status, "draft"))).limit(1).for("update"))[0];
    const versionValues = {
      title: normalized.title,
      summary: normalized.summary,
      blocksJson: JSON.stringify(normalized.blocks),
      themeJson: JSON.stringify(normalized.theme),
      htmlContent: normalized.htmlContent,
      seoTitle: normalized.seoTitle || normalized.title,
      seoDescription: normalized.seoDescription || normalized.summary,
    };
    if (draft) {
      await tx.update(contentPageVersions).set(versionValues).where(eq(contentPageVersions.id, draft.id));
    } else {
      await tx.insert(contentPageVersions).values({ pageId, versionLabel: "draft", status: "draft", createdBy: adminId, ...versionValues });
    }

    await logAudit(tx as unknown as Awaited<ReturnType<typeof getDb>>, { actorUserId: adminId, action: "page.draft.saved", collection: input.collection, pageId, entityId: String(pageId), metadata: { blockCount: normalized.blocks.length, htmlLength: normalized.htmlContent.length } });

    if (input.publish) {
      await publishContentPageInternal(tx, adminId, pageId, Boolean(input.reviewAcknowledged));
    }
    return { success: true, pageId };
  });
}

type TxLike = Parameters<Parameters<NonNullable<Awaited<ReturnType<typeof getDb>>>["transaction"]>[0]>[0];

async function publishContentPageInternal(tx: TxLike, adminId: number, pageId: number, reviewAcknowledged: boolean) {
  if (!reviewAcknowledged) throw new TRPCError({ code: "BAD_REQUEST", message: "Confirm the publication review before publishing." });
  const page = (await tx.select().from(contentPages).where(eq(contentPages.id, pageId)).limit(1).for("update"))[0];
  if (!page) throw new TRPCError({ code: "NOT_FOUND", message: "That page no longer exists." });
  const draft = (await tx.select().from(contentPageVersions)
    .where(and(eq(contentPageVersions.pageId, pageId), eq(contentPageVersions.status, "draft"))).limit(1).for("update"))[0];
  if (!draft) throw new TRPCError({ code: "BAD_REQUEST", message: "There is no draft to publish. Save the page first." });
  const blocks = parseBlocks(draft.blocksJson);
  if (draft.title.trim().length < 2 || !contentPageHasBody(blocks, draft.htmlContent || "")) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Add a title and page content before publishing." });
  }
  const latest = (await tx.select({ versionLabel: contentPageVersions.versionLabel }).from(contentPageVersions)
    .where(and(eq(contentPageVersions.pageId, pageId), inArray(contentPageVersions.status, ["published", "archived"])))
    .orderBy(desc(contentPageVersions.publishedAt), desc(contentPageVersions.id)).limit(1))[0];
  const nextLabel = nextContentVersionLabel(latest?.versionLabel);
  const now = new Date();
  await tx.update(contentPageVersions).set({ status: "archived" }).where(and(eq(contentPageVersions.pageId, pageId), eq(contentPageVersions.status, "published")));
  await tx.update(contentPageVersions).set({ status: "published", versionLabel: nextLabel, publishedAt: now, publishedBy: adminId })
    .where(eq(contentPageVersions.id, draft.id));
  await tx.update(contentPages).set({ status: "published", currentVersionId: draft.id }).where(eq(contentPages.id, pageId));
  await logAudit(tx as unknown as Awaited<ReturnType<typeof getDb>>, { actorUserId: adminId, action: "page.published", collection: page.collection, pageId, entityId: String(pageId), metadata: { versionLabel: nextLabel, blockCount: blocks.length } });
  return { versionLabel: nextLabel, publishedAt: now };
}

export async function publishContentPage(adminId: number, pageId: number, reviewAcknowledged: boolean) {
  const db = await requireDb();
  return db.transaction((tx) => publishContentPageInternal(tx, adminId, pageId, reviewAcknowledged));
}

export async function unpublishContentPage(adminId: number, pageId: number) {
  const db = await requireDb();
  return db.transaction(async (tx) => {
    const page = (await tx.select().from(contentPages).where(eq(contentPages.id, pageId)).limit(1).for("update"))[0];
    if (!page) throw new TRPCError({ code: "NOT_FOUND", message: "That page no longer exists." });
    await tx.update(contentPages).set({ status: "draft" }).where(eq(contentPages.id, pageId));
    await logAudit(tx as unknown as Awaited<ReturnType<typeof getDb>>, { actorUserId: adminId, action: "page.unpublished", collection: page.collection, pageId, entityId: String(pageId) });
    return { success: true };
  });
}

export async function deleteContentPage(adminId: number, pageId: number) {
  const db = await requireDb();
  return db.transaction(async (tx) => {
    const page = (await tx.select().from(contentPages).where(eq(contentPages.id, pageId)).limit(1).for("update"))[0];
    if (!page) throw new TRPCError({ code: "NOT_FOUND", message: "That page no longer exists." });
    const remaining = await tx.select({ id: contentPages.id }).from(contentPages).where(eq(contentPages.collection, page.collection));
    if (remaining.length <= 1) throw new TRPCError({ code: "BAD_REQUEST", message: "A collection must keep at least one page." });
    // Detach any sub-pages so they survive their parent's removal.
    await tx.update(contentPages).set({ parentId: null }).where(eq(contentPages.parentId, pageId));
    await tx.delete(contentPageVersions).where(eq(contentPageVersions.pageId, pageId));
    await tx.delete(contentPages).where(eq(contentPages.id, pageId));
    await logAudit(tx as unknown as Awaited<ReturnType<typeof getDb>>, { actorUserId: adminId, action: "page.deleted", collection: page.collection, pageId, entityId: String(pageId), metadata: { slug: page.slug } });
    return { success: true };
  });
}

export async function reorderContentPages(adminId: number, collection: ContentCollectionKey, order: Array<{ id: number; parentId: number | null; sortOrder: number }>) {
  const db = await requireDb();
  if (!isContentCollectionKey(collection)) throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown publish collection." });
  return db.transaction(async (tx) => {
    for (const row of order.slice(0, 500)) {
      await tx.update(contentPages)
        .set({ parentId: row.parentId ?? null, sortOrder: Number.isFinite(row.sortOrder) ? row.sortOrder : 0 })
        .where(and(eq(contentPages.id, row.id), eq(contentPages.collection, collection)));
    }
    await logAudit(tx as unknown as Awaited<ReturnType<typeof getDb>>, { actorUserId: adminId, action: "pages.reordered", collection, metadata: { count: order.length } });
    return { success: true };
  });
}

// ---------------------------------------------------------------------------
// Customer reads (published only)
// ---------------------------------------------------------------------------

function asCustomerNode(page: typeof contentPages.$inferSelect, hasDraft: boolean): ContentPageNode {
  return asPageNode(page, hasDraft);
}

/**
 * The published page tree for a collection plus the default page a customer
 * sees when they open the matching drawer entry. Sub-pages let a collection
 * grow without adding new customer-drawer entries.
 */
export async function getCustomerContentCollection(collection: ContentCollectionKey) {
  const db = await requireDb();
  if (!isContentCollectionKey(collection)) throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown content collection." });
  const publishedPages = await db.select().from(contentPages)
    .where(and(eq(contentPages.collection, collection), eq(contentPages.status, "published")))
    .orderBy(asc(contentPages.parentId), asc(contentPages.sortOrder), asc(contentPages.id));
  if (!publishedPages.length) return { collection, pages: [] as ContentPageNode[], defaultPage: null as ContentPageDocument | null };

  const pageIds = publishedPages.map((row) => row.id);
  const versions = await db.select().from(contentPageVersions)
    .where(and(inArray(contentPageVersions.pageId, pageIds), eq(contentPageVersions.status, "published")));
  const versionByPage = new Map(versions.map((row) => [row.pageId, row]));

  const nodes = publishedPages.map((row) => asCustomerNode(row, false));
  const meta = getContentCollection(collection);
  const homeSlug = meta?.homeSlug || collection;
  const defaultRow = publishedPages.find((row) => row.parentId === null && row.slug === homeSlug)
    || publishedPages.find((row) => row.parentId === null)
    || publishedPages[0];
  const defaultVersion = versionByPage.get(defaultRow.id);
  const defaultPage: ContentPageDocument | null = defaultVersion ? {
    page: asCustomerNode(defaultRow, false),
    version: asVersion(defaultVersion),
    breadcrumbs: [],
    children: buildChildSummaries(publishedPages, defaultRow.id),
  } : null;
  return { collection, pages: nodes, defaultPage };
}

/** One published page by collection + slug, with breadcrumbs and its sub-pages. */
export async function getCustomerContentPage(collection: ContentCollectionKey, slug: string): Promise<ContentPageDocument | null> {
  const db = await requireDb();
  if (!isContentCollectionKey(collection)) throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown content collection." });
  const page = (await db.select().from(contentPages)
    .where(and(eq(contentPages.collection, collection), eq(contentPages.slug, slug), eq(contentPages.status, "published"))).limit(1))[0];
  if (!page) return null;
  const version = (await db.select().from(contentPageVersions)
    .where(and(eq(contentPageVersions.pageId, page.id), eq(contentPageVersions.status, "published"))).limit(1))[0];
  if (!version) return null;
  const breadcrumbs: Array<{ id: number; title: string; slug: string }> = [];
  let parentId = page.parentId;
  let guard = 0;
  while (parentId && guard < 12) {
    const parent = (await db.select().from(contentPages).where(eq(contentPages.id, parentId)).limit(1))[0];
    if (!parent) break;
    breadcrumbs.unshift({ id: parent.id, title: parent.title, slug: parent.slug });
    parentId = parent.parentId;
    guard += 1;
  }
  const siblings = await db.select().from(contentPages)
    .where(and(eq(contentPages.collection, collection), eq(contentPages.parentId, page.id), eq(contentPages.status, "published")))
    .orderBy(asc(contentPages.sortOrder), asc(contentPages.id));
  return {
    page: asCustomerNode(page, false),
    version: asVersion(version),
    breadcrumbs,
    children: siblings.map((row) => ({ id: row.id, title: row.title, slug: row.slug, hasDraft: false, status: "published" as const })),
  };
}

function buildChildSummaries(pages: Array<typeof contentPages.$inferSelect>, parentId: number) {
  return pages.filter((row) => row.parentId === parentId)
    .map((row) => ({ id: row.id, title: row.title, slug: row.slug, hasDraft: false, status: "published" as const }));
}
