import { describe, expect, it } from "vitest";
import {
  KYC_DOCUMENT_MAX_BYTES,
  KYC_DOCUMENT_MIN_BYTES,
  compareDocumentFields,
  normalizeDocumentNumber,
  normalizeDocumentType,
  sniffDocumentMime,
  validateDocumentUpload,
} from "@shared/kyc-document";

const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const WEBP = [0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50];
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37];

describe("normalizeDocumentType", () => {
  it("accepts the canonical types case- and whitespace-insensitively", () => {
    expect(normalizeDocumentType("passport")).toBe("PASSPORT");
    expect(normalizeDocumentType(" National_ID ")).toBe("NATIONAL_ID");
    expect(normalizeDocumentType("driver_license")).toBe("DRIVER_LICENSE");
  });

  it("returns null for unknown or empty input", () => {
    expect(normalizeDocumentType("ID_CARD")).toBeNull();
    expect(normalizeDocumentType("")).toBeNull();
    expect(normalizeDocumentType(null)).toBeNull();
  });
});

describe("normalizeDocumentNumber", () => {
  it("upper-cases and strips separators", () => {
    expect(normalizeDocumentNumber("l898902c<")).toBe("L898902C");
    expect(normalizeDocumentNumber(" ab-12 34 ")).toBe("AB1234");
  });

  it("returns null for empty input", () => {
    expect(normalizeDocumentNumber("---")).toBeNull();
    expect(normalizeDocumentNumber(null)).toBeNull();
  });
});

describe("sniffDocumentMime", () => {
  it("detects the real type from magic bytes", () => {
    expect(sniffDocumentMime(JPEG)).toBe("image/jpeg");
    expect(sniffDocumentMime(PNG)).toBe("image/png");
    expect(sniffDocumentMime(WEBP)).toBe("image/webp");
    expect(sniffDocumentMime(PDF)).toBe("application/pdf");
  });

  it("returns null for unknown or too-short content", () => {
    expect(sniffDocumentMime([0x01, 0x02, 0x03, 0x04, 0x05])).toBeNull();
    expect(sniffDocumentMime([0xff, 0xd8])).toBeNull();
    expect(sniffDocumentMime([])).toBeNull();
  });
});

describe("validateDocumentUpload", () => {
  it("rejects documents that are too small to read", () => {
    const decision = validateDocumentUpload({ sizeBytes: KYC_DOCUMENT_MIN_BYTES - 1, content: JPEG });
    expect(decision.accepted).toBe(false);
    expect(decision.error).toMatch(/too small/i);
  });

  it("rejects documents above the maximum size", () => {
    const decision = validateDocumentUpload({ sizeBytes: KYC_DOCUMENT_MAX_BYTES + 1, content: JPEG });
    expect(decision.accepted).toBe(false);
    expect(decision.mimeType).toBeNull();
  });

  it("rejects content whose bytes are not a supported document format", () => {
    const decision = validateDocumentUpload({ sizeBytes: 2048, content: [0x01, 0x02, 0x03, 0x04] });
    expect(decision.accepted).toBe(false);
  });

  it("accepts and reports the sniffed type, ignoring the declared type", () => {
    const decision = validateDocumentUpload({ declaredMimeType: "image/png", sizeBytes: 2048, content: JPEG });
    expect(decision.accepted).toBe(true);
    expect(decision.mimeType).toBe("image/jpeg");
  });
});

describe("compareDocumentFields", () => {
  const mrz = {
    parsed: true,
    checkDigitsValid: true,
    documentNumber: "L898902C",
    issuingState: "GBR",
    nationality: "GBR",
    dateOfExpiry: "2030-01-01",
    format: "TD3",
  };
  const now = new Date("2024-01-01T00:00:00Z");

  it("treats a missing MRZ as consistent but flagged for review", () => {
    const result = compareDocumentFields({
      mrz: { ...mrz, parsed: false, format: null },
      declared: { documentType: "PASSPORT" },
      now,
    });
    expect(result.consistent).toBe(true);
    expect(result.codes).toEqual(["MRZ_UNAVAILABLE"]);
  });

  it("flags an invalid MRZ", () => {
    const result = compareDocumentFields({ mrz: { ...mrz, checkDigitsValid: false }, declared: {}, now });
    expect(result.consistent).toBe(false);
    expect(result.codes).toContain("MRZ_INVALID");
  });

  it("flags a document-number mismatch", () => {
    const result = compareDocumentFields({ mrz, declared: { documentNumber: "X0000000" }, now });
    expect(result.codes).toContain("DOCUMENT_NUMBER_MISMATCH");
  });

  it("flags a passport declared on a non-TD3 layout and vice versa", () => {
    const passportOnTd1 = compareDocumentFields({ mrz: { ...mrz, format: "TD1" }, declared: { documentType: "PASSPORT" }, now });
    expect(passportOnTd1.codes).toContain("DOCUMENT_TYPE_MISMATCH");
    const idOnTd3 = compareDocumentFields({ mrz, declared: { documentType: "NATIONAL_ID" }, now });
    expect(idOnTd3.codes).toContain("DOCUMENT_TYPE_MISMATCH");
  });

  it("does not flag a matching type/layout pairing", () => {
    expect(compareDocumentFields({ mrz, declared: { documentType: "PASSPORT" }, now }).codes).not.toContain("DOCUMENT_TYPE_MISMATCH");
    expect(compareDocumentFields({ mrz: { ...mrz, format: "TD1" }, declared: { documentType: "RESIDENCE_PERMIT" }, now }).codes).not.toContain("DOCUMENT_TYPE_MISMATCH");
  });

  it("flags a country mismatch against the MRZ", () => {
    const result = compareDocumentFields({ mrz, declared: { countryCode: "USA" }, now });
    expect(result.codes).toContain("COUNTRY_MISMATCH");
  });

  it("flags an expired document", () => {
    const result = compareDocumentFields({ mrz: { ...mrz, dateOfExpiry: "2000-01-01" }, declared: {}, now });
    expect(result.codes).toContain("DOCUMENT_EXPIRED");
  });

  it("reports no mismatches for a consistent document", () => {
    const result = compareDocumentFields({ mrz, declared: { documentType: "PASSPORT", countryCode: "GBR", documentNumber: "l898902c" }, now });
    expect(result.consistent).toBe(true);
    expect(result.codes).toEqual([]);
  });
});
