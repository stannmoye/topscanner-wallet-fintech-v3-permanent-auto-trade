import { describe, expect, it } from "vitest";
import {
  extractMrzLines,
  mrzCheckDigit,
  normalizeMrzDate,
  parseMrzText,
  validateMrzCheckDigits,
} from "@shared/kyc-mrz";

// Verified fixtures: the `mrz` parser recognises each as valid AND our
// independent ICAO 9303 re-derivation passes. A valid ISO state code (GBR) is
// required for the parser to report `valid: true`.
const TD3 = ["P<GBRERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<", "L898902C<3GBR7408122F1204159ZE184226B<<<<<16"];
const TD2 = ["I<GBRERIKSSON<<ANNA<MARIA<<<<<<<<<<<", "D231458907GBR7408122F1204159<<<<<<<6"];
const TD1 = ["IDGBRD2314589071233<<<<<<<<<<<", "7408122F1204159GBR<<<<<<<<<<<1", "ERIKSSON<<ANNA<MARIA<<<<<<<<<<"];
const NOW = new Date("2024-01-01T00:00:00Z");

describe("mrzCheckDigit", () => {
  it("re-derives ICAO 9303 check digits for the known vectors", () => {
    expect(mrzCheckDigit("L898902C<")).toBe(3);
    expect(mrzCheckDigit("740812")).toBe(2);
    expect(mrzCheckDigit("120415")).toBe(9);
  });

  it("treats '<' as zero and rejects characters outside the ICAO alphabet", () => {
    expect(mrzCheckDigit("<<<")).toBe(0);
    expect(mrzCheckDigit("A")).toBe(0); // A = 10, weight 7 → 70 → 0
    expect(mrzCheckDigit("a")).toBe(-1);
    expect(mrzCheckDigit("!")).toBe(-1);
  });
});

describe("validateMrzCheckDigits", () => {
  it("accepts the verified TD1, TD2 and TD3 fixtures", () => {
    expect(validateMrzCheckDigits(TD3)).toBe(true);
    expect(validateMrzCheckDigits(TD2)).toBe(true);
    expect(validateMrzCheckDigits(TD1)).toBe(true);
  });

  it("rejects a corrupted check digit rather than trusting the layout", () => {
    const corrupted = [TD3[0], TD3[1].slice(0, 9) + "0" + TD3[1].slice(10)];
    expect(validateMrzCheckDigits(corrupted)).toBe(false);
  });

  it("rejects line sets that do not match a supported format", () => {
    expect(validateMrzCheckDigits(["SHORT"])).toBe(false);
    expect(validateMrzCheckDigits([TD1[0], TD1[1]])).toBe(false);
  });
});

describe("extractMrzLines", () => {
  it("pulls the trailing same-length MRZ run out of noisy OCR text", () => {
    const ocr = ["PASSPORT", "  p<gbreriksson<<anna<maria<<<<<<<<<<<<<<<<<<< ", TD3[1]].join("\n");
    expect(extractMrzLines(ocr)).toEqual(TD3);
  });

  it("keeps only the last three lines for a TD1 layout", () => {
    const ocr = ["REPUBLIC OF SOMEWHERE", ...TD1].join("\n");
    expect(extractMrzLines(ocr)).toEqual(TD1);
  });

  it("returns nothing when there is no MRZ-length line", () => {
    expect(extractMrzLines("no machine readable zone here")).toEqual([]);
    expect(extractMrzLines("")).toEqual([]);
    expect(extractMrzLines(null)).toEqual([]);
  });
});

describe("normalizeMrzDate", () => {
  it("resolves a birth year into the past", () => {
    expect(normalizeMrzDate("740812", NOW, "birth")).toBe("1974-08-12");
    expect(normalizeMrzDate("990101", NOW, "birth")).toBe("1999-01-01");
  });

  it("resolves an expiry year to the century nearest now", () => {
    expect(normalizeMrzDate("120415", NOW, "expiry")).toBe("2012-04-15");
  });

  it("rejects malformed or impossible values", () => {
    expect(normalizeMrzDate("991399", NOW, "birth")).toBeNull();
    expect(normalizeMrzDate("abc123", NOW, "birth")).toBeNull();
    expect(normalizeMrzDate("", NOW)).toBeNull();
    expect(normalizeMrzDate(null, NOW)).toBeNull();
  });
});

describe("parseMrzText", () => {
  it("extracts and normalises a valid passport (TD3) MRZ", () => {
    const result = parseMrzText(TD3.join("\n"), NOW);
    expect(result.parsed).toBe(true);
    expect(result.format).toBe("TD3");
    expect(result.valid).toBe(true);
    expect(result.checkDigitsValid).toBe(true);
    expect(result.documentNumber).toBe("L898902C");
    expect(result.surname).toBe("ERIKSSON");
    expect(result.givenNames).toBe("ANNA MARIA");
    expect(result.nationality).toBe("GBR");
    expect(result.issuingState).toBe("GBR");
    expect(result.sex).toBe("F");
    expect(result.dateOfBirth).toBe("1974-08-12");
    expect(result.dateOfExpiry).toBe("2012-04-15");
    expect(result.lines).toEqual(TD3);
  });

  it("normalises a TD1 identity card and reports its three lines", () => {
    const result = parseMrzText(TD1.join("\n"), NOW);
    expect(result.parsed).toBe(true);
    expect(result.format).toBe("TD1");
    expect(result.checkDigitsValid).toBe(true);
    expect(result.documentNumber).toBe("D23145890");
    expect(result.surname).toBe("ERIKSSON");
    expect(result.dateOfExpiry).toBe("2012-04-15");
    expect(result.lines).toEqual(TD1);
  });

  it("fails closed when there is no parseable MRZ", () => {
    const result = parseMrzText("just some scanned text", NOW);
    expect(result.parsed).toBe(false);
    expect(result.valid).toBe(false);
    expect(result.checkDigitsValid).toBe(false);
    expect(result.documentNumber).toBeNull();
    expect(result.lines).toEqual([]);
  });

  it("never marks a result valid on a check-digit failure", () => {
    const corrupted = [TD3[0], TD3[1].slice(0, 9) + "0" + TD3[1].slice(10)];
    const result = parseMrzText(corrupted.join("\n"), NOW);
    expect(result.checkDigitsValid).toBe(false);
    expect(result.valid).toBe(false);
  });
});
