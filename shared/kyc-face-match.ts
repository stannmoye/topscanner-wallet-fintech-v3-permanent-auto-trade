/**
 * 1:1 face match — pure policy shared by the customer UI and the server.
 *
 * The customer's browser derives a 128-D face descriptor (face-api, vendored,
 * on-device) for the portrait on the document and for the live selfie. The
 * server never trusts a client verdict: it recomputes the similarity from the
 * two descriptor arrays and applies the administrator-configured thresholds.
 *
 * `similarity` is a normalised score in [0, 1] derived from the cosine of the
 * two descriptors: `(1 + cos) / 2`. A missing descriptor is not a mismatch
 * (the match is simply unavailable); a computed-but-low similarity is.
 */

export const FACE_DESCRIPTOR_LENGTH = 128;

/** Mirrors the seeded `kyc_settings` values so shared and server agree. */
export const DEFAULT_FACE_MATCH_THRESHOLDS = { pass: 0.82, review: 0.68 } as const;

export type FaceMatchOutcome = "PASS" | "REVIEW_REQUIRED" | "FAIL" | "UNAVAILABLE";

export type FaceMatchVerdict = {
  outcome: FaceMatchOutcome;
  code: string;
  /** Normalised score in [0, 1]; null when a descriptor is missing. */
  similarity: number | null;
  /** The pass threshold that was applied; null when unavailable. */
  thresholdUsed: number | null;
  reasons: string[];
};

function isDescriptor(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === FACE_DESCRIPTOR_LENGTH &&
    value.every((item) => typeof item === "number" && Number.isFinite(item))
  );
}

/** Raw cosine similarity of two 128-D descriptors, or null when either is unusable. */
export function cosineSimilarity(reference: unknown, probe: unknown): number | null {
  if (!isDescriptor(reference) || !isDescriptor(probe)) return null;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < FACE_DESCRIPTOR_LENGTH; i += 1) {
    dot += reference[i] * probe[i];
    magA += reference[i] * reference[i];
    magB += probe[i] * probe[i];
  }
  if (magA === 0 || magB === 0) return null;
  const value = dot / (Math.sqrt(magA) * Math.sqrt(magB));
  return Math.max(-1, Math.min(1, value));
}

function normalizeThresholds(thresholds?: { pass?: number; review?: number }): { pass: number; review: number } {
  const pass = Number(thresholds?.pass);
  const review = Number(thresholds?.review);
  const valid =
    Number.isFinite(pass) &&
    Number.isFinite(review) &&
    pass > 0 &&
    pass <= 1 &&
    review >= 0 &&
    review < pass;
  return valid ? { pass, review } : { ...DEFAULT_FACE_MATCH_THRESHOLDS };
}

/**
 * Compare the document-portrait descriptor with the live-selfie descriptor.
 * Fails closed on a decided mismatch; a missing descriptor is `UNAVAILABLE`
 * (a capture problem, not an identity problem), which the caller keeps distinct.
 */
export function matchFaceDescriptors(input: {
  reference?: unknown;
  probe?: unknown;
  thresholds?: { pass?: number; review?: number };
}): FaceMatchVerdict {
  const { pass, review } = normalizeThresholds(input.thresholds);
  const cosine = cosineSimilarity(input.reference, input.probe);
  if (cosine === null) {
    return {
      outcome: "UNAVAILABLE",
      code: "FACE_MATCH_UNAVAILABLE",
      similarity: null,
      thresholdUsed: null,
      reasons: ["A face descriptor was unavailable for comparison."],
    };
  }
  const similarity = Math.round(((1 + cosine) / 2) * 100000) / 100000;
  if (similarity >= pass) {
    return { outcome: "PASS", code: "FACE_MATCH_PASS", similarity, thresholdUsed: pass, reasons: [] };
  }
  if (similarity >= review) {
    return {
      outcome: "REVIEW_REQUIRED",
      code: "FACE_MATCH_REVIEW",
      similarity,
      thresholdUsed: review,
      reasons: ["The selfie and the document portrait are close but not an automatic match."],
    };
  }
  return {
    outcome: "FAIL",
    code: "FACE_MATCH_FAILED",
    similarity,
    thresholdUsed: review,
    reasons: ["The selfie does not match the document portrait closely enough."],
  };
}
