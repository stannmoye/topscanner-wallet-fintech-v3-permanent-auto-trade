import { describe, expect, it } from "vitest";
import {
  CONTENT_BLOCK_CATALOGUE,
  CONTENT_COLLECTIONS,
  buildContentHtmlDocument,
  contentPageHasBody,
  createContentBlock,
  getContentCollection,
  isContentCollectionKey,
  isValidContentSlug,
  nextContentVersionLabel,
  normalizeBlocks,
  normalizeTheme,
  sanitizeColor,
  sanitizeContentHtml,
  slugify,
} from "@shared/publishing";

describe("publish collections", () => {
  it("covers exactly the ten customer-drawer menus with unique keys and slugs", () => {
    expect(CONTENT_COLLECTIONS).toHaveLength(10);
    expect(new Set(CONTENT_COLLECTIONS.map((item) => item.key)).size).toBe(10);
    expect(new Set(CONTENT_COLLECTIONS.map((item) => item.homeSlug)).size).toBe(10);
    expect(isContentCollectionKey("whitepaper")).toBe(true);
    expect(isContentCollectionKey("tokenomics")).toBe(false);
    expect(getContentCollection("news-updates")?.label).toBe("News & Updates");
    expect(getContentCollection("nope")).toBeNull();
  });
});

describe("slug helpers", () => {
  it("normalises arbitrary titles into safe page keys", () => {
    expect(slugify("  Hello, World! 2026 ")).toBe("hello-world-2026");
    expect(slugify("")).toBe("");
    expect(isValidContentSlug("risk-disclosure")).toBe(true);
    expect(isValidContentSlug("-leading")).toBe(false);
    expect(isValidContentSlug("UPPER")).toBe(false);
  });
});

describe("block catalogue", () => {
  it("exposes a starter block for every catalogued type", () => {
    expect(CONTENT_BLOCK_CATALOGUE.length).toBeGreaterThan(10);
    for (const definition of CONTENT_BLOCK_CATALOGUE) {
      const block = createContentBlock(definition.type);
      expect(block.type).toBe(definition.type);
      expect(block.id).toMatch(/^block-/);
      expect(block.props).toEqual(definition.defaults);
    }
  });

  it("drops unknown types, clamps rich text and bounds the block list", () => {
    const blocks = normalizeBlocks([
      { id: "a", type: "not-a-block", props: {} },
      { id: "b", type: "heading", props: { text: "Title", level: 9 } },
      { id: "c", type: "text", props: { html: "<script>alert(1)</script><p>ok</p>" } },
    ]);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ id: "b", type: "heading", props: { text: "Title", level: 2 } });
    expect(blocks[1].props.html).not.toContain("script");
    expect(blocks[1].props.html).toContain("ok");
  });

  it("keeps long uploaded image data URLs within the clamp", () => {
    const url = "data:image/png;base64," + "A".repeat(50000);
    const blocks = normalizeBlocks([{ id: "img", type: "image", props: { url, alt: "x" } }]);
    expect(blocks[0].props.url).toBe(url);
  });

  it("detects whether a page carries real body content", () => {
    expect(contentPageHasBody([], "")).toBe(false);
    expect(contentPageHasBody([createContentBlock("pageBreak")], "")).toBe(false);
    expect(contentPageHasBody([createContentBlock("heading")], "")).toBe(true);
    expect(contentPageHasBody([], "<p>raw</p>")).toBe(true);
  });
});

describe("theme + sanitisation", () => {
  it("sanitises colours and clamps numeric theme values", () => {
    expect(sanitizeColor("#ABC", "#000")).toBe("#ABC");
    expect(sanitizeColor("red", "#000")).toBe("#000");
    const theme = normalizeTheme({ background: "#123456", baseFontSize: 99, contentWidth: 10, radius: -4 });
    expect(theme.background).toBe("#123456");
    expect(theme.baseFontSize).toBe(22);
    expect(theme.contentWidth).toBe(640);
    expect(theme.radius).toBe(0);
  });

  it("strips scripts, frames and inline handlers from administrator HTML", () => {
    const cleaned = sanitizeContentHtml('<p onclick="steal()">hi</p><script>bad()</script><iframe src="x"></iframe>');
    expect(cleaned).not.toContain("onclick");
    expect(cleaned).not.toContain("<script");
    expect(cleaned).not.toContain("<iframe");
    expect(cleaned).toContain("<p");
  });

  it("wraps raw markup in a script-free document with a CSP", () => {
    const document = buildContentHtmlDocument("<p>hello</p>");
    expect(document).toContain("Content-Security-Policy");
    expect(document).toContain("hello");
    expect(document).toContain("viewport");
  });
});

describe("version labels", () => {
  it("increments the published version label", () => {
    expect(nextContentVersionLabel(null)).toBe("1");
    expect(nextContentVersionLabel("1")).toBe("2");
    expect(nextContentVersionLabel("4.2")).toBe("5.2");
    expect(nextContentVersionLabel("weird")).toBe("1");
  });
});
