# Theme Colors — Admin Roadmap & Task List

## Objective

Add a new **Theme Colors** main menu to the admin portal so the owner can edit
colours for **every theme independently** — text colour, background colour,
borders and accents — for **each region and each part of every page**, choosing
colours with a colour picker. A colour set in one theme must never bleed into
another: switching the theme switches the whole colour set.

## Why this fits the existing product

- The platform already ships **six themes** (`original`, `midnight-premium`,
  `clean-light`, `emerald-finance`, `aurora-modern`, `gold-luxe`).
- The active theme is applied as `<html data-arb-theme="X">` by
  `client/src/contexts/ThemeContext.tsx`.
- Every surface reads **semantic design tokens** (`--arb-color-canvas`,
  `--arb-color-surface`, `--arb-color-surface-raised`, `--arb-color-border`,
  `--arb-color-text`, `--arb-color-text-soft`, `--arb-color-text-muted`,
  `--arb-color-accent`, `--arb-color-accent-soft`, `--arb-color-info`,
  `--arb-color-warning`, `--arb-color-danger`, `--arb-color-decorative`,
  `--arb-color-gold`, `--arb-focus-ring`) declared **per theme** in
  `client/src/theme-system.css`.

Because those tokens are already declared per `[data-arb-theme]`, overriding a
token **for one theme** automatically keeps every other theme unchanged. That is
the "colour switch" the owner asked for.

## Decisions (owner-approved)

- **Surfaces:** **customer portal only.** Every override — palette token or
  region rule — is scoped to `.customer-portal` (the customer root element), so
  the admin portal keeps its own look. Token overrides are therefore injected as
  `:root[data-arb-theme="X"] .customer-portal { --arb-color-…: … }` rather than on
  `:root` directly.
- **Granularity:** **tokens + region rules** (both layers below).

## Advanced method — two-layer, theme-scoped override engine

### Layer 1 — Theme palette tokens (the whole-page colour switch)
- A shared registry `shared/theme-color-tokens.ts` lists every editable token
  with its label, group and the **shipped default value per theme** (lifted from
  `theme-system.css`).
- The administrator edits any token for the selected theme. Stored per
  `(theme, token)`.
- Injected at runtime as:
  `:root[data-arb-theme="X"] .customer-portal { --arb-color-text: #... ; }`
  so it recolours the *entire* customer portal consistently, only for that
  theme, and leaves the admin portal unchanged.

### Defaults & restore (safety net)
- **Every theme's shipped colours are the source of truth and are never
  overwritten.** The registry in `shared/theme-color-tokens.ts` carries the
  default value of every token for every theme, read straight from
  `theme-system.css`, so the console always knows the original colour of each
  slot.
- An override is stored **only when it differs from the shipped default**.
  "Restoring" a colour therefore simply **removes** that override row, and the
  element falls back to the shipped stylesheet value — no lossy copy of the
  default is ever kept in the database.
- Two restore buttons:
  - **Restore this colour to default** — per token / per region slot.
  - **Restore theme to defaults** — removes every override for the selected
    theme in one action (audited), returning that theme exactly to how it
    shipped, without touching any other theme.
- Both restore actions are confirmed and audited (`theme_color_override`), and
  the console shows the shipped default beside the current value on every
  control.

### Layer 2 — Region & element rules (per container / menu / text block)
- A shared catalogue `shared/theme-color-regions.ts` of named **regions**
  (Header, Sidebar / rail, Workspace menu, Hero panels, Cards & containers,
  Metric tiles, Tables, Forms & inputs, Primary buttons, Secondary buttons,
  Links, Badges & status pills, Banners & toasts, Page background, Footer).
  Each region exposes **colour slots** (`background`, `background-raised`,
  `text`, `text-muted`, `border`, `accent`).
- Each rule is `{ theme, regionId, slot, color }`, injected scoped to the
  region's selector, e.g.
  `:root[data-arb-theme="X"] .customer-portal .portal-header { background: #... !important; }`.
- Region selectors reuse the clusters already proven in
  `client/src/customer-theme-overrides.css`.

### Runtime application
- New `client/src/lib/theme-color-engine.ts` (mirrors the proven
  `ui-override-engine.ts`): builds one `<style id="arb-theme-color-overrides">`
  stylesheet from all enabled overrides, grouped by theme, injected once at boot
  and rebuilt live when the administrator saves.
- A **public** config endpoint returns the enabled overrides so every visitor
  (customer and admin) receives the published colours on next load.

### Persistence & governance
- New table `v5_theme_color_overrides`
  (`id, theme, scope token|region, target, slot, color, enabled, actorUserId,
  createdAt, updatedAt`) created both by a Drizzle migration (`0146_*`) and a
  memoized `CREATE TABLE IF NOT EXISTS` runtime ensure helper.
- Every write audited into `v5_audit_events` (`entityType: "theme_color_override"`).
- Endpoints are all `adminProcedure` (role-gated + rate-limited): `list`, `save`,
  `remove`, `setEnabled`, `resetTheme`, `copyTheme`, `history`, `revert`.
- Validation is fail-closed: only allow-listed tokens/regions and valid colour
  strings (hex / rgb / rgba / hsl); anything else is rejected.

## Admin console
- New main menu **Theme Colors**. Sub-menu = **each theme**, named by its theme
  label (same two-level pattern as the Edit Content menu).
- Per theme:
  - **Palette** — a colour picker (`<input type="color">`) plus a hex field per
    token, showing the shipped default and a per-token **Restore to default**.
  - **Regions** — an accordion of regions, each with its colour slots and a
    per-slot **Restore to default**.
  - **Live preview** — the administrator previews the selected theme against the
    real portal via `useTheme`, plus an inline swatch preview.
  - **Save** (writes only changed slots, with a reason), **Restore theme to
    defaults** and **Copy palette from another theme**.
- **Governance card** — a unified change history across the Theme Colors menu
  plus one-click revert.

### Locating what you are editing (findability)
So the administrator always knows which part of the page a control changes:
- **Embedded live preview.** The console renders an embedded preview of the
  **real customer portal** scoped to the selected theme, so the admin edits
  against exactly what the customer sees.
- **Two-way region locator.**
  - *Editor → preview:* hovering or selecting a colour control outlines the
    exact element(s) that colour affects in the preview.
  - *Preview → editor:* an **Identify** toggle lets the admin hover the preview
    itself; the region under the cursor is highlighted, its control is selected,
    and the panel scrolls it into view.
- **Named regions with live swatches.** Every region is labelled with a human
  name (Header, Sidebar, Cards, Tables, Primary buttons, …) and shows a small
  **live swatch** of its current colours, so the admin recognises it at a glance.
- **Sticky context bar.** A persistent header reads
  `Theme → Region → Slot` (e.g. *Clean Light → Header → background*) and shows
  the affected CSS selector, so the editing target is never ambiguous.
- Regions are keyed by stable selectors, and the locator resolves them with
  `querySelectorAll` inside the preview root, so the same region token maps to
  the same elements on the live customer portal.

## Stages (each submitted to `main` only after `pnpm check` → `pnpm test` → `pnpm build`)

1. **Stage 1 — Foundation & palette tokens.**
   `shared/theme-color-tokens.ts` registry **with the shipped default value of
   every token for every theme**, `v5_theme_color_overrides` schema + migration +
   ensure helper, service (save / remove / **restore-to-default**), 
   `theme-color-engine.ts`, public config endpoint, and a minimal editor that
   edits the semantic tokens per theme end-to-end with a per-token and
   whole-theme **Restore to default**.
2. **Stage 2 — Region & element rules.**
   `shared/theme-color-regions.ts` catalogue and selectors; per-region /
   per-slot overrides and per-slot **Restore to default**; extend the engine and
   editor.
3. **Stage 3 — Admin console.**
   The **Theme Colors** main menu with per-theme sub-menus, colour pickers,
   live preview, per-slot and per-theme **Restore to default**, and
   copy-from-theme — plus the **two-way region locator**, named regions with
   live swatches, and the sticky `Theme → Region → Slot` context bar so the
   admin always sees what a colour affects.
4. **Stage 4 — Governance & hardening.**
   Unified Theme Colors change history, one-click revert, rate limits,
   theme-isolation contract tests, and live propagation.

## Validation
Each stage runs `pnpm check` → `pnpm test` → `pnpm build`, then pushes to `main`.
