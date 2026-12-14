/**
 * MRZ (Machine Readable Zone) parsing + ICAO 9303 check-digit re-derivation.
 *
 * The customer's browser OCRs the captured document and posts the raw text back.
 * The server never trusts the client's reading: it extracts the MRZ lines itself,
 * re-derives every check digit, and normalises the fields. A plausible but
 * fabricated MRZ is still possible, so a valid MRZ is one signal among capture
 * quality, duplicate checks and manual review — never proof of authenticity.
 *
 * Kept server-side (the client posts raw OCR text; the browser never imports
 * this module), so the `mrz` parser stays out of the customer bundle.
 */
import { parse as parseMrz } from "mrz";

// TD1 = 3 lines × 30, TD2 = 2 lines × 36, TD3 = 2 lines × 44.
const MRZ_LINE_LENGTHS = [30, 36, 44] as const;
const CHECK_WEIGHTS = [7, 3, 1] as const;

export type NormalizedMrz = {
  /** The `mrz` parser recognised a supported MRZ format. */
  parsed: boolean;
  format: string | null;
  /** The parser reports every field valid (includes its own check-digit pass). */
  valid: boolean;
  /** Our independent re-derivation of the ICAO 9303 check digits. */
  checkDigitsValid: boolean;
  documentNumber: string | null;
  surname: string | null;
  givenNames: string | null;
  nationality: string | null;
  issuingState: string | null;
  sex: "M" | "F" | "X" | null;
  dateOfBirth: string | null;
  dateOfExpiry: string | null;
  lines: string[];
};

const EMPTY: NormalizedMrz = {
  parsed: false,
  format: null,
  valid: false,
  checkDigitsValid: false,
  documentNumber: null,
  surname: null,
  givenNames: null,
  nationality: null,
  issuingState: null,
  sex: null,
  dateOfBirth: null,
  dateOfExpiry: null,
  lines: [],
};

/** Pull the trailing contiguous run of same-length MRZ lines out of OCR text. */
export function extractMrzLines(text: string | null | undefined): string[] {
  if (!text) return [];
  const lines = text
    .split(/\r?\n/)
    .map((raw) => raw.toUpperCase().replace(/[^A-Z0-9<]/g, ""))
    .filter((line) => (MRZ_LINE_LENGTHS as readonly number[]).includes(line.length));
  if (lines.length === 0) return [];
  const length = lines[lines.length - 1].length;
  const block: string[] = [];
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].length !== length) break;
    block.unshift(lines[i]);
  }
  const expected = length === 30 ? 3 : 2;
  return block.slice(-expected);
}

/** ICAO 9303 check digit over a field value (digits 0-9, A-Z = 10-35, '<' = 0). */
export function mrzCheckDigit(value: string): number {
  let sum = 0;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    let charValue: number;
    if (ch === "<") charValue = 0;
    else if (ch >= "0" && ch <= "9") charValue = ch.charCodeAt(0) - 48;
    else if (ch >= "A" && ch <= "Z") charValue = ch.charCodeAt(0) - 55;
    else return -1;
    sum += charValue * CHECK_WEIGHTS[i % 3];
  }
  return sum % 10;
}

function fieldMatchesCheckDigit(value: string, digit: string): boolean {
  const expected = mrzCheckDigit(value);
  return expected >= 0 && expected === Number(digit);
}

/** Re-derive and verify every check digit for the recognised format. */
export function validateMrzCheckDigits(lines: string[]): boolean {
  if (lines.length === 2 && lines[0].length === 44 && lines[1].length === 44) return validateTd3(lines);
  if (lines.length === 2 && lines[0].length === 36 && lines[1].length === 36) return validateTd2(lines);
  if (lines.length === 3 && lines.every((line) => line.length === 30)) return validateTd1(lines);
  return false;
}

function validateTd3([, line2]: string[]): boolean {
  const composite = line2.slice(0, 10) + line2.slice(13, 20) + line2.slice(21, 28) + line2.slice(28, 43);
  return (
    fieldMatchesCheckDigit(line2.slice(0, 9), line2[9]) &&
    fieldMatchesCheckDigit(line2.slice(13, 19), line2[19]) &&
    fieldMatchesCheckDigit(line2.slice(21, 27), line2[27]) &&
    fieldMatchesCheckDigit(line2.slice(28, 42), line2[42]) &&
    fieldMatchesCheckDigit(composite, line2[43])
  );
}

function validateTd2([, line2]: string[]): boolean {
  // TD2 checks the document number, birth date, expiry date and a composite.
  // The optional-data block (positions 28–34) carries no check digit of its own;
  // position 35 is the composite check digit.
  const composite = line2.slice(0, 10) + line2.slice(13, 20) + line2.slice(21, 28) + line2.slice(28, 35);
  return (
    fieldMatchesCheckDigit(line2.slice(0, 9), line2[9]) &&
    fieldMatchesCheckDigit(line2.slice(13, 19), line2[19]) &&
    fieldMatchesCheckDigit(line2.slice(21, 27), line2[27]) &&
    fieldMatchesCheckDigit(composite, line2[35])
  );
}

function validateTd1([line1, line2]: string[]): boolean {
  const composite = line1.slice(5, 30) + line2.slice(0, 7) + line2.slice(8, 15) + line2.slice(18, 29);
  return (
    fieldMatchesCheckDigit(line1.slice(5, 14), line1[14]) &&
    fieldMatchesCheckDigit(line2.slice(0, 6), line2[6]) &&
    fieldMatchesCheckDigit(line2.slice(8, 14), line2[14]) &&
    fieldMatchesCheckDigit(composite, line2[29])
  );
}

/**
 * Normalise an MRZ `YYMMDD` value to ISO `YYYY-MM-DD`. For a birth date the
 * century is chosen so the date is in the past; for an expiry the century that
 * lands nearest to now is used.
 */
export function normalizeMrzDate(value: string | null | undefined, now: Date = new Date(), kind: "birth" | "expiry" = "birth"): string | null {
  if (!value || !/^\d{6}$/.test(value)) return null;
  const yy = Number(value.slice(0, 2));
  const mm = Number(value.slice(2, 4));
  const dd = Number(value.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const base = Math.floor(now.getFullYear() / 100) * 100;
  const candidates: Date[] = [];
  for (const century of [base - 100, base, base + 100]) {
    const candidate = new Date(Date.UTC(century + yy, mm - 1, dd));
    if (candidate.getUTCMonth() === mm - 1 && candidate.getUTCDate() === dd) candidates.push(candidate);
  }
  if (candidates.length === 0) return null;
  let chosen: Date;
  if (kind === "birth") {
    const past = candidates.filter((candidate) => candidate.getTime() <= now.getTime());
    chosen = past.length ? past.reduce((a, b) => (a > b ? a : b)) : candidates[0];
  } else {
    chosen = candidates.reduce((a, b) => (Math.abs(a.getTime() - now.getTime()) <= Math.abs(b.getTime() - now.getTime()) ? a : b));
  }
  return chosen.toISOString().slice(0, 10);
}

function mapSex(value: string | null | undefined): "M" | "F" | "X" | null {
  if (value === "male" || value === "M") return "M";
  if (value === "female" || value === "F") return "F";
  if (value) return "X";
  return null;
}

function clean(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).replace(/<+/g, " ").trim();
  return trimmed.length ? trimmed : null;
}

/** Extract, parse and normalise the MRZ from raw OCR text. Fails closed. */
export function parseMrzText(text: string | null | undefined, now: Date = new Date()): NormalizedMrz {
  const lines = extractMrzLines(text);
  if (lines.length === 0) return { ...EMPTY };
  let parsed: ReturnType<typeof parseMrz> | null = null;
  try {
    parsed = parseMrz(lines, { autocorrect: true });
  } catch {
    parsed = null;
  }
  const fields = (parsed?.fields ?? {}) as Record<string, string | null>;
  const checkDigitsValid = validateMrzCheckDigits(lines);
  return {
    parsed: Boolean(parsed),
    format: parsed?.format ?? null,
    valid: Boolean(parsed?.valid) && checkDigitsValid,
    checkDigitsValid,
    documentNumber: clean(fields.documentNumber ?? parsed?.documentNumber ?? null),
    surname: clean(fields.lastName),
    givenNames: clean(fields.firstName),
    nationality: clean(fields.nationality),
    issuingState: clean(fields.issuingState),
    sex: mapSex(fields.sex),
    dateOfBirth: normalizeMrzDate(fields.birthDate, now, "birth"),
    dateOfExpiry: normalizeMrzDate(fields.expirationDate, now, "expiry"),
    lines,
  };
}
