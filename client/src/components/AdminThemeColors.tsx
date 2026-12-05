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
// whole colour set. Each slot can be restored to the shipped default, the whole
// theme can be restored in one action, and the palette can be copied from another
// theme; the shipped token defaults live in shared/theme-color-tokens.ts and are
// never overwritten.
//
// So the administrator always knows what a control changes, the console embeds a
// live preview of the customer portal, outlines the exact elements a region
// affects, supports an "Identify" mode that maps preview elements back to their
// control, and shows a sticky Theme → Region → Slot context bar.

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Copy, Crosshair, History, Palette, RotateCcw, Save, Undo2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { ARBITRADE_THEMES, ARBITRADE_THEME_LABELS, type ArbitradeTheme } from "@/contexts/ThemeContext";
import {
  THEME_COLOR_GROUP_LABELS,
  THEME_COLOR_TOKENS,
  normalizeThemeColorValue,
  themeColorDefault,
  themeColorToken,
  type ThemeColorOverrideRule,
  type ThemeColorTokenDef,
  type ThemeColorTokenGroup,
} from "@shared/theme-color-tokens";
import {
  THEME_COLOR_REGIONS,
  themeColorRegion,
  themeColorSlot,
  type ThemeColorRegionDef,
} from "@shared/theme-color-regions";
import { ThemeColorsPreview } from "./ThemeColorsPreview";

type Notice = { kind: "success" | "error"; text: string } | null;

/** The editing target shown in the sticky context bar. */
type EditContext = { kind: "token"; tokenKey: string } | { kind: "region"; regionKey: string; slot?: string } | null;

const GROUP_ORDER: ThemeColorTokenGroup[] = ["canvas", "border", "text", "accent", "status", "focus"];

/** The token whose theme default best approximates a region slot's shipped look. */
const SLOT_HINT_TOKEN: Record<string, string> = { background: "surface-raised", text: "text", border: "border", accent: "accent" };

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

/** The governance history shape returned by the Theme Colors history endpoint. */
type HistoryEntry = {
  id: number;
  action: string;
  entityId: string;
  reason: string;
  actorUserId: number | null;
  metadata: Record<string, unknown> | null;
  revertible: boolean;
  createdAt: string;
};

/** A short human label for each audited Theme Colors action. */
const ACTION_LABELS: Record<string, string> = {
  "content.theme_color.created": "Colour set",
  "content.theme_color.updated": "Colour changed",
  "content.theme_color.reset": "Restored to default",
  "content.theme_color.reset_theme": "Theme restored",
  "content.theme_color.copied": "Palette copied",
  "content.theme_color.reverted": "Change reverted",
};

/** The human description of what a history entry changed (Theme → Region → Slot). */
function entryTarget(entry: HistoryEntry): string {
  const meta = entry.metadata ?? {};
  const theme = typeof meta.theme === "string" ? meta.theme : "";
  const themeLabel = theme ? ARBITRADE_THEME_LABELS[theme as ArbitradeTheme] ?? theme : "";
  const scopeType = meta.scopeType;
  if (scopeType === "region") {
    const regionKey = typeof meta.regionKey === "string" ? meta.regionKey : "";
    const slot = typeof meta.slot === "string" ? meta.slot : "";
    return `${themeLabel} → ${themeColorRegion(regionKey)?.label ?? regionKey}${slot ? ` → ${themeColorSlot(slot)?.label ?? slot}` : ""}`;
  }
  if (scopeType === "token") {
    const tokenKey = typeof meta.tokenKey === "string" ? meta.tokenKey : "";
    return `${themeLabel} → Theme palette → ${themeColorToken(tokenKey)?.label ?? tokenKey}`;
  }
  if (entry.action === "content.theme_color.copied") {
    const from = typeof meta.fromTheme === "string" ? ARBITRADE_THEME_LABELS[meta.fromTheme as ArbitradeTheme] ?? meta.fromTheme : "";
    const to = typeof meta.toTheme === "string" ? ARBITRADE_THEME_LABELS[meta.toTheme as ArbitradeTheme] ?? meta.toTheme : "";
    return `${from} → ${to}`;
  }
  if (entry.action === "content.theme_color.reset_theme") return `${themeLabel} (whole theme)`;
  return themeLabel || entry.entityId;
}

/** The colour a history entry applied, when it has a single one. */
function entryColor(entry: HistoryEntry): string | null {
  const color = entry.metadata?.color;
  return typeof color === "string" ? color : null;
}

function formatWhen(iso: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

export function AdminThemeColors() {
  const utils = trpc.useUtils();
  const listQuery = trpc.adminOperations.themeColors.list.useQuery(undefined, {
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  });
  const historyQuery = trpc.adminOperations.themeColors.history.useQuery({ limit: 50 }, {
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
  const [sourceTheme, setSourceTheme] = useState<ArbitradeTheme>(ARBITRADE_THEMES[1] ?? ARBITRADE_THEMES[0]);
  const [includeRegions, setIncludeRegions] = useState(false);
  const [identify, setIdentify] = useState(false);
  const [previewHover, setPreviewHover] = useState<string | null>(null);
  const [locatedRegion, setLocatedRegion] = useState<string | null>(null);
  const [context, setContext] = useState<EditContext>(null);
  const regionRefs = useRef<Record<string, HTMLDivElement | null>>({});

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
    setContext(null);
    setLocatedRegion(null);
    setPreviewHover(null);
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

  /** The draft token values, applied as design tokens on the live preview. */
  const previewTokenStyle = useMemo(() => {
    const style: Record<string, string> = {};
    for (const token of THEME_COLOR_TOKENS) {
      const value = normalizeThemeColorValue(draft[token.key]);
      if (value) style[token.cssVar] = value;
    }
    return style as React.CSSProperties;
  }, [draft]);

  /** The draft region rules for the selected theme, applied on the live preview. */
  const previewRegionRules = useMemo<ThemeColorOverrideRule[]>(() => {
    const rules: ThemeColorOverrideRule[] = [];
    let id = 0;
    for (const region of THEME_COLOR_REGIONS) {
      for (const slot of region.slots) {
        const value = (regionDraft[regionSlotKey(region.id, slot)] ?? "").trim();
        if (!value) continue;
        rules.push({ id: (id += 1), theme, scopeType: "region", tokenKey: "", regionKey: region.id, slot, colorValue: value, enabled: true });
      }
    }
    return rules;
  }, [regionDraft, theme]);

  const save = trpc.adminOperations.themeColors.save.useMutation();
  const resetToken = trpc.adminOperations.themeColors.resetToken.useMutation();
  const resetRegion = trpc.adminOperations.themeColors.resetRegion.useMutation();
  const resetTheme = trpc.adminOperations.themeColors.resetTheme.useMutation();
  const copyFromTheme = trpc.adminOperations.themeColors.copyFromTheme.useMutation();
  const revert = trpc.adminOperations.themeColors.revert.useMutation();

  const invalidate = async () => {
    await utils.adminOperations.themeColors.list.invalidate();
    await utils.adminOperations.themeColors.history.invalidate();
  };
  const reasonValid = reason.trim().length >= 5 && reason.trim().length <= 500;

  function requireReason(): boolean {
    if (reasonValid) return true;
    setNotice({ kind: "error", text: "Enter an administrator reason (5–500 characters)." });
    return false;
  }

  async function saveAll() {
    if (!requireReason()) return;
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
    if (!requireReason()) return;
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
    if (!requireReason()) return;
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
    if (!requireReason()) return;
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

  async function copyPaletteFromSource() {
    if (!requireReason()) return;
    if (sourceTheme === theme) {
      setNotice({ kind: "error", text: "Choose a source theme different from the theme being edited." });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const result = await copyFromTheme.mutateAsync({ fromTheme: sourceTheme, toTheme: theme, includeRegions, reason: reason.trim() });
      await invalidate();
      setNotice({
        kind: "success",
        text: `Copied ${result.copied} colour${result.copied === 1 ? "" : "s"} from ${ARBITRADE_THEME_LABELS[sourceTheme]} to ${ARBITRADE_THEME_LABELS[theme]}${result.removed ? ` (${result.removed} reset to default)` : ""}.`,
      });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Could not copy the palette." });
    } finally {
      setBusy(false);
    }
  }

  function pickRegion(regionId: string) {
    setExpanded(regionId);
    requestAnimationFrame(() => regionRefs.current[regionId]?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }

  async function revertChange(entry: HistoryEntry) {
    if (!requireReason()) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await revert.mutateAsync({ auditId: entry.id, reason: reason.trim() });
      await invalidate();
      setNotice({ kind: "success", text: `Reverted ${result.reverted} colour change${result.reverted === 1 ? "" : "s"}.` });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Could not revert that change." });
    } finally {
      setBusy(false);
    }
  }

  const located = identify ? previewHover ?? locatedRegion : locatedRegion;

  const contextText = (() => {
    const base = ARBITRADE_THEME_LABELS[theme];
    if (context?.kind === "token") return `${base} → Theme palette → ${themeColorToken(context.tokenKey)?.label ?? context.tokenKey}`;
    if (context?.kind === "region") {
      const region = themeColorRegion(context.regionKey);
      const slot = context.slot ? themeColorSlot(context.slot)?.label : "";
      return `${base} → ${region?.label ?? context.regionKey}${slot ? ` → ${slot}` : ""}`;
    }
    return `${base} → Hover a control to see exactly what it changes`;
  })();

  const contextSelector = (() => {
    if (context?.kind === "token") return themeColorToken(context.tokenKey)?.cssVar ?? "";
    if (context?.kind === "region") return themeColorRegion(context.regionKey)?.selector ?? "";
    return "";
  })();

  function regionSwatches(region: ThemeColorRegionDef) {
    return region.slots.map((slot) => {
      const override = overridesByRegion.get(regionSlotKey(region.id, slot));
      const hint = themeColorDefault(theme, SLOT_HINT_TOKEN[slot] ?? "") ?? "transparent";
      const color = override ?? hint;
      const label = themeColorSlot(slot)?.label ?? slot;
      return (
        <span
          key={slot}
          title={`${label}: ${override ? `set ${override}` : `shipped (${hint})`}`}
          aria-hidden
          style={{ width: 14, height: 14, borderRadius: 4, border: "1px solid var(--arb-color-border)", background: color, display: "inline-block" }}
        />
      );
    });
  }

  return (
    <div className="arb-page portal-page">
      <div className="portal-page-top">
        <div>
          <h1><Palette size={20} aria-hidden /> Theme Colors</h1>
          <p>Recolour each customer-portal theme independently. Colours apply to the customer portal only and stay separate per theme, so switching the theme switches the whole colour set. Edit the theme palette and every named page region, preview the result live, and restore any slot — or a whole theme — to its shipped default at any time.</p>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16, alignItems: "start" }}>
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

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <button type="button" className="primary-button" onClick={saveAll} disabled={busy || !dirtyCount}>
              <Save size={16} aria-hidden /> {busy ? "Saving…" : dirtyCount ? `Save ${dirtyCount} change${dirtyCount === 1 ? "" : "s"}` : "Save changes"}
            </button>
            <button type="button" className="secondary-button" onClick={restoreTheme} disabled={busy || !(overrideCounts.get(theme) ?? 0)}>
              <RotateCcw size={16} aria-hidden /> Restore {ARBITRADE_THEME_LABELS[theme]} to defaults
            </button>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 18, padding: 10, border: "1px solid var(--arb-color-border)", borderRadius: 10 }}>
            <Copy size={16} aria-hidden />
            <span style={{ fontSize: 13 }}>Copy colours from</span>
            <select
              aria-label="Copy colours from theme"
              value={sourceTheme}
              onChange={(event) => setSourceTheme(event.target.value as ArbitradeTheme)}
            >
              {ARBITRADE_THEMES.filter((option) => option !== theme).map((option) => (
                <option key={option} value={option}>{ARBITRADE_THEME_LABELS[option]}</option>
              ))}
            </select>
            <label style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 13 }}>
              <input type="checkbox" checked={includeRegions} onChange={(event) => setIncludeRegions(event.target.checked)} />
              Include page regions
            </label>
            <button type="button" className="secondary-button" onClick={copyPaletteFromSource} disabled={busy || sourceTheme === theme}>
              Copy into {ARBITRADE_THEME_LABELS[theme]}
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
                        onMouseEnter={() => { setContext({ kind: "token", tokenKey: token.key }); setLocatedRegion(null); }}
                        onFocus={() => { setContext({ kind: "token", tokenKey: token.key }); setLocatedRegion(null); }}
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
            Recolour named parts of the page. Hover a region to outline the exact elements it changes in the preview.
          </p>
          <div style={{ display: "grid", gap: 8 }}>
            {THEME_COLOR_REGIONS.map((region) => {
              const open = expanded === region.id;
              const overriddenCount = region.slots.filter((slot) => overridesByRegion.has(regionSlotKey(region.id, slot))).length;
              return (
                <div
                  key={region.id}
                  ref={(element) => { regionRefs.current[region.id] = element; }}
                  style={{ border: `1px solid ${located === region.id ? "var(--arb-color-accent)" : "var(--arb-color-border)"}`, borderRadius: 10, overflow: "hidden" }}
                >
                  <button
                    type="button"
                    className="secondary-button"
                    aria-expanded={open}
                    onClick={() => { setExpanded(open ? null : region.id); setLocatedRegion(region.id); setContext({ kind: "region", regionKey: region.id }); }}
                    onMouseEnter={() => { setLocatedRegion(region.id); setContext({ kind: "region", regionKey: region.id }); }}
                    onFocus={() => { setLocatedRegion(region.id); setContext({ kind: "region", regionKey: region.id }); }}
                    style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", justifyContent: "flex-start", borderRadius: 0, border: 0 }}
                  >
                    {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
                    <strong>{region.label}</strong>
                    <span style={{ display: "inline-flex", gap: 3 }} aria-hidden>{regionSwatches(region)}</span>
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
                            onMouseEnter={() => { setLocatedRegion(region.id); setContext({ kind: "region", regionKey: region.id, slot }); }}
                            onFocus={() => { setLocatedRegion(region.id); setContext({ kind: "region", regionKey: region.id, slot }); }}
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

        <section className="settings-card" style={{ position: "sticky", top: 12 }}>
          <div
            role="status"
            aria-live="polite"
            style={{ marginBottom: 10, padding: "8px 10px", borderRadius: 8, background: "var(--arb-color-surface-raised)", border: "1px solid var(--arb-color-border)" }}
          >
            <strong style={{ display: "block", fontSize: 13 }}>{contextText}</strong>
            {contextSelector && <code style={{ fontSize: 11, opacity: 0.8, wordBreak: "break-all" }}>{contextSelector}</code>}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
            <button
              type="button"
              className={identify ? "primary-button" : "secondary-button"}
              aria-pressed={identify}
              onClick={() => { setIdentify((current) => !current); setPreviewHover(null); }}
            >
              <Crosshair size={16} aria-hidden /> {identify ? "Identifying…" : "Identify in preview"}
            </button>
            <small style={{ opacity: 0.75 }}>{identify ? "Hover the preview to find a control; click to open it." : "Hover a control to outline it in the preview."}</small>
          </div>

          <ThemeColorsPreview
            theme={theme}
            tokenStyle={previewTokenStyle}
            regionRules={previewRegionRules}
            identify={identify}
            locatedRegion={located}
            onHoverRegion={setPreviewHover}
            onPickRegion={pickRegion}
          />
        </section>
      </div>

      <section className="settings-card" style={{ marginTop: 16 }}>
        <h2 style={{ margin: "0 0 4px", display: "flex", alignItems: "center", gap: 8 }}>
          <History size={18} aria-hidden /> Change history
          <button
            type="button"
            className="secondary-button"
            onClick={() => historyQuery.refetch()}
            disabled={historyQuery.isFetching}
            style={{ marginLeft: "auto" }}
          >
            <RotateCcw size={14} aria-hidden /> Refresh
          </button>
        </h2>
        <p style={{ marginTop: 0, opacity: 0.8 }}>
          Every Theme Colors change across all themes, newest first. Reverting a change restores the colours it overwrote — enter a reason above first.
        </p>
        {historyQuery.isError && (
          <div role="alert" className="admin-trading-global-controls__message is-error" style={{ marginBottom: 12 }}>
            {historyQuery.error instanceof Error ? historyQuery.error.message : "Could not load the change history."}
          </div>
        )}
        {!historyQuery.data?.length && !historyQuery.isLoading && (
          <p style={{ opacity: 0.75 }}>No colour changes yet.</p>
        )}
        {!!historyQuery.data?.length && (
          <div style={{ display: "grid", gap: 8 }}>
            {(historyQuery.data as HistoryEntry[]).map((entry) => {
              const color = entryColor(entry);
              return (
                <div
                  key={entry.id}
                  style={{ display: "grid", gridTemplateColumns: "auto 1fr auto", alignItems: "center", gap: 12, padding: "8px 10px", border: "1px solid var(--arb-color-border)", borderRadius: 10 }}
                >
                  <span aria-hidden style={{ width: 22, height: 22, borderRadius: 6, border: "1px solid var(--arb-color-border)", background: color ?? "transparent" }} />
                  <span>
                    <strong style={{ display: "block" }}>
                      {ACTION_LABELS[entry.action] ?? entry.action} · {entryTarget(entry)}
                    </strong>
                    <small style={{ opacity: 0.75 }}>
                      {formatWhen(entry.createdAt)}
                      {entry.reason ? ` · ${entry.reason}` : ""}
                    </small>
                  </span>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => revertChange(entry)}
                    disabled={busy || !entry.revertible}
                    title={entry.revertible ? "Undo this change" : "This change cannot be reverted automatically"}
                  >
                    <Undo2 size={14} aria-hidden /> Revert
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
