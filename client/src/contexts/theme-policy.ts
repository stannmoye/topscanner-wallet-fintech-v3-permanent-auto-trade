import { ARBITRADE_THEMES, type ArbitradeTheme } from "../components/appearance-policy";

/** Resolve an untrusted stored preference against the currently published customer policy. */
export function resolveCustomerTheme(input: {
  storedTheme: unknown;
  policyDefault: ArbitradeTheme;
  enabledThemes: readonly ArbitradeTheme[];
  customerCanSelect: boolean;
}): ArbitradeTheme {
  const { storedTheme, policyDefault, enabledThemes, customerCanSelect } = input;
  if (
    customerCanSelect &&
    typeof storedTheme === "string" &&
    (ARBITRADE_THEMES as readonly string[]).includes(storedTheme) &&
    enabledThemes.includes(storedTheme as ArbitradeTheme)
  ) {
    return storedTheme as ArbitradeTheme;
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
