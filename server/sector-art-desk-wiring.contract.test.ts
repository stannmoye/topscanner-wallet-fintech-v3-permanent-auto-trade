import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const helper = read("../client/src/components/SectorArt.tsx");
const helperCss = read("../client/src/components/sector-art.css");

/**
 * Every catalogue surface that must place a sector image on its cards. The
 * sector picture is chosen deterministically from each record's industry and id
 * by the shared library, so a repeat across records of one industry is never
 * noticeable while the same record always shows the same picture.
 */
const DESKS = [
  "CustomerTenderBid.tsx",
  "CustomerTreasuryBond.tsx",
  "CustomerCooperateDept.tsx",
  "CustomerLitigationFunds.tsx",
  "CustomerLending.tsx",
  "CustomerCarbonCredit.tsx",
  "CustomerGreenEnergy.tsx",
  "CustomerAgroInvestment.tsx",
  "CustomerMusicRoyalties.tsx",
  "CustomerIPRoyalties.tsx",
  "AdminCompanyCatalogue.tsx",
] as const;

describe("sector art desk wiring", () => {
  it("ships one shared helper that resolves through the library", () => {
    expect(helper).toContain("@shared/sector-art");
    expect(helper).toContain("resolveSectorArtForIndustry");
    expect(helper).toContain("loading=\"lazy\"");
    expect(helperCss).toContain(".sector-art-frame");
    expect(helperCss).toContain(".sector-art-thumb");
  });

  it("places a sector image on every catalogue card", () => {
    for (const file of DESKS) {
      const source = read(`../client/src/components/${file}`);
      expect(source, `${file} imports the shared helper`).toContain('from "./SectorArt"');
      expect(source, `${file} renders sector art`).toContain("<SectorArt");
    }
  });
});
