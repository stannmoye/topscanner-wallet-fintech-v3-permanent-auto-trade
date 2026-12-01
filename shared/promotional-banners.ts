// Shared contract for the customer-portal rotating promotional banners.
//
// The admin workspace stores the banner records (image + copy) that the customer
// rail rotates through, plus a small policy document that controls whether the
// rotation is on and how often it advances. Keeping the normalisation and image
// validation here means the server, the admin console and the customer portal
// all agree on the exact same rules.

export const MAX_PROMOTIONAL_BANNERS = 100;
export const MIN_ROTATION_SECONDS = 3;
export const MAX_ROTATION_SECONDS = 3600;
/** Largest inline (base64) banner image we accept, in characters. */
export const MAX_BANNER_IMAGE_CHARS = 700_000;

export type PromotionalBannerSettings = {
  enabled: boolean;
  /** How many of the active banners take part in the rotation (1–100). */
  rotationCount: number;
  /** Seconds between rotation steps. */
  rotationSeconds: number;
};

export const DEFAULT_PROMOTIONAL_BANNER_SETTINGS: PromotionalBannerSettings = {
  enabled: true,
  rotationCount: 6,
  rotationSeconds: 8,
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
  rotationSeconds: number;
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
    rotationSeconds: clampInteger(
      source.rotationSeconds,
      MIN_ROTATION_SECONDS,
      MAX_ROTATION_SECONDS,
      DEFAULT_PROMOTIONAL_BANNER_SETTINGS.rotationSeconds,
    ),
  };
}

export function validatePromotionalBannerSettings(settings: PromotionalBannerSettings): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(settings.rotationCount) || settings.rotationCount < 1 || settings.rotationCount > MAX_PROMOTIONAL_BANNERS) {
    errors.push(`Banners in rotation must be a whole number between 1 and ${MAX_PROMOTIONAL_BANNERS}.`);
  }
  if (!Number.isInteger(settings.rotationSeconds) || settings.rotationSeconds < MIN_ROTATION_SECONDS || settings.rotationSeconds > MAX_ROTATION_SECONDS) {
    errors.push(`Rotation interval must be between ${MIN_ROTATION_SECONDS} and ${MAX_ROTATION_SECONDS} seconds.`);
  }
  return errors;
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
