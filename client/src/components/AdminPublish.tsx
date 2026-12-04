import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle,
  BadgeCheck,
  Bold,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Eye,
  EyeOff,
  FileClock,
  GripVertical,
  Heading2,
  Image as ImageIcon,
  Italic,
  LayoutTemplate,
  ListTree,
  LoaderCircle,
  Monitor,
  Palette,
  Plus,
  Rocket,
  Save,
  Smartphone,
  Tablet,
  Trash2,
  Underline,
  Upload,
  X,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  CONTENT_BLOCK_CATALOGUE,
  DEFAULT_CONTENT_THEME,
  FONT_OPTIONS,
  contentBlocksWordCount,
  createContentBlock,
  getContentCollection,
  slugify,
  type ContentBlock,
  type ContentBlockType,
  type ContentCollectionKey,
  type ContentPageNode,
  type ContentPageTheme,
  type ContentPageVersion,
} from "@shared/publishing";
import { ContentPageRenderer } from "@/components/ContentPageRenderer";
import "./publish-center.css";

// ---------------------------------------------------------------------------
// Local editor model
// ---------------------------------------------------------------------------

type DraftState = {
  pageId: number | null;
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
  /** UI-only: which body the administrator is editing. */
  mode: "blocks" | "html";
};

const BLOCK_GROUPS: Array<{ group: string; icon: ReactNode }> = [
  { group: "Text", icon: <Heading2 size={14} /> },
  { group: "Media", icon: <ImageIcon size={14} /> },
  { group: "Layout", icon: <LayoutTemplate size={14} /> },
  { group: "Interactive", icon: <LayoutTemplate size={14} /> },
  { group: "Advanced", icon: <Code2 size={14} /> },
];

function blankDraft(collection: ContentCollectionKey): DraftState {
  const meta = getContentCollection(collection);
  return {
    pageId: null,
    slug: "",
    title: "",
    summary: meta?.description || "",
    parentId: null,
    icon: "",
    showInMenu: true,
    blocks: [createContentBlock("heading"), createContentBlock("text")],
    theme: { ...DEFAULT_CONTENT_THEME },
    htmlContent: "",
    seoTitle: "",
    seoDescription: "",
    mode: "blocks",
  };
}

function fromServer(page: ContentPageNode, version: ContentPageVersion | null): DraftState {
  const base = blankDraft(page.collection);
  if (!version) {
    return { ...base, pageId: page.id, slug: page.slug, title: page.title, parentId: page.parentId, icon: page.icon, showInMenu: page.showInMenu };
  }
  const htmlMode = version.htmlContent.trim().length > 0 && version.blocks.length === 0;
  return {
    pageId: page.id,
    slug: page.slug,
    title: version.title || page.title,
    summary: version.summary,
    parentId: page.parentId,
    icon: page.icon,
    showInMenu: page.showInMenu,
    blocks: version.blocks.length ? version.blocks : base.blocks,
    theme: version.theme,
    htmlContent: version.htmlContent,
    seoTitle: version.seoTitle,
    seoDescription: version.seoDescription,
    mode: htmlMode ? "html" : "blocks",
  };
}

/** Downscale an uploaded image so a self-contained data URL stays small. */
async function fileToDataUrl(file: File): Promise<string> {
  const raw = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read image"));
    reader.readAsDataURL(file);
  });
  if (!/^data:image\//.test(raw)) return raw;
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Could not decode image"));
      element.src = raw;
    });
    const maxWidth = 1600;
    const scale = Math.min(1, maxWidth / (image.naturalWidth || maxWidth));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round((image.naturalWidth || maxWidth) * scale));
    canvas.height = Math.max(1, Math.round((image.naturalHeight || maxWidth) * scale));
    const context = canvas.getContext("2d");
    if (!context) return raw;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const type = file.type === "image/png" ? "image/png" : "image/jpeg";
    const out = canvas.toDataURL(type, 0.85);
    return out.length < raw.length ? out : raw;
  } catch {
    return raw;
  }
}

// ---------------------------------------------------------------------------
// Small field primitives
// ---------------------------------------------------------------------------

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="pub-field">
      <span className="pub-field__label">{label}</span>
      {children}
      {hint && <small className="pub-field__hint">{hint}</small>}
    </label>
  );
}

function RichTextEditor({ value, onChange, rows = 6, placeholder }: { value: string; onChange: (next: string) => void; rows?: number; placeholder?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const apply = useCallback((before: string, after: string, fallback: string) => {
    const element = ref.current;
    if (!element) return;
    const start = element.selectionStart ?? value.length;
    const end = element.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || fallback;
    const next = value.slice(0, start) + before + selected + after + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      element.focus();
      element.selectionStart = start + before.length;
      element.selectionEnd = start + before.length + selected.length;
    });
  }, [onChange, value]);
  return (
    <div className="pub-richtext">
      <div className="pub-richtext__toolbar" role="toolbar" aria-label="Text formatting">
        <button type="button" title="Bold" onClick={() => apply("<strong>", "</strong>", "bold text")}><Bold size={14} /></button>
        <button type="button" title="Italic" onClick={() => apply("<em>", "</em>", "italic text")}><Italic size={14} /></button>
        <button type="button" title="Underline" onClick={() => apply("<u>", "</u>", "underlined text")}><Underline size={14} /></button>
        <button type="button" title="Line break" onClick={() => apply("<br />", "", "")}>⏎</button>
        <button type="button" title="Paragraph" onClick={() => apply("<p>", "</p>", "Paragraph text")}>¶</button>
        <button type="button" title="Bullet list" onClick={() => apply("<ul>\n  <li>", "</li>\n</ul>", "List item")}>•</button>
        <button type="button" title="Link" onClick={() => apply('<a href="https://">', "</a>", "link text")}>🔗</button>
      </div>
      <textarea ref={ref} rows={rows} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

function ImagePicker({ value, onChange, label = "Image" }: { value: string; onChange: (next: string) => void; label?: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="pub-image-picker">
      <Field label={`${label} URL`} hint="Paste a https image URL, or upload a file (downscaled automatically).">
        <input value={value} placeholder="https://…" onChange={(event) => onChange(event.target.value)} />
      </Field>
      <div className="pub-image-picker__row">
        <button type="button" className="pub-btn pub-btn--ghost" onClick={() => inputRef.current?.click()} disabled={busy}>
          <Upload size={14} /> {busy ? "Processing…" : "Upload image"}
        </button>
        {value && <button type="button" className="pub-btn pub-btn--ghost" onClick={() => onChange("")}><X size={14} /> Remove</button>}
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            setBusy(true);
            try {
              onChange(await fileToDataUrl(file));
            } catch {
              /* ignore unreadable files */
            } finally {
              setBusy(false);
            }
          }}
        />
      </div>
      {value && <img className="pub-image-picker__preview" src={value} alt="" />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Per-block editors
// ---------------------------------------------------------------------------

function linesToList(value: string): string[] {
  return value.split("\n").map((line) => line.trim()).filter(Boolean);
}

function BlockFields({ block, onChange }: { block: ContentBlock; onChange: (props: Record<string, unknown>) => void }) {
  const props = block.props || {};
  const str = (key: string, fallback = "") => (typeof props[key] === "string" ? (props[key] as string) : fallback);
  const set = (key: string, value: unknown) => onChange({ ...props, [key]: value });

  switch (block.type) {
    case "heading":
      return (
        <>
          <Field label="Heading text"><input value={str("text")} onChange={(e) => set("text", e.target.value)} /></Field>
          <Field label="Level">
            <select value={Number(props.level) || 2} onChange={(e) => set("level", Number(e.target.value))}>
              {[1, 2, 3, 4].map((level) => <option key={level} value={level}>H{level}</option>)}
            </select>
          </Field>
        </>
      );
    case "text":
      return <Field label="Rich text"><RichTextEditor value={str("html")} onChange={(v) => set("html", v)} /></Field>;
    case "list":
      return (
        <>
          <label className="pub-inline-check"><input type="checkbox" checked={props.ordered === true} onChange={(e) => set("ordered", e.target.checked)} /> Numbered list</label>
          <Field label="Items" hint="One item per line."><textarea rows={5} value={Array.isArray(props.items) ? (props.items as string[]).join("\n") : ""} onChange={(e) => set("items", linesToList(e.target.value))} /></Field>
        </>
      );
    case "quote":
      return (
        <>
          <Field label="Quote"><textarea rows={3} value={str("text")} onChange={(e) => set("text", e.target.value)} /></Field>
          <Field label="Attribution"><input value={str("attribution")} onChange={(e) => set("attribution", e.target.value)} /></Field>
        </>
      );
    case "callout":
      return (
        <>
          <Field label="Tone">
            <select value={str("tone", "info")} onChange={(e) => set("tone", e.target.value)}>
              <option value="info">Info</option><option value="success">Success</option><option value="warning">Warning</option><option value="danger">Danger</option>
            </select>
          </Field>
          <Field label="Title"><input value={str("title")} onChange={(e) => set("title", e.target.value)} /></Field>
          <Field label="Body"><RichTextEditor rows={4} value={str("body")} onChange={(v) => set("body", v)} /></Field>
        </>
      );
    case "stat":
      return (
        <>
          <Field label="Value"><input value={str("value")} onChange={(e) => set("value", e.target.value)} /></Field>
          <Field label="Label"><input value={str("label")} onChange={(e) => set("label", e.target.value)} /></Field>
        </>
      );
    case "image":
      return (
        <>
          <ImagePicker value={str("url")} onChange={(v) => set("url", v)} />
          <Field label="Alt text"><input value={str("alt")} onChange={(e) => set("alt", e.target.value)} /></Field>
          <Field label="Caption"><input value={str("caption")} onChange={(e) => set("caption", e.target.value)} /></Field>
        </>
      );
    case "gallery": {
      const images = Array.isArray(props.images) ? (props.images as Array<Record<string, unknown>>) : [];
      return (
        <div className="pub-repeat">
          {images.map((image, index) => (
            <div className="pub-repeat__item" key={index}>
              <ImagePicker
                label={`Image ${index + 1}`}
                value={typeof image.url === "string" ? image.url : ""}
                onChange={(url) => set("images", images.map((row, i) => (i === index ? { ...row, url } : row)))}
              />
              <div className="pub-repeat__row">
                <input placeholder="Alt text" value={typeof image.alt === "string" ? image.alt : ""} onChange={(e) => set("images", images.map((row, i) => (i === index ? { ...row, alt: e.target.value } : row)))} />
                <button type="button" className="pub-btn pub-btn--danger" onClick={() => set("images", images.filter((_, i) => i !== index))}><Trash2 size={14} /></button>
              </div>
            </div>
          ))}
          <button type="button" className="pub-btn pub-btn--ghost" onClick={() => set("images", [...images, { url: "", alt: "" }])}><Plus size={14} /> Add image</button>
        </div>
      );
    }
    case "embed":
      return (
        <>
          <Field label="Video URL" hint="YouTube or Vimeo links are embedded; other links become a button."><input value={str("url")} onChange={(e) => set("url", e.target.value)} /></Field>
          <Field label="Title"><input value={str("title")} onChange={(e) => set("title", e.target.value)} /></Field>
        </>
      );
    case "button":
      return (
        <>
          <Field label="Label"><input value={str("label")} onChange={(e) => set("label", e.target.value)} /></Field>
          <Field label="Link"><input value={str("href")} placeholder="https://…" onChange={(e) => set("href", e.target.value)} /></Field>
          <Field label="Style">
            <select value={str("variant", "primary")} onChange={(e) => set("variant", e.target.value)}>
              <option value="primary">Primary</option><option value="secondary">Secondary</option><option value="ghost">Ghost</option>
            </select>
          </Field>
        </>
      );
    case "columns":
      return (
        <>
          <Field label="Left column"><RichTextEditor rows={4} value={str("left")} onChange={(v) => set("left", v)} /></Field>
          <Field label="Right column"><RichTextEditor rows={4} value={str("right")} onChange={(v) => set("right", v)} /></Field>
        </>
      );
    case "card": {
      const cards = Array.isArray(props.cards) ? (props.cards as Array<Record<string, unknown>>) : [];
      return (
        <div className="pub-repeat">
          {cards.map((card, index) => (
            <div className="pub-repeat__item" key={index}>
              <input placeholder="Card title" value={typeof card.title === "string" ? card.title : ""} onChange={(e) => set("cards", cards.map((row, i) => (i === index ? { ...row, title: e.target.value } : row)))} />
              <RichTextEditor rows={3} value={typeof card.body === "string" ? card.body : ""} onChange={(v) => set("cards", cards.map((row, i) => (i === index ? { ...row, body: v } : row)))} />
              <div className="pub-repeat__row">
                <input placeholder="Optional link" value={typeof card.href === "string" ? card.href : ""} onChange={(e) => set("cards", cards.map((row, i) => (i === index ? { ...row, href: e.target.value } : row)))} />
                <button type="button" className="pub-btn pub-btn--danger" onClick={() => set("cards", cards.filter((_, i) => i !== index))}><Trash2 size={14} /></button>
              </div>
            </div>
          ))}
          <button type="button" className="pub-btn pub-btn--ghost" onClick={() => set("cards", [...cards, { title: "Card", body: "<p>Card body.</p>", href: "" }])}><Plus size={14} /> Add card</button>
        </div>
      );
    }
    case "table": {
      const headers = Array.isArray(props.headers) ? (props.headers as string[]) : [];
      const rows = Array.isArray(props.rows) ? (props.rows as string[][]) : [];
      return (
        <>
          <Field label="Headers" hint="Separate column headers with a comma.">
            <input value={headers.join(", ")} onChange={(e) => set("headers", e.target.value.split(",").map((cell) => cell.trim()).filter(Boolean))} />
          </Field>
          <Field label="Rows" hint="One row per line; separate cells with a pipe ( | ).">
            <textarea rows={5} value={rows.map((row) => row.join(" | ")).join("\n")} onChange={(e) => set("rows", e.target.value.split("\n").map((line) => line.split("|").map((cell) => cell.trim())))} />
          </Field>
        </>
      );
    }
    case "accordion": {
      const items = Array.isArray(props.items) ? (props.items as Array<Record<string, unknown>>) : [];
      return (
        <div className="pub-repeat">
          {items.map((item, index) => (
            <div className="pub-repeat__item" key={index}>
              <input placeholder="Question" value={typeof item.question === "string" ? item.question : ""} onChange={(e) => set("items", items.map((row, i) => (i === index ? { ...row, question: e.target.value } : row)))} />
              <RichTextEditor rows={3} value={typeof item.answer === "string" ? item.answer : ""} onChange={(v) => set("items", items.map((row, i) => (i === index ? { ...row, answer: v } : row)))} />
              <button type="button" className="pub-btn pub-btn--danger" onClick={() => set("items", items.filter((_, i) => i !== index))}><Trash2 size={14} /> Remove</button>
            </div>
          ))}
          <button type="button" className="pub-btn pub-btn--ghost" onClick={() => set("items", [...items, { question: "New question", answer: "<p>Answer.</p>" }])}><Plus size={14} /> Add item</button>
        </div>
      );
    }
    case "form": {
      const fields = Array.isArray(props.fields) ? (props.fields as Array<Record<string, unknown>>) : [];
      return (
        <>
          <Field label="Form title"><input value={str("title")} onChange={(e) => set("title", e.target.value)} /></Field>
          <Field label="Submit button label"><input value={str("submitLabel")} onChange={(e) => set("submitLabel", e.target.value)} /></Field>
          <Field label="Success message"><input value={str("successMessage")} onChange={(e) => set("successMessage", e.target.value)} /></Field>
          <div className="pub-repeat">
            {fields.map((field, index) => (
              <div className="pub-repeat__item" key={index}>
                <input placeholder="Field label" value={typeof field.label === "string" ? field.label : ""} onChange={(e) => set("fields", fields.map((row, i) => (i === index ? { ...row, label: e.target.value } : row)))} />
                <div className="pub-repeat__row">
                  <select value={typeof field.type === "string" ? field.type : "text"} onChange={(e) => set("fields", fields.map((row, i) => (i === index ? { ...row, type: e.target.value } : row)))}>
                    {["text", "email", "tel", "number", "date", "textarea", "select", "checkbox"].map((type) => <option key={type} value={type}>{type}</option>)}
                  </select>
                  <label className="pub-inline-check"><input type="checkbox" checked={field.required === true} onChange={(e) => set("fields", fields.map((row, i) => (i === index ? { ...row, required: e.target.checked } : row)))} /> Required</label>
                </div>
                {(field.type === "select") && (
                  <Field label="Options" hint="One option per line.">
                    <textarea rows={3} value={Array.isArray(field.options) ? (field.options as string[]).join("\n") : ""} onChange={(e) => set("fields", fields.map((row, i) => (i === index ? { ...row, options: linesToList(e.target.value) } : row)))} />
                  </Field>
                )}
                <button type="button" className="pub-btn pub-btn--danger" onClick={() => set("fields", fields.filter((_, i) => i !== index))}><Trash2 size={14} /> Remove field</button>
              </div>
            ))}
            <button type="button" className="pub-btn pub-btn--ghost" onClick={() => set("fields", [...fields, { label: "New field", type: "text", required: false, options: [] }])}><Plus size={14} /> Add field</button>
          </div>
        </>
      );
    }
    case "spacer":
      return <Field label="Height (px)"><input type="number" min={4} max={240} value={Number(props.size) || 32} onChange={(e) => set("size", Number(e.target.value))} /></Field>;
    case "html":
      return <Field label="Custom HTML" hint="Scripts, forms, iframes and inline event handlers are removed automatically."><textarea rows={9} value={str("html")} onChange={(e) => set("html", e.target.value)} /></Field>;
    case "divider":
    case "pageBreak":
      return <p className="pub-note">This block has no options.</p>;
    default:
      return <p className="pub-note">No options for this block.</p>;
  }
}

function BlockStyleControls({ block, onChange }: { block: ContentBlock; onChange: (style: ContentBlock["style"]) => void }) {
  const style = block.style || {};
  const set = (key: keyof NonNullable<ContentBlock["style"]>, value: unknown) => {
    const next: NonNullable<ContentBlock["style"]> = { ...style };
    if (value === "" || value === undefined || value === null) delete (next as Record<string, unknown>)[key];
    else (next as Record<string, unknown>)[key] = value;
    onChange(Object.keys(next).length ? next : undefined);
  };
  return (
    <div className="pub-style-grid">
      <Field label="Alignment">
        <select value={style.textAlign || ""} onChange={(e) => set("textAlign", e.target.value)}>
          <option value="">Default</option><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
        </select>
      </Field>
      <Field label="Font">
        <select value={style.fontFamily || ""} onChange={(e) => set("fontFamily", e.target.value)}>
          <option value="">Theme default</option>
          {FONT_OPTIONS.map((font) => <option key={font.value} value={font.value}>{font.label}</option>)}
        </select>
      </Field>
      <Field label="Text colour"><input type="color" value={style.color || "#ffffff"} onChange={(e) => set("color", e.target.value)} /></Field>
      <Field label="Background"><input type="color" value={style.background || "#101f38"} onChange={(e) => set("background", e.target.value)} /></Field>
      <Field label="Font size (px)"><input type="number" min={10} max={72} value={style.fontSize ?? ""} onChange={(e) => set("fontSize", e.target.value ? Number(e.target.value) : "")} /></Field>
      <Field label="Padding (px)"><input type="number" min={0} max={160} value={style.paddingY ?? ""} onChange={(e) => set("paddingY", e.target.value ? Number(e.target.value) : "")} /></Field>
      <div className="pub-style-toggles">
        <label className="pub-inline-check"><input type="checkbox" checked={style.fontWeight === "bold"} onChange={(e) => set("fontWeight", e.target.checked ? "bold" : "")} /> Bold</label>
        <label className="pub-inline-check"><input type="checkbox" checked={style.italic === true} onChange={(e) => set("italic", e.target.checked ? true : "")} /> Italic</label>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Theme editor
// ---------------------------------------------------------------------------

function ThemeControls({ theme, onChange }: { theme: ContentPageTheme; onChange: (theme: ContentPageTheme) => void }) {
  const set = (key: keyof ContentPageTheme, value: string | number) => onChange({ ...theme, [key]: value } as ContentPageTheme);
  return (
    <div className="pub-theme">
      <div className="pub-theme__colors">
        <Field label="Page background"><input type="color" value={theme.background} onChange={(e) => set("background", e.target.value)} /></Field>
        <Field label="Surface"><input type="color" value={theme.surface} onChange={(e) => set("surface", e.target.value)} /></Field>
        <Field label="Body text"><input type="color" value={theme.textColor} onChange={(e) => set("textColor", e.target.value)} /></Field>
        <Field label="Headings"><input type="color" value={theme.headingColor} onChange={(e) => set("headingColor", e.target.value)} /></Field>
        <Field label="Accent"><input type="color" value={theme.accent} onChange={(e) => set("accent", e.target.value)} /></Field>
      </div>
      <div className="pub-theme__sizes">
        <Field label="Font">
          <select value={theme.fontFamily} onChange={(e) => set("fontFamily", e.target.value)}>
            {FONT_OPTIONS.map((font) => <option key={font.value} value={font.value}>{font.label}</option>)}
          </select>
        </Field>
        <Field label={`Base size — ${theme.baseFontSize}px`}><input type="range" min={12} max={22} value={theme.baseFontSize} onChange={(e) => set("baseFontSize", Number(e.target.value))} /></Field>
        <Field label={`Content width — ${theme.contentWidth}px`}><input type="range" min={640} max={1280} step={20} value={theme.contentWidth} onChange={(e) => set("contentWidth", Number(e.target.value))} /></Field>
        <Field label={`Corner radius — ${theme.radius}px`}><input type="range" min={0} max={32} value={theme.radius} onChange={(e) => set("radius", Number(e.target.value))} /></Field>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function AdminPublish({ collection }: { collection: ContentCollectionKey }) {
  const meta = getContentCollection(collection);
  const utils = trpc.useUtils();

  const stateQuery = trpc.publish.adminState.useQuery({ collection }, { refetchOnWindowFocus: false, retry: 2 });
  const [selectedPageId, setSelectedPageId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const detailQuery = trpc.publish.adminPage.useQuery({ pageId: selectedPageId || 0 }, { enabled: selectedPageId !== null && !creating, refetchOnWindowFocus: false });

  const [draft, setDraft] = useState<DraftState>(() => blankDraft(collection));
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [reviewAcknowledged, setReviewAcknowledged] = useState(false);
  const [tab, setTab] = useState<"design" | "seo" | "audit">("design");
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "tablet" | "mobile">("desktop");
  const [showPreview, setShowPreview] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [expandedBlock, setExpandedBlock] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [newPageParentId, setNewPageParentId] = useState<number | null>(null);
  const loadedRef = useRef<string>("");

  const pages = stateQuery.data?.pages || [];
  const audit = stateQuery.data?.audit || [];
  const pageDetail = detailQuery.data;

  // Reset the whole editor when the administrator switches menu entry.
  useEffect(() => {
    setSelectedPageId(null);
    setCreating(false);
    setDraft(blankDraft(collection));
    setNotice("");
    setError("");
    loadedRef.current = "";
  }, [collection]);

  // Select the collection's home page once the list arrives.
  useEffect(() => {
    if (creating || selectedPageId !== null) return;
    if (!pages.length) return;
    const home = pages.find((page) => page.slug === meta?.homeSlug) || pages.find((page) => page.parentId === null) || pages[0];
    setSelectedPageId(home.id);
  }, [pages, creating, selectedPageId, meta?.homeSlug]);

  // Load the saved draft/public state into the editor.
  useEffect(() => {
    const data = pageDetail;
    if (!data) return;
    const key = `${data.page.id}:${data.draft?.id ?? "none"}:${String(data.draft?.updatedAt ?? "")}`;
    if (loadedRef.current === key) return;
    loadedRef.current = key;
    setDraft(fromServer(data.page, data.draft || data.published));
    setReviewAcknowledged(false);
  }, [pageDetail]);

  const saveDraftMutation = trpc.publish.saveDraft.useMutation();
  const publishMutation = trpc.publish.publishPage.useMutation();
  const unpublishMutation = trpc.publish.unpublishPage.useMutation();
  const deleteMutation = trpc.publish.deletePage.useMutation();
  const reorderMutation = trpc.publish.reorderPages.useMutation();

  const refresh = useCallback((pageId?: number) => {
    utils.publish.adminState.invalidate({ collection });
    if (pageId) utils.publish.adminPage.invalidate({ pageId });
  }, [collection, utils]);

  const buildPayload = (publish: boolean) => ({
    pageId: draft.pageId ?? undefined,
    collection,
    slug: draft.slug || slugify(draft.title),
    title: draft.title.trim() || "Untitled page",
    summary: draft.summary,
    parentId: draft.parentId,
    icon: draft.icon,
    showInMenu: draft.showInMenu,
    blocks: draft.mode === "html" ? [] : draft.blocks,
    theme: draft.theme,
    htmlContent: draft.mode === "html" ? draft.htmlContent : "",
    seoTitle: draft.seoTitle,
    seoDescription: draft.seoDescription,
    publish,
    reviewAcknowledged: publish ? true : undefined,
  });

  const handleSave = (publish: boolean) => {
    setNotice("");
    setError("");
    if (!draft.title.trim()) { setError("Add a page title before saving."); return; }
    if (publish && !reviewAcknowledged) { setError("Tick the publication review box before publishing."); return; }
    saveDraftMutation.mutate(buildPayload(publish), {
      onSuccess: (result) => {
        setNotice(publish ? "Saved and published. Customers can now see it." : "Draft saved.");
        setCreating(false);
        loadedRef.current = "";
        if (result.pageId) {
          setSelectedPageId(result.pageId);
          setDraft((current) => ({ ...current, pageId: result.pageId }));
          refresh(result.pageId);
        } else {
          refresh();
        }
      },
      onError: (mutationError) => setError(mutationError.message),
    });
  };

  const handlePublishExisting = () => {
    if (!draft.pageId) { handleSave(true); return; }
    if (!reviewAcknowledged) { setError("Tick the publication review box before publishing."); return; }
    setError("");
    publishMutation.mutate({ pageId: draft.pageId, reviewAcknowledged: true }, {
      onSuccess: () => { setNotice("Published. Customers can now see it."); refresh(draft.pageId || undefined); },
      onError: (mutationError) => setError(mutationError.message),
    });
  };

  const handleUnpublish = () => {
    if (!draft.pageId) return;
    unpublishMutation.mutate({ pageId: draft.pageId }, {
      onSuccess: () => { setNotice("Unpublished. It is now hidden from customers."); refresh(draft.pageId || undefined); },
      onError: (mutationError) => setError(mutationError.message),
    });
  };

  const handleDelete = () => {
    if (!draft.pageId) return;
    if (!window.confirm("Delete this page and all of its sub-page links? This cannot be undone.")) return;
    deleteMutation.mutate({ pageId: draft.pageId }, {
      onSuccess: () => {
        setNotice("Page deleted.");
        setSelectedPageId(null);
        setCreating(false);
        loadedRef.current = "";
        refresh();
      },
      onError: (mutationError) => setError(mutationError.message),
    });
  };

  const startNewPage = (parentId: number | null) => {
    setCreating(true);
    setSelectedPageId(null);
    setNewPageParentId(parentId);
    setDraft({ ...blankDraft(collection), parentId });
    setNotice("");
    setError("");
    setTab("design");
    setReviewAcknowledged(false);
    loadedRef.current = "";
  };

  const movePage = (page: ContentPageNode, direction: -1 | 1) => {
    const siblings = pages.filter((item) => item.parentId === page.parentId).sort((a, b) => a.sortOrder - b.sortOrder);
    const index = siblings.findIndex((item) => item.id === page.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= siblings.length) return;
    const ordered = [...siblings];
    [ordered[index], ordered[target]] = [ordered[target], ordered[index]];
    const order = ordered.map((item, position) => ({ id: item.id, parentId: item.parentId, sortOrder: position }));
    reorderMutation.mutate({ collection, order }, {
      onSuccess: () => refresh(),
      onError: (mutationError) => setError(mutationError.message),
    });
  };

  // ---- block operations ----
  const updateBlock = (index: number, patch: Partial<ContentBlock>) => {
    setDraft((current) => ({ ...current, blocks: current.blocks.map((block, i) => (i === index ? { ...block, ...patch } : block)) }));
  };
  const addBlock = (type: ContentBlockType) => {
    const block = createContentBlock(type);
    setDraft((current) => ({ ...current, mode: "blocks", blocks: [...current.blocks, block] }));
    setExpandedBlock(block.id);
    setPaletteOpen(false);
  };
  const removeBlock = (index: number) => setDraft((current) => ({ ...current, blocks: current.blocks.filter((_, i) => i !== index) }));
  const duplicateBlock = (index: number) => setDraft((current) => {
    const copy = { ...current.blocks[index], id: createContentBlock(current.blocks[index].type).id, props: JSON.parse(JSON.stringify(current.blocks[index].props)) };
    const blocks = [...current.blocks];
    blocks.splice(index + 1, 0, copy);
    return { ...current, blocks };
  });
  const moveBlock = (from: number, to: number) => setDraft((current) => {
    if (to < 0 || to >= current.blocks.length) return current;
    const blocks = [...current.blocks];
    const [moved] = blocks.splice(from, 1);
    blocks.splice(to, 0, moved);
    return { ...current, blocks };
  });

  const tree = useMemo(() => pages.filter((page) => page.parentId === null), [pages]);
  const childrenOf = useCallback((parentId: number) => pages.filter((page) => page.parentId === parentId), [pages]);
  const wordCount = contentBlocksWordCount(draft.blocks);

  const previewVersion: ContentPageVersion = {
    id: draft.pageId ?? 0,
    pageId: draft.pageId ?? 0,
    versionLabel: "draft",
    status: "draft",
    title: draft.title || "Untitled page",
    summary: draft.summary,
    blocks: draft.mode === "html" ? [] : draft.blocks,
    theme: draft.theme,
    htmlContent: draft.mode === "html" ? draft.htmlContent : "",
    seoTitle: draft.seoTitle,
    seoDescription: draft.seoDescription,
    publishedAt: null,
  };

  const saving = saveDraftMutation.isPending;
  const busy = saving || publishMutation.isPending || unpublishMutation.isPending;

  const renderTreeRow = (page: ContentPageNode, depth: number) => {
    const variants = childrenOf(page.id);
    return (
      <div key={page.id}>
        <div className={`pub-tree__row${selectedPageId === page.id && !creating ? " is-active" : ""}`} style={{ paddingLeft: 8 + depth * 16 }}>
          <button type="button" className="pub-tree__select" onClick={() => { setCreating(false); setSelectedPageId(page.id); setTab("design"); }}>
            <span className="pub-tree__title">{page.title}</span>
            <span className="pub-tree__meta">
              <span className={`pub-badge pub-badge--${page.status}`}>{page.status === "published" ? "Live" : page.hasDraft ? "Draft" : "New"}</span>
              <code className="pub-tree__slug">{page.slug}</code>
            </span>
          </button>
          <div className="pub-tree__actions">
            <button type="button" title="Add sub-page" onClick={() => startNewPage(page.id)}><Plus size={13} /></button>
            <button type="button" title="Move up" onClick={() => movePage(page, -1)}><ChevronUp size={13} /></button>
            <button type="button" title="Move down" onClick={() => movePage(page, 1)}><ChevronDown size={13} /></button>
          </div>
        </div>
        {variants.sort((a, b) => a.sortOrder - b.sortOrder).map((child) => renderTreeRow(child, depth + 1))}
      </div>
    );
  };

  return (
    <div className="arb-page portal-page pub-shell">
      <div className="pub-header">
        <div>
          <Span eyebrow>{`${meta?.group || "Information"} · Publish`}</Span>
          <h1>{meta?.label || "Publish"}</h1>
          <p>{meta?.description} Author each page independently, preview it live and publish a versioned snapshot.</p>
        </div>
        <div className="pub-header__stats">
          <span><strong>{pages.length}</strong> pages</span>
          <span><strong>{pages.filter((page) => page.status === "published").length}</strong> live</span>
          <span><strong>{wordCount}</strong> words</span>
        </div>
      </div>

      {(notice || error) && (
        <div className={error ? "pub-banner is-error" : "pub-banner"} role={error ? "alert" : "status"}>
          {error ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}<span>{error || notice}</span>
        </div>
      )}

      <div className="pub-layout">
        <aside className="pub-panel pub-tree" aria-label="Pages">
          <div className="pub-panel__head">
            <span><ListTree size={15} /> Pages</span>
            <button type="button" className="pub-btn pub-btn--mini" onClick={() => startNewPage(null)}><Plus size={13} /> New page</button>
          </div>
          <div className="pub-tree__list">
            {stateQuery.isLoading && <p className="pub-note"><LoaderCircle className="pub-spin" size={14} /> Loading pages…</p>}
            {stateQuery.isError && <p className="pub-note is-error">Could not load pages.</p>}
            {!stateQuery.isLoading && !tree.length && <p className="pub-note">No pages yet. Create the first one.</p>}
            {tree.map((page) => renderTreeRow(page, 0))}
          </div>
        </aside>

        <section className="pub-panel pub-editor" aria-label="Page editor">
          <div className="pub-editor__bar">
            <div className="pub-tabs" role="tablist">
              <button type="button" className={tab === "design" ? "is-active" : ""} onClick={() => setTab("design")}><Palette size={14} /> Design</button>
              <button type="button" className={tab === "seo" ? "is-active" : ""} onClick={() => setTab("seo")}><BadgeCheck size={14} /> SEO</button>
              <button type="button" className={tab === "audit" ? "is-active" : ""} onClick={() => setTab("audit")}><FileClock size={14} /> Activity</button>
            </div>
            <button type="button" className="pub-btn pub-btn--ghost" onClick={() => setShowPreview((value) => !value)}>
              {showPreview ? <EyeOff size={14} /> : <Eye size={14} />} {showPreview ? "Hide preview" : "Show preview"}
            </button>
          </div>

          {tab === "design" && (
            <div className="pub-editor__body">
              <div className="pub-section">
                <div className="pub-section__head"><LayoutTemplate size={15} /> Page details</div>
                <div className="pub-grid-2">
                  <Field label="Title"><input value={draft.title} placeholder="Page title" onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
                  <Field label="Page key (URL)" hint="Lowercase letters, numbers and hyphens."><input value={draft.slug} placeholder={slugify(draft.title) || "page-key"} onChange={(e) => setDraft({ ...draft, slug: slugify(e.target.value) })} /></Field>
                </div>
                <Field label="Summary"><textarea rows={2} value={draft.summary} onChange={(e) => setDraft({ ...draft, summary: e.target.value })} /></Field>
                <div className="pub-grid-3">
                  <Field label="Parent page">
                    <select value={draft.parentId ?? ""} onChange={(e) => setDraft({ ...draft, parentId: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">Top level</option>
                      {pages.filter((page) => page.id !== draft.pageId).map((page) => <option key={page.id} value={page.id}>{page.title}</option>)}
                    </select>
                  </Field>
                  <Field label="Icon (optional)"><input value={draft.icon} placeholder="e.g. BookOpen" onChange={(e) => setDraft({ ...draft, icon: e.target.value })} /></Field>
                  <label className="pub-inline-check pub-inline-check--pad"><input type="checkbox" checked={draft.showInMenu} onChange={(e) => setDraft({ ...draft, showInMenu: e.target.checked })} /> Show in navigation</label>
                </div>
              </div>

              <div className="pub-section">
                <div className="pub-section__head">
                  <span><LayoutTemplate size={15} /> Page body</span>
                  <div className="pub-toggle-group">
                    <button type="button" className={draft.mode === "blocks" ? "is-active" : ""} onClick={() => setDraft({ ...draft, mode: "blocks" })}>Block builder</button>
                    <button type="button" className={draft.mode === "html" ? "is-active" : ""} onClick={() => setDraft({ ...draft, mode: "html" })}><Code2 size={13} /> Raw HTML</button>
                  </div>
                </div>

                {draft.mode === "html" ? (
                  <Field label="Raw HTML" hint="A full HTML document override for advanced layouts. Styles are scoped in a sandboxed frame.">
                    <textarea rows={16} value={draft.htmlContent} onChange={(e) => setDraft({ ...draft, htmlContent: e.target.value })} />
                  </Field>
                ) : (
                  <>
                    <div className="pub-blocks">
                      {draft.blocks.map((block, index) => {
                        const definition = CONTENT_BLOCK_CATALOGUE.find((item) => item.type === block.type);
                        const open = expandedBlock === block.id;
                        return (
                          <div
                            className={`pub-block${open ? " is-open" : ""}`}
                            key={block.id}
                            draggable
                            onDragStart={() => setDragIndex(index)}
                            onDragOver={(event) => event.preventDefault()}
                            onDrop={() => { if (dragIndex !== null && dragIndex !== index) moveBlock(dragIndex, index); setDragIndex(null); }}
                          >
                            <div className="pub-block__head">
                              <span className="pub-block__grip" title="Drag to reorder"><GripVertical size={15} /></span>
                              <button type="button" className="pub-block__label" onClick={() => setExpandedBlock(open ? null : block.id)}>
                                <strong>{definition?.label || block.type}</strong>
                                <small>{definition?.description}</small>
                              </button>
                              <div className="pub-block__actions">
                                <button type="button" title="Move up" onClick={() => moveBlock(index, index - 1)}><ChevronUp size={14} /></button>
                                <button type="button" title="Move down" onClick={() => moveBlock(index, index + 1)}><ChevronDown size={14} /></button>
                                <button type="button" title="Duplicate" onClick={() => duplicateBlock(index)}><Copy size={14} /></button>
                                <button type="button" title="Delete" onClick={() => removeBlock(index)}><Trash2 size={14} /></button>
                              </div>
                            </div>
                            {open && (
                              <div className="pub-block__body">
                                <BlockFields block={block} onChange={(props) => updateBlock(index, { props })} />
                                <details className="pub-block__style">
                                  <summary>Advanced style</summary>
                                  <BlockStyleControls block={block} onChange={(style) => updateBlock(index, { style })} />
                                </details>
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {!draft.blocks.length && <p className="pub-note">No blocks yet. Add one from the palette below.</p>}
                    </div>

                    <div className="pub-palette">
                      <button type="button" className="pub-btn pub-btn--primary" onClick={() => setPaletteOpen((value) => !value)}>
                        <Plus size={15} /> Add block {paletteOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      </button>
                      {paletteOpen && (
                        <div className="pub-palette__groups">
                          {BLOCK_GROUPS.map(({ group, icon }) => {
                            const items = CONTENT_BLOCK_CATALOGUE.filter((item) => item.group === group);
                            if (!items.length) return null;
                            return (
                              <div className="pub-palette__group" key={group}>
                                <span className="pub-palette__group-label">{icon} {group}</span>
                                <div className="pub-palette__items">
                                  {items.map((item) => (
                                    <button type="button" key={item.type} title={item.description} onClick={() => addBlock(item.type)}>
                                      <span>{item.label}</span>
                                      <small>{item.description}</small>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>

              <div className="pub-section">
                <div className="pub-section__head"><Palette size={15} /> Theme & colours</div>
                <ThemeControls theme={draft.theme} onChange={(theme) => setDraft({ ...draft, theme })} />
                <button type="button" className="pub-btn pub-btn--ghost" onClick={() => setDraft({ ...draft, theme: { ...DEFAULT_CONTENT_THEME } })}>Reset to default theme</button>
              </div>
            </div>
          )}

          {tab === "seo" && (
            <div className="pub-editor__body">
              <div className="pub-section">
                <div className="pub-section__head"><BadgeCheck size={15} /> Search & sharing</div>
                <Field label="SEO title" hint="Shown in search results and link previews."><input value={draft.seoTitle} maxLength={200} onChange={(e) => setDraft({ ...draft, seoTitle: e.target.value })} /></Field>
                <Field label="SEO description" hint="Up to 320 characters."><textarea rows={3} maxLength={320} value={draft.seoDescription} onChange={(e) => setDraft({ ...draft, seoDescription: e.target.value })} /></Field>
                <div className="pub-seo-preview">
                  <span>{draft.seoTitle || draft.title || "Page title"}</span>
                  <code>/{collection}/{draft.slug || slugify(draft.title) || "page-key"}</code>
                  <p>{draft.seoDescription || draft.summary || "Add a description so search results and link previews read well."}</p>
                </div>
              </div>
            </div>
          )}

          {tab === "audit" && (
            <div className="pub-editor__body">
              <div className="pub-section">
                <div className="pub-section__head"><FileClock size={15} /> Recent publish activity</div>
                {!audit.length && <p className="pub-note">No activity recorded yet.</p>}
                <ul className="pub-audit">
                  {audit.map((event) => (
                    <li key={event.id}>
                      <strong>{event.action}</strong>
                      <span>{event.metadataJson}</span>
                      <time>{event.createdAt ? new Date(event.createdAt).toLocaleString() : ""}</time>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          <div className="pub-publish-bar">
            <label className="pub-inline-check">
              <input type="checkbox" checked={reviewAcknowledged} onChange={(e) => setReviewAcknowledged(e.target.checked)} />
              I have reviewed this page and confirm it is ready to publish.
            </label>
            <div className="pub-publish-bar__actions">
              {draft.pageId && <button type="button" className="pub-btn pub-btn--danger" onClick={handleDelete} disabled={busy}><Trash2 size={14} /> Delete</button>}
              <button type="button" className="pub-btn pub-btn--ghost" onClick={() => handleSave(false)} disabled={busy}><Save size={14} /> {saving ? "Saving…" : "Save draft"}</button>
              {draft.pageId && <button type="button" className="pub-btn pub-btn--ghost" onClick={handleUnpublish} disabled={busy || !mutationsBlocked(draft, pages)}><EyeOff size={14} /> Unpublish</button>}
              <button type="button" className="pub-btn pub-btn--primary" onClick={() => handleSave(true)} disabled={busy}><Rocket size={14} /> Save & publish</button>
              {draft.pageId && <button type="button" className="pub-btn pub-btn--primary" onClick={handlePublishExisting} disabled={busy}><Rocket size={14} /> Publish saved draft</button>}
            </div>
          </div>
        </section>

        {showPreview && (
          <aside className="pub-panel pub-preview" aria-label="Live preview">
            <div className="pub-panel__head">
              <span><Eye size={15} /> Live preview</span>
              <div className="pub-device-switch">
                <button type="button" className={previewDevice === "desktop" ? "is-active" : ""} title="Desktop" onClick={() => setPreviewDevice("desktop")}><Monitor size={14} /></button>
                <button type="button" className={previewDevice === "tablet" ? "is-active" : ""} title="Tablet" onClick={() => setPreviewDevice("tablet")}><Tablet size={14} /></button>
                <button type="button" className={previewDevice === "mobile" ? "is-active" : ""} title="Mobile" onClick={() => setPreviewDevice("mobile")}><Smartphone size={14} /></button>
              </div>
            </div>
            <div className={`pub-preview__stage pub-preview__stage--${previewDevice}`}>
              <ContentPageRenderer version={previewVersion} className="pub-preview__renderer" />
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

/** Unpublish only makes sense for a page that is currently live. */
function mutationsBlocked(draft: DraftState, pages: ContentPageNode[]): boolean {
  if (!draft.pageId) return true;
  const page = pages.find((item) => item.id === draft.pageId);
  return !page || page.status !== "published";
}

function Span({ eyebrow, children }: { eyebrow?: boolean; children: ReactNode }) {
  return <span className={eyebrow ? "eyebrow" : undefined}>{children}</span>;
}
