# Theme Overhaul + Sector Image Library — Roadmap & Handoff

> Living handoff document. Another agent can pick this up from any `[ ]`/`[~]` item.
> **Always read the "Current status" block first, then continue from the first unchecked stage.**
> Commit + push to `main` after every completed stage (owner instruction).

## Current status

- Branch: `main`
- Last completed stage: **Stage 1 — Clean-Light theme redesign** (forest-green + gold, matching `theme1.png`).
- Next action: **Stage 2 — Sector image library (~10,000 SVGs)**.
- Decisions confirmed by the owner:
  1. Sector images = **procedural SVG library** (offline, license-free, tiny). No remote photo API.
  2. Clean-Light gets the new design but the platform default stays **`original`**.
  3. Sector images are applied to **catalogue cards (customer + admin)**.

## Owner brief (verbatim intent)

- "Make major improvement to the theme starting from the clean light theme."
- "Use this design from the image [theme1.png] to make it look exactly as our clean light theme. Copy every color used."
- Tender catalogues already show images (aeroplane, building, computer, beef …). Owner wants **~10,000 images by
  sector**, compressed, separated by sector, with a math/mapping from industry → image so repeats are unnoticeable.
- "Set up a task list so another AI can always know where you have reached." (this file)
- "Save progress to main after each task or stage."

## Reference images present in the repo

| File | Meaning |
|------|---------|
| `theme1.png` (1087×1447) | **Target "clean light" design** (white surfaces + forest green + gold). |
| `theme2.png` (1088×1445) | Dark variant (near-black + gold `#EFC35D`). |
| `theme3.png` (1086×1448) | Dark variant (near-black + teal/green `#53B79A`). |

Only **theme1.png** drives the clean-light redesign in this roadmap.

## theme1.png palette (extracted programmatically)

Raw extraction is committed at `docs/theme1-palette.json`. Summary (light theme):

- **Backgrounds**: white `#FDFDFE` (~31%), light blue-grays `#F4F6FA`, `#F5F6FA`, `#F1F3F9`, sage borders `#DAE3E3`, `#ECEFF3`.
- **Primary / brand**: deep forest green ramp — `#012A19`, `#014622`, `#015326` (hue ≈ 150–160, full saturation).
- **Accent metal**: gold `#D8A028` / `#DEA22A` (hue ≈ 40), light gold `#F3E4C0`.
- **Text**: very dark green-slate `#0D2821`-ish; sage-gray muted `#7A9996`; warm neutral `#BFBBAE`.

> The image is a photo-like screenshot; exact UI text/button colors are inferred from large flat regions.
> If the owner supplies exact hex values later, update `docs/theme1-palette.json` and Stage 1 tokens.

## Repository facts you need

- Theme tokens live in `client/src/theme-system.css`; `:root[data-arb-theme="clean-light"]` blocks at the top.
- Theme ids (6): `original, midnight-premium, clean-light, emerald-finance, aurora-modern, gold-luxe`
  (`server/appearance-settings.ts`, `client/src/components/appearance-policy.ts`).
- The active theme is written to `document.documentElement.dataset.arbTheme` by `client/src/contexts/ThemeContext.tsx`.
- **Do not break**: `server/design-system-contract.test.ts` (WCAG AA ≥ 4.5:1 for text + status tokens vs canvas & surface,
  focus ring ≥ 3:1), `server/theme-policy.test.ts`, `client/src/components/appearance-policy.test.ts`,
  `client/src/contexts/theme-policy.test.ts`.
- Customer portal visual authority: `client/src/customer-theme-overrides.css`.
- Catalogue components (customer desks) each map a type enum → a `lucide-react` icon; the admin company catalogue
  renders 1,815 PNG logos from `client/public/assets/company-logo-source/by-country/…`.
- `client/public/` is served at `/` by Vite and copied to `dist/public` on build — static images belong there.

## Stage checklist

### [x] Stage 0 — Reconnaissance & palette  · commit: `docs: add theme+sector-art roadmap and theme1 palette`
- [x] Extract theme1 palette (`docs/theme1-palette.json`).
- [x] Write this roadmap.

### [x] Stage 1 — Clean-Light theme redesign (match theme1.png)
- [x] Update `:root[data-arb-theme="clean-light"]` `--arb-color-*` tokens (both blocks) + legacy `--ux-*`/`--bg-*` bridge.
- [x] Update the `clean-light` swatch preview in `theme-system.css` (`.arb-theme-swatch-clean-light`).
- [x] Update `client/src/customer-theme-overrides.css` + `customer-reference.css` clean-light surfaces/shadows.
- [x] Remap the hard-coded clean-light auth/gateway colours (were blue `#176bdb`/`#145fc4` → forest `#0b3d2b`).
- [x] Recolour the static preview `docs/theme-previews/03-clean-light.svg`.
- [x] Keep all design-system/theme-policy tests green (contrast recomputed; all tokens ≥ AA).
- [x] `pnpm check && pnpm test` green → commit → push.

### [ ] Stage 2 — Sector image library (~10,000 SVGs)
- [ ] `shared/sector-art.ts`: sector taxonomy (≈120 sectors), `SECTOR_ART_COUNT` math, deterministic
      `resolveSectorArtForIndustry(industry, seed)` returning `{ sector, index, src }`.
- [ ] `scripts/generate-sector-art.mjs`: procedural SVG generator; writes
      `client/public/assets/sector-art/<sector>/<n>.svg` (minified) + `manifest.json`.
- [ ] Generate the library (target ≈10,000 files); commit the manifest + a representative subset if full set is too
      large for one commit (document the choice).
- [ ] `server/sector-art.contract.test.ts`: assert determinism, even distribution, sector coverage, format validity.
- [ ] `pnpm check && pnpm test` green → commit → push.

### [ ] Stage 3 — Apply sector art to catalogue cards
- [ ] Add a small `<SectorArt>`/`sectorArtSrc()` helper used by the catalogue cards.
- [ ] Wire into customer desks (tender, cooperate dept, agro, green energy, carbon, IP, lending, litigation, treasury,
      music) and the admin company catalogue.
- [ ] Regression tests for the mapping + `pnpm check && pnpm test && pnpm build` green → commit → push.

### [ ] Stage 4 — Final verification & release
- [ ] `pnpm check`, `pnpm test`, `pnpm build` all green.
- [ ] Append a dated entry to `progress.md`; commit; push `main`.

## How to continue on a fresh prompt

1. `cd /workspace/repo && git pull origin main`.
2. Read this file; find the first `[ ]` under the lowest incomplete stage.
3. Use the stored plan: theme (Stage 1) → image library (Stage 2) → wiring (Stage 3) → verification (Stage 4).
4. After each stage: run `pnpm check && pnpm test`, update the checkbox(es) here + `progress.md`, commit, `git push origin main`.
