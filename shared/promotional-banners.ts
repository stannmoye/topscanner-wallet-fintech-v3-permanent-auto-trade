// Shared contract for the customer-portal rotating promotional banners.
//
// The admin workspace stores the banner records (image + copy) that the customer
// rail rotates through, plus a small policy document that controls whether the
// rotation is on and how often it advances. Keeping the normalisation and image
// validation here means the server, the admin console and the customer portal
// all agree on the exact same rules.

export const MAX_PROMOTIONAL_BANNERS = 100;
/** A banner stays on screen for at least a day and at most a year. */
export const MIN_ROTATION_DAYS = 1;
export const MAX_ROTATION_DAYS = 365;
/** How many banners may be stacked in the rail at the same time. */
export const MIN_VISIBLE_BANNERS = 1;
export const MAX_VISIBLE_BANNERS = 3;
/** Largest inline (base64) banner image we accept, in characters. */
export const MAX_BANNER_IMAGE_CHARS = 700_000;
export const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

export type PromotionalBannerSettings = {
  enabled: boolean;
  /** How many of the active banners take part in the rotation (1–100). */
  rotationCount: number;
  /** How many days each banner stays on screen before switching to the next. */
  rotationDays: number;
  /** How many banners are shown at once (1–3), to fill more of the rail. */
  visibleCount: number;
};

export const DEFAULT_PROMOTIONAL_BANNER_SETTINGS: PromotionalBannerSettings = {
  enabled: true,
  rotationCount: 6,
  rotationDays: 7,
  visibleCount: 1,
};

export type PromotionalBanner = {
  id: number;
  title: string;
  description: string;
  imageUrl: string;
  linkUrl: string;
  ctaLabel: string;
  displayOrder: number;
  isActive: boolean;
};

/** The trimmed shape the customer portal is allowed to receive. */
export type PromotionalBannerFeed = {
  enabled: boolean;
  rotationDays: number;
  visibleCount: number;
  banners: Array<Pick<PromotionalBanner, "id" | "title" | "description" | "imageUrl" | "linkUrl" | "ctaLabel">>;
};

export const PROMOTIONAL_BANNERS_SETTING_KEY = "customer.promotionalBanners";

function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, Math.round(numeric)));
}

export function normalizePromotionalBannerSettings(input: unknown): PromotionalBannerSettings {
  const source = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  return {
    enabled: source.enabled === false ? false : true,
    rotationCount: clampInteger(
      source.rotationCount,
      1,
      MAX_PROMOTIONAL_BANNERS,
      DEFAULT_PROMOTIONAL_BANNER_SETTINGS.rotationCount,
    ),
    rotationDays: clampInteger(
      source.rotationDays,
      MIN_ROTATION_DAYS,
      MAX_ROTATION_DAYS,
      DEFAULT_PROMOTIONAL_BANNER_SETTINGS.rotationDays,
    ),
    visibleCount: clampInteger(
      source.visibleCount,
      MIN_VISIBLE_BANNERS,
      MAX_VISIBLE_BANNERS,
      DEFAULT_PROMOTIONAL_BANNER_SETTINGS.visibleCount,
    ),
  };
}

export function validatePromotionalBannerSettings(settings: PromotionalBannerSettings): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(settings.rotationCount) || settings.rotationCount < 1 || settings.rotationCount > MAX_PROMOTIONAL_BANNERS) {
    errors.push(`Banners in rotation must be a whole number between 1 and ${MAX_PROMOTIONAL_BANNERS}.`);
  }
  if (!Number.isInteger(settings.rotationDays) || settings.rotationDays < MIN_ROTATION_DAYS || settings.rotationDays > MAX_ROTATION_DAYS) {
    errors.push(`Each banner must stay between ${MIN_ROTATION_DAYS} and ${MAX_ROTATION_DAYS} days before switching.`);
  }
  if (!Number.isInteger(settings.visibleCount) || settings.visibleCount < MIN_VISIBLE_BANNERS || settings.visibleCount > MAX_VISIBLE_BANNERS) {
    errors.push(`Banners shown at once must be a whole number between ${MIN_VISIBLE_BANNERS} and ${MAX_VISIBLE_BANNERS}.`);
  }
  return errors;
}

/**
 * The banners on screen right now, derived from the wall clock so the rail shows
 * the same set for everyone and advances at a day boundary even across reloads,
 * instead of restarting whenever the page is opened. Returns the indexes of the
 * banners to render — up to `visibleCount` of them, laid out in order — so the
 * rail can show one, two or three at once to fill the menu. With N banners and a
 * multi-day dwell time the whole set covers N × dwell days, enough to plan a full
 * year of promotions.
 */
export function resolvePromotionalBannerWindow(
  rotationDays: number,
  visibleCount: number,
  bannerCount: number,
  nowMilliseconds: number = Date.now(),
): number[] {
  if (bannerCount <= 0) return [];
  const visible = Math.max(1, Math.min(Math.round(visibleCount) || 1, bannerCount));
  const groupCount = Math.max(1, Math.ceil(bannerCount / visible));
  const dwellDays = Math.max(MIN_ROTATION_DAYS, Math.round(rotationDays) || MIN_ROTATION_DAYS);
  const elapsedDays = Math.floor(nowMilliseconds / (dwellDays * MILLISECONDS_PER_DAY));
  const groupIndex = ((elapsedDays % groupCount) + groupCount) % groupCount;
  // The last group slides back so every group renders a full set of banners
  // rather than leaving the trailing slots empty.
  const start = Math.min(groupIndex * visible, bannerCount - visible);
  return Array.from({ length: visible }, (_, offset) => start + offset);
}

/** The banner on screen when only one is shown at a time. */
export function resolvePromotionalBannerIndex(
  rotationDays: number,
  bannerCount: number,
  nowMilliseconds: number = Date.now(),
): number {
  return resolvePromotionalBannerWindow(rotationDays, 1, bannerCount, nowMilliseconds)[0] ?? 0;
}

/**
 * A banner image may be an HTTPS URL, a hosted root-relative asset path, or an
 * inline base64 data URL produced by the admin uploader. Anything else is
 * rejected so a broken or unsafe source can never reach the customer rail.
 */
export function isAllowedBannerImageSource(value: string): boolean {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return false;
  if (trimmed.length > MAX_BANNER_IMAGE_CHARS) return false;
  if (/^https:\/\/[^\s]+$/i.test(trimmed)) return true;
  if (/^\/[^\s]+\.(png|jpe?g|webp|gif|svg|avif)$/i.test(trimmed)) return true;
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(trimmed)) return true;
  return false;
}

/** A link a banner points at must be a safe in-app path or an HTTPS URL. */
export function isAllowedBannerLink(value: string): boolean {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return true;
  if (trimmed.startsWith("/")) return !trimmed.startsWith("//");
  return /^https:\/\/[^\s]+$/i.test(trimmed);
}

export function normalizePromotionalBannerInput(input: unknown): {
  id?: number;
  title: string;
  description: string;
  imageUrl: string;
  linkUrl: string;
  ctaLabel: string;
  isActive: boolean;
} {
  const source = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const rawId = Number(source.id);
  return {
    id: Number.isInteger(rawId) && rawId > 0 ? rawId : undefined,
    title: String(source.title ?? "").trim().slice(0, 160),
    description: String(source.description ?? "").trim().slice(0, 600),
    imageUrl: String(source.imageUrl ?? "").trim(),
    linkUrl: String(source.linkUrl ?? "").trim().slice(0, 500),
    ctaLabel: String(source.ctaLabel ?? "").trim().slice(0, 60),
    isActive: source.isActive === false ? false : true,
  };
}

export function validatePromotionalBannerInput(input: ReturnType<typeof normalizePromotionalBannerInput>): string[] {
  const errors: string[] = [];
  if (!input.title) errors.push("Give the banner a title.");
  if (!isAllowedBannerImageSource(input.imageUrl)) {
    errors.push("Upload a banner image or paste an HTTPS image URL.");
  }
  if (!isAllowedBannerLink(input.linkUrl)) {
    errors.push("Banner links must be an in-app path or an HTTPS URL.");
  }
  return errors;
}
