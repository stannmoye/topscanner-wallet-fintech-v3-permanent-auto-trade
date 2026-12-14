/**
 * KYC identity-document policy — pure logic shared by the customer UI and the
 * server. The server is authoritative: it sniffs the uploaded bytes itself and
 * ignores the browser's declared content type.
 */

export const KYC_DOCUMENT_TYPES = ["PASSPORT", "NATIONAL_ID", "DRIVER_LICENSE", "RESIDENCE_PERMIT"] as const;
export type KycDocumentType = (typeof KYC_DOCUMENT_TYPES)[number];

export const KYC_DOCUMENT_LABELS: Record<KycDocumentType, string> = {
  PASSPORT: "Passport",
  NATIONAL_ID: "National identity card",
  DRIVER_LICENSE: "Driving licence",
  RESIDENCE_PERMIT: "Residence permit",
};

export const KYC_DOCUMENT_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export const KYC_DOCUMENT_MAX_BYTES = 12 * 1024 * 1024;
export const KYC_DOCUMENT_MIN_BYTES = 1024;

export type KycConsistencyCode =
  | "MRZ_INVALID"
  | "MRZ_UNAVAILABLE"
  | "DOCUMENT_NUMBER_MISMATCH"
  | "DOCUMENT_TYPE_MISMATCH"
  | "COUNTRY_MISMATCH"
  | "DOCUMENT_EXPIRED";

export type KycDocumentComparison = {
  consistent: boolean;
  mismatches: string[];
  codes: KycConsistencyCode[];
};

export function normalizeDocumentType(value: string | null | undefined): KycDocumentType | null {
  if (!value) return null;
  const upper = String(value).trim().toUpperCase();
  return (KYC_DOCUMENT_TYPES as readonly string[]).includes(upper) ? (upper as KycDocumentType) : null;
}

export function normalizeDocumentNumber(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const normalized = String(value).toUpperCase().replace(/[^A-Z0-9]/g, "");
  return normalized.length ? normalized : null;
}

function startsWith(bytes: ArrayLike<number>, signature: number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  for (let i = 0; i < signature.length; i += 1) {
    if ((bytes[offset + i] & 0xff) !== signature[i]) return false;
  }
  return true;
}

/** Detect the real content type from the file's magic bytes (server-authoritative). */
export function sniffDocumentMime(bytes: ArrayLike<number> | Uint8Array): string | null {
  if (!bytes || bytes.length < 4) return null;
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return "application/pdf";
  return null;
}

export type DocumentUploadDecision = { accepted: boolean; mimeType: string | null; error?: string };

export function validateDocumentUpload(input: {
  declaredMimeType?: string | null;
  sizeBytes: number;
  content?: ArrayLike<number> | null;
}): DocumentUploadDecision {
  const size = Number(input.sizeBytes);
  if (!Number.isFinite(size) || size < KYC_DOCUMENT_MIN_BYTES) {
    return { accepted: false, mimeType: null, error: "The uploaded document is too small to be readable." };
  }
  if (size > KYC_DOCUMENT_MAX_BYTES) {
    return { accepted: false, mimeType: null, error: `The document exceeds the ${Math.round(KYC_DOCUMENT_MAX_BYTES / 1_000_000)} MB maximum.` };
  }
  const sniffed = input.content ? sniffDocumentMime(input.content) : null;
  if (!sniffed) {
    return { accepted: false, mimeType: null, error: "Only JPEG, PNG, WebP or PDF documents are accepted." };
  }
  if (!(KYC_DOCUMENT_MIME_TYPES as readonly string[]).includes(sniffed)) {
    return { accepted: false, mimeType: null, error: "Only JPEG, PNG, WebP or PDF documents are accepted." };
  }
  return { accepted: true, mimeType: sniffed };
}

/**
 * Compare the MRZ-derived identity with the fields the customer declared.
 * Missing MRZ is not treated as a mismatch (it routes to manual review); a
 * present-but-invalid MRZ is.
 */
export function compareDocumentFields(input: {
  mrz: {
    parsed: boolean;
    checkDigitsValid: boolean;
    documentNumber: string | null;
    issuingState: string | null;
    nationality: string | null;
    dateOfExpiry: string | null;
    format: string | null;
  };
  declared: { documentType?: string | null; countryCode?: string | null; documentNumber?: string | null };
  now?: Date;
}): KycDocumentComparison {
  const mismatches: string[] = [];
  const codes: KycConsistencyCode[] = [];
  const { mrz, declared } = input;

  if (!mrz.parsed) {
    return { consistent: true, mismatches, codes: ["MRZ_UNAVAILABLE"] };
  }
  if (!mrz.checkDigitsValid) {
    mismatches.push("The document's machine-readable zone failed its check digits.");
    codes.push("MRZ_INVALID");
  }

  const declaredNumber = normalizeDocumentNumber(declared.documentNumber);
  const mrzNumber = normalizeDocumentNumber(mrz.documentNumber);
  if (declaredNumber && mrzNumber && declaredNumber !== mrzNumber) {
    mismatches.push("The document number does not match the machine-readable zone.");
    codes.push("DOCUMENT_NUMBER_MISMATCH");
  }

  const declaredType = normalizeDocumentType(declared.documentType);
  if (declaredType && mrz.format) {
    // Passports use the TD3 layout; identity/residence documents use TD1/TD2.
    // A declared type whose expected layout disagrees with the scanned one is a
    // mismatch (e.g. a passport number on a three-line ID card layout).
    const isTdFormat = mrz.format === "TD1" || mrz.format === "TD2" || mrz.format === "TD3";
    const expectsPassportLayout = declaredType === "PASSPORT";
    const isPassportLayout = mrz.format === "TD3";
    if (isTdFormat && expectsPassportLayout !== isPassportLayout) {
      mismatches.push("The document type does not match the machine-readable zone.");
      codes.push("DOCUMENT_TYPE_MISMATCH");
    }
  }

  const declaredCountry = declared.countryCode ? String(declared.countryCode).trim().toUpperCase() : "";
  const mrzCountries = [mrz.issuingState, mrz.nationality].filter((value): value is string => Boolean(value)).map((value) => value.toUpperCase());
  if (declaredCountry && mrzCountries.length > 0 && !mrzCountries.includes(declaredCountry)) {
    mismatches.push("The issuing country does not match the machine-readable zone.");
    codes.push("COUNTRY_MISMATCH");
  }

  const now = input.now ?? new Date();
  if (mrz.dateOfExpiry) {
    const expiry = new Date(`${mrz.dateOfExpiry}T23:59:59Z`);
    if (!Number.isNaN(expiry.getTime()) && expiry.getTime() < now.getTime()) {
      mismatches.push("The document is expired.");
      codes.push("DOCUMENT_EXPIRED");
    }
  }

  return { consistent: mismatches.length === 0, mismatches, codes };
}
