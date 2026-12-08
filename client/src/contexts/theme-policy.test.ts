import { describe, expect, it } from "vitest";
import { BRAND_DEFAULT_THEME, resolveAppliedTheme, resolveCustomerTheme, canCustomerSelectTheme } from "./theme-policy";
import type { ArbitradeTheme } from "../components/appearance-policy";

const enabledThemes: ArbitradeTheme[] = ["clean-light", "aurora-modern"];

describe("customer theme policy", () => {
  it("ignores a stale stored preference when customer choice is disabled", () => {
    expect(resolveCustomerTheme({
      storedTheme: "aurora-modern",
      policyDefault: "clean-light",
      enabledThemes,
      customerCanSelect: false,
    })).toBe("clean-light");
  });

  it("ignores a stored preference that is not in the administrator allow-list", () => {
    expect(resolveCustomerTheme({
      storedTheme: "midnight-premium",
      policyDefault: "clean-light",
      enabledThemes,
      customerCanSelect: true,
    })).toBe("clean-light");
  });

  it("preserves a stored preference only when choice is enabled and the theme is allowed", () => {
    expect(resolveCustomerTheme({
      storedTheme: "aurora-modern",
      policyDefault: "clean-light",
      enabledThemes,
      customerCanSelect: true,
    })).toBe("aurora-modern");
  });

  it("falls back safely for unknown or malformed stored values", () => {
    for (const storedTheme of ["unknown-theme", null, 17, {}, ""]) {
      expect(resolveCustomerTheme({
        storedTheme,
        policyDefault: "clean-light",
        enabledThemes,
        customerCanSelect: true,
      })).toBe("clean-light");
    }
  });

  it("rejects customer selection unless the candidate is allowed by the active policy", () => {
    expect(canCustomerSelectTheme("aurora-modern", enabledThemes, true)).toBe(true);
    expect(canCustomerSelectTheme("midnight-premium", enabledThemes, true)).toBe(false);
    expect(canCustomerSelectTheme("aurora-modern", enabledThemes, false)).toBe(false);
    expect(canCustomerSelectTheme("unknown-theme", enabledThemes, true)).toBe(false);
  });
});

describe("applied theme resolution", () => {
  it("keeps the pre-paint seed until this account's stored preference has been read", () => {
    // The white "clean-light" published default must never paint before the
    // session/policy resolve, otherwise a dark workspace flashes white. While
    // identity is not ready the seed (the last-known theme) is kept verbatim.
    expect(resolveAppliedTheme({
      identityReady: false,
      seedTheme: "original",
      isAdmin: false,
      theme: "clean-light",
      policyDefault: "clean-light",
      enabledThemes,
      customerCanSelect: true,
    })).toBe("original");

    // Even when the stored/default theme is itself light, the seed wins.
    expect(resolveAppliedTheme({
      identityReady: false,
      seedTheme: "gold-luxe",
      isAdmin: true,
      theme: "clean-light",
      policyDefault: "clean-light",
      enabledThemes,
      customerCanSelect: true,
    })).toBe("gold-luxe");
  });

  it("previews an administrator's stored theme as-is once identity is ready", () => {
    expect(resolveAppliedTheme({
      identityReady: true,
      seedTheme: "original",
      isAdmin: true,
      theme: "gold-luxe",
      policyDefault: "clean-light",
      enabledThemes,
      customerCanSelect: true,
    })).toBe("gold-luxe");
  });

  it("honours a customer's stored theme only when the active policy permits it", () => {
    expect(resolveAppliedTheme({
      identityReady: true,
      seedTheme: "original",
      isAdmin: false,
      theme: "aurora-modern",
      policyDefault: "clean-light",
      enabledThemes,
      customerCanSelect: true,
    })).toBe("aurora-modern");
  });

  it("falls back to the published default for a disallowed or non-selectable customer theme", () => {
    // Stored theme removed from the allow-list.
    expect(resolveAppliedTheme({
      identityReady: true,
      seedTheme: "original",
      isAdmin: false,
      theme: "midnight-premium",
      policyDefault: "clean-light",
      enabledThemes,
      customerCanSelect: true,
    })).toBe("clean-light");

    // Customer choice disabled by the administrator.
    expect(resolveAppliedTheme({
      identityReady: true,
      seedTheme: "original",
      isAdmin: false,
      theme: "aurora-modern",
      policyDefault: "clean-light",
      enabledThemes,
      customerCanSelect: false,
    })).toBe("clean-light");
  });
});

describe("brand theme is kept unless the customer chooses", () => {
  const allThemes: ArbitradeTheme[] = ["original", "clean-light", "aurora-modern"];

  it("keeps the brand dark theme for an account with no saved choice", () => {
    // Even though a light published default is configured, an unchosen account
    // must not switch theme on its own.
    for (const storedTheme of [null, undefined, "", "not-a-theme"]) {
      expect(resolveCustomerTheme({
        storedTheme,
        policyDefault: "clean-light",
        enabledThemes: allThemes,
        customerCanSelect: true,
      })).toBe(BRAND_DEFAULT_THEME);
    }
  });

  it("still honours an explicit, permitted customer choice", () => {
    expect(resolveCustomerTheme({
      storedTheme: "clean-light",
      policyDefault: "clean-light",
      enabledThemes: allThemes,
      customerCanSelect: true,
    })).toBe("clean-light");
  });
});
