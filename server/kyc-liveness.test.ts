import { describe, expect, it } from "vitest";
import {
  DEFAULT_LIVENESS_THRESHOLDS,
  blendshapesToMap,
  evaluateChallenge,
  evaluateLiveness,
  faceCoveragePct,
  headPoseFromMatrix,
  stillScoreFromLandmarks,
  type ChallengeMetrics,
  type LivenessChallengeResult,
} from "@shared/kyc-liveness";

function result(code: string, overrides: Partial<LivenessChallengeResult> = {}): LivenessChallengeResult {
  return { code, durationMs: 1000, ...overrides };
}

function pass(code: string, metrics: ChallengeMetrics): LivenessChallengeResult {
  return result(code, { metrics });
}

const BLINK_PASS: ChallengeMetrics = { blendshapes: { eyeBlinkLeft: 0.9, eyeBlinkRight: 0.9 } };
const SMILE_PASS: ChallengeMetrics = { blendshapes: { mouthSmileLeft: 0.8, mouthSmileRight: 0.8 } };

describe("evaluateChallenge", () => {
  it("passes BLINK only when both eyes close past the threshold", () => {
    expect(evaluateChallenge("BLINK", BLINK_PASS).passed).toBe(true);
    expect(evaluateChallenge("BLINK", { blendshapes: { eyeBlinkLeft: 0.4, eyeBlinkRight: 0.4 } }).passed).toBe(false);
    expect(evaluateChallenge("BLINK", { blendshapes: { eyeBlinkLeft: 0.9, eyeBlinkRight: 0.1 } }).passed).toBe(false);
  });

  it("passes SMILE only when both mouth corners rise past the threshold", () => {
    expect(evaluateChallenge("SMILE", SMILE_PASS).passed).toBe(true);
    expect(evaluateChallenge("SMILE", { blendshapes: { mouthSmileLeft: 0.2, mouthSmileRight: 0.2 } }).passed).toBe(false);
  });

  it("requires opposite yaw signs for TURN_LEFT and TURN_RIGHT", () => {
    expect(evaluateChallenge("TURN_LEFT", { yawDeg: 20 }).passed).toBe(true);
    expect(evaluateChallenge("TURN_LEFT", { yawDeg: -20 }).passed).toBe(false);
    expect(evaluateChallenge("TURN_RIGHT", { yawDeg: -20 }).passed).toBe(true);
    expect(evaluateChallenge("TURN_RIGHT", { yawDeg: 20 }).passed).toBe(false);
  });

  it("requires a positive pitch for LOOK_UP", () => {
    expect(evaluateChallenge("LOOK_UP", { pitchDeg: 15 }).passed).toBe(true);
    expect(evaluateChallenge("LOOK_UP", { pitchDeg: -15 }).passed).toBe(false);
  });

  it("requires a high stillness score for HOLD_STILL", () => {
    expect(evaluateChallenge("HOLD_STILL", { stillScore: 0.9 }).passed).toBe(true);
    expect(evaluateChallenge("HOLD_STILL", { stillScore: 0.5 }).passed).toBe(false);
  });

  it("requires enough face coverage for MOVE_CLOSER", () => {
    expect(evaluateChallenge("MOVE_CLOSER", { faceCoveragePct: 0.2 }).passed).toBe(true);
    expect(evaluateChallenge("MOVE_CLOSER", { faceCoveragePct: 0.05 }).passed).toBe(false);
  });

  it("fails closed for unknown or empty challenge codes", () => {
    expect(evaluateChallenge("NOD", { blendshapes: { eyeBlinkLeft: 1 } }).passed).toBe(false);
    expect(evaluateChallenge("", {}).passed).toBe(false);
    expect(evaluateChallenge("BLINK", undefined).passed).toBe(false);
  });
});

describe("evaluateLiveness", () => {
  it("passes when every required challenge passes on a single face", () => {
    const verdict = evaluateLiveness({
      requiredChallenges: ["BLINK", "SMILE"],
      results: [pass("BLINK", BLINK_PASS), pass("SMILE", SMILE_PASS)],
      singleFace: true,
    });
    expect(verdict.outcome).toBe("PASS");
    expect(verdict.code).toBe("LIVENESS_PASS");
    expect(verdict.passedRequired).toBe(2);
    expect(verdict.requiredTotal).toBe(2);
  });

  it("fails immediately when more than one face is present", () => {
    const verdict = evaluateLiveness({
      requiredChallenges: ["BLINK"],
      results: [pass("BLINK", BLINK_PASS)],
      singleFace: false,
    });
    expect(verdict.outcome).toBe("FAIL");
    expect(verdict.code).toBe("MULTIPLE_FACES");
  });

  it("requires review when no challenge is configured", () => {
    const verdict = evaluateLiveness({ requiredChallenges: [], results: [], singleFace: true });
    expect(verdict.outcome).toBe("REVIEW_REQUIRED");
    expect(verdict.code).toBe("NO_CHALLENGES_CONFIGURED");
  });

  it("fails when most required challenges have no submitted evidence", () => {
    const verdict = evaluateLiveness({
      requiredChallenges: ["BLINK", "SMILE", "TURN_LEFT", "HOLD_STILL"],
      results: [pass("BLINK", BLINK_PASS)],
      singleFace: true,
    });
    expect(verdict.outcome).toBe("FAIL");
    expect(verdict.code).toBe("MISSING_CHALLENGE");
  });

  it("routes a partial pass to manual review", () => {
    const verdict = evaluateLiveness({
      requiredChallenges: ["BLINK", "SMILE", "TURN_LEFT", "HOLD_STILL"],
      results: [
        pass("BLINK", BLINK_PASS),
        pass("SMILE", SMILE_PASS),
        result("TURN_LEFT", { metrics: { yawDeg: 0 } }),
        result("HOLD_STILL", { metrics: { stillScore: 0 } }),
      ],
      singleFace: true,
    });
    expect(verdict.outcome).toBe("REVIEW_REQUIRED");
    expect(verdict.code).toBe("PARTIAL_LIVENESS");
    expect(verdict.passedRequired).toBe(2);
  });

  it("flags a full pass with implausibly fast responses for review", () => {
    const verdict = evaluateLiveness({
      requiredChallenges: ["BLINK", "SMILE"],
      results: [pass("BLINK", BLINK_PASS), pass("SMILE", SMILE_PASS)].map((row) => ({ ...row, durationMs: 10 })),
      singleFace: true,
    });
    expect(verdict.outcome).toBe("REVIEW_REQUIRED");
    expect(verdict.code).toBe("IMPLAUSIBLE_TIMING");
  });

  it("flags a capture that runs past the allowed window for review", () => {
    const verdict = evaluateLiveness({
      requiredChallenges: ["BLINK", "SMILE"],
      results: [pass("BLINK", BLINK_PASS), pass("SMILE", SMILE_PASS)].map((row) => ({ ...row, durationMs: DEFAULT_LIVENESS_THRESHOLDS.maxTotalMs })),
      singleFace: true,
    });
    expect(verdict.outcome).toBe("REVIEW_REQUIRED");
    expect(verdict.code).toBe("IMPLAUSIBLE_TIMING");
  });

  it("fails when too few challenges pass", () => {
    const verdict = evaluateLiveness({
      requiredChallenges: ["BLINK", "SMILE", "TURN_LEFT", "HOLD_STILL"],
      results: [
        pass("BLINK", BLINK_PASS),
        result("SMILE", { metrics: { blendshapes: { mouthSmileLeft: 0, mouthSmileRight: 0 } } }),
        result("TURN_LEFT", { metrics: { yawDeg: 0 } }),
        result("HOLD_STILL", { metrics: { stillScore: 0 } }),
      ],
      singleFace: true,
    });
    expect(verdict.outcome).toBe("FAIL");
    expect(verdict.code).toBe("LIVENESS_FAILED");
  });

  it("does not trust a client boolean when metrics say otherwise", () => {
    const verdict = evaluateLiveness({
      requiredChallenges: ["BLINK"],
      results: [result("BLINK", { passed: true, confidence: 1, metrics: { blendshapes: { eyeBlinkLeft: 0, eyeBlinkRight: 0 } } })],
      singleFace: true,
    });
    expect(verdict.outcome).toBe("FAIL");
    expect(verdict.detail[0]?.passed).toBe(false);
  });

  it("honours a stricter confidence override", () => {
    const verdict = evaluateLiveness({
      requiredChallenges: ["SMILE"],
      results: [pass("SMILE", SMILE_PASS)],
      singleFace: true,
      thresholds: { minConfidence: 0.95 },
    });
    expect(verdict.outcome).toBe("FAIL");
  });
});

describe("blendshapesToMap", () => {
  it("maps category names to scores and defaults a missing score to zero", () => {
    const map = blendshapesToMap([{ categoryName: "eyeBlinkLeft", score: 0.5 }, { categoryName: "jawOpen" }, { score: 1 }]);
    expect(map).toEqual({ eyeBlinkLeft: 0.5, jawOpen: 0 });
  });

  it("returns an empty object for undefined input", () => {
    expect(blendshapesToMap(undefined)).toEqual({});
  });
});

describe("headPoseFromMatrix", () => {
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

  const expectZeroPose = (pose: { yawDeg: number; pitchDeg: number; rollDeg: number }) => {
    expect(pose.yawDeg).toBeCloseTo(0, 6);
    expect(pose.pitchDeg).toBeCloseTo(0, 6);
    expect(pose.rollDeg).toBeCloseTo(0, 6);
  };

  it("returns zeros for an identity matrix and for missing input", () => {
    expectZeroPose(headPoseFromMatrix(identity));
    expectZeroPose(headPoseFromMatrix(undefined));
    expectZeroPose(headPoseFromMatrix([1, 2, 3]));
  });

  it("derives a positive yaw and pitch from the rotation terms", () => {
    const yawMatrix = [...identity];
    yawMatrix[2] = 0.5; // row 0, col 2
    expect(headPoseFromMatrix(yawMatrix).yawDeg).toBeGreaterThan(0);

    const pitchMatrix = [...identity];
    pitchMatrix[6] = -0.5; // row 1, col 2
    expect(headPoseFromMatrix(pitchMatrix).pitchDeg).toBeGreaterThan(0);
  });
});

describe("faceCoveragePct", () => {
  it("computes the fraction of the frame covered by the face box", () => {
    expect(faceCoveragePct({ width: 100, height: 100 }, { width: 1000, height: 1000 })).toBeCloseTo(0.01, 5);
  });

  it("returns zero for missing boxes or a zero-sized frame", () => {
    expect(faceCoveragePct(undefined, { width: 100, height: 100 })).toBe(0);
    expect(faceCoveragePct({ width: 10, height: 10 }, undefined)).toBe(0);
    expect(faceCoveragePct({ width: 10, height: 10 }, { width: 0, height: 100 })).toBe(0);
  });
});

describe("stillScoreFromLandmarks", () => {
  it("returns a perfect score for missing or identical landmarks", () => {
    expect(stillScoreFromLandmarks(undefined, [{ x: 0, y: 0 }])).toBe(1);
    expect(stillScoreFromLandmarks([{ x: 0.5, y: 0.5 }], [{ x: 0.5, y: 0.5 }])).toBe(1);
  });

  it("decays toward zero as the face moves and clamps large motion", () => {
    expect(stillScoreFromLandmarks([{ x: 0, y: 0 }], [{ x: 0.01, y: 0 }])).toBeCloseTo(0.5, 5);
    expect(stillScoreFromLandmarks([{ x: 0, y: 0 }], [{ x: 1, y: 1 }])).toBe(0);
  });

  it("returns a perfect score when the landmark counts differ", () => {
    expect(stillScoreFromLandmarks([{ x: 0, y: 0 }], [{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBe(1);
  });
});
