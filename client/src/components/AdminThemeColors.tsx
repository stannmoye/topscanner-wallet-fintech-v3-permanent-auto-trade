// Administrator "Theme Colors" console.
//
// The administrator picks a theme (each theme is a sub-menu) and recolours the
// customer portal on two layers:
//   * Palette  — the theme's semantic design tokens (text, backgrounds, borders,
//     accents) with a colour picker.
//   * Regions  — named parts of the page (header, sidebar, workspace menu, hero
//     panels, cards, metric tiles, tables, forms, buttons, badges, banners), each
//     with colour slots.
//
// Every theme keeps its own colours, so switching the customer theme switches the
// whole colour set. Each slot can be restored to the shipped default, and the
// whole theme can be restored in one action; the shipped token defaults live in
// shared/theme-color-tokens.ts and are never overwritten.

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Palette, RotateCcw, Save } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { ARBITRADE_THEMES, ARBITRADE_THEME_LABELS, type ArbitradeTheme } from "@/contexts/ThemeContext";
import {
  THEME_COLOR_GROUP_LABELS,
  THEME_COLOR_TOKENS,
  themeColorDefault,
  type ThemeColorTokenDef,
  type ThemeColorTokenGroup,
} from "@shared/theme-color-tokens";
import {
  THEME_COLOR_REGIONS,
  THEME_COLOR_SLOT_DEFS,
  themeColorSlot,
  type ThemeColorRegionDef,
} from "@shared/theme-color-regions";

type Notice = { kind: "success" | "error"; text: string } | null;

const GROUP_ORDER: ThemeColorTokenGroup[] = ["canvas", "border", "text", "accent", "status", "focus"];

/** The stored-override identity of one region slot. */
function regionSlotKey(regionId: string, slot: string): string {
  return `${regionId}:${slot}`;
}

/** The value an `<input type="color">` can display (a #rrggbb hex). */
function toHexInput(value: string | null | undefined, fallback: string | null): string {
  const candidate = (value ?? "").trim();
  if (/^#[0-9a-f]{6}$/i.test(candidate)) return candidate.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(candidate)) return `#${candidate[1]}${candidate[1]}${candidate[2]}${candidate[2]}${candidate[3]}${candidate[3]}`.toLowerCase();
  if (fallback && /^#[0-9a-f]{6}$/i.test(fallback)) return fallback.toLowerCase();
  return "#000000";
}

export function AdminThemeColors() {
  const utils = trpc.useUtils();
  const listQuery = trpc.adminOperations.themeColors.list.useQuery(undefined, {
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  });

  const [theme, setTheme] = useState<ArbitradeTheme>(ARBITRADE_THEMES[0]);
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [regionDraft, setRegionDraft] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

  /** The stored token overrides for the selected theme, keyed by token. */
  const overridesByToken = useMemo(() => {
    const map = new Map<string, string>();
    for (const override of listQuery.data ?? []) {
      if (override.theme !== theme || override.scopeType !== "token") continue;
      map.set(override.tokenKey, override.colorValue);
    }
    return map;
  }, [listQuery.data, theme]);

  /** The stored region-slot overrides for the selected theme, keyed regionId:slot. */
  const overridesByRegion = useMemo(() => {
    const map = new Map<string, string>();
    for (const override of listQuery.data ?? []) {
      if (override.theme !== theme || override.scopeType !== "region") continue;
      map.set(regionSlotKey(override.regionKey, override.slot), override.colorValue);
    }
    return map;
  }, [listQuery.data, theme]);

  const overrideCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const override of listQuery.data ?? []) {
      counts.set(override.theme, (counts.get(override.theme) ?? 0) + 1);
    }
    return counts;
  }, [listQuery.data]);

  const effectiveValue = (key: string): string => {
    return overridesByToken.get(key) ?? themeColorDefault(theme, key) ?? "";
  };

  // Rebuild the drafts whenever the theme or the stored overrides change, so the
  // controls always show the live stored colour (and the shipped default).
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const token of THEME_COLOR_TOKENS) {
      next[token.key] = overridesByToken.get(token.key) ?? themeColorDefault(theme, token.key) ?? "";
    }
    setDraft(next);
    const nextRegion: Record<string, string> = {};
    for (const region of THEME_COLOR_REGIONS) {
      for (const slot of region.slots) {
        const key = regionSlotKey(region.id, slot);
        nextRegion[key] = overridesByRegion.get(key) ?? "";
      }
    }
    setRegionDraft(nextRegion);
    setNotice(null);
  }, [theme, overridesByToken, overridesByRegion]);

  const dirtyTokenKeys = THEME_COLOR_TOKENS
    .map((token) => token.key)
    .filter((key) => (draft[key] ?? "").trim().toLowerCase() !== effectiveValue(key).trim().toLowerCase());

  const dirtyRegionSlots = THEME_COLOR_REGIONS.flatMap((region) =>
    region.slots
      .map((slot) => ({ regionKey: region.id, slot }))
      .filter(({ regionKey, slot }) => {
        const value = (regionDraft[regionSlotKey(regionKey, slot)] ?? "").trim();
        if (!value) return false;
        return value.toLowerCase() !== (overridesByRegion.get(regionSlotKey(regionKey, slot)) ?? "").trim().toLowerCase();
      }),
  );

  const dirtyCount = dirtyTokenKeys.length + dirtyRegionSlots.length;

  const save = trpc.adminOperations.themeColors.save.useMutation();
  const resetToken = trpc.adminOperations.themeColors.resetToken.useMutation();
  const resetRegion = trpc.adminOperations.themeColors.resetRegion.useMutation();
  const resetTheme = trpc.adminOperations.themeColors.resetTheme.useMutation();

  const invalidate = () => utils.adminOperations.themeColors.list.invalidate();
  const reasonValid = reason.trim().length >= 5 && reason.trim().length <= 500;

  async function saveAll() {
    if (!reasonValid) {
      setNotice({ kind: "error", text: "Enter an administrator reason (5–500 characters)." });
      return;
    }
    if (!dirtyCount) {
      setNotice({ kind: "success", text: "No changes to save." });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      for (const key of dirtyTokenKeys) {
        await save.mutateAsync({ theme, tokenKey: key, colorValue: draft[key], reason: reason.trim() });
      }
      for (const { regionKey, slot } of dirtyRegionSlots) {
        const colorValue = regionDraft[regionSlotKey(regionKey, slot)];
        await save.mutateAsync({ theme, scopeType: "region", regionKey, slot, colorValue, reason: reason.trim() });
      }
      await invalidate();
      setNotice({ kind: "success", text: `Saved ${dirtyCount} colour change${dirtyCount === 1 ? "" : "s"} for ${ARBITRADE_THEME_LABELS[theme]}.` });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Could not save the colour change." });
    } finally {
      setBusy(false);
    }
  }

  async function restoreToken(token: ThemeColorTokenDef) {
    if (!reasonValid) {
      setNotice({ kind: "error", text: "Enter an administrator reason (5–500 characters)." });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await resetToken.mutateAsync({ theme, tokenKey: token.key, reason: reason.trim() });
      await invalidate();
      setNotice({ kind: "success", text: `${token.label} restored to its shipped default for ${ARBITRADE_THEME_LABELS[theme]}.` });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Could not restore that colour." });
    } finally {
      setBusy(false);
    }
  }

  async function restoreRegionSlot(region: ThemeColorRegionDef, slot: string) {
    if (!reasonValid) {
      setNotice({ kind: "error", text: "Enter an administrator reason (5–500 characters)." });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await resetRegion.mutateAsync({ theme, regionKey: region.id, slot, reason: reason.trim() });
      await invalidate();
      setNotice({ kind: "success", text: `${region.label} · ${themeColorSlot(slot)?.label ?? slot} restored for ${ARBITRADE_THEME_LABELS[theme]}.` });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Could not restore that colour." });
    } finally {
      setBusy(false);
    }
  }

  async function restoreTheme() {
    if (!reasonValid) {
      setNotice({ kind: "error", text: "Enter an administrator reason (5–500 characters)." });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const result = await resetTheme.mutateAsync({ theme, reason: reason.trim() });
      await invalidate();
      setNotice({ kind: "success", text: `${ARBITRADE_THEME_LABELS[theme]} restored to its shipped defaults${result.removed ? ` (${result.removed} override${result.removed === 1 ? "" : "s"} removed)` : ""}.` });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Could not restore the theme." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="arb-page portal-page">
      <div className="portal-page-top">
        <div>
          <h1><Palette size={20} aria-hidden /> Theme Colors</h1>
          <p>Recolour each customer-portal theme independently. Colours apply to the customer portal only and stay separate per theme, so switching the theme switches the whole colour set. Edit the theme palette and every named page region, and restore any slot — or a whole theme — to its shipped default at any time.</p>
        </div>
      </div>

      <section className="settings-card">
        <div role="tablist" aria-label="Themes" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
          {ARBITRADE_THEMES.map((option) => {
            const count = overrideCounts.get(option) ?? 0;
            const active = option === theme;
            return (
              <button
                key={option}
                role="tab"
                aria-selected={active}
                className={active ? "primary-button" : "secondary-button"}
                onClick={() => setTheme(option)}
                style={{ padding: "6px 12px", borderRadius: 8 }}
              >
                {ARBITRADE_THEME_LABELS[option]}{count ? ` · ${count}` : ""}
              </button>
            );
          })}
        </div>

        <label className="admin-policy-reason" style={{ display: "block", marginBottom: 12 }}>
          Administrator reason (required, 5–500 characters)
          <textarea
            maxLength={500}
            rows={2}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Explain why the customer theme colours are changing."
            style={{ width: "100%" }}
          />
        </label>

        {notice && (
          <div
            role={notice.kind === "error" ? "alert" : "status"}
            aria-live="polite"
            className={notice.kind === "error" ? "admin-trading-global-controls__message is-error" : "admin-trading-global-controls__message"}
            style={{ marginBottom: 12 }}
          >
            {notice.text}
          </div>
        )}

        {listQuery.isError && (
          <div role="alert" className="admin-trading-global-controls__message is-error" style={{ marginBottom: 12 }}>
            {listQuery.error instanceof Error ? listQuery.error.message : "Could not load the theme colours."}
          </div>
        )}

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
          <button type="button" className="primary-button" onClick={saveAll} disabled={busy || !dirtyCount}>
            <Save size={16} aria-hidden /> {busy ? "Saving…" : dirtyCount ? `Save ${dirtyCount} change${dirtyCount === 1 ? "" : "s"}` : "Save changes"}
          </button>
          <button type="button" className="secondary-button" onClick={restoreTheme} disabled={busy || !(overrideCounts.get(theme) ?? 0)}>
            <RotateCcw size={16} aria-hidden /> Restore {ARBITRADE_THEME_LABELS[theme]} to defaults
          </button>
        </div>

        <h2 style={{ margin: "0 0 8px" }}>Theme palette</h2>
        {GROUP_ORDER.map((group) => {
          const tokens = THEME_COLOR_TOKENS.filter((token) => token.group === group);
          if (!tokens.length) return null;
          return (
            <div key={group} style={{ marginBottom: 18 }}>
              <h3 style={{ margin: "0 0 8px" }}>{THEME_COLOR_GROUP_LABELS[group]}</h3>
              <div style={{ display: "grid", gap: 8 }}>
                {tokens.map((token) => {
                  const stored = overridesByToken.get(token.key);
                  const shippedDefault = themeColorDefault(theme, token.key);
                  const value = draft[token.key] ?? "";
                  return (
                    <div
                      key={token.key}
                      style={{ display: "grid", gridTemplateColumns: "28px 1fr 56px 160px auto auto", alignItems: "center", gap: 10 }}
                    >
                      <span aria-hidden style={{ width: 24, height: 24, borderRadius: 6, border: "1px solid var(--arb-color-border)", background: toHexInput(value, shippedDefault) }} />
                      <span>
                        <strong style={{ display: "block" }}>{token.label}</strong>
                        <small style={{ opacity: 0.75 }}>{token.help}</small>
                      </span>
                      <input
                        type="color"
                        aria-label={`${token.label} colour`}
                        value={toHexInput(value, shippedDefault)}
                        onChange={(event) => setDraft((current) => ({ ...current, [token.key]: event.target.value }))}
                        style={{ width: 48, height: 32, padding: 0, background: "none", border: "none" }}
                      />
                      <input
                        type="text"
                        aria-label={`${token.label} colour value`}
                        value={value}
                        maxLength={64}
                        placeholder={shippedDefault ?? "#rrggbb"}
                        onChange={(event) => setDraft((current) => ({ ...current, [token.key]: event.target.value }))}
                      />
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => restoreToken(token)}
                        disabled={busy || !stored}
                        title={stored ? "Restore this colour to the shipped default" : "Already the shipped default"}
                      >
                        <RotateCcw size={14} aria-hidden /> Restore
                      </button>
                      <small style={{ minWidth: 96, opacity: 0.75 }}>
                        Default {shippedDefault ?? "—"}
                      </small>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}

        <h2 style={{ margin: "24px 0 8px" }}>Page regions</h2>
        <p style={{ marginTop: 0, opacity: 0.8 }}>
          Recolour named parts of the page — the header, sidebar, workspace menu, hero panels, cards, metric tiles, tables, forms, buttons, badges and banners. Each region shows the colour slots it supports.
        </p>
        <div style={{ display: "grid", gap: 8 }}>
          {THEME_COLOR_REGIONS.map((region) => {
            const open = expanded === region.id;
            const overriddenCount = region.slots.filter((slot) => overridesByRegion.has(regionSlotKey(region.id, slot))).length;
            return (
              <div key={region.id} style={{ border: "1px solid var(--arb-color-border)", borderRadius: 10, overflow: "hidden" }}>
                <button
                  type="button"
                  className="secondary-button"
                  aria-expanded={open}
                  onClick={() => setExpanded(open ? null : region.id)}
                  style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", justifyContent: "flex-start", borderRadius: 0, border: 0 }}
                >
                  {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
                  <strong>{region.label}</strong>
                  <small style={{ opacity: 0.75 }}>{region.help}</small>
                  {overriddenCount ? <small style={{ marginLeft: "auto", opacity: 0.85 }}>{overriddenCount} overridden</small> : null}
                </button>
                {open && (
                  <div style={{ display: "grid", gap: 8, padding: 12 }}>
                    {region.slots.map((slot) => {
                      const slotDef = themeColorSlot(slot);
                      const key = regionSlotKey(region.id, slot);
                      const stored = overridesByRegion.get(key);
                      const value = regionDraft[key] ?? "";
                      return (
                        <div
                          key={slot}
                          style={{ display: "grid", gridTemplateColumns: "28px 1fr 56px 160px auto auto", alignItems: "center", gap: 10 }}
                        >
                          <span aria-hidden style={{ width: 24, height: 24, borderRadius: 6, border: "1px solid var(--arb-color-border)", background: toHexInput(value, null) }} />
                          <span>
                            <strong style={{ display: "block" }}>{slotDef?.label ?? slot}</strong>
                            <small style={{ opacity: 0.75 }}>{slotDef?.help}</small>
                          </span>
                          <input
                            type="color"
                            aria-label={`${region.label} ${slotDef?.label ?? slot} colour`}
                            value={toHexInput(value, null)}
                            onChange={(event) => setRegionDraft((current) => ({ ...current, [key]: event.target.value }))}
                            style={{ width: 48, height: 32, padding: 0, background: "none", border: "none" }}
                          />
                          <input
                            type="text"
                            aria-label={`${region.label} ${slotDef?.label ?? slot} colour value`}
                            value={value}
                            maxLength={64}
                            placeholder={stored ? stored : "#rrggbb"}
                            onChange={(event) => setRegionDraft((current) => ({ ...current, [key]: event.target.value }))}
                          />
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() => restoreRegionSlot(region, slot)}
                            disabled={busy || !stored}
                            title={stored ? "Restore this region slot" : "Not overridden"}
                          >
                            <RotateCcw size={14} aria-hidden /> Restore
                          </button>
                          <small style={{ minWidth: 96, opacity: 0.75 }}>
                            {stored ? `Set ${stored}` : "Shipped"}
                          </small>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
