import { describe, expect, it } from "vitest";
import {
  DEFAULT_FACE_MATCH_THRESHOLDS,
  FACE_DESCRIPTOR_LENGTH,
  cosineSimilarity,
  matchFaceDescriptors,
} from "@shared/kyc-face-match";

function unit(index: number): number[] {
  const descriptor = new Array<number>(FACE_DESCRIPTOR_LENGTH).fill(0);
  descriptor[index] = 1;
  return descriptor;
}

// Cosine 0.5 → normalised similarity (1 + 0.5) / 2 = 0.75.
function cosineHalf(): number[] {
  const descriptor = new Array<number>(FACE_DESCRIPTOR_LENGTH).fill(0);
  descriptor[0] = 0.5;
  descriptor[1] = Math.sqrt(0.75);
  return descriptor;
}

describe("cosineSimilarity", () => {
  it("returns 1 for identical descriptors and -1 for opposites", () => {
    const a = unit(0);
    expect(cosineSimilarity(a, a)).toBeCloseTo(1, 10);
    expect(cosineSimilarity(a, a.map((value) => -value))).toBeCloseTo(-1, 10);
  });

  it("returns null when a descriptor is missing, mis-sized or non-finite", () => {
    const a = unit(0);
    expect(cosineSimilarity(null, a)).toBeNull();
    expect(cosineSimilarity(a, [1, 2, 3])).toBeNull();
    expect(cosineSimilarity(a, [...a.slice(0, 127), Number.NaN])).toBeNull();
  });

  it("returns null for a zero-magnitude descriptor", () => {
    const zero = new Array<number>(FACE_DESCRIPTOR_LENGTH).fill(0);
    expect(cosineSimilarity(zero, unit(0))).toBeNull();
  });
});

describe("matchFaceDescriptors", () => {
  it("passes an identical pair with the default thresholds", () => {
    const a = unit(0);
    const verdict = matchFaceDescriptors({ reference: a, probe: a });
    expect(verdict.outcome).toBe("PASS");
    expect(verdict.code).toBe("FACE_MATCH_PASS");
    expect(verdict.similarity).toBe(1);
    expect(verdict.thresholdUsed).toBe(DEFAULT_FACE_MATCH_THRESHOLDS.pass);
  });

  it("asks for review when the similarity sits between the thresholds", () => {
    const verdict = matchFaceDescriptors({ reference: unit(0), probe: cosineHalf() });
    expect(verdict.outcome).toBe("REVIEW_REQUIRED");
    expect(verdict.code).toBe("FACE_MATCH_REVIEW");
    expect(verdict.similarity).toBeCloseTo(0.75, 5);
    expect(verdict.thresholdUsed).toBe(DEFAULT_FACE_MATCH_THRESHOLDS.review);
  });

  it("fails a dissimilar pair", () => {
    const verdict = matchFaceDescriptors({ reference: unit(0), probe: unit(1) });
    expect(verdict.outcome).toBe("FAIL");
    expect(verdict.code).toBe("FACE_MATCH_FAILED");
    expect(verdict.similarity).toBe(0.5);
  });

  it("reports UNAVAILABLE when a descriptor is missing", () => {
    const verdict = matchFaceDescriptors({ reference: unit(0) });
    expect(verdict.outcome).toBe("UNAVAILABLE");
    expect(verdict.code).toBe("FACE_MATCH_UNAVAILABLE");
    expect(verdict.similarity).toBeNull();
    expect(verdict.thresholdUsed).toBeNull();
  });

  it("honours administrator-provided thresholds", () => {
    const verdict = matchFaceDescriptors({ reference: unit(0), probe: cosineHalf(), thresholds: { pass: 0.7, review: 0.5 } });
    expect(verdict.outcome).toBe("PASS");
    expect(verdict.thresholdUsed).toBe(0.7);
  });

  it("falls back to the defaults when the provided thresholds are malformed", () => {
    const verdict = matchFaceDescriptors({ reference: unit(0), probe: unit(0), thresholds: { pass: 0.9, review: 0.95 } });
    expect(verdict.outcome).toBe("PASS");
    expect(verdict.thresholdUsed).toBe(DEFAULT_FACE_MATCH_THRESHOLDS.pass);
  });
});
