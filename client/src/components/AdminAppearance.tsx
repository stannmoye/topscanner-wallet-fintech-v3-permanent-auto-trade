import { useEffect, useState } from "react";
import { ARBITRADE_THEME_LABELS, ARBITRADE_THEMES, type ArbitradeTheme, useTheme } from "@/contexts/ThemeContext";
import { normalizeEnabledThemes, toggleEnabledTheme } from "./appearance-policy";
import { trpc } from "@/lib/trpc";

const DEFAULT_ENABLED = [...ARBITRADE_THEMES];

export function AdminAppearance() {
  const settings = trpc.adminOperations.settings.useQuery();
  const save = trpc.adminOperations.updateSettings.useMutation();
  const utils = trpc.useUtils();
  const { theme, setTheme } = useTheme();
  const [defaultTheme, setDefaultTheme] = useState<ArbitradeTheme>("clean-light");
  const [enabledThemes, setEnabledThemes] = useState<ArbitradeTheme[]>(DEFAULT_ENABLED);
  const [notice, setNotice] = useState("");
  const controlsDisabled = settings.isLoading || settings.isError || save.isPending;

  useEffect(() => {
    const appearance = settings.data?.appearance;
    if (!appearance) return;
    const requestedDefault = ARBITRADE_THEMES.includes(appearance.defaultTheme as ArbitradeTheme)
      ? appearance.defaultTheme as ArbitradeTheme : "clean-light";
    const nextEnabled = normalizeEnabledThemes(appearance.enabledThemes, requestedDefault);
    setEnabledThemes(nextEnabled);
    setDefaultTheme(nextEnabled.includes(requestedDefault) ? requestedDefault : nextEnabled[0]);
  }, [settings.data]);

  // Keep the policy transition pure and testable. The last enabled theme cannot
  // be removed, but unchecked themes must remain available to re-enable it later.
  const toggleEnabled = (candidate: ArbitradeTheme) => {
    const next = toggleEnabledTheme(enabledThemes, candidate);
    if (!next.includes(defaultTheme)) setDefaultTheme(next[0]);
    setEnabledThemes(next);
  };

  const persist = async () => {
    setNotice("");
    try {
      await save.mutateAsync({ appearance: { defaultTheme, enabledThemes, customerCanSelect: true } });
      await Promise.all([settings.refetch(), utils.appearanceConfig.invalidate()]);
      setNotice("Appearance policy saved. Customers can choose from the enabled themes; the published default applies until they choose a preference.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not save appearance settings.");
    }
  };

  return (
    <div className="portal-page arb-page arb-stack arb-appearance-admin">
      <div className="portal-page-top">
        <div>
          <div className="eyebrow">Theme Colors · Default &amp; enabled themes</div>
          <h1>Default &amp; enabled themes</h1>
          <p>Preview themes, publish the customer default, and control which themes customers may select. The individual colours of each theme are edited in the Theme Colors editor above.</p>
        </div>
        <span className="admin-live-chip"><span className="pulse" /> Administrator controls</span>
      </div>

      {settings.isLoading && <div className="settings-card" role="status">Loading saved appearance policy…</div>}
      {settings.isError && (
        <div className="settings-card" role="alert">
          <p>Appearance settings could not be loaded. Retry before publishing a change.</p>
          <button type="button" className="primary-button" disabled={settings.isFetching}
            onClick={() => void settings.refetch()}>
            {settings.isFetching ? "Retrying…" : "Retry loading settings"}
          </button>
        </div>
      )}

      <section className="settings-card">
        <div className="eyebrow">Preview</div>
        <h2>Try a theme before publishing</h2>
        <p>Preview changes apply to this administrator session. Saving the default is a separate action.</p>
        <div className="arb-theme-preview-grid" role="group" aria-label="Theme preview choices">
          {ARBITRADE_THEMES.map(option => (
            <button type="button" key={option} className={`arb-theme-preview-option${theme === option ? " is-active" : ""}`}
              onClick={() => setTheme(option)} aria-pressed={theme === option}>
              <span className={`arb-theme-swatch arb-theme-swatch-${option}`} aria-hidden="true"><i /><i /><i /></span>
              <strong>{ARBITRADE_THEME_LABELS[option]}</strong>
              <span>{theme === option ? "Currently previewing" : "Preview theme"}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="settings-card">
        <div className="eyebrow">Customer defaults</div>
        <h2>Published customer theme</h2>
        <label className="arb-appearance-field">
          <span>Default theme</span>
          <select value={defaultTheme} disabled={controlsDisabled} onChange={event => setDefaultTheme(event.target.value as ArbitradeTheme)}>
            {ARBITRADE_THEMES.filter(option => enabledThemes.includes(option)).map(option =>
              <option key={option} value={option}>{ARBITRADE_THEME_LABELS[option]}</option>
            )}
          </select>
        </label>
        <fieldset className="arb-appearance-theme-fieldset">
          <legend>Available customer themes</legend>
          <div className="arb-theme-enabled-list">
            {ARBITRADE_THEMES.map(option => (
              <label key={option}>
                <input type="checkbox" checked={enabledThemes.includes(option)}
                  disabled={controlsDisabled || (enabledThemes.length === 1 && enabledThemes.includes(option))}
                  onChange={() => toggleEnabled(option)} />
                <span><strong>{ARBITRADE_THEME_LABELS[option]}</strong><small>{option === defaultTheme ? "Current published default" : "Can be enabled for customer choice"}</small></span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="arb-appearance-policy-toggle" role="status">
          <span aria-hidden="true" className="arb-appearance-policy-status">✓</span>
          <span><strong>Customer theme selection is enabled</strong><small>Customers can choose their own theme from the enabled themes. The published default remains the starting theme for customers who have not selected a preference.</small></span>
        </div>
        <div className="arb-appearance-actions">
          <button type="button" className="primary-button" disabled={save.isPending || settings.isLoading || settings.isError || !enabledThemes.length}
            onClick={() => void persist()}>{save.isPending ? "Saving…" : "Save appearance policy"}</button>
          {notice && <p role={save.isError ? "alert" : "status"}>{notice}</p>}
        </div>
      </section>
    </div>
  );
}
