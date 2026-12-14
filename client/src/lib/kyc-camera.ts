/**
 * Pure helpers for the guided KYC camera experience.
 *
 * Deliberately free of any DOM access so the front/rear camera selection and the
 * camera-error copy can be unit-tested, and so the face and document capture
 * components share one definition instead of drifting apart. The roadmap calls
 * this out explicitly: "mobile rear/front camera selection" under accessibility.
 */

/** The two camera facings browsers expose through `facingMode`. */
export type CameraFacing = "user" | "environment";

/** Flip between the front (`user`) and rear (`environment`) camera. */
export function nextFacing(current: CameraFacing): CameraFacing {
  return current === "user" ? "environment" : "user";
}

/** Human label for a facing, used on the camera-switch control. */
export function facingLabel(facing: CameraFacing): string {
  return facing === "user" ? "front camera" : "back camera";
}

/** Count the video-input devices so the switch is only offered when >1 exists. */
export function countVideoInputs(devices: Array<{ kind?: string }> | undefined): number {
  if (!Array.isArray(devices)) return 0;
  return devices.filter((device) => device?.kind === "videoinput").length;
}

/**
 * Whether the platform exposes more than one camera, so the front/rear switch is
 * only offered when it will actually do something. Accepts the `mediaDevices`
 * object (or any object with `enumerateDevices`) so it can be unit-tested.
 */
export async function cameraSupportsSwitching(
  mediaDevices: Pick<MediaDevices, "enumerateDevices"> | undefined,
): Promise<boolean> {
  if (!mediaDevices?.enumerateDevices) return false;
  try {
    return countVideoInputs(await mediaDevices.enumerateDevices()) > 1;
  } catch {
    return false;
  }
}

/**
 * Turn a `getUserMedia` rejection into a sentence a customer can act on. We only
 * distinguish the cases the browser actually reports by name; anything else keeps
 * the caller's own fallback so the message still fits the surrounding UI.
 */
export function describeCameraError(error: unknown, fallback: string): string {
  const name =
    error && typeof error === "object" && "name" in error
      ? String((error as { name?: unknown }).name ?? "")
      : "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return "Camera access is blocked. Allow camera permission in your browser settings, then try again.";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return "No usable camera was found on this device. Use the file upload option instead.";
    case "NotReadableError":
    case "TrackStartError":
      return "Your camera is busy in another app. Close it and try again.";
    default:
      return fallback;
  }
}
