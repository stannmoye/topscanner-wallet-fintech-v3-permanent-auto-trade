import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Roadmap §6 "Accessibility: keyboard/aria, screen-reader instructions,
// reduced-motion mode, mobile rear/front camera selection" — and the Phase 6
// "accessibility" / "mobile QA" clauses. These assertions read the sources
// directly (the source-contract pattern used across this repo) so the
// screen-reader wiring, the reduced-motion mode and the cross-device camera
// switch cannot silently regress.

const face = readFileSync(
  new URL("./components/kyc/FaceCaptureGuide.tsx", import.meta.url),
  "utf8",
);
const document = readFileSync(
  new URL("./components/kyc/DocumentCapture.tsx", import.meta.url),
  "utf8",
);
const camera = readFileSync(new URL("./lib/kyc-camera.ts", import.meta.url), "utf8");
const kyc = readFileSync(new URL("./components/KycCenter.tsx", import.meta.url), "utf8");
const kycCss = readFileSync(new URL("./customer-kyc.css", import.meta.url), "utf8");

describe("KYC accessibility — screen-reader instructions & aria", () => {
  it("links the live-camera previews to concise screen-reader instructions", () => {
    expect(face).toContain('aria-describedby="kyc-face-instructions"');
    expect(face).toContain('id="kyc-face-instructions"');
    expect(face).toContain('className="sr-only"');
    expect(document).toContain('aria-describedby="kyc-doc-instructions"');
    expect(document).toContain('id="kyc-doc-instructions"');
  });

  it("announces stage-level status through a single polite live region", () => {
    const liveRegion = '<p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{liveMessage}</p>';
    expect(face).toContain(liveRegion);
    expect(document).toContain(liveRegion);
  });

  it("marks busy stages and decorative icons so assistive tech is not spammed", () => {
    expect(face).toContain('aria-busy={status === "loading" || status === "submitting"}');
    expect(document).toContain("aria-busy={busy}");
    expect(face).toContain('aria-hidden="true"');
    expect(document).toContain('aria-hidden="true"');
  });

  it("labels the liveness challenge list and progress for keyboard/AT users", () => {
    expect(face).toContain('aria-label="Liveness challenges"');
    expect(face).toContain('aria-current={index === indexRef.current');
    expect(face).toContain('role="progressbar" aria-label="Liveness challenge progress"');
  });

  it("labels the refresh control and surfaces inline feedback as a status in the KYC centre", () => {
    expect(kyc).toContain('aria-label="Refresh verification status"');
    expect(kyc).toContain('className="kyc-feedback" role="status"');
  });
});

describe("KYC reduced-motion mode", () => {
  it("derives the mode from the shared useReducedMotion hook in both guides", () => {
    expect(face).toContain('import { useReducedMotion } from "../MotionFeedback";');
    expect(document).toContain('import { useReducedMotion } from "../MotionFeedback";');
    expect(face).toContain("const reducedMotion = useReducedMotion();");
    expect(document).toContain("const reducedMotion = useReducedMotion();");
  });

  it("toggles the reduced-motion class and data attribute on the guide roots", () => {
    expect(face).toContain('className={`kyc-face-guide${reducedMotion ? " kyc-reduced-motion" : ""}`}');
    expect(face).toContain('data-reduced-motion={reducedMotion ? "true" : undefined}');
    expect(document).toContain('className={`kyc-doc-capture${reducedMotion ? " kyc-reduced-motion" : ""}`}');
    expect(document).toContain('data-reduced-motion={reducedMotion ? "true" : undefined}');
  });

  it("stills the animations from CSS for both the class and the OS media query", () => {
    expect(kycCss).toContain(".kyc-reduced-motion .kyc-face-progress span");
    expect(kycCss).toContain(".kyc-reduced-motion .spin");
    expect(kycCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(kycCss).toContain(".kyc-face-progress span { transition: none; }");
  });
});

describe("KYC mobile rear/front camera selection", () => {
  it("exposes a pure, shared camera-facing helper module", () => {
    expect(camera).toContain('export type CameraFacing = "user" | "environment";');
    expect(camera).toContain("export function nextFacing(");
    expect(camera).toContain("export function facingLabel(");
    expect(camera).toContain("export function countVideoInputs(");
    expect(camera).toContain("export async function cameraSupportsSwitching(");
    expect(camera).toContain("export function describeCameraError(");
  });

  it("defaults the face check to the front camera and documents to the rear camera", () => {
    expect(face).toContain('const FACE_VIDEO: MediaTrackConstraints = { facingMode: "user", width: 640, height: 480 };');
    expect(document).toContain('const DOCUMENT_VIDEO: MediaTrackConstraints = { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } };');
  });

  it("only offers the switch when more than one camera is present and flips the facing", () => {
    expect(face).toContain("setCanSwitch(await cameraSupportsSwitching(navigator.mediaDevices));");
    expect(document).toContain("setCanSwitch(await cameraSupportsSwitching(navigator.mediaDevices));");
    expect(face).toContain('className="kyc-secondary-action kyc-camera-switch"');
    expect(document).toContain('className="kyc-secondary-action kyc-camera-switch"');
    expect(face).toContain("Use {facingLabel(nextFacing(facing))}");
    expect(document).toContain("Use {facingLabel(nextFacing(facing))}");
    expect(kycCss).toContain(".kyc-camera-switch");
  });

  it("uses plain-language camera error copy from the shared helper", () => {
    expect(face).toContain("describeCameraError(error,");
    expect(document).toContain("describeCameraError(reason,");
    expect(camera).toContain("Camera access is blocked.");
    expect(camera).toContain("No usable camera was found on this device.");
  });
});
