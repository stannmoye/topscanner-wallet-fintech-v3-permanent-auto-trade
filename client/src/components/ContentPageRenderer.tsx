import { useState, type CSSProperties, type ReactNode } from "react";
import { buildContentHtmlDocument, type ContentBlock, type ContentPageTheme, type ContentPageVersion } from "@shared/publishing";

/**
 * Renders a published page version (typed blocks, or a raw-HTML override) with
 * its saved theme. Shared by the administrator live preview and the customer
 * information pages so what the administrator previews is exactly what the
 * customer reads. Output is responsive at every width and print-aware (a
 * `pageBreak` block becomes a real page break when printing).
 */

/** Inline sanitiser for rich text: also strips <style>/<link> so page styling cannot leak into the portal. */
function sanitizeInline(html: string): string {
  return String(html || "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<(iframe|object|embed|form|link|meta|base)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(iframe|object|embed|form|link|meta|base)\b[^>]*\/?>/gi, "")
    .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src|action)\s*=\s*(["']?)\s*javascript:[^"'\s>]+\2/gi, '$1="#"');
}

/** Only allow image/media sources that cannot execute script. */
function safeUrl(value: unknown): string {
  const url = String(value ?? "").trim();
  if (!url) return "";
  if (/^(https?:|mailto:|tel:|#|\/)/i.test(url)) return url;
  if (/^data:image\//i.test(url) || /^blob:/i.test(url)) return url;
  return "";
}

function toEmbedUrl(value: unknown): string {
  const url = safeUrl(value);
  const youtube = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{6,})/.exec(url);
  if (youtube) return "https://www.youtube.com/embed/" + youtube[1];
  const vimeo = /vimeo\.com\/(\d+)/.exec(url);
  if (vimeo) return "https://player.vimeo.com/video/" + vimeo[1];
  return url;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown, fallback: number): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function blockStyle(block: ContentBlock): CSSProperties {
  const style = block.style;
  if (!style) return {};
  return {
    textAlign: style.textAlign,
    color: style.color,
    background: style.background,
    fontFamily: style.fontFamily,
    fontSize: style.fontSize ? `${style.fontSize}px` : undefined,
    fontWeight: style.fontWeight,
    fontStyle: style.italic ? "italic" : undefined,
    paddingTop: style.paddingY !== undefined ? `${style.paddingY}px` : undefined,
    paddingBottom: style.paddingY !== undefined ? `${style.paddingY}px` : undefined,
    borderRadius: style.radius !== undefined ? `${style.radius}px` : undefined,
  };
}

function Rich({ html }: { html: string }) {
  return <div className="cp-rich" dangerouslySetInnerHTML={{ __html: sanitizeInline(html) }} />;
}

function FormBlock({ props }: { props: Record<string, unknown> }) {
  const [submitted, setSubmitted] = useState(false);
  const fields = asArray(props.fields).map(asRecord);
  const successMessage = asString(props.successMessage, "Thank you — your submission has been received.");
  if (submitted) {
    return <div className="cp-form cp-form--done" role="status">{successMessage}</div>;
  }
  return (
    <form className="cp-form" onSubmit={(event) => { event.preventDefault(); setSubmitted(true); }}>
      {asString(props.title) && <h3 className="cp-form__title">{asString(props.title)}</h3>}
      {fields.map((field, index) => {
        const label = asString(field.label, `Field ${index + 1}`);
        const type = asString(field.type, "text");
        const required = field.required === true;
        const options = asArray(field.options).map((option) => asString(option));
        return (
          <label className="cp-form__field" key={`${label}-${index}`}>
            <span>{label}{required ? " *" : ""}</span>
            {type === "textarea" ? (
              <textarea rows={4} required={required} />
            ) : type === "select" ? (
              <select required={required} defaultValue="">
                <option value="" disabled>Choose…</option>
                {options.map((option) => <option value={option} key={option}>{option}</option>)}
              </select>
            ) : type === "checkbox" ? (
              <input type="checkbox" required={required} />
            ) : (
              <input type={["email", "tel", "number", "date", "text"].includes(type) ? type : "text"} required={required} />
            )}
          </label>
        );
      })}
      <button className="cp-btn cp-btn--primary" type="submit">{asString(props.submitLabel, "Submit")}</button>
    </form>
  );
}

function BlockView({ block }: { block: ContentBlock }) {
  const props = block.props || {};
  const style = blockStyle(block);
  const body = ((): ReactNode => {
    switch (block.type) {
      case "heading": {
        const level = Math.min(4, Math.max(1, asNumber(props.level, 2)));
        const Tag: "h1" | "h2" | "h3" | "h4" = (`h${level}`) as "h1" | "h2" | "h3" | "h4";
        return <Tag className="cp-heading">{asString(props.text)}</Tag>;
      }
      case "text":
        return <Rich html={asString(props.html)} />;
      case "image": {
        const url = safeUrl(props.url);
        if (!url) return <div className="cp-placeholder">Image</div>;
        return (
          <figure className="cp-figure">
            <img src={url} alt={asString(props.alt)} loading="lazy" />
            {asString(props.caption) && <figcaption>{asString(props.caption)}</figcaption>}
          </figure>
        );
      }
      case "gallery": {
        const images = asArray(props.images).map(asRecord).map((image) => ({ url: safeUrl(image.url), alt: asString(image.alt) })).filter((image) => image.url);
        if (!images.length) return <div className="cp-placeholder">Gallery</div>;
        return <div className="cp-gallery">{images.map((image, index) => <img key={`${image.url}-${index}`} src={image.url} alt={image.alt} loading="lazy" />)}</div>;
      }
      case "embed": {
        const url = toEmbedUrl(props.url);
        if (!url) return null;
        const isFrame = /youtube\.com\/embed\/|player\.vimeo\.com/.test(url);
        return (
          <div className="cp-embed">
            {isFrame ? <iframe src={url} title={asString(props.title, "Embedded video")} loading="lazy" allowFullScreen /> : <a className="cp-btn cp-btn--secondary" href={url} target="_blank" rel="noreferrer noopener">Open link</a>}
          </div>
        );
      }
      case "button": {
        const href = safeUrl(props.href) || "#";
        const variant = asString(props.variant, "primary");
        return <a className={`cp-btn cp-btn--${variant}`} href={href} target={href.startsWith("http") ? "_blank" : undefined} rel="noreferrer noopener">{asString(props.label, "Learn more")}</a>;
      }
      case "list": {
        const items = asArray(props.items).map((item) => asString(item));
        const ListTag = props.ordered === true ? "ol" : "ul";
        return <ListTag className="cp-list">{items.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ListTag>;
      }
      case "stat":
        return <div className="cp-stat"><span className="cp-stat__value">{asString(props.value)}</span><span className="cp-stat__label">{asString(props.label)}</span></div>;
      case "quote":
        return <blockquote className="cp-quote"><p>{asString(props.text)}</p>{asString(props.attribution) && <cite>{asString(props.attribution)}</cite>}</blockquote>;
      case "callout":
        return <div className={`cp-callout cp-callout--${asString(props.tone, "info")}`}>{asString(props.title) && <strong>{asString(props.title)}</strong>}<Rich html={asString(props.body)} /></div>;
      case "divider":
        return <hr className="cp-divider" />;
      case "spacer":
        return <div className="cp-spacer" style={{ height: `${asNumber(props.size, 32)}px` }} />;
      case "pageBreak":
        return <div className="cp-page-break" aria-hidden="true" />;
      case "columns":
        return <div className="cp-columns"><div><Rich html={asString(props.left)} /></div><div><Rich html={asString(props.right)} /></div></div>;
      case "card": {
        const cards = asArray(props.cards).map(asRecord);
        return <div className="cp-cards">{cards.map((card, index) => <div className="cp-card" key={index}>{asString(card.title) && <h3>{asString(card.title)}</h3>}<Rich html={asString(card.body)} />{safeUrl(card.href) && <a className="cp-btn cp-btn--ghost" href={safeUrl(card.href)}>Open</a>}</div>)}</div>;
      }
      case "table": {
        const headers = asArray(props.headers).map((header) => asString(header));
        const rows = asArray(props.rows).map((row) => asArray(row).map((cell) => asString(cell)));
        return (
          <div className="cp-table-wrap">
            <table className="cp-table">
              {headers.length > 0 && <thead><tr>{headers.map((header, index) => <th key={index}>{header}</th>)}</tr></thead>}
              <tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody>
            </table>
          </div>
        );
      }
      case "accordion": {
        const items = asArray(props.items).map(asRecord);
        return <div className="cp-accordion">{items.map((item, index) => <details key={index}><summary>{asString(item.question, `Item ${index + 1}`)}</summary><Rich html={asString(item.answer)} /></details>)}</div>;
      }
      case "form":
        return <FormBlock props={props} />;
      case "html":
        return <div className="cp-html"><Rich html={asString(props.html)} /></div>;
      default:
        return null;
    }
  })();
  if (body === null) return null;
  return <div className="cp-block" style={style}>{body}</div>;
}

export type ContentPageRendererProps = {
  version: ContentPageVersion;
  /** Optional title rendered above the content and used for the HTML-mode iframe. */
  heading?: string;
  className?: string;
};

export function ContentPageRenderer({ version, heading, className }: ContentPageRendererProps) {
  const theme: ContentPageTheme = version.theme;
  const vars: CSSProperties & Record<string, string> = {
    background: theme.background,
    color: theme.textColor,
    fontFamily: theme.fontFamily,
    fontSize: `${theme.baseFontSize}px`,
    "--cp-accent": theme.accent,
    "--cp-surface": theme.surface,
    "--cp-heading": theme.headingColor,
    "--cp-radius": `${theme.radius}px`,
    "--cp-width": `${theme.contentWidth}px`,
  };
  const hasHtml = version.htmlContent.trim().length > 0;
  return (
    <div className={`content-page ${className || ""}`} style={vars}>
      <div className="content-page__inner">
        {heading && <h1 className="content-page__title">{heading}</h1>}
        {hasHtml ? (
          <iframe
            className="content-page__frame"
            title={version.title || "Page content"}
            sandbox=""
            srcDoc={buildContentHtmlDocument(version.htmlContent, theme)}
          />
        ) : version.blocks.length === 0 ? (
          <p className="content-page__empty">This page has no published content yet.</p>
        ) : (
          version.blocks.map((block) => <BlockView key={block.id} block={block} />)
        )}
      </div>
    </div>
  );
}
