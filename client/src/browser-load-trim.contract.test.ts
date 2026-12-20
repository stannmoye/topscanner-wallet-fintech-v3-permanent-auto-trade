import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Regression lock for the browser-load trim (perf) work. Two levers:
//   B — kill the always-on paint that re-composites every frame.
//   C — stop the always-on timers doing work no one is looking at.
// These tests pin the source literals so a future edit can't silently
// reintroduce the per-scroll-frame header blur, re-add the animated auth
// decoration, or make the customer clocks tick in a hidden tab.

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");

const app = read("App.tsx");
const customerReference = read("customer-reference.css");
const goldLuxeOverrides = read("customer-theme-overrides.css");
const aurora = read("aurora-modern-theme.css");
const emerald = read("emerald-finance-theme.css");
const auth = read("customer-auth.css");

describe("browser-load trim (perf) contract", () => {
  it("removes the per-scroll-frame backdrop-filter from the customer portal header", () => {
    // index.css declares a global sticky `.portal-header { backdrop-filter: blur(20px) }`.
    // Each theme layer must explicitly opt out with `none !important`, otherwise
    // the header re-blurs the strip under it on every scroll frame.
    expect(customerReference).toContain("backdrop-filter: none !important;");
    expect(goldLuxeOverrides).toContain("backdrop-filter: none !important;");
    expect(aurora).toContain("backdrop-filter: none !important;");
    expect(emerald).toContain("backdrop-filter: none !important;");
    // The opaque replacement removed the old translucent glass blur entirely.
    expect(customerReference).not.toContain("backdrop-filter: blur(22px)");
  });

  it("stops the always-on auth decorative animations", () => {
    // The orbs, drifting photo, sweeping scanline and pulsing aura are now static
    // one-pass paints instead of 60fps re-composites.
    expect(auth).not.toContain("custOrbFloat");
    expect(auth).not.toContain("custPhotoDrift");
    expect(auth).not.toContain("custScan");
    expect(auth).not.toContain("custAura");
  });

  it("pauses the always-on customer clocks while the tab is hidden", () => {
    // The server-anchored countdown clock.
    expect(app).toContain("setInterval(()=>{if(!isPollingDocumentVisible())return;setNow(read())},1000)");
    // The trade-progress clock.
    expect(app).toContain("setInterval(()=>{if(!isPollingDocumentVisible())return;setNow(Date.now())},1000)");
    // The Processing/Locked ribbon flip.
    expect(app).toContain("setInterval(()=>{if(!isPollingDocumentVisible())return;setFlipWithdrawal((value)=>!value)},3200)");
  });
});
