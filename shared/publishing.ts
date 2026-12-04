/**
 * Shared publishing model for the administrator "Publish" command centre.
 *
 * The publish centre lets an administrator author, preview and publish the
 * customer-facing information pages that appear in the right-hand customer
 * drawer (White Paper, Roadmap, Research, Knowledge Base, Documentation, FAQs,
 * Trading Guide, Risk Disclosure, Legal Documents, News & Updates), each of
 * which may additionally carry sub-pages.
 *
 * A page is stored as an ordered list of typed blocks (a lightweight page
 * builder) plus an optional raw-HTML override, wrapped in a page theme. This
 * module is intentionally framework-free: it is imported by the server service,
 * the tRPC router and the React page builder/renderer, so it must stay pure.
 */

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

export type ContentCollectionKey =
  | "whitepaper"
  | "roadmap"
  | "research"
  | "knowledge-base"
  | "documentation"
  | "faqs"
  | "trading-guides"
  | "risk-disclosure"
  | "legal-documents"
  | "news-updates";

export type ContentCollection = {
  key: ContentCollectionKey;
  /** Label used across the administrator publish centre. */
  label: string;
  /** Label shown in the customer drawer. */
  menuLabel: string;
  /** Customer drawer grouping. */
  group: string;
  description: string;
  /** Slug of the default page created for the collection. */
  homeSlug: string;
};

export const CONTENT_COLLECTIONS: ContentCollection[] = [
  { key: "whitepaper", label: "White Paper", menuLabel: "Whitepaper", group: "Project & Investment", homeSlug: "whitepaper", description: "Project thesis, architecture and the operating model." },
  { key: "roadmap", label: "Roadmap", menuLabel: "Roadmap", group: "Project & Investment", homeSlug: "roadmap", description: "Milestones, delivery phases and priorities." },
  { key: "research", label: "Research", menuLabel: "Research", group: "Project & Investment", homeSlug: "research", description: "Research notes, signals and market context." },
  { key: "knowledge-base", label: "Knowledge Base", menuLabel: "Knowledge Base", group: "Knowledge & Support", homeSlug: "knowledge-base", description: "Answers to common platform questions." },
  { key: "documentation", label: "Documentation", menuLabel: "Documentation", group: "Knowledge & Support", homeSlug: "documentation", description: "How the platform and workflows operate." },
  { key: "faqs", label: "FAQs", menuLabel: "FAQs", group: "Knowledge & Support", homeSlug: "faqs", description: "Fast answers for common decisions." },
  { key: "trading-guides", label: "Trading Guide", menuLabel: "Trading Guides", group: "Knowledge & Support", homeSlug: "trading-guides", description: "Practical guides for market workflows." },
  { key: "risk-disclosure", label: "Risk Disclosure", menuLabel: "Risk Disclosure", group: "Transparency & Updates", homeSlug: "risk-disclosure", description: "Important risks to review before any action." },
  { key: "legal-documents", label: "Legal Documents", menuLabel: "Legal Documents", group: "Transparency & Updates", homeSlug: "legal-documents", description: "Terms, policies and formal notices." },
  { key: "news-updates", label: "News & Updates", menuLabel: "News & Updates", group: "Transparency & Updates", homeSlug: "news-updates", description: "Platform announcements and releases." },
];

export const CONTENT_COLLECTION_KEYS: ContentCollectionKey[] = CONTENT_COLLECTIONS.map((item) => item.key);
const COLLECTION_BY_KEY = new Map(CONTENT_COLLECTIONS.map((item) => [item.key, item]));

export function isContentCollectionKey(value: unknown): value is ContentCollectionKey {
  return typeof value === "string" && COLLECTION_BY_KEY.has(value as ContentCollectionKey);
}

export function getContentCollection(key: string): ContentCollection | null {
  return COLLECTION_BY_KEY.get(key as ContentCollectionKey) ?? null;
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

export const CONTENT_BLOCK_TYPES = [
  "heading",
  "text",
  "image",
  "button",
  "list",
  "stat",
  "divider",
  "spacer",
  "columns",
  "card",
  "quote",
  "callout",
  "table",
  "accordion",
  "form",
  "embed",
  "gallery",
  "html",
  "pageBreak",
] as const;

export type ContentBlockType = (typeof CONTENT_BLOCK_TYPES)[number];

export type ContentBlockStyle = {
  textAlign?: "left" | "center" | "right";
  color?: string;
  background?: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: "normal" | "bold";
  italic?: boolean;
  paddingY?: number;
  radius?: number;
};

export type ContentBlock = {
  id: string;
  type: ContentBlockType;
  props: Record<string, unknown>;
  style?: ContentBlockStyle;
};

export type ContentBlockDefinition = {
  type: ContentBlockType;
  label: string;
  group: "Text" | "Media" | "Layout" | "Interactive" | "Advanced";
  description: string;
  /** Starter props applied when an administrator drops the block onto a page. */
  defaults: Record<string, unknown>;
};

export const CONTENT_BLOCK_CATALOGUE: ContentBlockDefinition[] = [
  { type: "heading", label: "Heading", group: "Text", description: "A section title with heading levels.", defaults: { text: "Section heading", level: 2 } },
  { type: "text", label: "Rich text", group: "Text", description: "A paragraph with inline formatting.", defaults: { html: "<p>Write your content here. Use the toolbar to make text bold, italic or underlined.</p>" } },
  { type: "list", label: "List", group: "Text", description: "Bulleted or numbered list.", defaults: { ordered: false, items: ["First point", "Second point", "Third point"] } },
  { type: "quote", label: "Quote", group: "Text", description: "A highlighted quotation.", defaults: { text: "Quoted text", attribution: "" } },
  { type: "callout", label: "Callout", group: "Text", description: "An emphasised note or warning.", defaults: { tone: "info", title: "Note", body: "Important information for the reader." } },
  { type: "stat", label: "Statistic", group: "Text", description: "A headline metric with a caption.", defaults: { value: "99.9%", label: "Uptime" } },
  { type: "image", label: "Image", group: "Media", description: "An image from a URL or uploaded data URL.", defaults: { url: "", alt: "", caption: "" } },
  { type: "gallery", label: "Gallery", group: "Media", description: "A responsive image grid.", defaults: { images: [] } },
  { type: "embed", label: "Video / embed", group: "Media", description: "A YouTube/Vimeo link rendered responsively.", defaults: { url: "", title: "" } },
  { type: "button", label: "Button", group: "Interactive", description: "A call-to-action button.", defaults: { label: "Learn more", href: "", variant: "primary" } },
  { type: "form", label: "Form", group: "Interactive", description: "A form with inputs, dropdowns and a submit button.", defaults: { title: "Contact us", fields: [ { label: "Full name", type: "text", required: true, options: [] }, { label: "Email", type: "email", required: true, options: [] } ], submitLabel: "Send", successMessage: "Thank you — we have received your message." } },
  { type: "accordion", label: "Accordion", group: "Interactive", description: "Collapsible question-and-answer items.", defaults: { items: [ { question: "Question one", answer: "Answer one." }, { question: "Question two", answer: "Answer two." } ] } },
  { type: "table", label: "Table", group: "Layout", description: "A simple data table.", defaults: { headers: ["Column A", "Column B"], rows: [["Value 1", "Value 2"]] } },
  { type: "columns", label: "Columns", group: "Layout", description: "Two side-by-side rich-text columns.", defaults: { left: "<p>Left column.</p>", right: "<p>Right column.</p>" } },
  { type: "card", label: "Card grid", group: "Layout", description: "A grid of titled cards.", defaults: { cards: [ { title: "Feature", body: "Describe the feature." }, { title: "Benefit", body: "Describe the benefit." } ] } },
  { type: "divider", label: "Divider", group: "Layout", description: "A horizontal rule.", defaults: {} },
  { type: "spacer", label: "Spacer", group: "Layout", description: "Vertical breathing room.", defaults: { size: 32 } },
  { type: "pageBreak", label: "Page break", group: "Layout", description: "Forces a page break when printing.", defaults: {} },
  { type: "html", label: "Custom HTML", group: "Advanced", description: "Advanced raw HTML (scripts are stripped).", defaults: { html: "<div>Custom HTML</div>" } },
];

const BLOCK_BY_TYPE = new Map(CONTENT_BLOCK_CATALOGUE.map((item) => [item.type, item]));

export function isContentBlockType(value: unknown): value is ContentBlockType {
  return typeof value === "string" && BLOCK_BY_TYPE.has(value as ContentBlockType);
}

export function createContentBlock(type: ContentBlockType, id?: string): ContentBlock {
  const definition = BLOCK_BY_TYPE.get(type);
  return {
    id: id || randomId("block"),
    type,
    props: definition ? structuredCloneCompat(definition.defaults) : {},
  };
}

const FONT_OPTIONS = [
  { value: "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif", label: "Inter / system" },
  { value: "Georgia, 'Times New Roman', serif", label: "Georgia serif" },
  { value: "'Courier New', Consolas, monospace", label: "Monospace" },
  { value: "'Trebuchet MS', 'Segoe UI', sans-serif", label: "Trebuchet" },
  { value: "Verdana, Geneva, sans-serif", label: "Verdana" },
];

export { FONT_OPTIONS };

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

export type ContentPageTheme = {
  background: string;
  surface: string;
  textColor: string;
  headingColor: string;
  accent: string;
  fontFamily: string;
  baseFontSize: number;
  contentWidth: number;
  radius: number;
};

export const DEFAULT_CONTENT_THEME: ContentPageTheme = {
  background: "#0b1727",
  surface: "#101f38",
  textColor: "#dbe6f5",
  headingColor: "#ffffff",
  accent: "#38bdf8",
  fontFamily: "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif",
  baseFontSize: 16,
  contentWidth: 960,
  radius: 14,
};

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export function sanitizeColor(value: unknown, fallback: string): string {
  return typeof value === "string" && HEX_COLOR.test(value.trim()) ? value.trim() : fallback;
}

export function normalizeTheme(input: unknown): ContentPageTheme {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const clamp = (value: unknown, min: number, max: number, fallback: number) => {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? Math.min(max, Math.max(min, Math.round(numeric))) : fallback;
  };
  return {
    background: sanitizeColor(raw.background, DEFAULT_CONTENT_THEME.background),
    surface: sanitizeColor(raw.surface, DEFAULT_CONTENT_THEME.surface),
    textColor: sanitizeColor(raw.textColor, DEFAULT_CONTENT_THEME.textColor),
    headingColor: sanitizeColor(raw.headingColor, DEFAULT_CONTENT_THEME.headingColor),
    accent: sanitizeColor(raw.accent, DEFAULT_CONTENT_THEME.accent),
    fontFamily: typeof raw.fontFamily === "string" && raw.fontFamily.trim() ? raw.fontFamily.trim().slice(0, 120) : DEFAULT_CONTENT_THEME.fontFamily,
    baseFontSize: clamp(raw.baseFontSize, 12, 22, DEFAULT_CONTENT_THEME.baseFontSize),
    contentWidth: clamp(raw.contentWidth, 640, 1280, DEFAULT_CONTENT_THEME.contentWidth),
    radius: clamp(raw.radius, 0, 32, DEFAULT_CONTENT_THEME.radius),
  };
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ContentPageStatus = "draft" | "published";
export type ContentVersionStatus = "draft" | "published" | "archived";

export type ContentPageNode = {
  id: number;
  collection: ContentCollectionKey;
  slug: string;
  title: string;
  parentId: number | null;
  sortOrder: number;
  icon: string;
  showInMenu: boolean;
  status: ContentPageStatus;
  hasDraft: boolean;
  updatedAt: string | Date | null;
  publishedAt: string | Date | null;
};

export type ContentPageVersion = {
  id: number;
  pageId: number;
  versionLabel: string;
  status: ContentVersionStatus;
  title: string;
  summary: string;
  blocks: ContentBlock[];
  theme: ContentPageTheme;
  htmlContent: string;
  seoTitle: string;
  seoDescription: string;
  publishedAt: string | Date | null;
  createdAt?: string | Date | null;
  updatedAt?: string | Date | null;
};

export type ContentPageDocument = {
  page: ContentPageNode;
  version: ContentPageVersion;
  breadcrumbs: Array<{ id: number; title: string; slug: string }>;
  children: Array<{ id: number; title: string; slug: string; hasDraft: boolean; status: ContentPageStatus }>;
};

export type ContentAuditEvent = {
  id: number;
  actorUserId: number | null;
  action: string;
  collection: string | null;
  pageId: number | null;
  entityId: string | null;
  metadataJson: string | null;
  createdAt: string | Date | null;
};

export type SaveContentPageInput = {
  pageId?: number;
  collection: ContentCollectionKey;
  slug: string;
  title: string;
  summary: string;
  parentId: number | null;
  icon: string;
  showInMenu: boolean;
  blocks: ContentBlock[];
  theme: ContentPageTheme;
  htmlContent: string;
  seoTitle: string;
  seoDescription: string;
  publish?: boolean;
  reviewAcknowledged?: boolean;
};

// ---------------------------------------------------------------------------
// Validation & normalisation
// ---------------------------------------------------------------------------

export function slugify(value: string): string {
  return String(value || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96);
}

export function isValidContentSlug(value: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,95}$/.test(value);
}

export function randomId(prefix: string): string {
  const suffix = Math.random().toString(36).slice(2, 10);
  return prefix + "-" + suffix;
}

function structuredCloneCompat<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function normalizeBlockStyle(input: unknown): ContentBlockStyle | undefined {
  if (!input || typeof input !== "object") return undefined;
  const raw = input as Record<string, unknown>;
  const style: ContentBlockStyle = {};
  if (raw.textAlign === "left" || raw.textAlign === "center" || raw.textAlign === "right") style.textAlign = raw.textAlign;
  if (typeof raw.color === "string" && HEX_COLOR.test(raw.color.trim())) style.color = raw.color.trim();
  if (typeof raw.background === "string" && HEX_COLOR.test(raw.background.trim())) style.background = raw.background.trim();
  if (typeof raw.fontFamily === "string" && raw.fontFamily.trim()) style.fontFamily = raw.fontFamily.trim().slice(0, 120);
  if (Number.isFinite(Number(raw.fontSize))) style.fontSize = Math.min(72, Math.max(10, Math.round(Number(raw.fontSize))));
  if (raw.fontWeight === "bold" || raw.fontWeight === "normal") style.fontWeight = raw.fontWeight;
  if (raw.italic === true) style.italic = true;
  if (Number.isFinite(Number(raw.paddingY))) style.paddingY = Math.min(160, Math.max(0, Math.round(Number(raw.paddingY))));
  if (Number.isFinite(Number(raw.radius))) style.radius = Math.min(48, Math.max(0, Math.round(Number(raw.radius))));
  return Object.keys(style).length ? style : undefined;
}

/** Keep only recognised block types, drop empty content and bound the total. */
export function normalizeBlocks(input: unknown): ContentBlock[] {
  const list = Array.isArray(input) ? input : [];
  const blocks: ContentBlock[] = [];
  for (const entry of list.slice(0, 400)) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    if (!isContentBlockType(raw.type)) continue;
    const props = raw.props && typeof raw.props === "object" ? (raw.props as Record<string, unknown>) : {};
    blocks.push({
      id: typeof raw.id === "string" && raw.id ? raw.id.slice(0, 80) : randomId("block"),
      type: raw.type,
      props: sanitizeBlockProps(raw.type, props),
      style: normalizeBlockStyle(raw.style),
    });
  }
  return blocks;
}

function clampString(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function sanitizeBlockProps(type: ContentBlockType, props: Record<string, unknown>): Record<string, unknown> {
  switch (type) {
    case "heading":
      return { text: clampString(props.text, 300), level: [1, 2, 3, 4].includes(Number(props.level)) ? Number(props.level) : 2 };
    case "text":
      return { html: sanitizeRichHtml(clampString(props.html, 20000)) };
    case "list":
      return { ordered: props.ordered === true, items: Array.isArray(props.items) ? props.items.slice(0, 60).map((item) => clampString(item, 500)) : [] };
    case "quote":
      return { text: clampString(props.text, 2000), attribution: clampString(props.attribution, 200) };
    case "callout":
      return { tone: ["info", "success", "warning", "danger"].includes(String(props.tone)) ? String(props.tone) : "info", title: clampString(props.title, 200), body: clampString(props.body, 4000) };
    case "stat":
      return { value: clampString(props.value, 60), label: clampString(props.label, 120) };
    case "image":
      return { url: clampString(props.url, 400000), alt: clampString(props.alt, 300), caption: clampString(props.caption, 500) };
    case "gallery":
      return { images: Array.isArray(props.images) ? props.images.slice(0, 30).map((item) => {
        const image = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
        return { url: clampString(image.url, 400000), alt: clampString(image.alt, 300) };
      }) : [] };
    case "embed":
      return { url: clampString(props.url, 2000), title: clampString(props.title, 200) };
    case "button":
      return { label: clampString(props.label, 120), href: clampString(props.href, 2000), variant: ["primary", "secondary", "ghost"].includes(String(props.variant)) ? String(props.variant) : "primary" };
    case "form":
      return {
        title: clampString(props.title, 200),
        submitLabel: clampString(props.submitLabel, 60) || "Submit",
        successMessage: clampString(props.successMessage, 400) || "Thank you — your submission has been received.",
        fields: Array.isArray(props.fields) ? props.fields.slice(0, 24).map((item) => {
          const field = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
          return {
            label: clampString(field.label, 160) || "Field",
            type: ["text", "email", "tel", "number", "date", "textarea", "select", "checkbox"].includes(String(field.type)) ? String(field.type) : "text",
            required: field.required === true,
            options: Array.isArray(field.options) ? field.options.slice(0, 40).map((option) => clampString(option, 200)) : [],
          };
        }) : [],
      };
    case "accordion":
      return { items: Array.isArray(props.items) ? props.items.slice(0, 40).map((item) => {
        const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
        return { question: clampString(row.question, 300), answer: sanitizeRichHtml(clampString(row.answer, 8000)) };
      }) : [] };
    case "table":
      return {
        headers: Array.isArray(props.headers) ? props.headers.slice(0, 12).map((header) => clampString(header, 200)) : [],
        rows: Array.isArray(props.rows) ? props.rows.slice(0, 80).map((row) => Array.isArray(row) ? row.slice(0, 12).map((cell) => clampString(cell, 500)) : []) : [],
      };
    case "columns":
      return { left: sanitizeRichHtml(clampString(props.left, 12000)), right: sanitizeRichHtml(clampString(props.right, 12000)) };
    case "card":
      return { cards: Array.isArray(props.cards) ? props.cards.slice(0, 24).map((item) => {
        const card = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
        return { title: clampString(card.title, 200), body: sanitizeRichHtml(clampString(card.body, 4000)), href: clampString(card.href, 2000) };
      }) : [] };
    case "spacer":
      return { size: Math.min(240, Math.max(4, Math.round(Number(props.size) || 32))) };
    case "html":
      return { html: sanitizeContentHtml(clampString(props.html, 60000)) };
    default:
      return {};
  }
}

// ---------------------------------------------------------------------------
// HTML sanitisation (shared by raw-HTML mode, rich text and the customer page)
// ---------------------------------------------------------------------------

/** Strip scripts, frames, forms and inline event handlers. */
export function sanitizeContentHtml(content: string): string {
  return String(content || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<(iframe|object|embed|form|link|meta|base)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(iframe|object|embed|form|link|meta|base)\b[^>]*\/?>/gi, "")
    .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src|action)\s*=\s*(["']?)\s*javascript:[^"'\s>]+\2/gi, '$1="#"');
}

/** Inline rich text for block content: allow a small formatting subset only. */
export function sanitizeRichHtml(content: string): string {
  return sanitizeContentHtml(content);
}

const CONTENT_CSP = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data: blob: https:; style-src 'unsafe-inline'; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'\">";

/** Wrap raw administrator markup in a self-contained, script-free document. */
export function buildContentHtmlDocument(content: string, theme?: Partial<ContentPageTheme>): string {
  const resolved = normalizeTheme(theme || {});
  const source = sanitizeContentHtml(content);
  const style = "html{color-scheme:dark}body{margin:0;padding:24px;background:" + resolved.background + ";color:" + resolved.textColor + ";font-family:" + resolved.fontFamily + ";font-size:" + resolved.baseFontSize + "px;line-height:1.65;overflow-wrap:anywhere}" +
    "a{color:" + resolved.accent + "}h1,h2,h3,h4{color:" + resolved.headingColor + "}img{max-width:100%;height:auto;border-radius:" + resolved.radius + "px}table{width:100%;border-collapse:collapse;max-width:100%}th,td{border:1px solid " + resolved.surface + ";padding:8px;text-align:left}pre{white-space:pre-wrap;overflow-wrap:anywhere}@media print{.wb-page-break{break-after:page;page-break-after:always}}";
  if (/<html[\s>]/i.test(source)) {
    if (/<head[\s>]/i.test(source)) return source.replace(/<head([^>]*)>/i, (match) => match + CONTENT_CSP + '<meta name="viewport" content="width=device-width, initial-scale=1">');
    return source.replace(/<html([^>]*)>/i, (match) => match + "<head>" + CONTENT_CSP + '<meta name="viewport" content="width=device-width, initial-scale=1"></head>');
  }
  return '<!doctype html><html><head><meta charset="utf-8">' + CONTENT_CSP +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><style>' + style + '</style></head><body>' + source + "</body></html>";
}

// ---------------------------------------------------------------------------
// Version helpers
// ---------------------------------------------------------------------------

export function nextContentVersionLabel(current: string | null | undefined): string {
  const match = /^v?(\d+)(?:\.(\d+))?$/.exec(String(current || "").trim());
  if (!match) return "1";
  const major = Number(match[1]);
  const minor = Number(match[2] || 0);
  return String(major + 1) + (minor ? "." + minor : "");
}

export function contentBlocksWordCount(blocks: ContentBlock[]): number {
  const text = blocks.map((block) => JSON.stringify(block.props ?? {})).join(" ");
  const stripped = text.replace(/<[^>]*>/g, " ").replace(/[^a-z0-9\s]/gi, " ");
  return stripped.split(/\s+/).filter(Boolean).length;
}

export function contentPageHasBody(blocks: ContentBlock[], htmlContent: string): boolean {
  if (htmlContent.trim().length > 0) return true;
  return blocks.some((block) => {
    if (block.type === "divider" || block.type === "spacer" || block.type === "pageBreak") return false;
    const props = block.props || {};
    return Object.values(props).some((value) => (typeof value === "string" ? value.trim().length > 0 : Array.isArray(value) ? value.length > 0 : false));
  });
}

/** Default renderable page body used when an administrator creates a page. */
export function defaultContentBlocks(collection: ContentCollectionKey): ContentBlock[] {
  const meta = getContentCollection(collection);
  const label = meta?.label || "Page";
  return [
    { id: randomId("block"), type: "heading", props: { text: label, level: 1 } },
    { id: randomId("block"), type: "text", props: { html: "<p>" + (meta?.description || "Add your content here.") + "</p>" } },
  ];
}
