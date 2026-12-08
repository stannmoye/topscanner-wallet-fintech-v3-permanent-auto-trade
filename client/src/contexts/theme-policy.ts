import { ARBITRADE_THEMES, type ArbitradeTheme } from "../components/appearance-policy";

/**
 * The brand's built-in palette. An account that has never explicitly chosen a
 * theme keeps this dark theme: the workspace must only switch theme when it is
 * set to switch, so the administrator's published default never repaints an
 * unchosen (dark) workspace on its own mid-session.
 */
export const BRAND_DEFAULT_THEME: ArbitradeTheme = "original";

/** Resolve an untrusted stored preference against the currently published customer policy. */
export function resolveCustomerTheme(input: {
  storedTheme: unknown;
  policyDefault: ArbitradeTheme;
  enabledThemes: readonly ArbitradeTheme[];
  customerCanSelect: boolean;
}): ArbitradeTheme {
  const { storedTheme, policyDefault, enabledThemes, customerCanSelect } = input;
  const isKnownStoredTheme =
    typeof storedTheme === "string" &&
    (ARBITRADE_THEMES as readonly string[]).includes(storedTheme);
  // Honour an explicit choice that is still permitted by the active policy.
  if (
    customerCanSelect &&
    isKnownStoredTheme &&
    enabledThemes.includes(storedTheme as ArbitradeTheme)
  ) {
    return storedTheme as ArbitradeTheme;
  }
  // No usable saved choice at all: keep the brand dark default rather than the
  // published default, so the portal never switches theme on its own. A theme
  // the customer once chose but that was later withdrawn from the allow-list
  // still defers to the published default.
  if (
    !isKnownStoredTheme &&
    customerCanSelect &&
    enabledThemes.includes(BRAND_DEFAULT_THEME)
  ) {
    return BRAND_DEFAULT_THEME;
  }
  return policyDefault;
}

/** A customer may change theme only when the administrator explicitly permits it. */
export function canCustomerSelectTheme(
  candidate: unknown,
  enabledThemes: readonly ArbitradeTheme[],
  customerCanSelect: boolean,
): candidate is ArbitradeTheme {
  return customerCanSelect &&
    typeof candidate === "string" &&
    (ARBITRADE_THEMES as readonly string[]).includes(candidate) &&
    enabledThemes.includes(candidate as ArbitradeTheme);
}

/**
 * Decide which theme to paint on the document. Until this account's stored
 * preference has actually been read (`identityReady`), the pre-paint seed must
 * be kept: jumping to the published default early is what flashed the white
 * "clean-light" theme over a dark workspace while the policy/session queries
 * were still resolving. Once the role/account identity is ready, an
 * administrator previews their stored theme as-is; a customer's resolved theme
 * is applied only when the active policy permits it, otherwise the published
 * default.
 */
export function resolveAppliedTheme(input: {
  identityReady: boolean;
  seedTheme: ArbitradeTheme;
  isAdmin: boolean;
  theme: ArbitradeTheme;
  policyDefault: ArbitradeTheme;
  enabledThemes: readonly ArbitradeTheme[];
  customerCanSelect: boolean;
}): ArbitradeTheme {
  if (!input.identityReady) return input.seedTheme;
  if (input.isAdmin) return input.theme;
  return input.customerCanSelect && input.enabledThemes.includes(input.theme)
    ? input.theme
    : input.policyDefault;
}
