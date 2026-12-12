// Stage G (#15): arrival & settlement alert sounds.
//
// The customer pop-up already plays a configured cue when an opportunity is
// delivered. Stage G adds a distinct settlement cue when the return is credited,
// and makes both respect a customer "mute" preference and the OS
// `prefers-reduced-motion` setting. Playback stays gated by the existing browser
// opt-in, so no cue is ever played before the customer has enabled sound.
// The resolution is pure so every branch is unit-testable without a browser.

import { normalizeNotificationVolume } from "./notification-sound-volume";

export type AlertSoundKind = "arrival" | "settlement";

export type AlertSoundPreset = { id: string; src: string };

export type AlertSoundSettings = {
  enabled?: unknown;
  volume?: unknown;
  muted?: unknown;
  /** Mirrors the OS `prefers-reduced-motion: reduce` result. */
  reducedMotion?: unknown;
  [kind: string]: unknown;
};

export type AlertSoundPlan = {
  kind: AlertSoundKind;
  presetId: string;
  src: string;
  volume: number;
  loop: false;
  reducedMotion: boolean;
};

/** Reduced motion attenuates the alert instead of removing it entirely. */
export const REDUCED_MOTION_VOLUME_SCALE = 0.6;

export function subjectPrefersReducedMotion(
  env: { reducedMotion?: unknown } = {},
): boolean {
  return env.reducedMotion === true;
}

/** A muted customer hears no alert cue at all, regardless of the enabled flag. */
export function alertSoundMuted(settings: AlertSoundSettings): boolean {
  return settings.muted === true;
}

export function alertSoundEnabled(
  settings: AlertSoundSettings,
  options: { userOptIn: boolean },
): boolean {
  return options.userOptIn === true && settings.enabled === true && settings.muted !== true;
}

/**
 * Resolve the concrete playback plan for an arrival/settlement alert, or `null`
 * when it must stay silent. `settings[kind]` selects the preset id (falling back
 * to the first preset); reduced motion scales the volume down and never loops.
 */
export function resolveAlertSoundPlayback(
  settings: AlertSoundSettings,
  kind: AlertSoundKind,
  presets: ReadonlyArray<AlertSoundPreset>,
  options: { userOptIn: boolean },
): AlertSoundPlan | null {
  if (!alertSoundEnabled(settings, options)) return null;
  if (!presets.length) return null;
  const reducedMotion = subjectPrefersReducedMotion(settings);
  const requested = typeof settings[kind] === "string" ? String(settings[kind]) : "";
  const preset = presets.find((candidate) => candidate.id === requested) ?? presets[0];
  const baseVolume = normalizeNotificationVolume(settings.volume);
  const volume = reducedMotion ? Math.round(baseVolume * REDUCED_MOTION_VOLUME_SCALE) : baseVolume;
  return { kind, presetId: preset.id, src: preset.src, volume, loop: false, reducedMotion };
}
