import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CONCEPT_ART_ROOT,
  CONCEPT_ART_TOTAL,
  conceptArtSrc,
  conceptPhotoCount,
  conceptsWithPhotos,
  matchConcept,
  resolveConceptArt,
} from "../shared/concept-match";
import {
  CONCEPT_IDS,
  CONCEPT_LEXICON,
  CONCEPT_PER_SECTOR,
  CONCEPT_TOTAL,
  isConcept,
} from "../shared/concept-lexicon";
import { SECTOR_ART_SECTORS } from "../shared/sector-art";
import { CONCEPT_PHOTO_COUNTS, CONCEPT_PHOTO_TOTAL } from "../shared/sector-photo-counts";

const ART_DIR = new URL("../client/public/assets/concept-photos/", import.meta.url);

const manifest = JSON.parse(readFileSync(new URL("manifest.json", ART_DIR), "utf8")) as {
  version: number;
  root: string;
  width: number;
  height: number;
  source: string;
  perConceptTarget: number;
  concepts: Record<string, { label: string; count: number }>;
  conceptsTotal: number;
};

describe("concept lexicon", () => {
  it("expands the 125 sectors into 1,000 unique concepts", () => {
    expect(CONCEPT_TOTAL).toBe(1000);
    expect(CONCEPT_PER_SECTOR).toBe(8);
    expect(new Set(CONCEPT_IDS).size).toBe(1000);
    expect(SECTOR_ART_SECTORS).toHaveLength(125);
    expect(SECTOR_ART_SECTORS.length * CONCEPT_PER_SECTOR).toBe(CONCEPT_TOTAL);
  });

  it("keeps every concept on a real sector with a non-empty id and label", () => {
    for (const concept of CONCEPT_LEXICON) {
      expect(SECTOR_ART_SECTORS, `${concept.id} parent sector`).toContain(concept.sector);
      expect(concept.id.length).toBeGreaterThan(1);
      expect(concept.label.trim().length).toBeGreaterThan(1);
      expect(isConcept(concept.id)).toBe(true);
    }
    expect(isConcept("nope-not-a-concept")).toBe(false);
  });
});

describe("concept matcher (BM25)", () => {
  it("resolves the owner's worked example: 'nuclear' finds a nuclear plant", () => {
    const match = matchConcept("nuclear power plant construction");
    expect(match).not.toBeNull();
    expect(match!.concept.sector).toBe("nuclear");
    expect(match!.concept.label).toMatch(/nuclear/);
    expect(matchConcept("nuclear")!.concept.sector).toBe("nuclear");
  });

  it("routes catalogue words onto the right sector", () => {
    expect(matchConcept("beef cattle ranching")!.concept.sector).toBe("livestock");
    expect(matchConcept("oil refinery upgrade")!.concept.sector).toBe("oil-gas");
    expect(matchConcept("poultry egg farm")!.concept.sector).toBe("poultry");
    expect(matchConcept("Solar Power")!.concept.sector).toBe("solar");
    expect(matchConcept("Computer hardware")!.concept.sector).toBe("computing");
    expect(matchConcept("Commercial aircraft leasing")!.concept.sector).toBe("aerospace");
    expect(matchConcept("Treasury bond issuance")!.concept.sector).toBe("treasury-bonds");
  });

  it("returns null when nothing in the lexicon matches", () => {
    expect(matchConcept("")).toBeNull();
    expect(matchConcept(null)).toBeNull();
    expect(matchConcept("   ")).toBeNull();
    expect(matchConcept("zzzq xxxq")).toBeNull();
  });

  it("is deterministic for the same text", () => {
    const once = matchConcept("oil refinery construction");
    const twice = matchConcept("oil refinery construction");
    expect(twice).toEqual(once);
  });
});

describe("concept resolution", () => {
  const sample = "oil refinery construction";

  it("resolves a stable, clamped concept photo per text+seed", () => {
    const first = resolveConceptArt(sample, "rec-1");
    expect(first).not.toBeNull();
    expect(first!.src.startsWith(`${CONCEPT_ART_ROOT}/`)).toBe(true);
    expect(first!.src).toBe(conceptArtSrc(first!.concept, first!.index));
    expect(resolveConceptArt(sample, "rec-1")).toEqual(first);
    expect(resolveConceptArt(sample, "rec-1")!.concept).toBe(first!.concept);
  });

  it("spreads successive seeds across a concept's photos", () => {
    const text = "nuclear power plant construction";
    const anchor = resolveConceptArt(text, "rec-0");
    expect(anchor, "a full concept pool exists").toBeTruthy();
    const count = conceptPhotoCount(anchor!.concept);
    expect(count).toBeGreaterThanOrEqual(8);
    const unique = new Set<string>();
    for (let index = 0; index < 200; index += 1) {
      unique.add(resolveConceptArt(text, `rec-${index}`)!.src);
    }
    expect(unique.size).toBeGreaterThan(count * 0.6);
  });

  it("clamps out-of-range and negative indices", () => {
    const concept = conceptsWithPhotos()[0];
    const count = conceptPhotoCount(concept.id);
    expect(conceptArtSrc(concept.id, count)).toBe(`${CONCEPT_ART_ROOT}/${concept.id}/0.webp`);
    expect(conceptArtSrc(concept.id, -1)).toBe(`${CONCEPT_ART_ROOT}/${concept.id}/${count - 1}.webp`);
    expect(conceptArtSrc("not-a-concept", 0)).toBeNull();
    expect(conceptPhotoCount("not-a-concept")).toBe(0);
  });
});

describe("concept photo library", () => {
  it("ships a manifest consistent with the generated counts", () => {
    expect(manifest.root).toBe(CONCEPT_ART_ROOT);
    expect(CONCEPT_ART_ROOT).toBe("/assets/concept-photos");
    expect(manifest.source).toMatch(/Commons/i);
    expect(manifest.conceptsTotal).toBe(CONCEPT_ART_TOTAL);
    expect(manifest.conceptsTotal).toBe(CONCEPT_PHOTO_TOTAL);
    expect(CONCEPT_PHOTO_TOTAL).toBeGreaterThan(0);
    expect(CONCEPT_PHOTO_COUNTS).toEqual(
      Object.fromEntries(Object.entries(manifest.concepts).map(([id, entry]) => [id, entry.count])),
    );
  });

  it("covers the whole lexicon, and ships the manifest's photos on disk", () => {
    expect(Object.keys(manifest.concepts)).toHaveLength(CONCEPT_TOTAL);
    for (const concept of CONCEPT_LEXICON) {
      const entry = manifest.concepts[concept.id];
      expect(entry, `${concept.id} present in manifest`).toBeTruthy();
      expect(entry.label).toBe(concept.label);
      // A few niche concepts find no free-licensed match and ship no files; an
      // empty folder cannot be committed, so only assert disk presence when > 0.
      if (entry.count <= 0) continue;
      const dir = new URL(`${concept.id}/`, ART_DIR);
      expect(existsSync(dir), `${concept.id} folder exists`).toBe(true);
      const files = readdirSync(dir).filter((file) => file.endsWith(".webp"));
      expect(files.length, `${concept.id} file count matches manifest`).toBe(entry.count);
      expect(statSync(new URL(`${concept.id}/0.webp`, ART_DIR)).size).toBeGreaterThan(500);
    }
  });
});

describe("concept art wiring", () => {
  it("resolves concepts from the shared card helper, above the sector fallback", () => {
    const helper = readFileSync(new URL("../client/src/components/SectorArt.tsx", import.meta.url), "utf8");
    expect(helper).toContain("@shared/concept-match");
    expect(helper).toContain("resolveConceptArt");
    expect(helper).toContain("resolveSectorArtForIndustry");
    expect(helper).toContain("data-concept");
  });
});
