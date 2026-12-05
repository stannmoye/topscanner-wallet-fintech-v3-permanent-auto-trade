import { describe, expect, it } from "vitest";
import {
  THEME_COLOR_REGIONS,
  THEME_COLOR_SLOTS,
  THEME_COLOR_SLOT_DEFS,
  isThemeColorRegionId,
  isThemeColorSlotId,
  regionExposesSlot,
  themeColorRegion,
  themeColorSlot,
} from "@shared/theme-color-regions";

describe("theme color region catalogue", () => {
  it("exposes the four colour slots with a css property each", () => {
    expect(THEME_COLOR_SLOTS).toEqual(["background", "text", "border", "accent"]);
    const propertyBySlot = Object.fromEntries(THEME_COLOR_SLOT_DEFS.map((slot) => [slot.id, slot.property]));
    expect(propertyBySlot).toEqual({ background: "background", text: "color", border: "border-color", accent: "--arb-color-accent" });
  });

  it("has a unique id and a non-empty selector for every region", () => {
    const ids = THEME_COLOR_REGIONS.map((region) => region.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const region of THEME_COLOR_REGIONS) {
      expect(region.selector.trim()).not.toBe("");
      expect(region.slots.length).toBeGreaterThan(0);
      for (const slot of region.slots) expect(isThemeColorSlotId(slot)).toBe(true);
    }
  });

  it("never lets a region selector escape the customer-portal scope", () => {
    // Selectors may not carry the customer-portal scope themselves — the CSS
    // builder wraps them in `:root[data-arb-theme=…] .customer-portal :is(...)`.
    // This guard makes sure no selector accidentally targets a global element.
    for (const region of THEME_COLOR_REGIONS) {
      const selectors = region.selector.split(",").map((part) => part.trim());
      for (const selector of selectors) {
        expect(selector.length).toBeGreaterThan(0);
        expect(selector).not.toContain(":root");
        expect(selector).not.toContain("html");
        expect(selector).not.toContain("body");
      }
    }
  });

  it("resolves known regions and slots and rejects unknown ones", () => {
    expect(isThemeColorRegionId("header")).toBe(true);
    expect(isThemeColorRegionId("not-a-region")).toBe(false);
    expect(themeColorRegion("header")?.label).toBe("Header");
    expect(themeColorRegion("not-a-region")).toBeNull();
    expect(themeColorSlot("text")?.property).toBe("color");
    expect(themeColorSlot("not-a-slot")).toBeNull();
  });

  it("only reports a slot as exposed when the region actually supports it", () => {
    expect(regionExposesSlot("header", "accent")).toBe(true);
    // Forms expose background/text/border but not accent.
    expect(regionExposesSlot("forms", "border")).toBe(true);
    expect(regionExposesSlot("forms", "accent")).toBe(false);
    expect(regionExposesSlot("not-a-region", "text")).toBe(false);
    expect(regionExposesSlot("header", "not-a-slot")).toBe(false);
  });
});
