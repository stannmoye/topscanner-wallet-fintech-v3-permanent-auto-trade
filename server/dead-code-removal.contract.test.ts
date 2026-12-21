import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Item 59 — remove dead code. These assertions read the source files directly
// (source-contract pattern used elsewhere in this repo) so the removed
// components and the unreachable dashboard in App() cannot be re-introduced
// without failing. They also guard against over-removal by asserting the live
// portal entry points are still present.

const appSource = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");

describe("dead code removal", () => {
  it("deletes the unused DashboardLayout components", () => {
    expect(existsSync(new URL("../client/src/components/DashboardLayout.tsx", import.meta.url))).toBe(false);
    expect(existsSync(new URL("../client/src/components/DashboardLayoutSkeleton.tsx", import.meta.url))).toBe(false);
  });

  it("removes the unused customerMainNavigation constant", () => {
    expect(appSource).not.toContain("customerMainNavigation");
  });

  it("removes the unreachable dashboard body from App()", () => {
    // Symbols that were only reachable from the unreachable dashboard body.
    expect(appSource).not.toContain("function PageIntro");
    expect(appSource).not.toContain("function BoxIcon");
    expect(appSource).not.toContain("function BalanceCard");
    expect(appSource).not.toContain("function OpportunityModal");
    expect(appSource).not.toContain('className="app-shell"');
  });

  it("keeps every live portal entry point", () => {
    expect(appSource).toContain("function CustomerDashboard(");
    expect(appSource).toContain("function AdminPortal(");
    expect(appSource).toContain("function AdminRoute(");
    expect(appSource).toContain("<CustomerPortal />");
    expect(appSource).toContain("<CommandPalette />");
    expect(appSource.trimEnd().endsWith("export default App;")).toBe(true);
  });
});

// Second dead-code pass — locks the zero-reference exports removed in the
// deeper cleanup, while asserting live neighbours in the same files survive so
// an over-eager removal cannot land unnoticed.
describe("dead code removal (pass 2)", () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

  it("deletes the unused useMobile hook module", () => {
    expect(existsSync(new URL("../client/src/hooks/useMobile.tsx", import.meta.url))).toBe(false);
  });

  it("removes the unused alert-sound helper without touching the live resolver", () => {
    const src = read("../client/src/customer-alert-sound-policy.ts");
    expect(src).not.toContain("alertSoundMuted");
    expect(src).toContain("resolveAlertSoundPlayback");
    expect(src).toContain("REDUCED_MOTION_VOLUME_SCALE");
  });

  it("removes the unused OAuth-state and axios-timeout helpers", () => {
    const src = read("../shared/const.ts");
    for (const dead of ["AXIOS_TIMEOUT_MS", "OAUTH_STATE_COOKIE", "encodeOAuthState", "decodeOAuthState"]) {
      expect(src).not.toContain(dead);
    }
    expect(src).toContain("COOKIE_NAME");
  });

  it("removes the unused sector-art maps but keeps the taxonomy and resolvers", () => {
    const src = read("../shared/sector-art.ts");
    for (const dead of ["SECTOR_ART_GLYPHS", "SECTOR_ART_PALETTES", "SECTOR_ART_COUNTRY_PER"]) {
      expect(src).not.toContain(dead);
    }
    expect(src).toContain("SECTOR_ART_DEFS");
    expect(src).toContain("resolveRecordArt");
  });

  it("removes the unused storage helper without touching the live storage API", () => {
    const src = read("../server/storage.ts");
    expect(src).not.toContain("storageGetSignedUrl");
    expect(src).toContain("export async function storagePut(");
  });

  it("removes the unused lending-catalogue helpers but keeps the live ranker", () => {
    const src = read("../shared/lending-catalogue.ts");
    for (const dead of ["lendingValueBandLabel", "compareLendingLoans", "__resetLendingCacheForTest"]) {
      expect(src).not.toContain(dead);
    }
    expect(src).toContain("rankLendingBids");
  });

  it("removes the unused bank-deposit hooks and the unused page-id guard", () => {
    const bank = read("../shared/bank-deposits.ts");
    expect(bank).not.toContain("BANK_DEPOSIT_CURRENCY_NAMES");
    expect(bank).not.toContain("BANK_DEPOSIT_REFERENCE_PREFIX");
    const pages = read("../shared/customer-ui-pages.ts");
    expect(pages).not.toContain("isCustomerUiPageId");
  });

  it("removes the unused litigation re-export aliases and their dead source map", () => {
    const src = read("../shared/litigation-funds-catalogue.ts");
    for (const dead of ["LITIGATION_MERIT_ORDER", "LITIGATION_STAGE_ORDER", "LITIGATION_STATUS_ORDER"]) {
      expect(src).not.toContain(dead);
    }
    expect(src).not.toContain("STAGE_ORDER");
    // the two order maps still used internally must survive
    expect(src).toContain("MERIT_ORDER");
    expect(src).toContain("STATUS_ORDER");
  });
});
