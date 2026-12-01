import { z } from "zod";
import {
  DEFAULT_PROMOTIONAL_BANNER_SETTINGS,
  MAX_PROMOTIONAL_BANNERS,
  MAX_ROTATION_DAYS,
  MAX_VISIBLE_BANNERS,
  MIN_ROTATION_DAYS,
  MIN_VISIBLE_BANNERS,
  PROMOTIONAL_BANNERS_SETTING_KEY,
  isAllowedBannerImageSource,
  isAllowedBannerLink,
  normalizePromotionalBannerInput,
  normalizePromotionalBannerSettings,
  validatePromotionalBannerInput,
  validatePromotionalBannerSettings,
  type PromotionalBanner,
  type PromotionalBannerFeed,
  type PromotionalBannerSettings,
} from "../shared/promotional-banners";
import {
  deletePromotionalBannerById,
  getAppSetting,
  listPromotionalBanners,
  setAppSetting,
  upsertPromotionalBanner,
} from "./db";

export const promotionalBannerSettingsInput = z.object({
  enabled: z.boolean(),
  rotationCount: z.number().int().min(1).max(MAX_PROMOTIONAL_BANNERS),
  rotationDays: z.number().int().min(MIN_ROTATION_DAYS).max(MAX_ROTATION_DAYS),
  visibleCount: z.number().int().min(MIN_VISIBLE_BANNERS).max(MAX_VISIBLE_BANNERS),
}).strict();

export const promotionalBannerInput = z.object({
  id: z.number().int().positive().optional(),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(600).optional().default(""),
  imageUrl: z.string().trim().min(1),
  linkUrl: z.string().trim().max(500).optional().default(""),
  ctaLabel: z.string().trim().max(60).optional().default(""),
  displayOrder: z.number().int().min(0).max(100_000).optional(),
  isActive: z.boolean().optional().default(true),
}).strict();

export type AdminPromotionalBannerState = {
  settings: PromotionalBannerSettings;
  banners: PromotionalBanner[];
  maxBanners: number;
};

async function readPromotionalBannerSettings(): Promise<PromotionalBannerSettings> {
  const raw = await getAppSetting(PROMOTIONAL_BANNERS_SETTING_KEY);
  if (!raw) return normalizePromotionalBannerSettings(DEFAULT_PROMOTIONAL_BANNER_SETTINGS);
  try {
    return normalizePromotionalBannerSettings(JSON.parse(raw));
  } catch {
    // A malformed policy row must not break the customer rail or the admin
    // workspace; the next save replaces this single JSON document.
    return normalizePromotionalBannerSettings(DEFAULT_PROMOTIONAL_BANNER_SETTINGS);
  }
}

export async function getAdminPromotionalBannerState(): Promise<AdminPromotionalBannerState> {
  const [settings, banners] = await Promise.all([
    readPromotionalBannerSettings(),
    listPromotionalBanners(),
  ]);
  return { settings, banners, maxBanners: MAX_PROMOTIONAL_BANNERS };
}

export async function saveAdminPromotionalBannerSettings(
  updatedBy: number,
  value: unknown,
): Promise<PromotionalBannerSettings> {
  const parsed = promotionalBannerSettingsInput.parse(value);
  const settings = normalizePromotionalBannerSettings(parsed);
  const errors = validatePromotionalBannerSettings(settings);
  if (errors.length) throw new Error(errors[0]);
  await setAppSetting(PROMOTIONAL_BANNERS_SETTING_KEY, JSON.stringify(settings), updatedBy);
  return settings;
}

export async function saveAdminPromotionalBanner(
  updatedBy: number,
  value: unknown,
): Promise<PromotionalBanner> {
  const parsed = promotionalBannerInput.parse(value);
  const normalized = normalizePromotionalBannerInput(parsed);
  const errors = validatePromotionalBannerInput(normalized);
  if (errors.length) throw new Error(errors[0]);
  if (!isAllowedBannerImageSource(normalized.imageUrl)) {
    throw new Error("Upload a banner image or paste an HTTPS image URL.");
  }
  if (!isAllowedBannerLink(normalized.linkUrl)) {
    throw new Error("Banner links must be an in-app path or an HTTPS URL.");
  }
  if (!normalized.id) {
    const existing = await listPromotionalBanners();
    if (existing.length >= MAX_PROMOTIONAL_BANNERS) {
      throw new Error(`You can store up to ${MAX_PROMOTIONAL_BANNERS} banners. Delete one before adding another.`);
    }
  }
  return upsertPromotionalBanner({
    ...normalized,
    displayOrder: parsed.displayOrder,
    updatedBy,
  });
}

export async function removeAdminPromotionalBanner(id: number): Promise<{ id: number; deleted: boolean }> {
  const deleted = await deletePromotionalBannerById(id);
  if (!deleted) throw new Error("That banner no longer exists. Refresh and try again.");
  return { id, deleted };
}

export async function getCustomerPromotionalBanners(): Promise<PromotionalBannerFeed> {
  const settings = await readPromotionalBannerSettings();
  if (!settings.enabled) {
    return { enabled: false, rotationDays: settings.rotationDays, visibleCount: settings.visibleCount, banners: [] };
  }
  const all = await listPromotionalBanners();
  const banners = all
    .filter(banner => banner.isActive)
    .slice(0, settings.rotationCount)
    .map(banner => ({
      id: banner.id,
      title: banner.title,
      description: banner.description,
      imageUrl: banner.imageUrl,
      linkUrl: banner.linkUrl,
      ctaLabel: banner.ctaLabel,
    }));
  return { enabled: settings.enabled, rotationDays: settings.rotationDays, visibleCount: settings.visibleCount, banners };
}
