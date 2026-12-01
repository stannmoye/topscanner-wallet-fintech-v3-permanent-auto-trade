import { readFileSync, readdirSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  SECTOR_ART_FALLBACK,
  SECTOR_ART_PER_SECTOR,
  SECTOR_ART_ROOT,
  SECTOR_ART_SECTORS,
  SECTOR_ART_TOTAL,
  classifyIndustrySector,
  isSectorArtSector,
  resolveSectorArtForIndustry,
  resolveSectorArtForSector,
  sectorArtIndexFor,
  sectorArtSrc,
} from "../shared/sector-art";

const ART_DIR = new URL("../client/public/assets/sector-art/", import.meta.url);

const manifest = JSON.parse(readFileSync(new URL("manifest.json", ART_DIR), "utf8")) as {
  version: number;
  root: string;
  perSector: number;
  total: number;
  sectors: Record<string, { label: string; count: number }>;
};

describe("sector art library", () => {
  it("covers 10,000 images across 125 unique sectors with a stable fallback", () => {
    expect(SECTOR_ART_SECTORS).toHaveLength(125);
    expect(new Set(SECTOR_ART_SECTORS).size).toBe(125);
    expect(SECTOR_ART_PER_SECTOR).toBe(80);
    expect(SECTOR_ART_TOTAL).toBe(10_000);
    expect(SECTOR_ART_SECTORS[SECTOR_ART_SECTORS.length - 1]).toBe(SECTOR_ART_FALLBACK);
  });

  it("classifies free-text industries onto the right sector", () => {
    expect(classifyIndustrySector("Beef cattle ranching")).toBe("livestock");
    expect(classifyIndustrySector("Commercial building construction")).toBe("construction");
    expect(classifyIndustrySector("Computer hardware")).toBe("computing");
    expect(classifyIndustrySector("Commercial aircraft leasing")).toBe("aerospace");
    expect(classifyIndustrySector("Aeroplane leasing")).toBe("aerospace");
    expect(classifyIndustrySector("Gold mining operations")).toBe("gold-mining");
    expect(classifyIndustrySector("Solar photovoltaic farm")).toBe("solar");
    expect(classifyIndustrySector("Treasury bond issuance")).toBe("treasury-bonds");
    expect(classifyIndustrySector("")).toBe(SECTOR_ART_FALLBACK);
    expect(classifyIndustrySector(null)).toBe(SECTOR_ART_FALLBACK);
    expect(classifyIndustrySector("an entirely unrecognisable desk xyz")).toBe(SECTOR_ART_FALLBACK);
  });

  it("is deterministic for an industry+seed and spreads successive seeds", () => {
    const first = resolveSectorArtForIndustry("Solar Power", "rec-1");
    const second = resolveSectorArtForIndustry("Solar Power", "rec-1");
    expect(second).toEqual(first);

    const unique = new Set<number>();
    for (let index = 0; index < 200; index += 1) {
      unique.add(sectorArtIndexFor("Solar Power", `rec-${index}`));
    }
    // 200 records of one industry must rotate through most of the 80 pictures.
    expect(unique.size).toBeGreaterThan(60);
  });

  it("distributes indices evenly across the whole range without a dominant slot", () => {
    const buckets = new Array<number>(SECTOR_ART_PER_SECTOR).fill(0);
    for (let index = 0; index < 8000; index += 1) {
      buckets[sectorArtIndexFor("General supply", `seed-${index}`)] += 1;
    }
    expect(buckets.every((count) => count > 0)).toBe(true);
    expect(Math.min(...buckets)).toBeGreaterThan(40);
    expect(Math.max(...buckets)).toBeLessThan(170);
  });

  it("builds a valid, clamped, safe asset URL", () => {
    expect(sectorArtSrc("solar", 5)).toBe(`${SECTOR_ART_ROOT}/solar/5.svg`);
    expect(sectorArtSrc("solar", SECTOR_ART_PER_SECTOR)).toBe(`${SECTOR_ART_ROOT}/solar/0.svg`);
    expect(sectorArtSrc("solar", -1)).toBe(`${SECTOR_ART_ROOT}/solar/${SECTOR_ART_PER_SECTOR - 1}.svg`);
    expect(sectorArtSrc("not-a-sector", 3)).toBe(`${SECTOR_ART_ROOT}/${SECTOR_ART_FALLBACK}/3.svg`);
    expect(resolveSectorArtForSector("nope", 1).sector).toBe(SECTOR_ART_FALLBACK);
    expect(isSectorArtSector("solar")).toBe(true);
    expect(isSectorArtSector("solar ")).toBe(false);
  });

  it("ships every manifest sector as a minified SVG on disk", () => {
    expect(manifest.root).toBe(SECTOR_ART_ROOT);
    expect(manifest.perSector).toBe(SECTOR_ART_PER_SECTOR);
    expect(manifest.total).toBe(SECTOR_ART_TOTAL);
    expect(Object.keys(manifest.sectors)).toHaveLength(125);

    const directories = readdirSync(ART_DIR).filter((name) => statSync(new URL(name, ART_DIR)).isDirectory());
    expect(directories).toHaveLength(125);

    for (const sector of SECTOR_ART_SECTORS) {
      const files = readdirSync(new URL(`${sector}/`, ART_DIR)).filter((name) => name.endsWith(".svg"));
      expect(files, `${sector} file count`).toHaveLength(SECTOR_ART_PER_SECTOR);

      const first = readFileSync(new URL(`${sector}/0.svg`, ART_DIR), "utf8");
      expect(first.startsWith("<svg"), `${sector} is svg`).toBe(true);
      expect(first).toContain('viewBox="0 0 400 240"');
      expect(first).not.toContain("\n");
      expect(first.length).toBeLessThan(4000);
    }
  });

  it("resolves the same picture for the same industry+seed across repeated calls", () => {
    for (const industry of ["Beef processing", "Solar farm", "Data centre", "Treasury bond issuance"]) {
      const first = resolveSectorArtForIndustry(industry, "abc-123");
      const second = resolveSectorArtForIndustry(industry, "abc-123");
      expect(second.src).toBe(first.src);
      expect(first.src.startsWith(`${SECTOR_ART_ROOT}/${first.sector}/`)).toBe(true);
    }
  });
});
