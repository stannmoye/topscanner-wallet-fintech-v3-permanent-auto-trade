/**
 * Theme colour override engine.
 *
 * The administrator "Theme Colors" console stores per-theme colour overrides; this
 * module turns them into one stylesheet injected into the document head so every
 * visitor receives the published colours without a redeploy. It mirrors the proven
 * approach of the customer UI override engine (client/src/lib/ui-override-engine.ts):
 * a single `setRules` entry point that rebuilds the stylesheet.
 *
 * The generated rules are scoped both to a single theme
 * (`:root[data-arb-theme="X"]`) and to the customer portal (`.customer-portal`),
 * so switching themes switches the whole colour set and the admin portal is never
 * affected. The CSS itself is built by the pure `buildThemeColorCss` helper in
 * shared/theme-color-tokens.ts.
 */

import { buildThemeColorCss, type ThemeColorOverrideRule } from "@shared/theme-color-tokens";

/** The id of the injected stylesheet element (one per document). */
export const THEME_COLOR_STYLE_ID = "arb-theme-color-overrides";

export type ThemeColorEngine = {
  /** Replace the rule set and rebuild the stylesheet. */
  setRules: (rules: ThemeColorOverrideRule[]) => void;
  /** Remove the stylesheet and stop applying. */
  destroy: () => void;
};

function ensureStyleElement(): HTMLStyleElement | null {
  if (typeof document === "undefined") return null;
  let element = document.getElementById(THEME_COLOR_STYLE_ID) as HTMLStyleElement | null;
  if (!element) {
    element = document.createElement("style");
    element.id = THEME_COLOR_STYLE_ID;
    element.setAttribute("data-arb-theme-colors", "");
    document.head.appendChild(element);
  }
  return element;
}

export function createThemeColorEngine(): ThemeColorEngine {
  let stylesheet = ensureStyleElement();

  function apply(rules: ThemeColorOverrideRule[]): void {
    if (!stylesheet) stylesheet = ensureStyleElement();
    if (!stylesheet) return;
    stylesheet.textContent = buildThemeColorCss(Array.isArray(rules) ? rules : []);
  }

  apply([]);

  return {
    setRules: apply,
    destroy() {
      stylesheet?.remove();
      stylesheet = null;
    },
  };
}
