import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";

/**
 * Regression lock for the company-logo catalogue corrections:
 *  - Section B: the four white-on-transparent marks are recoloured so they are
 *    visible against the light app tile (#e8edf3) instead of vanishing into it.
 *  - Bharat Electronics (India) is stored at full opacity instead of faint alpha.
 *  - Smith & Wesson is filed under United States (was Unverified) and every
 *    manifest (CSV, index, country groups) stays in sync.
 *  - Section A: the five assets that held no brand mark (blank / solid block /
 *    generated monogram) carry a real, visible logo sourced from Wikimedia, and
 *    the CSV records that real source.
 */

const ASSET_ROOT = resolve(process.cwd(), "client/public/assets/company-logo-source");
const TILE = [232, 237, 243];

type Rgba = { width: number; height: number; data: Uint8Array };

/** Minimal decoder for the 8-bit, non-interlaced RGBA PNGs this pack contains. */
function decodeRgba(buffer: Buffer): Rgba {
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat: Buffer[] = [];
  while (pos + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(pos);
    const type = buffer.toString("ascii", pos + 4, pos + 8);
    const data = buffer.subarray(pos + 8, pos + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8]!;
      colorType = data[9]!;
      if (data[12] !== 0) throw new Error("interlaced PNG is not supported");
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    pos += 12 + length;
  }
  if (bitDepth !== 8 || colorType !== 6) throw new Error(`unexpected PNG format ${bitDepth}/${colorType}`);
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const stride = width * bpp;
  const out = new Uint8Array(stride * height);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const cur = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp]! : 0;
      const b = prev[i]!;
      const c = i >= bpp ? prev[i - bpp]! : 0;
      let v = line[i]!;
      switch (filter) {
        case 0: break;
        case 1: v = (v + a) & 255; break;
        case 2: v = (v + b) & 255; break;
        case 3: v = (v + ((a + b) >> 1)) & 255; break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
          break;
        }
        default: throw new Error(`unsupported PNG filter ${filter}`);
      }
      cur[i] = v;
    }
    out.set(cur, y * stride);
    prev = cur;
  }
  return { width, height, data: out };
}

type Stats = { opaque: number; white: number; meanLuminance: number; maxAlpha: number; tileContrast: number };

function stats(relativePath: string): Stats {
  const { width, height, data } = decodeRgba(readFileSync(resolve(ASSET_ROOT, relativePath)));
  let opaque = 0;
  let white = 0;
  let luminance = 0;
  let maxAlpha = 0;
  let tileContrast = 0;
  for (let i = 0; i < width * height; i++) {
    const r = data[i * 4]!;
    const g = data[i * 4 + 1]!;
    const b = data[i * 4 + 2]!;
    const a = data[i * 4 + 3]!;
    if (a > maxAlpha) maxAlpha = a;
    if (a > 200) {
      opaque += 1;
      luminance += 0.299 * r + 0.587 * g + 0.114 * b;
      if (r > 235 && g > 235 && b > 235) white += 1;
      if (Math.abs(r - TILE[0]!) + Math.abs(g - TILE[1]!) + Math.abs(b - TILE[2]!) > 90) tileContrast += 1;
    }
  }
  return { opaque, white, meanLuminance: opaque ? luminance / opaque : 0, maxAlpha, tileContrast: opaque ? tileContrast / opaque : 0 };
}

const RE_COLOURED = {
  "Smith & Wesson": "by-country/United States/Smith & Wesson.png",
  Campagnolo: "by-country/Italy/Campagnolo.png",
  Dunhill: "by-country/United Kingdom/Dunhill.png",
  Fraport: "by-country/Germany/Fraport.png",
};

/** Section A: assets that shipped with no brand mark and were replaced with a real logo. */
const REPLACED_NO_LOGO = {
  "UnitedHealth Group": "by-country/United States/UnitedHealth Group.png",
  "Axis Communications": "by-country/Sweden/Axis Communications.png",
  Geberit: "by-country/Switzerland/Geberit.png",
  "Fujitsu Siemens Computers": "by-country/Germany/Fujitsu Siemens Computers.png",
  "Ministry of Sound": "by-country/United Kingdom/Ministry of Sound.png",
};

describe("company-logo catalogue corrections", () => {
  it("recolours the Section B marks so they no longer vanish into the light tile", () => {
    for (const [name, path] of Object.entries(RE_COLOURED)) {
      const result = stats(path);
      // The mark must be present, dark and (almost) free of white pixels, and
      // every opaque pixel must contrast with the #e8edf3 app tile.
      expect(result.opaque, name).toBeGreaterThan(0);
      expect(result.white / result.opaque, name).toBeLessThan(0.02);
      expect(result.meanLuminance, name).toBeLessThan(90);
      expect(result.tileContrast, name).toBeGreaterThan(0.9);
    }
  });

  it("restores Bharat Electronics to full opacity", () => {
    const result = stats("by-country/India/Bharat Electronics.png");
    expect(result.opaque).toBeGreaterThan(0);
    expect(result.maxAlpha).toBe(255);
    expect(result.tileContrast).toBeGreaterThan(0.9);
  });

  it("files Smith & Wesson under United States and keeps every manifest in sync", () => {
    const mapping = readFileSync(resolve(ASSET_ROOT, "logo-mapping.csv"), "utf8");
    const smithRow = mapping.split(/\r?\n/).find((line) => line.includes("Smith & Wesson"));
    expect(smithRow, "Smith & Wesson row").toBeDefined();
    expect(smithRow).toContain("by-country/United States/Smith & Wesson.png");
    expect(mapping).not.toContain("by-country/Unverified/Smith & Wesson.png");

    const index = JSON.parse(readFileSync(resolve(ASSET_ROOT, "company-logo-index.json"), "utf8")) as {
      logos: { logoId: number; companyName: string; logoFile: string; country: string }[];
    };
    const smith = index.logos.find((logo) => logo.logoId === 624);
    expect(smith?.companyName).toBe("Smith & Wesson");
    expect(smith?.country).toBe("United States");
    expect(smith?.logoFile).toBe("by-country/United States/Smith & Wesson.png");

    const groups = JSON.parse(readFileSync(resolve(ASSET_ROOT, "company-logo-country-groups.json"), "utf8")) as {
      countryGroups: Record<string, { logoId: number; logoFile: string; country: string }[]>;
    };
    const unverified = (groups.countryGroups["Unverified"] ?? []).map((record) => record.logoId);
    const unitedStates = groups.countryGroups["United States"] ?? [];
    expect(unverified).not.toContain(624);
    expect(unitedStates.some((record) => record.logoId === 624 && record.logoFile === "by-country/United States/Smith & Wesson.png")).toBe(true);
  });

  it("replaces the Section A blank/placeholder assets with a real, visible logo and records the source", () => {
    const mapping = readFileSync(resolve(ASSET_ROOT, "logo-mapping.csv"), "utf8");
    const rows = mapping.split(/\r?\n/);
    for (const [name, path] of Object.entries(REPLACED_NO_LOGO)) {
      // The asset must now carry a visible mark that contrasts with the light tile.
      const result = stats(path);
      expect(result.opaque, name).toBeGreaterThan(0);
      expect(result.tileContrast, name).toBeGreaterThan(0.9);

      // The CSV must record the real source (formerly a logo.dev placeholder) and
      // keep the filename aligned with the file actually on disk.
      const row = rows.find((line) => line.includes(path));
      expect(row, `${name} row`).toBeDefined();
      expect(row).toContain("official-logo-replaced");
      expect(row).toMatch(/wikimedia\.org/);
    }
  });
});
