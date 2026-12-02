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

/**
 * The desks whose cards show a wide media banner also carry a country-matched
 * photo band, so each must pass the record's country code to the helper. The IP
 * register and the admin company catalogue render only a small square thumbnail
 * (the band is hidden there), so they are not required to pass one.
 */
const COUNTRY_DESKS = [
  "CustomerTenderBid.tsx",
  "CustomerTreasuryBond.tsx",
  "CustomerCooperateDept.tsx",
  "CustomerLitigationFunds.tsx",
  "CustomerLending.tsx",
  "CustomerCarbonCredit.tsx",
  "CustomerGreenEnergy.tsx",
  "CustomerAgroInvestment.tsx",
  "CustomerMusicRoyalties.tsx",
] as const;

describe("sector art desk wiring", () => {
  it("ships one shared helper that resolves through the library", () => {
    expect(helper).toContain("@shared/sector-art");
    expect(helper).toContain("resolveSectorArtForIndustry");
    expect(helper).toContain("loading=\"lazy\"");
    expect(helperCss).toContain(".sector-art-frame");
    expect(helperCss).toContain(".sector-art-thumb");
  });

  it("ships the country band in the shared helper", () => {
    expect(helper).toContain("resolveCountryArt");
    expect(helper).toContain("@shared/country-options");
    expect(helper).toContain("flagFor");
    expect(helper).toContain("sector-art-country");
    expect(helper).toContain("data-country");
    expect(helperCss).toContain(".sector-art-country");
    expect(helperCss).toContain(".sector-art-country__label");
  });

  it("places a sector image on every catalogue card", () => {
    for (const file of DESKS) {
      const source = read(`../client/src/components/${file}`);
      expect(source, `${file} imports the shared helper`).toContain('from "./SectorArt"');
      expect(source, `${file} renders sector art`).toContain("<SectorArt");
    }
  });

  it("matches each wide-media card to its record's country", () => {
    for (const file of COUNTRY_DESKS) {
      const source = read(`../client/src/components/${file}`);
      expect(source, `${file} passes a country code to the helper`).toContain("country=");
    }
  });
});
