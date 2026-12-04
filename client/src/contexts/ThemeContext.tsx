import React, { createContext, useContext, useEffect, useState } from "react";
import { ARBITRADE_THEMES, normalizeEnabledThemes, type ArbitradeTheme } from "../components/appearance-policy";
import { canCustomerSelectTheme, resolveAppliedTheme, resolveCustomerTheme } from "./theme-policy";
import { trpc } from "@/lib/trpc";
import { isThemeStorageEventForRole, LAST_APPLIED_THEME_STORAGE_KEY, themeStorageKeyForRole } from "./theme-storage";

export { ARBITRADE_THEMES };
export type { ArbitradeTheme };

// Legacy values remain in the context type for compatibility with the component
// showcase and any existing light/dark-only consumers.
export type Theme = "light" | "dark";

export const ARBITRADE_THEME_LABELS: Record<ArbitradeTheme, string> = {
  original: "Original Arbitrade",
  "midnight-premium": "Midnight Premium",
  "clean-light": "Clean Light",
  "emerald-finance": "Emerald Finance",
  "aurora-modern": "Aurora Modern",
  "gold-luxe": "Gold Luxe",
};

interface ThemeContextType {
  theme: Theme | ArbitradeTheme;
  setTheme: (theme: ArbitradeTheme) => void;
  toggleTheme?: () => void;
  switchable: boolean;
  isAdmin: boolean;
  policyDefault: ArbitradeTheme;
  enabledThemes: ArbitradeTheme[];
  customerCanSelect: boolean;
  policyReady: boolean;
  policyFailed: boolean;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

function isTheme(value: unknown): value is ArbitradeTheme {
  return typeof value === "string" && ARBITRADE_THEMES.some(theme => theme === value);
}

function readEnabledThemes(value: unknown, fallback: ArbitradeTheme): ArbitradeTheme[] {
  // Reuse the domain normalizer so server, administrator and customer theme
  // lists share the same validation and canonical product order.
  return normalizeEnabledThemes(value, fallback);
}

function readStoredTheme(defaultTheme: ArbitradeTheme, storageKey: string): ArbitradeTheme {
  try {
    const stored = window.localStorage.getItem(storageKey);
    return isTheme(stored) ? stored : defaultTheme;
  } catch {
    return defaultTheme;
  }
}

interface ThemeProviderProps {
  children: React.ReactNode;
  defaultTheme?: ArbitradeTheme;
  switchable?: boolean;
}

export function ThemeProvider({
  children,
  defaultTheme = "clean-light",
  switchable = true,
}: ThemeProviderProps) {
  const appearance = trpc.appearanceConfig.useQuery(undefined, { staleTime: 30_000 });
  const auth = trpc.auth.me.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const isAdmin = auth.data?.role === "admin";
  const policy = appearance.data;
  const requestedPolicyDefault = isTheme(policy?.defaultTheme) ? policy.defaultTheme : defaultTheme;
  // A published default must also be in the allow-list. If configuration is malformed
  // or omits that default, consistently fall back to the first permitted theme.
  const enabledThemes = readEnabledThemes(policy?.enabledThemes, requestedPolicyDefault);
  const policyDefault = enabledThemes.includes(requestedPolicyDefault)
    ? requestedPolicyDefault
    : enabledThemes[0];
  // Customer theme choice is a core workspace preference. Administrators control
  // which themes are offered; customers can choose any theme in that allow-list.
  const customerCanSelect = Boolean(policy && enabledThemes.length > 0);
  const currentUserId = auth.data?.id ?? null;
  // Start from the published-safe default. Customer preferences are read only after policy loads,
  // preventing a previously stored but now-disabled theme from flashing during initial render.
  const [theme, setThemeState] = useState<ArbitradeTheme>(defaultTheme);
  // Avoid writing the initial fallback over an administrator's saved preview before
  // the authenticated role has been resolved and the stored theme has been restored.
  const [adminThemeReady, setAdminThemeReady] = useState(false);
  // Do not persist the previous account's in-memory theme under a newly active account key.
  // The restoration effect marks the active role/account key ready only after reading its preference.
  const [loadedThemeStorageKey, setLoadedThemeStorageKey] = useState<string | null>(null);

  useEffect(() => {
    if (auth.isLoading) return;
    if (auth.isError || !isAdmin) {
      setAdminThemeReady(true);
      return;
    }
    // Administrators may keep a local preview independent of the published customer policy.
    const storageKey = themeStorageKeyForRole(true, currentUserId);
    setThemeState(readStoredTheme(defaultTheme, storageKey));
    setLoadedThemeStorageKey(storageKey);
    setAdminThemeReady(true);
  }, [auth.isLoading, auth.isError, isAdmin, defaultTheme, currentUserId]);

  useEffect(() => {
    if (auth.isLoading || auth.isError || appearance.isError || isAdmin || !policy) return;
    const storageKey = themeStorageKeyForRole(false, currentUserId);
    let storedTheme: string | null = null;
    try {
      storedTheme = window.localStorage.getItem(storageKey);
    } catch {
      // Continue with the administrator-published default when storage is unavailable.
    }
    setThemeState(resolveCustomerTheme({
      storedTheme,
      policyDefault,
      enabledThemes,
      customerCanSelect,
    }));
    setLoadedThemeStorageKey(storageKey);
  }, [auth.isLoading, auth.isError, appearance.isError, isAdmin, currentUserId, policy, policyDefault, customerCanSelect, enabledThemes.join("|")]);

  // Keep theme previews in sync across tabs while revalidating customer choices
  // against the latest published policy instead of blindly trusting storage events.
  useEffect(() => {
    if (!switchable || auth.isLoading || auth.isError) return;

    const handleStorage = (event: StorageEvent) => {
      if (!isThemeStorageEventForRole(event.key, isAdmin, currentUserId)) return;

      if (isAdmin) {
        setThemeState(isTheme(event.newValue) ? event.newValue : defaultTheme);
        return;
      }

      if (!policy || appearance.isError) return;
      setThemeState(resolveCustomerTheme({
        storedTheme: event.newValue,
        policyDefault,
        enabledThemes,
        customerCanSelect,
      }));
    };

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [switchable, auth.isLoading, auth.isError, appearance.isError, isAdmin, currentUserId, defaultTheme, policy, customerCanSelect, policyDefault, enabledThemes.join("|")]);

  const setTheme = (nextTheme: ArbitradeTheme) => {
    if (!isTheme(nextTheme) || auth.isLoading || auth.isError) return;
    if (isAdmin) {
      setThemeState(nextTheme);
      return;
    }
    // Do not accept customer theme changes until authentication and the server policy
    // have both resolved; this prevents role/policy transitions from applying stale choices.
    if (!policy || appearance.isError) return;
    if (canCustomerSelectTheme(nextTheme, enabledThemes, customerCanSelect)) setThemeState(nextTheme);
  };

  const activeThemeStorageKey = themeStorageKeyForRole(isAdmin, currentUserId);
  const themeIdentityReady = loadedThemeStorageKey === activeThemeStorageKey;

  useEffect(() => {
    const root = document.documentElement;
    // Resolve the theme to paint without ever flashing the white "clean-light"
    // theme over a dark workspace. Until this account's stored preference has
    // actually been read (themeIdentityReady), keep the pre-paint seed
    // (`defaultTheme`), which already matches the first paint. Only once the
    // role/account identity is ready do we trust the resolved theme, falling
    // back to the published default. See resolveAppliedTheme for the rule.
    const effectiveTheme = resolveAppliedTheme({
      identityReady: themeIdentityReady,
      seedTheme: defaultTheme,
      isAdmin,
      theme,
      policyDefault,
      enabledThemes,
      customerCanSelect,
    });
    root.dataset.arbTheme = effectiveTheme;
    root.classList.toggle("dark", effectiveTheme !== "clean-light");
    root.style.colorScheme = effectiveTheme === "clean-light" ? "light" : "dark";

    if (!auth.isLoading && !auth.isError && themeIdentityReady && (!isAdmin || adminThemeReady) && switchable && (isAdmin || (policy && customerCanSelect && enabledThemes.includes(effectiveTheme)))) {
      try {
        window.localStorage.setItem(activeThemeStorageKey, effectiveTheme);
        // Record the resolved theme so the next load can seed the first paint
        // from it instead of flashing an unrelated fallback theme.
        window.localStorage.setItem(LAST_APPLIED_THEME_STORAGE_KEY, effectiveTheme);
      } catch {
        // Keep the selected theme active for this session when storage is unavailable.
      }
    }
  }, [theme, switchable, auth.isLoading, auth.isError, appearance.isError, isAdmin, currentUserId, adminThemeReady, loadedThemeStorageKey, themeIdentityReady, activeThemeStorageKey, defaultTheme, policy, policyDefault, customerCanSelect, enabledThemes.join("|")]);

  const selectableThemes: ArbitradeTheme[] = isAdmin
    ? [...ARBITRADE_THEMES]
    : policy && customerCanSelect
      ? enabledThemes
      : [];
  const canToggleTheme = switchable && !auth.isLoading && !auth.isError && selectableThemes.length > 1 && (isAdmin || Boolean(policy && !appearance.isError && customerCanSelect));
  const toggleTheme = canToggleTheme
    ? () => {
        const alternateTheme = theme === "clean-light"
          ? (selectableThemes.includes(policyDefault) && policyDefault !== "clean-light"
              ? policyDefault
              : selectableThemes.find(option => option !== theme))
          : selectableThemes.includes("clean-light")
            ? "clean-light"
            : selectableThemes.find(option => option !== theme);
        if (alternateTheme) setTheme(alternateTheme);
      }
    : undefined;

  return (
    <ThemeContext.Provider value={{
      theme,
      setTheme,
      toggleTheme,
      switchable,
      isAdmin,
      policyDefault,
      enabledThemes,
      customerCanSelect,
      policyReady: !auth.isLoading && !appearance.isLoading,
      policyFailed: auth.isError || appearance.isError,
    }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}
