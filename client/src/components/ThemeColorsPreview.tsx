// Embedded live preview of the customer portal for the Theme Colors console.
//
// It renders a compact mock-up of the customer portal using the SAME region
// class names as the real portal, so the two-way locator resolves the exact
// elements a region rule affects (client/src/customer-theme-overrides.css). It
// is deliberately self-contained (no customer session or data): the selected
// theme's colours are applied as inline design tokens on the preview surface and
// the draft region rules are applied through the same engine as the live portal,
// scoped to this preview root so the admin portal is never touched.

import { useEffect, useMemo, useRef } from "react";
import { THEME_COLOR_REGIONS } from "@shared/theme-color-regions";
import { buildThemeColorCss, type ThemeColorOverrideRule } from "@shared/theme-color-tokens";

export const THEME_COLORS_PREVIEW_ROOT_ID = "theme-colors-preview-root";
const SURFACE_CLASS = "tc-preview-surface";

const PREVIEW_CSS = `
#${THEME_COLORS_PREVIEW_ROOT_ID} { border:1px solid var(--arb-color-border); border-radius:12px; overflow:hidden; background:var(--arb-color-canvas); color:var(--arb-color-text); }
#${THEME_COLORS_PREVIEW_ROOT_ID} .${SURFACE_CLASS} { display:grid; grid-template-columns:150px minmax(0,1fr); min-height:360px; }
#${THEME_COLORS_PREVIEW_ROOT_ID} .is-located { outline:2px dashed var(--arb-color-accent) !important; outline-offset:2px; animation:tc-pv-pulse .7s ease-in-out infinite alternate; }
@keyframes tc-pv-pulse { from { outline-color: color-mix(in srgb, var(--arb-color-accent) 40%, transparent); } to { outline-color: var(--arb-color-accent); } }
#${THEME_COLORS_PREVIEW_ROOT_ID} .tc-pv-btn { border:1px solid var(--arb-color-border); border-radius:8px; padding:5px 8px; font-size:11px; text-align:left; background:var(--arb-color-surface-raised); color:var(--arb-color-text-soft); }
#${THEME_COLORS_PREVIEW_ROOT_ID} .tc-pv-cell { border:1px solid var(--arb-color-border); border-radius:10px; padding:8px; background:var(--arb-color-surface-raised); }
#${THEME_COLORS_PREVIEW_ROOT_ID} .tc-pv-label { font-size:10px; opacity:.72; }
#${THEME_COLORS_PREVIEW_ROOT_ID} .tc-pv-strong { font-size:13px; font-weight:600; }
`;

/** Nearest ancestor of `element` (or itself) that belongs to a named region. */
function regionForElement(element: Element | null): string | null {
  let node: Element | null = element;
  while (node) {
    for (const region of THEME_COLOR_REGIONS) {
      if (node.matches(region.selector)) return region.id;
    }
    node = node.parentElement;
  }
  return null;
}

export type ThemeColorsPreviewProps = {
  theme: string;
  /** The selected theme's effective token values, applied as design tokens. */
  tokenStyle: React.CSSProperties;
  /** Draft region rules for the selected theme. */
  regionRules: readonly ThemeColorOverrideRule[];
  /** When true, hovering the preview reports the region under the cursor. */
  identify: boolean;
  /** The region to outline in the preview (or null). */
  locatedRegion: string | null;
  onHoverRegion: (regionId: string | null) => void;
  onPickRegion: (regionId: string) => void;
};

export function ThemeColorsPreview({ theme, tokenStyle, regionRules, identify, locatedRegion, onHoverRegion, onPickRegion }: ThemeColorsPreviewProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);

  const regionCss = useMemo(
    () => buildThemeColorCss(regionRules, { rootSelector: () => `#${THEME_COLORS_PREVIEW_ROOT_ID} .${SURFACE_CLASS}` }),
    [regionRules],
  );

  // Outline the located region's real elements inside this preview.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.querySelectorAll(".is-located").forEach((element) => element.classList.remove("is-located"));
    if (locatedRegion) {
      root.querySelectorAll(`:is(${regionForSelector(locatedRegion)})`).forEach((element) => element.classList.add("is-located"));
    }
  }, [locatedRegion, regionCss]);

  return (
    <div
      id={THEME_COLORS_PREVIEW_ROOT_ID}
      ref={rootRef}
      className="theme-colors-preview"
      data-preview-theme={theme}
      aria-label={`Live preview of the customer portal in the ${theme} theme`}
      onMouseOver={(event) => {
        if (!identify) return;
        onHoverRegion(regionForElement(event.target as Element));
      }}
      onMouseLeave={() => {
        if (identify) onHoverRegion(null);
      }}
      onClick={(event) => {
        if (!identify) return;
        const regionId = regionForElement(event.target as Element);
        if (regionId) onPickRegion(regionId);
      }}
      style={{ cursor: identify ? "crosshair" : "default" }}
    >
      <style>{PREVIEW_CSS}</style>
      <style>{regionCss}</style>
      <div className={SURFACE_CLASS} style={tokenStyle}>
        <header className="portal-header" style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", background: "var(--arb-color-surface)", borderBottom: "1px solid var(--arb-color-border)" }}>
          <strong className="customer-header-name" style={{ fontSize: 12 }}>Wisebond</strong>
          <span className="tc-pv-label" style={{ marginLeft: "auto" }}>Balance</span>
          <span className="customer-balance-value tc-pv-strong">$12,480.00</span>
          <span className="tc-pv-btn customer-header-bell" style={{ padding: "1px 6px" }}>Bell</span>
        </header>

        <aside className="portal-rail customer-primary-rail" style={{ padding: 8, background: "var(--arb-color-surface)", borderRight: "1px solid var(--arb-color-border)" }}>
          <div className="tc-pv-label">Menu</div>
          <div className="customer-rail-group" style={{ display: "grid", gap: 6, marginTop: 6 }}>
            <button className="tc-pv-btn" type="button">Dashboard</button>
            <button className="tc-pv-btn" type="button">Wallet</button>
            <button className="tc-pv-btn" type="button">Trade</button>
            <button className="tc-pv-btn customer-rail-logout" type="button">Sign out</button>
          </div>
        </aside>

        <main className="portal-main" style={{ padding: 10, display: "grid", gap: 10, alignContent: "start", background: "var(--arb-color-canvas)" }}>
          <nav className="customer-top-workspace-menu" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className="tc-pv-btn" type="button">Categories</button>
            <button className="tc-pv-btn" type="button">Watchlist</button>
          </nav>

          <section className="customer-market-hero" style={{ padding: 12, borderRadius: 12, background: "var(--arb-color-surface)", border: "1px solid var(--arb-color-border)" }}>
            <div className="tc-pv-label">Market</div>
            <div className="tc-pv-strong">Private credit opportunities</div>
          </section>

          <section className="customer-balance-ribbon" style={{ padding: 10, borderRadius: 12, background: "var(--arb-color-surface-raised)", border: "1px solid var(--arb-color-border)" }}>
            <span className="tc-pv-label">Total invested</span> <strong>$8,930.00</strong>
          </section>

          <div className="customer-metric-grid" style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 8 }}>
            <div className="tc-pv-cell"><div className="tc-pv-label">Yield</div><div className="tc-pv-strong">6.4%</div></div>
            <div className="tc-pv-cell"><div className="tc-pv-label">Open</div><div className="tc-pv-strong">4</div></div>
            <div className="tc-pv-cell"><div className="tc-pv-label">Payouts</div><div className="tc-pv-strong">12</div></div>
          </div>

          <section className="customer-panel" style={{ padding: 10, borderRadius: 12, background: "var(--arb-color-surface)", border: "1px solid var(--arb-color-border)" }}>
            <div className="tc-pv-label" style={{ marginBottom: 6 }}>Opportunities</div>
            <div className="customer-table-wrap" style={{ borderRadius: 8, border: "1px solid var(--arb-color-border)", overflow: "hidden" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                <tbody>
                  <tr>
                    <td style={{ padding: "4px 6px" }}>Agro Fund</td>
                    <td style={{ padding: "4px 6px", textAlign: "right" }}>7.2%</td>
                    <td style={{ padding: "4px 6px", textAlign: "right" }}><span className="customer-status-badge tc-pv-btn" style={{ padding: "1px 5px" }}>Open</span></td>
                  </tr>
                  <tr>
                    <td style={{ padding: "4px 6px" }}>Music Royalties</td>
                    <td style={{ padding: "4px 6px", textAlign: "right" }}>8.1%</td>
                    <td style={{ padding: "4px 6px", textAlign: "right" }}><span className="customer-status-badge tc-pv-btn" style={{ padding: "1px 5px" }}>Open</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <select aria-label="Wallet" style={{ padding: "4px 6px", borderRadius: 8, border: "1px solid var(--arb-color-border)", background: "var(--arb-color-surface)", color: "var(--arb-color-text)" }}>
              <option>USD</option>
            </select>
            <input aria-label="Amount" placeholder="Amount" style={{ padding: "4px 6px", borderRadius: 8, border: "1px solid var(--arb-color-border)", background: "var(--arb-color-surface)", color: "var(--arb-color-text)", width: 84 }} />
            <button className="primary-button" type="button" style={{ padding: "6px 12px", borderRadius: 8, border: "1px solid var(--arb-color-border)", background: "var(--arb-color-accent)", color: "var(--arb-color-canvas)", fontWeight: 600 }}>Invest</button>
          </div>

          <div className="customer-live-banner" style={{ padding: "6px 10px", borderRadius: 8, background: "var(--arb-color-surface-raised)", border: "1px solid var(--arb-color-border)", fontSize: 11 }}>Live market feed connected</div>
        </main>
      </div>
    </div>
  );
}

function regionForSelector(regionId: string): string {
  const region = THEME_COLOR_REGIONS.find((candidate) => candidate.id === regionId);
  return region ? region.selector : ":not(*)";
}
