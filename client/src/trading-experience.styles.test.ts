import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const appSource = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const stylesheet = readFileSync(new URL("./trading-experience.css", import.meta.url), "utf8");
const portalStylesheet = readFileSync(new URL("./index.css", import.meta.url), "utf8");

describe("Trade experience visual system", () => {
  it("loads the Trade stylesheet and scopes administrator styling to Trade destinations", () => {
    expect(appSource).toContain('import "./trading-experience.css"');
    expect(appSource).toContain("trade-admin-surface");
    expect(appSource).toContain('"transactionReview"');
    expect(appSource).toContain('"tradeHistory"');
    expect(appSource).toContain('"audit"');
    expect(appSource).toContain("trade-nav-group");
    expect(stylesheet).toContain(".trade-admin-surface");
    expect(stylesheet).toContain(".admin-rail .trade-nav-group");
    expect(stylesheet).toContain("--package-card-accent");
    expect(stylesheet).toContain("--trading-tier-accent");
  });

  it("keeps administrator Trade navigation and content containers from clipping their children", () => {
    const navGroup = stylesheet.match(/\.admin-portal \.admin-rail \.trade-nav-group\s*\{([^}]*)\}/)?.[1] ?? "";
    const packageCard = stylesheet.match(/\.trade-admin-surface \.package-admin-card\s*\{([^}]*)\}/)?.[1] ?? "";
    const adminHeader = stylesheet.match(/\.trade-admin-surface \.portal-page-top,\s*\.trade-admin-surface \.admin-ops-head\s*\{([^}]*)\}/)?.[1] ?? "";

    expect(navGroup).toContain("overflow: visible");
    expect(navGroup).not.toMatch(/overflow:\s*hidden/i);
    expect(packageCard).not.toMatch(/overflow:\s*hidden/i);
    expect(adminHeader).not.toMatch(/overflow:\s*hidden/i);
  });

  it("gives every administrator menu a distinct parent accent and keeps expanded submenus fully sized", () => {
    expect(appSource).toContain("admin-nav-group--${group.id}");
    const menuIds = [
      "overview", "customers", "finance", "mining", "trade-settings", "verification-risk", "email-smtp",
      "support-tickets", "notifications", "messaging", "signup-onboarding", "security", "general-settings",
      "alert-sounds", "branding", "banners-promotions", "integrations", "governance-reports",
    ];
    for (const id of menuIds) {
      expect(portalStylesheet).toContain(`.admin-nav-group--${id}`);
    }
    expect(portalStylesheet).not.toContain(".admin-nav-group:nth-child(");
    expect(portalStylesheet).toContain("--nav-accent-text");
    expect(portalStylesheet).toContain("var(--arb-color-surface-raised");
    expect(portalStylesheet).toContain("--nav-accent");
    expect(portalStylesheet).toContain("display: block !important");
    expect(portalStylesheet).toContain("overflow: visible !important");
    expect(portalStylesheet).toContain("min-height: 0 !important");
    expect(portalStylesheet).toContain("overscroll-behavior: contain");
  });

  it("covers customer eligibility, opportunity history, and the persistent opportunity display", () => {
    expect(stylesheet).toContain(".trading-packages-panel");
    expect(stylesheet).toContain(".customer-opportunities-page");
    expect(stylesheet).toContain(".trading-opportunity-row");
    expect(stylesheet).toContain(".center-opportunity-toast");
    expect(stylesheet).toContain(".trade-progress-banner");
  });

  it("keeps the live opportunity popup inside the viewport and scrollable", () => {
    const popupOverride = stylesheet.match(/\.customer-portal \.opportunity-reference-popup\s*\{([^}]*)\}\s*@keyframes referencePopIn\s*\{([^}]*)\}/)?.[0] ?? "";
    const compactMobile = stylesheet.slice(stylesheet.lastIndexOf("/* Keep all decision-critical popup content visible together on phone screens. */"));
    expect(popupOverride).toContain("max-height: calc(100dvh - 24px)");
    expect(popupOverride).toContain("overflow-y: auto");
    expect(popupOverride).toContain("transform: translate(-50%, -50%)");
    expect(popupOverride).not.toContain("overflow: hidden");
    expect(popupOverride).not.toContain("to { opacity:1; transform:none; }");
    expect(compactMobile).toContain(".customer-portal .reference-popup-route .reference-popup-provider-flag { display:grid; place-items:center; width:60px; height:60px; flex:0 0 60px; overflow:hidden; border-radius:50%; font-size:46px !important; line-height:1; letter-spacing:0; animation:none; transform:none; padding:0; }");
    expect(stylesheet).toContain("@media (max-width:420px) {\n  .customer-portal .reference-popup-route { grid-template-columns:1fr; }\n}");
  });

  it("keeps interaction states accessible and honours reduced-motion preferences", () => {
    expect(stylesheet).toContain(":focus-visible");
    expect(stylesheet).toContain(":disabled");
    expect(stylesheet).toContain("@media (prefers-reduced-motion: reduce)");
    expect(stylesheet).toContain("@media (forced-colors: active)");
  });

  it("groups each main menu in a thick regional container with spaced, lightly outlined submenu containers", () => {
    expect(portalStylesheet).toContain("gap: 22px !important");
    expect(portalStylesheet).toContain("border-width: 3px !important");
    expect(portalStylesheet).toContain("border: 1px solid color-mix(in srgb,var(--nav-accent) 36%");
    expect(portalStylesheet).toContain("gap: 10px !important");
    expect(portalStylesheet).toContain("margin-top: 8px !important");
    expect(portalStylesheet).toContain(".admin-nav-item-wrap");
    expect(portalStylesheet).toContain(".admin-nav-group");
  });


  it("uses a restrained professional financial palette with a distinct accent for every menu", () => {
    const accents = [
      "#315B7D", "#80627A", "#8B6A3E", "#536A9A", "#2F8F73", "#8A7848", "#477A82", "#696F78",
      "#3F7E8C", "#4C8B6E", "#8A6A3E", "#6A5E96",
      "#5E7D9A", "#8E5E6E", "#6E7A8E", "#5E8E7A", "#7A5E8E", "#8E7A5E",
    ];
    expect(new Set(accents).size).toBe(accents.length);
    for (const accent of accents) expect(portalStylesheet).toContain(`--nav-accent:${accent}`);
  });

});
