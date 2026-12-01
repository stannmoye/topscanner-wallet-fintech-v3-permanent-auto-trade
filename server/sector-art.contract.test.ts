import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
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
  sectorPhotoCount,
} from "../shared/sector-art";
import { SECTOR_PHOTO_COUNTS, SECTOR_PHOTO_TOTAL } from "../shared/sector-photo-counts";

const ART_DIR = new URL("../client/public/assets/sector-photos/", import.meta.url);

const manifest = JSON.parse(readFileSync(new URL("manifest.json", ART_DIR), "utf8")) as {
  version: number;
  root: string;
  width: number;
  height: number;
  source: string;
  total: number;
  perSectorTarget: number;
  sectors: Record<string, { label: string; count: number }>;
};

describe("sector photo library", () => {
  it("covers 125 unique sectors with a stable fallback", () => {
    expect(SECTOR_ART_SECTORS).toHaveLength(125);
    expect(new Set(SECTOR_ART_SECTORS).size).toBe(125);
    expect(SECTOR_ART_PER_SECTOR).toBe(80);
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

    const count = sectorPhotoCount(first.sector);
    const unique = new Set<number>();
    for (let index = 0; index < 200; index += 1) {
      unique.add(sectorArtIndexFor("Solar Power", `rec-${index}`));
    }
    // 200 records of one industry must rotate through most of the sector's photos.
    expect(unique.size).toBeGreaterThan(count * 0.6);
  });

  it("distributes indices evenly across a sector's whole range", () => {
    const sector = SECTOR_ART_SECTORS.find((id) => sectorPhotoCount(id) >= SECTOR_ART_PER_SECTOR) ?? SECTOR_ART_FALLBACK;
    const count = sectorPhotoCount(sector);
    const buckets = new Array<number>(count).fill(0);
    for (let index = 0; index < count * 100; index += 1) {
      buckets[resolveSectorArtForSector(sector, `seed-${index}`).index] += 1;
    }
    expect(buckets.every((value) => value > 0)).toBe(true);
    expect(Math.min(...buckets)).toBeGreaterThan(count * 0.5);
    expect(Math.max(...buckets)).toBeLessThan(count * 2);
  });

  it("builds a valid, clamped, safe WebP asset URL", () => {
    expect(SECTOR_ART_ROOT).toBe("/assets/sector-photos");
    expect(sectorArtSrc("solar", 5)).toBe(`${SECTOR_ART_ROOT}/solar/5.webp`);
    const count = sectorPhotoCount("solar");
    expect(sectorArtSrc("solar", count)).toBe(`${SECTOR_ART_ROOT}/solar/0.webp`);
    expect(sectorArtSrc("solar", -1)).toBe(`${SECTOR_ART_ROOT}/solar/${count - 1}.webp`);
    expect(sectorArtSrc("not-a-sector", 3)).toBe(`${SECTOR_ART_ROOT}/${SECTOR_ART_FALLBACK}/3.webp`);
    expect(resolveSectorArtForSector("nope", 1).sector).toBe(SECTOR_ART_FALLBACK);
    expect(isSectorArtSector("solar")).toBe(true);
    expect(isSectorArtSector("solar ")).toBe(false);
  });

  it("ships the manifest's photos on disk for every sector", () => {
    expect(manifest.root).toBe(SECTOR_ART_ROOT);
    expect(manifest.perSectorTarget).toBe(SECTOR_ART_PER_SECTOR);
    expect(manifest.total).toBe(SECTOR_ART_TOTAL);
    expect(manifest.total).toBe(SECTOR_PHOTO_TOTAL);
    expect(manifest.source).toMatch(/Commons/i);
    expect(Object.keys(manifest.sectors)).toHaveLength(SECTOR_ART_SECTORS.length);

    for (const sector of SECTOR_ART_SECTORS) {
      const entry = manifest.sectors[sector];
      expect(entry, `${sector} present in manifest`).toBeTruthy();
      expect(SECTOR_PHOTO_COUNTS[sector]).toBe(entry.count);
      const dir = new URL(`${sector}/`, ART_DIR);
      expect(existsSync(dir), `${sector} folder exists`).toBe(true);
      const files = readdirSync(dir).filter((file) => file.endsWith(".webp"));
      expect(files.length, `${sector} file count matches manifest`).toBe(entry.count);
      if (entry.count > 0) {
        const stat = statSync(new URL(`${sector}/0.webp`, ART_DIR));
        expect(stat.size).toBeGreaterThan(500);
      }
    }
  });
});
