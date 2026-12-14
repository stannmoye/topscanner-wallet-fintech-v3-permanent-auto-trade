import { describe, expect, it } from "vitest";
import { cameraSupportsSwitching, countVideoInputs, describeCameraError, facingLabel, nextFacing } from "./kyc-camera";

describe("kyc camera selection helpers", () => {
  it("flips between the front and rear camera", () => {
    expect(nextFacing("user")).toBe("environment");
    expect(nextFacing("environment")).toBe("user");
    // Flipping twice returns to the original facing.
    expect(nextFacing(nextFacing("user"))).toBe("user");
  });

  it("labels each facing for the switch control", () => {
    expect(facingLabel("user")).toBe("front camera");
    expect(facingLabel("environment")).toBe("back camera");
  });

  it("counts only video-input devices and tolerates a missing list", () => {
    const devices = [
      { kind: "audioinput" },
      { kind: "videoinput" },
      { kind: "videoinput" },
      { kind: "audiooutput" },
    ];
    expect(countVideoInputs(devices)).toBe(2);
    expect(countVideoInputs([])).toBe(0);
    expect(countVideoInputs(undefined)).toBe(0);
  });

  it("offers camera switching only when more than one camera exists", async () => {
    const twoCameras = { enumerateDevices: async () => [{ kind: "videoinput" }, { kind: "videoinput" }] };
    const oneCamera = { enumerateDevices: async () => [{ kind: "videoinput" }] };
    const broken = { enumerateDevices: async () => { throw new Error("denied"); } };
    expect(await cameraSupportsSwitching(twoCameras)).toBe(true);
    expect(await cameraSupportsSwitching(oneCamera)).toBe(false);
    expect(await cameraSupportsSwitching(broken)).toBe(false);
    expect(await cameraSupportsSwitching(undefined)).toBe(false);
  });

  it("maps the browser camera errors a customer can act on", () => {
    expect(describeCameraError({ name: "NotAllowedError" }, "fallback")).toContain("blocked");
    expect(describeCameraError({ name: "PermissionDeniedError" }, "fallback")).toContain("blocked");
    expect(describeCameraError({ name: "SecurityError" }, "fallback")).toContain("blocked");
    expect(describeCameraError({ name: "NotFoundError" }, "fallback")).toContain("No usable camera");
    expect(describeCameraError({ name: "OverconstrainedError" }, "fallback")).toContain("No usable camera");
    expect(describeCameraError({ name: "NotReadableError" }, "fallback")).toContain("busy");
  });

  it("falls back for unknown or malformed errors", () => {
    expect(describeCameraError({ name: "WeirdError" }, "fallback")).toBe("fallback");
    expect(describeCameraError(new Error("boom"), "fallback")).toBe("fallback");
    expect(describeCameraError(null, "fallback")).toBe("fallback");
    expect(describeCameraError("nope", "fallback")).toBe("fallback");
  });
});
