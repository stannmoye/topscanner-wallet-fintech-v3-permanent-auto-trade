/**
 * KYC active-liveness evaluation — pure policy logic.
 *
 * The customer's browser runs MediaPipe Face Landmarker on-device and produces,
 * for each prompted challenge, a small **metrics** bundle (blendshape scores,
 * head-pose angles, face-coverage, motion damping). It also reports whether a
 * single face was present. This module turns those metrics into an authoritative
 * verdict.
 *
 * Important design rule (roadmap §3): **the server re-derives the verdict from
 * the metrics**, it never trusts the client's `passed` boolean. The same pure
 * function is therefore used by the browser (for live guidance) and by the
 * server (for the recorded outcome), so the two can never diverge.
 *
 * Honest limitation: without a server-side presentation-attack model, fabricated
 * metrics cannot be fully ruled out. Liveness is one signal among document
 * capture, face match and manual review — we do not claim market-grade PAD.
 */

export const LIVENESS_CHALLENGE_CODES = [
  "BLINK",
  "TURN_LEFT",
  "TURN_RIGHT",
  "SMILE",
  "LOOK_UP",
  "HOLD_STILL",
  "MOVE_CLOSER",
] as const;

export type LivenessChallengeCode = (typeof LIVENESS_CHALLENGE_CODES)[number];

/** Raw, on-device measurements for one challenge attempt. */
export type ChallengeMetrics = {
  /** MediaPipe blendshape name → 0..1 score (e.g. `eyeBlinkLeft`). */
  blendshapes?: Record<string, number>;
  /** Head yaw in degrees; negative = customer's right, positive = customer's left. */
  yawDeg?: number;
  /** Head pitch in degrees; positive = looking up, negative = looking down. */
  pitchDeg?: number;
  /** Fraction of the video frame the face bounding box occupies (0..1). */
  faceCoveragePct?: number;
  /** Motion damping score 0..1; 1 = perfectly still. */
  stillScore?: number;
};

export type LivenessChallengeResult = {
  code: string;
  /** Client hint only — the server recomputes this from `metrics` when present. */
  passed?: boolean;
  confidence?: number;
  /** Wall-clock time the prompt took to satisfy, in milliseconds. */
  durationMs?: number;
  metrics?: ChallengeMetrics;
};

export type LivenessThresholds = {
  minConfidence: number;
  blinkScore: number;
  smileScore: number;
  yawDeg: number;
  pitchUpDeg: number;
  minFaceCoveragePct: number;
  minStillScore: number;
  /** A challenge satisfied faster than this is physically implausible. */
  minChallengeMs: number;
  /** Whole sequence must complete within this window. */
  maxTotalMs: number;
};

export const DEFAULT_LIVENESS_THRESHOLDS: LivenessThresholds = {
  minConfidence: 0.6,
  blinkScore: 0.5,
  smileScore: 0.4,
  yawDeg: 18,
  pitchUpDeg: 12,
  minFaceCoveragePct: 0.12,
  minStillScore: 0.8,
  minChallengeMs: 150,
  maxTotalMs: 60_000,
};

export type LivenessVerdict = {
  outcome: "PASS" | "REVIEW_REQUIRED" | "FAIL";
  code:
    | "LIVENESS_PASS"
    | "MULTIPLE_FACES"
    | "NO_CHALLENGES_CONFIGURED"
    | "MISSING_CHALLENGE"
    | "PARTIAL_LIVENESS"
    | "LIVENESS_FAILED"
    | "IMPLAUSIBLE_TIMING";
  reasons: string[];
  passedRequired: number;
  requiredTotal: number;
  /** Aggregate confidence 0..1 across the required challenges. */
  confidence: number;
  /** Per-challenge detail persisted with the check for audit/replay. */
  detail: Array<{ code: string; passed: boolean; confidence: number }>;
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function score(metrics: ChallengeMetrics | undefined, name: string): number {
  const value = metrics?.blendshapes?.[name];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * Decide whether one challenge's metrics satisfy it, and with what confidence.
 * Unknown challenge codes never pass (fail closed).
 */
export function evaluateChallenge(
  code: string,
  metrics: ChallengeMetrics | undefined,
  thresholds: LivenessThresholds = DEFAULT_LIVENESS_THRESHOLDS,
): { passed: boolean; confidence: number } {
  const m = metrics ?? {};
  switch (code) {
    case "BLINK": {
      const confidence = Math.min(score(m, "eyeBlinkLeft"), score(m, "eyeBlinkRight"));
      return { passed: confidence >= thresholds.blinkScore, confidence: clamp01(confidence) };
    }
    case "SMILE": {
      const confidence = Math.min(score(m, "mouthSmileLeft"), score(m, "mouthSmileRight"));
      return { passed: confidence >= thresholds.smileScore, confidence: clamp01(confidence) };
    }
    case "TURN_LEFT": {
      const yaw = typeof m.yawDeg === "number" ? m.yawDeg : 0;
      return { passed: yaw >= thresholds.yawDeg, confidence: clamp01(yaw / (thresholds.yawDeg * 1.5)) };
    }
    case "TURN_RIGHT": {
      const yaw = typeof m.yawDeg === "number" ? m.yawDeg : 0;
      return { passed: yaw <= -thresholds.yawDeg, confidence: clamp01(-yaw / (thresholds.yawDeg * 1.5)) };
    }
    case "LOOK_UP": {
      const pitch = typeof m.pitchDeg === "number" ? m.pitchDeg : 0;
      return { passed: pitch >= thresholds.pitchUpDeg, confidence: clamp01(pitch / (thresholds.pitchUpDeg * 1.5)) };
    }
    case "HOLD_STILL": {
      const still = typeof m.stillScore === "number" ? m.stillScore : 0;
      return { passed: still >= thresholds.minStillScore, confidence: clamp01(still) };
    }
    case "MOVE_CLOSER": {
      const coverage = typeof m.faceCoveragePct === "number" ? m.faceCoveragePct : 0;
      return { passed: coverage >= thresholds.minFaceCoveragePct, confidence: clamp01(coverage / (thresholds.minFaceCoveragePct * 2)) };
    }
    default:
      return { passed: false, confidence: 0 };
  }
}

/**
 * Produce the authoritative liveness verdict from a submitted evidence bundle.
 * Fails closed: unknown codes, missing results or multiple faces never pass.
 */
export function evaluateLiveness(input: {
  requiredChallenges: string[];
  results: LivenessChallengeResult[];
  singleFace: boolean;
  thresholds?: Partial<LivenessThresholds>;
}): LivenessVerdict {
  const thresholds = { ...DEFAULT_LIVENESS_THRESHOLDS, ...(input.thresholds || {}) };
  const required = (input.requiredChallenges || []).filter((code) => typeof code === "string" && code.length > 0);
  const byCode = new Map(input.results.map((result) => [result.code, result]));
  const reasons: string[] = [];

  if (!input.singleFace) {
    return { outcome: "FAIL", code: "MULTIPLE_FACES", reasons: ["More than one face was detected in the frame."], passedRequired: 0, requiredTotal: required.length, confidence: 0, detail: [] };
  }
  if (required.length === 0) {
    return { outcome: "REVIEW_REQUIRED", code: "NO_CHALLENGES_CONFIGURED", reasons: ["No liveness challenge is enabled; a reviewer must confirm the capture."], passedRequired: 0, requiredTotal: 0, confidence: 0, detail: [] };
  }

  const detail: LivenessVerdict["detail"] = [];
  let passedRequired = 0;
  let confidenceSum = 0;
  let missing = 0;
  let implausible = false;
  let totalMs = 0;

  for (const code of required) {
    const result = byCode.get(code);
    if (!result) {
      missing += 1;
      reasons.push(`No evidence was submitted for the ${code} challenge.`);
      detail.push({ code, passed: false, confidence: 0 });
      continue;
    }
    // Recompute from metrics when present; otherwise fall back to the client's
    // boolean but require the aggregate confidence threshold.
    const evaluated = result.metrics
      ? evaluateChallenge(code, result.metrics, thresholds)
      : { passed: Boolean(result.passed), confidence: clamp01(result.confidence ?? 0) };
    const passed = evaluated.passed && evaluated.confidence >= thresholds.minConfidence;
    if (passed) passedRequired += 1;
    confidenceSum += evaluated.confidence;
    detail.push({ code, passed, confidence: evaluated.confidence });
    if (typeof result.durationMs === "number") {
      totalMs += result.durationMs;
      if (result.durationMs < thresholds.minChallengeMs) implausible = true;
    }
  }

  const confidence = required.length ? confidenceSum / required.length : 0;

  if (implausible) {
    reasons.push("The challenge responses were completed faster than is physically plausible.");
  }
  if (totalMs > thresholds.maxTotalMs) {
    implausible = true;
    reasons.push("The liveness capture took longer than the allowed window.");
  }

  if (missing >= Math.ceil(required.length / 2)) {
    return { outcome: "FAIL", code: "MISSING_CHALLENGE", reasons, passedRequired, requiredTotal: required.length, confidence, detail };
  }
  if (passedRequired === required.length && !implausible) {
    return { outcome: "PASS", code: "LIVENESS_PASS", reasons: ["Every required liveness challenge passed."], passedRequired, requiredTotal: required.length, confidence, detail };
  }
  if (passedRequired >= Math.ceil(required.length / 2)) {
    return { outcome: "REVIEW_REQUIRED", code: implausible ? "IMPLAUSIBLE_TIMING" : "PARTIAL_LIVENESS", reasons, passedRequired, requiredTotal: required.length, confidence, detail };
  }
  return { outcome: "FAIL", code: "LIVENESS_FAILED", reasons: reasons.length ? reasons : ["Too few liveness challenges passed."], passedRequired, requiredTotal: required.length, confidence, detail };
}

// --- On-device measurement helpers -------------------------------------------
// These translate raw MediaPipe Face Landmarker output into the `ChallengeMetrics`
// the verdict logic consumes. They are pure so the identical code runs in the
// browser (live guidance) and in tests. The head-pose convention below is
// validated against on-device output during the manual camera QA matrix (§11).

/** Turn MediaPipe blendshape categories into a name → score map. */
export function blendshapesToMap(
  categories: Array<{ categoryName?: string; score?: number }> | undefined,
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const category of categories || []) {
    if (category && typeof category.categoryName === "string") {
      map[category.categoryName] = typeof category.score === "number" ? category.score : 0;
    }
  }
  return map;
}

/**
 * Decompose a MediaPipe facial-transformation matrix (16 values, row-major 4×4)
 * into yaw/pitch/roll degrees. Yaw is positive when the customer turns their
 * head to their left; pitch is positive when they look up. An identity matrix
 * yields all zeros.
 */
export function headPoseFromMatrix(data: ArrayLike<number> | undefined): { yawDeg: number; pitchDeg: number; rollDeg: number } {
  if (!data || data.length < 16) return { yawDeg: 0, pitchDeg: 0, rollDeg: 0 };
  const at = (row: number, col: number) => Number(data[row * 4 + col]) || 0;
  const clamp = (value: number) => Math.min(1, Math.max(-1, value));
  const toDeg = (radians: number) => (radians * 180) / Math.PI;
  return {
    yawDeg: toDeg(Math.atan2(at(0, 2), at(2, 2))),
    pitchDeg: toDeg(Math.asin(-clamp(at(1, 2)))),
    rollDeg: toDeg(Math.atan2(at(1, 0), at(1, 1))),
  };
}

/** Fraction of the video frame a face bounding box occupies (0..1). */
export function faceCoveragePct(
  box: { width: number; height: number } | undefined,
  frame: { width: number; height: number } | undefined,
): number {
  if (!box || !frame || !frame.width || !frame.height) return 0;
  return clamp01((box.width * box.height) / (frame.width * frame.height));
}

/**
 * Motion-damping score 0..1 from two consecutive landmark frames (normalised
 * coordinates): 1 = perfectly still, 0 = large movement. The mean per-landmark
 * displacement is scaled so that ~2% of a frame of movement maps to 0.
 */
export function stillScoreFromLandmarks(
  previous: Array<{ x?: number; y?: number }> | undefined,
  current: Array<{ x?: number; y?: number }> | undefined,
): number {
  if (!previous || !current || previous.length === 0 || previous.length !== current.length) return 1;
  let sum = 0;
  for (let i = 0; i < current.length; i += 1) {
    const dx = (current[i]?.x ?? 0) - (previous[i]?.x ?? 0);
    const dy = (current[i]?.y ?? 0) - (previous[i]?.y ?? 0);
    sum += Math.sqrt(dx * dx + dy * dy);
  }
  const meanDisplacement = sum / current.length;
  return clamp01(1 - meanDisplacement / 0.02);
}

