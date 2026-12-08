import { ARBITRADE_THEMES, type ArbitradeTheme } from "../components/appearance-policy";

/**
 * Customer theme choice (v2). The previous key held the value that the old
 * resolver auto-applied — the published default — even for accounts that never
 * chose a theme, which switched dark workspaces to the light default on its
 * own. Moving to a fresh key drops those legacy auto-written values so an
 * unchosen account returns to the brand "original" (dark) theme while an
 * explicit choice made from now on is persisted under the new key.
 */
export const CUSTOMER_THEME_STORAGE_KEY = "arbitrade-theme-v2";
export const ADMIN_THEME_PREVIEW_STORAGE_KEY = "arbitrade-admin-theme-preview";
/**
 * Non-scoped hint recording the last theme actually applied. It exists only to
 * seed the very first paint so the workspace does not flash an unrelated theme
 * while the published policy and session are still resolving. The provider
 * revalidates it against policy before trusting it.
 */
export const LAST_APPLIED_THEME_STORAGE_KEY = "arbitrade-theme-last-v2";

/**
 * Scope saved themes to the signed-in user when an account ID is available.
 * Guest preferences retain a separate browser-local key.
 */
export function themeStorageKeyForRole(
  isAdmin: boolean,
  userId?: number | string | null,
): string {
  const prefix = isAdmin ? ADMIN_THEME_PREVIEW_STORAGE_KEY : CUSTOMER_THEME_STORAGE_KEY;
  return userId === undefined || userId === null || userId === ""
    ? prefix
    : `${prefix}:user:${String(userId)}`;
}

/** Only the active role and account's key may update its theme state. */
export function isThemeStorageEventForRole(
  key: string | null,
  isAdmin: boolean,
  userId?: number | string | null,
): boolean {
  return key === null || key === themeStorageKeyForRole(isAdmin, userId);
}

function isKnownTheme(value: unknown): value is ArbitradeTheme {
  return typeof value === "string" && (ARBITRADE_THEMES as readonly string[]).includes(value);
}

/**
 * Best-effort theme for the very first paint. Prefers the last applied theme,
 * then any role/account-scoped preference, and finally the caller's fallback.
 * The value is never trusted blindly by React — the provider revalidates it
 * against the published policy — so this only prevents a wrong-theme flash
 * (for example the white "clean-light" theme appearing over a dark workspace).
 */
export function readLastKnownTheme(fallback: ArbitradeTheme = "original"): ArbitradeTheme {
  if (typeof window === "undefined") return fallback;
  try {
    const scoped: ArbitradeTheme[] = [];
    const scopedPrefixes = [CUSTOMER_THEME_STORAGE_KEY, ADMIN_THEME_PREVIEW_STORAGE_KEY];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key) continue;
      const value = window.localStorage.getItem(key);
      if (key === LAST_APPLIED_THEME_STORAGE_KEY) {
        if (isKnownTheme(value)) return value;
        continue;
      }
      const isScoped = scopedPrefixes.some(prefix => key === prefix || key.startsWith(`${prefix}:user:`));
      if (isScoped && isKnownTheme(value)) scoped.push(value);
    }
    if (scoped.length > 0) return scoped[scoped.length - 1];
    return fallback;
  } catch {
    return fallback;
  }
}
