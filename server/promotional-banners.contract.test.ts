import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROMOTIONAL_BANNER_SETTINGS,
  MAX_PROMOTIONAL_BANNERS,
  MAX_ROTATION_DAYS,
  MILLISECONDS_PER_DAY,
  MIN_ROTATION_DAYS,
  isAllowedBannerImageSource,
  isAllowedBannerLink,
  normalizePromotionalBannerInput,
  normalizePromotionalBannerSettings,
  resolvePromotionalBannerIndex,
  validatePromotionalBannerInput,
  validatePromotionalBannerSettings,
} from "../shared/promotional-banners";

describe("promotional banner contract", () => {
  it("caps the stored banner library at 100", () => {
    expect(MAX_PROMOTIONAL_BANNERS).toBe(100);
  });

  it("falls back to defaults for malformed settings", () => {
    expect(normalizePromotionalBannerSettings(null)).toEqual(DEFAULT_PROMOTIONAL_BANNER_SETTINGS);
    expect(normalizePromotionalBannerSettings("nonsense")).toEqual(DEFAULT_PROMOTIONAL_BANNER_SETTINGS);
  });

  it("expresses the dwell time in days and clamps it into range", () => {
    expect(normalizePromotionalBannerSettings({ enabled: false, rotationCount: 9_999, rotationDays: 0 })).toEqual({
      enabled: false,
      rotationCount: MAX_PROMOTIONAL_BANNERS,
      rotationDays: MIN_ROTATION_DAYS,
    });
    expect(normalizePromotionalBannerSettings({ rotationCount: 0 }).rotationCount).toBe(1);
    expect(normalizePromotionalBannerSettings({ rotationDays: 99_999 }).rotationDays).toBe(MAX_ROTATION_DAYS);
  });

  it("only accepts hosted, root-relative or inline banner artwork", () => {
    expect(isAllowedBannerImageSource("https://cdn.example.com/banner.jpg")).toBe(true);
    expect(isAllowedBannerImageSource("/promotional/mining-rewards.jpg")).toBe(true);
    expect(isAllowedBannerImageSource("data:image/jpeg;base64,AAAA")).toBe(true);
    expect(isAllowedBannerImageSource("http://insecure.example.com/banner.jpg")).toBe(false);
    expect(isAllowedBannerImageSource("/promotional/banner.exe")).toBe(false);
    expect(isAllowedBannerImageSource("javascript:alert(1)")).toBe(false);
    expect(isAllowedBannerImageSource("")).toBe(false);
  });

  it("only allows in-app paths or https links for banner taps", () => {
    expect(isAllowedBannerLink("")).toBe(true);
    expect(isAllowedBannerLink("/crypto-mining")).toBe(true);
    expect(isAllowedBannerLink("https://example.com/promo")).toBe(true);
    expect(isAllowedBannerLink("//evil.example.com")).toBe(false);
    expect(isAllowedBannerLink("http://example.com")).toBe(false);
  });

  it("requires a title and a valid image before a banner can be saved", () => {
    const blank = normalizePromotionalBannerInput({ title: "   ", imageUrl: "ftp://nope" });
    expect(validatePromotionalBannerInput(blank)).toHaveLength(2);
    const good = normalizePromotionalBannerInput({
      title: "Mining rewards are live",
      imageUrl: "https://cdn.example.com/mining.jpg",
      linkUrl: "/crypto-mining",
    });
    expect(validatePromotionalBannerInput(good)).toEqual([]);
  });

  it("flags out-of-range rotation policy values", () => {
    expect(validatePromotionalBannerSettings({ enabled: true, rotationCount: 0, rotationDays: 0 })).toHaveLength(2);
    expect(validatePromotionalBannerSettings(DEFAULT_PROMOTIONAL_BANNER_SETTINGS)).toEqual([]);
  });

  it("picks the active banner from the wall clock so it is stable across reloads", () => {
    // One banner per day: index advances once per day and wraps at the banner count.
    expect(resolvePromotionalBannerIndex(1, 4, 0)).toBe(0);
    expect(resolvePromotionalBannerIndex(1, 4, MILLISECONDS_PER_DAY)).toBe(1);
    expect(resolvePromotionalBannerIndex(1, 4, 5 * MILLISECONDS_PER_DAY)).toBe(1);
    expect(resolvePromotionalBannerIndex(1, 4, 4 * MILLISECONDS_PER_DAY)).toBe(0);
    // 12 banners at 30 days each cover a full year before repeating.
    expect(resolvePromotionalBannerIndex(30, 12, 100 * MILLISECONDS_PER_DAY)).toBe(3);
    expect(resolvePromotionalBannerIndex(30, 12, 365 * MILLISECONDS_PER_DAY)).toBe(0);
    expect(resolvePromotionalBannerIndex(7, 0, MILLISECONDS_PER_DAY)).toBe(0);
  });
});
