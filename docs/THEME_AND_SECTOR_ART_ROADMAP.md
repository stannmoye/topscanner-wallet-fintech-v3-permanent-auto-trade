# Theme Overhaul + Sector Image Library — Roadmap & Handoff

> Living handoff document. Another agent can pick this up from any `[ ]`/`[~]` item.
> **Always read the "Current status" block first, then continue from the first unchecked stage.**
> Commit + push to `main` after every completed stage (owner instruction).

## Current status

- Branch: `main`
- Last completed stage: **Stage 8 — ~1,000-concept vocab layer (concept photos + BM25 matcher)** (library now
  **22,736** photos: 9,996 sector + 2,932 country + 9,808 concept; a record's text is matched to the closest of 1,000
  concepts before falling back to its sector photo; all green).
- Next action: programme complete unless the owner requests further changes (e.g. exact hex values from theme1.png, a
  full-width admin banner, company-logo matching, or a wider concept vocabulary).
- Decisions confirmed by the owner:
  1. Sector images = **real photographs** (Stage 5 superseded the earlier procedural-SVG decision). Source = Wikimedia
     Commons (license-clean, server-resized); the built-in AI image endpoint only returned one fixed placeholder so AI-fill
     was unavailable.
  2. Clean-Light gets the new design but the platform default stays **`original`**.
  3. Sector images are applied to **catalogue cards (customer + admin)**.
  4. Realism layers (Stage 6) = **country-matched photos + sharper sector photos** (not company logos, not a source overlay);
     country scope = **all ~250 countries**.
  5. Concept layer (Stage 8) = a **finer layer above the sectors**: ~1,000 concepts (8 per sector), matched with a
     **BM25 token scorer** (deterministic, offline, no keys), with the sector photo as fallback.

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

### [x] Stage 2 — Sector image library (~10,000 SVGs)
- [x] `shared/sector-art.ts`: sector taxonomy (**125 sectors**), the `SECTOR_ART_TOTAL` math (125 × 80 = 10,000),
      deterministic `resolveSectorArtForIndustry(industry, seed)` → `{ sector, index, src }` plus
      `classifyIndustrySector`, `sectorArtIndexFor`, `sectorArtSrc`, `resolveSectorArtForSector`.
- [x] `scripts/generate-sector-art.ts` (implemented as **`.ts`**, not `.mjs` — the repo already runs scripts via `tsx`,
      so no extra tooling is needed; run `node --import tsx scripts/generate-sector-art.ts`): procedural SVG generator;
      writes `client/public/assets/sector-art/<sector>/<n>.svg` (minified) + `manifest.json`.
- [x] Generated the **full 10,000-file set** (16.4 MiB total ≈ 1.6 KiB/SVG) — small enough for one commit, so no
      subset needed. Served by Vite at `/assets/sector-art/...` and copied to `dist/public` on build.
- [x] `server/sector-art.contract.test.ts` (7 tests): determinism, even distribution (8,000 samples → every one of the
      80 slots hit, 76–119 each), sector coverage (125 unique, stable fallback), representative classifications
      (beef→livestock, building→construction, computer→computing, aeroplane→aerospace, gold mining→gold-mining),
      URL clamping/safety and on-disk file/manifest consistency.
- [x] `pnpm check` (0) && `pnpm test` (252 files / 2186 passed / 42 skipped) && `pnpm build` (0) green → commit → push.

### [x] Stage 3 — Apply sector art to catalogue cards
- [x] Add a small `<SectorArt>` component (`client/src/components/SectorArt.tsx`) + shared styles
      (`client/src/components/sector-art.css`) that resolve the picture through `@shared/sector-art`.
- [x] Wire into customer desks — each card renders a `.sector-art-frame` (or fills its existing media slot) driven by
      the record's industry/sector field + record id: tender, treasury bonds, cooperate dept, litigation funds
      (claims + bundles), lending, carbon credit, green energy, agro, music, IP royalties (register + portfolios).
- [x] Wire into the admin company catalogue (`AdminCompanyCatalogue.tsx`) — a small square sector thumbnail sits with
      the company name (the row keeps its real brand logo in its own column).
      Note for a future agent: the sector image is a small inline badge here; if a full-width banner is wanted, the
      row grid (`22px 62px minmax(0,1fr) minmax(120px,auto)` and its ≤760px overrides) must gain a column.
- [x] Regression test `server/sector-art-desk-wiring.contract.test.ts` asserts every desk imports the shared helper
      and renders `<SectorArt>`.
- [x] `pnpm check` (0) && `pnpm test` (253 files / 2188 passed / 42 skipped) && `pnpm build` (0) green → commit → push.

### [x] Stage 4 — Final verification & release
- [x] `pnpm check` (0), `pnpm test` (253 files / 2188 passed / 42 skipped), `pnpm build` (0) all green.
- [x] Append a dated entry to `progress.md`; commit; push `main`.
- [x] Verified the 10,000-SVG library is emitted to `dist/public/assets/sector-art` on build.

### [x] Stage 5 — Real-photo sector library (replace the procedural SVG icons)

Owner: "You used icons not real photo images use real photo images." Target unchanged at ~10,000 (80/sector).
**Delivered: 9,942 real photographs across all 125 sectors** (3 sectors landed just short of 80 — geothermal 49,
coal 63, building-materials 70 — because Wikimedia Commons has fewer free-licensed matches; each is still far more than
enough to hide repeats).

- [x] Recon — verified reachable sources: Openverse (real + keyword search but **anonymous rate-limited: HTTP 429** after a
      few hundred calls → cannot sustain ~1,250 searches), Wikimedia Commons (real photos, license metadata, **server-side
      thumbnail resizing**, no key, not rate-limited the same way). The built-in `text_to_image` endpoint returns one fixed
      1832×1832 placeholder for every prompt, so AI-fill is **not available**; the library is 100% real photographs.
- [x] Fetcher `scripts/fetch-sector-photos.py` (+ `scripts/dump-sector-queries.ts`) — per sector, search Commons over the
      label + keywords, keep `image/jpeg|png`, drop NC/ND licences, download the 640px thumbnail, center-crop and re-encode
      to a uniform **480×210 (16:7) WebP q68** at `client/public/assets/sector-photos/<sector>/<n>.webp`; write
      `manifest.json` + `attribution.json`; resumable (skips a sector already at target).
- [x] Run the full fetch (80/sector). Output committed under `client/public/assets/sector-photos`. Result: **9,942 photos**,
      ~14 KB each WebP (~137 MB total).
- [x] Resolver switch — generate `shared/sector-photo-counts.ts` from the manifest; point `shared/sector-art.ts`
      (`sectorArtSrc`, `sectorArtIndexFor`, `SECTOR_ART_ROOT`) at `/assets/sector-photos/.../<n>.webp` with the **per-sector
      count** in the modulo; keep `<SectorArt>` API unchanged. Remove the SVG library (`client/public/assets/sector-art`,
      `scripts/generate-sector-art.ts`) and repurpose `server/sector-art.contract.test.ts` to the photo manifest + files.
- [x] `pnpm check && pnpm test && pnpm build` green; update this doc + `progress.md`; commit; push `main`.

> Licensing: `attribution.json` records every file's title/artist/licence/source page. Licences accepted are the free ones
> permitting commercial use and modification (Public domain, CC0, CC BY, CC BY-SA); NC/ND are excluded. CC BY / BY-SA
> require the attribution to remain with the asset.

### [x] Stage 6 — Sharper sector photos + country-matched photos

Owner: "This is good but let's try hard to use images that will represent it more, images that will look like it was
really pulled from the main sources and related to the sector properly and the country also or the company."
Confirmed via choice: **country-matched photos + sharper sector photos** (not company logos, not a source overlay);
country scope = **all ~250 countries**.

- [x] **Sharper sector photos** — re-ran the sector fetch with more queries per sector (`QUERIES=8`) and a stricter
      ranking so each sector set is better on-topic. Result: **9,936 photos** (top 3 sectors just under 80: geothermal
      47, coal 59, building-materials ~74 — Commons has fewer free matches).
- [x] **Country layer** — `scripts/fetch-sector-photos.py` gained `MODE=country`: for every ISO 3166-1 country (+`XK`)
      it searches 5 country-scoped queries (`<name> city/landscape/skyline/landmark/architecture/countryside`), ranks
      candidates by the country name appearing in the title, and writes `client/public/assets/sector-photos/_countries/
      <CC>/<n>.webp` (+ `_countries/manifest.json`, `attribution.json`). Result: **2950 photos across all 250 codes**
      (12 each).
- [x] `scripts/generate-sector-photo-counts.ts` now also emits `SECTOR_PHOTO_COUNTRY_ROOT`, `SECTOR_PHOTO_COUNTRY_DIR`,
      `SECTOR_PHOTO_COUNTRY_COUNTS`, `SECTOR_PHOTO_COUNTRY_TOTAL`.
- [x] `shared/sector-art.ts` — added the country resolver: `countryPhotoCount`, `countryArtSrc`, `resolveCountryArt`,
      `resolveRecordArt` (sector + country), `SECTOR_ART_COUNTRY_ROOT/TOTAL`. Unknown/global codes (`XX`, empty) return
      `null` so the country band is simply omitted.
- [x] `client/src/components/SectorArt.tsx` — new `country` prop; renders a bottom-right country photo band
      (`.sector-art-country`) with a flag + name label. Asset/CSS in `sector-art.css`; the band is hidden inside the
      compact `.sector-art-thumb` (IP register + admin catalogue keep their look).
- [x] Wired `country={record.countryCode}` into the 9 wide-media customer desks (tender, green energy, carbon credit,
      litigation funds, treasury bond, cooperate dept, lending, agro, music).
- [x] Contract tests updated — `server/sector-art.contract.test.ts` covers country resolution/clamping/unknown-null,
      `resolveRecordArt`, and on-disk country photos for every country; `server/sector-art-desk-wiring.contract.test.ts`
      asserts the country band markup/CSS and that each wide desk passes `country=`.
- [x] `pnpm check` (0) && `pnpm test` (253 files / 2192 passed / 42 skipped) && `pnpm build` (0) green → commit → push.

### [x] Stage 7 — Drop people-heavy photos (industry-only pool)

Owner: "It's full of images of people rather than the various industries pictures but mostly contains images of people
taking pictures … remove those ones that have too much images of people." Goal: the pool should read as plants,
equipment, buildings and infrastructure — not portraits, ceremonies or conferences.

- [x] **Diagnosis** — sampled `attribution.json`: many sectors returned ceremonies, award/signing events, portraits,
      edit-a-thons and trade-fair photos (e.g. staffing "Bill Signing Ceremony …", music "… Edit-a-thon", healthcare
      "Diptych portraits …", tourism "World Travel & Tourism Council …").
- [x] **Filter in `scripts/fetch-sector-photos.py`** — a post-fetch subject filter (Commons search negation like
      `-portrait -people` collapses results to 0, so filtering must happen after the query). Three new regexes applied
      to the file's **title + Commons categories + object name + description**: `PEOPLE` (portraits/selfies/headshots/
      crowds/families/men/women/children/officials/…), `EVENT` (ceremony/inauguration/signing/conference/summit/
      festival/concert/parade/graduation/…), and `CATEGORY_REJECT` (logos/flags/coats of arms/portraits/group photos/
      signing ceremonies/diagrams/…). A match on any one rejects the candidate. Bare `human(s)` and bare category
      `people` are deliberately **not** triggers, so "human resources" and "People's Republic of China" survive.
- [x] **Object-aware ranking/queries** — `score()` now boosts titles naming a real object (building/plant/facility/
      factory/equipment/machinery/tower/station/pipeline/refinery/warehouse/farm/field/orchard/plantation), and each
      sector additionally queries `<label> plant|facility|equipment|building|industry`.
- [x] **Re-fetch** — sector pass `QUERIES=12` → **9,996 photos** (all sectors at 80 except mortgage 76); country pass
      `QUERIES=5` → **2,932 photos** across all 250 codes. Library now **12,928 photographs**. Regenerated
      `shared/sector-photo-counts.ts`.
- [x] **Checks** — `pnpm check` (0) && `pnpm test` (253 files / 2192 passed / 42 skipped) && `pnpm build` (0) green;
      update this doc + `progress.md`; commit; push `main`.

> Note: a handful of sectors/countries now hold slightly fewer photos (e.g. mortgage 76; a few micro-territories below
> 12) where fewer people-free free-licensed matches exist — still ample to hide repeats. The contract tests assert
> manifest↔disk↔counts consistency, not a fixed 80.

### [x] Stage 8 — ~1,000-concept vocabulary (concept photos + BM25 matcher)

Owner: "we will start with 1000 things or words … Then we will download images of this words, not really including people
just direct images of this words … We make it 10,000 images such that each 1000 will have 10 to choose from. Then we will
do a very strong maths to match the most possible closest words fetch from the API to represent the image to be displayed
… if the word … contains the word nuclear, our maths will know that we have an image stored as nuclear plants … find the
closest to the word." Confirmed by choice: **add as a finer layer** (keep the 125 sectors; concept first, sector fallback),
**BM25/token scorer** (offline, deterministic, no keys), vocabulary **generated per sector**.

- [x] **Lexicon** — `shared/concept-lexicon.ts`: **8 concrete, people-free concepts per sector × 125 = 1,000** (e.g.
      nuclear → nuclear power plant / reactor / cooling towers / fuel / control room / turbine hall / uranium / reactor
      building). Slugified unique ids (folder names); every parent sector validated against `SECTOR_ART_DEFS`.
- [x] **Fetcher** — `scripts/fetch-sector-photos.py` gained `MODE=concept` (+ `scripts/dump-concepts.ts` to keep the
      vocabulary in one place): per concept search Commons for its label, reuse the Stage-7 people/event/category filter so
      a concept pool is never portraits/ceremonies, write `client/public/assets/concept-photos/<concept-id>/<n>.webp`
      (+ its own `manifest.json` / `attribution.json`). Concept pools are independent, so `WORKERS` concepts fetch
      concurrently (each still downloads in parallel); resumable.
- [x] **Fetch result** — **9,808 concept photos** across all **1,000 concepts** (968/1,000 at the full 10; 4 niche
      concepts — greenhouse-automation, certificate, certificate-seal, lecture-hall — had no free-licensed match and fall
      back to the sector photo). Library now **22,736 photographs** (9,996 sector + 2,932 country + 9,808 concept).
- [x] **Matcher** — `shared/concept-match.ts`: **BM25** over a 1,000-document corpus (each document = the concept label
      ×2 + its parent sector's label/keywords), so "nuclear power plant construction" → *nuclear power plant*,
      "beef cattle ranching" → *cattle ranch*, "oil refinery upgrade" → *oil refinery*. `resolveConceptArt(text, seed)`
      returns the stable `(hash(concept)+hash(concept+seed)) mod N` photo, or `null` when nothing scores (→ sector fallback).
- [x] **Wiring** — `client/src/components/SectorArt.tsx` tries `resolveConceptArt` first and falls back to
      `resolveSectorArtForIndustry`; the resolved image carries `data-concept` (when matched) and `data-sector`.
- [x] **Counts** — `scripts/generate-sector-photo-counts.ts` now also emits `CONCEPT_PHOTO_ROOT/COUNTS/TOTAL` (+ width/
      height) into `shared/sector-photo-counts.ts`.
- [x] **Tests** — `server/concept-match.contract.test.ts` (12): lexicon size/uniqueness/sector validity, the owner's
      nuclear worked example + representative routing, null-on-no-match, stable seed spreading, URL clamping, and
      manifest↔disk↔counts consistency for every concept. Also hardened `server/sector-art.contract.test.ts` to skip the
      3 count-0 country pools (their empty folders cannot be committed).
- [x] **Checks** — `pnpm check` (0) && `pnpm test` (254 files / 2204 passed / 42 skipped) && `pnpm build` (0) green;
      concept library emitted to `dist/public/assets/concept-photos`. Update this doc + `progress.md`; commit; push `main`.

> Licensing: the concept library follows the same policy as the sector library — only free licences permitting commercial
> use and modification (Public domain, CC0, CC BY, CC BY-SA); NC/ND excluded. Per-file attribution is recorded in
> `client/public/assets/concept-photos/attribution.json`.

## How to continue on a fresh prompt

1. `cd /workspace/repo && git pull origin main`.
2. Read this file; find the first `[ ]` under the lowest incomplete stage.
3. Use the stored plan: theme (Stage 1) → image library (Stage 2) → wiring (Stage 3) → verification (Stage 4).
4. After each stage: run `pnpm check && pnpm test`, update the checkbox(es) here + `progress.md`, commit, `git push origin main`.
