/**
 * Generates `shared/sector-photo-counts.ts` from the real-photo library
 * manifest produced by `scripts/fetch-sector-photos.py`.
 *
 * The resolver in `shared/sector-art.ts` must know, at runtime and in every
 * environment (server, admin, browser), how many images each sector actually
 * has so the "which picture" maths can take the modulo per sector. That count
 * map is generated here rather than hand-maintained.
 *
 *   node --import tsx scripts/generate-sector-photo-counts.ts
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

type Manifest = {
  root: string;
  width: number;
  height: number;
  perSectorTarget?: number;
  sectors: Record<string, { label: string; count: number }>;
  sectorsTotal?: number;
  countriesDir?: string;
  countries?: Record<string, { label: string; count: number }>;
  countriesTotal?: number;
};

type ConceptManifest = {
  root: string;
  width: number;
  height: number;
  perConceptTarget?: number;
  concepts?: Record<string, { label: string; count: number }>;
  conceptsTotal?: number;
};

const manifest = JSON.parse(
  readFileSync(
    new URL("../client/public/assets/sector-photos/manifest.json", import.meta.url),
    "utf8",
  ),
) as Manifest;

// The ~1,000-concept vocabulary (see `shared/concept-lexicon.ts`) is fetched by
// `scripts/fetch-sector-photos.py` MODE=concept into the sibling folder. It is
// optional: before the first concept fetch the manifest is absent and the
// generated counts are simply empty (the resolver falls back to the sector art).
const conceptManifestPath = new URL(
  "../client/public/assets/concept-photos/manifest.json",
  import.meta.url,
);
const conceptManifest: ConceptManifest = existsSync(conceptManifestPath)
  ? (JSON.parse(readFileSync(conceptManifestPath, "utf8")) as ConceptManifest)
  : { root: "/assets/concept-photos", width: manifest.width, height: manifest.height };

const ids = Object.keys(manifest.sectors);
const lines = ids.map((id) => `  ${JSON.stringify(id)}: ${manifest.sectors[id].count},`).join("\n");

const countryIds = Object.keys(manifest.countries ?? {});
const countryLines = countryIds
  .map((code) => `  ${JSON.stringify(code)}: ${manifest.countries![code].count},`)
  .join("\n");
const countriesDir = manifest.countriesDir ?? "_countries";
const countryRoot = `${manifest.root}/${countriesDir}`;
const sectorTotal = manifest.sectorsTotal ?? Object.values(manifest.sectors).reduce((sum, s) => sum + s.count, 0);
const countryTotal =
  manifest.countriesTotal ?? Object.values(manifest.countries ?? {}).reduce((sum, c) => sum + c.count, 0);

const conceptIds = Object.keys(conceptManifest.concepts ?? {});
const conceptLines = conceptIds
  .map((id) => `  ${JSON.stringify(id)}: ${conceptManifest.concepts![id].count},`)
  .join("\n");
const conceptTotal =
  conceptManifest.conceptsTotal ??
  Object.values(conceptManifest.concepts ?? {}).reduce((sum, c) => sum + c.count, 0);

const content = `/**
 * GENERATED FILE — do not edit by hand.
 * Regenerate: node --import tsx scripts/generate-sector-photo-counts.ts
 *
 * Per-sector, per-country and per-concept counts of the real-photo library
 * built by \`scripts/fetch-sector-photos.py\` into
 * \`client/public/assets/sector-photos/<sector>/<n>.webp\`,
 * \`client/public/assets/sector-photos/${countriesDir}/<CC>/<n>.webp\` and
 * \`client/public/assets/concept-photos/<concept-id>/<n>.webp\`.
 */

/** Public URL prefix under which the photos are served. */
export const SECTOR_PHOTO_ROOT = ${JSON.stringify(manifest.root)};

/** Native width (px) of every library photo. */
export const SECTOR_PHOTO_WIDTH = ${manifest.width};

/** Native height (px) of every library photo. */
export const SECTOR_PHOTO_HEIGHT = ${manifest.height};

/** How many photos each sector ships. */
export const SECTOR_PHOTO_COUNTS: Record<string, number> = {
${lines}
};

/** Total number of sector photos in the library. */
export const SECTOR_PHOTO_TOTAL = ${sectorTotal};

/** Public URL prefix under which the country photos are served. */
export const SECTOR_PHOTO_COUNTRY_ROOT = ${JSON.stringify(countryRoot)};

/** The folder (under {@link SECTOR_PHOTO_ROOT}) that holds the country photos. */
export const SECTOR_PHOTO_COUNTRY_DIR = ${JSON.stringify(countriesDir)};

/** How many photos each ISO 3166-1 alpha-2 country ships. */
export const SECTOR_PHOTO_COUNTRY_COUNTS: Record<string, number> = {
${countryLines}
};

/** Total number of country photos in the library. */
export const SECTOR_PHOTO_COUNTRY_TOTAL = ${countryTotal};

/* ----------------------------- Concept layer ----------------------------- */

/** Public URL prefix under which the concept photos are served. */
export const CONCEPT_PHOTO_ROOT = ${JSON.stringify(conceptManifest.root)};

/** Native width (px) of every concept photo. */
export const CONCEPT_PHOTO_WIDTH = ${conceptManifest.width};

/** Native height (px) of every concept photo. */
export const CONCEPT_PHOTO_HEIGHT = ${conceptManifest.height};

/** How many photos each concept in the lexicon ships. */
export const CONCEPT_PHOTO_COUNTS: Record<string, number> = {
${conceptLines}
};

/** Total number of concept photos in the library. */
export const CONCEPT_PHOTO_TOTAL = ${conceptTotal};
`;

writeFileSync(new URL("../shared/sector-photo-counts.ts", import.meta.url), content);
console.log(
  `wrote shared/sector-photo-counts.ts — ${ids.length} sectors (${sectorTotal} photos), ` +
    `${countryIds.length} countries (${countryTotal} photos), ` +
    `${conceptIds.length} concepts (${conceptTotal} photos)`,
);
