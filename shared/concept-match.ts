/**
 * Concept matcher — the "strong maths" that turns a free-text catalogue record
 * (company name, industry, description, tender title …) into the closest
 * concept from the ~1,000-word lexicon in `./concept-lexicon`, then into a
 * stable photo.
 *
 * It sits *above* the sector library in `./sector-art`: a record first tries to
 * match a concrete concept ("oil refinery", "nuclear power plant") and only
 * falls back to its sector photo when nothing scores. So a record whose text
 * says "nuclear" gets a picture of a nuclear plant rather than a generic energy
 * photo, while a record with unrecognisable text still gets a sensible picture
 * instead of a broken image.
 *
 * The maths is **BM25** (the Okapi/`Lucene`-style ranking function) over a small
 * corpus of 1,000 documents — one per concept. Each document is the concept's
 * own label (weighted up, because the label is what a picture most directly
 * depicts) plus its parent sector's label and keywords (so "beef", a livestock
 * keyword, still lands on "cattle ranch"). BM25 rewards rare, on-subject terms
 * and damps very common ones, which is exactly the "closest word" behaviour the
 * catalogue needs.
 *
 * Deterministic and offline: no network, no API keys, unit-testable. The module
 * is deliberately environment-neutral (no Node-only imports) so the server, the
 * admin console and the customer browser all resolve the same concept for the
 * same text.
 */

import { CONCEPT_LEXICON, type ConceptDef } from "./concept-lexicon";
import { CONCEPT_PHOTO_COUNTS, CONCEPT_PHOTO_ROOT, CONCEPT_PHOTO_TOTAL } from "./sector-photo-counts";
import { SECTOR_ART_DEFS, hashString } from "./sector-art";

/* ------------------------------ BM25 tuning ------------------------------- */

/** BM25 term-frequency saturation. */
const K1 = 1.5;
/** BM25 document-length normalisation. */
const B = 0.75;
/** How many times the concept's own label is repeated into its document. */
const LABEL_WEIGHT = 2;

/**
 * Noise words stripped before scoring — English function words plus the
 * company-form suffixes that litter catalogue names ("Acme Holdings Ltd").
 */
const STOPWORDS = new Set([
  "a", "an", "and", "or", "the", "of", "for", "to", "in", "on", "at", "by",
  "with", "from", "as", "is", "are", "be", "this", "that", "its", "it", "we",
  "our", "your", "they", "their", "ltd", "limited", "inc", "plc", "llc", "corp",
  "corporation", "holdings", "holding", "pte", "gmbh", "sa", "ag", "nv", "bv",
]);

/** Lower-case alphanumeric tokens, minus stopwords and single characters. */
function tokenize(value: string): string[] {
  const raw = String(value || "")
    .toLowerCase()
    .match(/[a-z0-9]+/g);
  if (!raw) return [];
  const out: string[] = [];
  for (const token of raw) {
    if (token.length < 2 || STOPWORDS.has(token)) continue;
    out.push(token);
  }
  return out;
}

/** Sector id → its label + keywords, for building each concept's document. */
const SECTOR_CONTEXT: Record<string, string[]> = Object.fromEntries(
  SECTOR_ART_DEFS.map((def) => [def.id, [def.label, ...def.keywords]]),
);

type ConceptDoc = {
  def: ConceptDef;
  /** Term → frequency within this concept's document. */
  freq: Map<string, number>;
  /** Document length (sum of term frequencies). */
  length: number;
};

/**
 * The BM25 corpus: one document per concept. A concept's label is repeated
 * `LABEL_WEIGHT` times so it dominates its parent sector's keywords.
 */
const CONCEPT_DOCS: readonly ConceptDoc[] = CONCEPT_LEXICON.map((def) => {
  const tokens = [...tokenize(def.label), ...tokenize(def.label)];
  for (const field of SECTOR_CONTEXT[def.sector] ?? []) tokens.push(...tokenize(field));
  const freq = new Map<string, number>();
  for (const token of tokens) freq.set(token, (freq.get(token) ?? 0) + 1);
  return { def, freq, length: tokens.length };
});

/** Average document length across the corpus (BM25's `avgdl`). */
const AVG_DOC_LENGTH =
  CONCEPT_DOCS.reduce((sum, doc) => sum + doc.length, 0) / Math.max(1, CONCEPT_DOCS.length);

/** Document frequency per term (how many concepts contain it). */
const DOC_FREQ = (() => {
  const df = new Map<string, number>();
  for (const doc of CONCEPT_DOCS) {
    for (const term of doc.freq.keys()) df.set(term, (df.get(term) ?? 0) + 1);
  }
  return df;
})();

/** BM25 inverse document frequency (always positive). */
function idf(term: string): number {
  const n = CONCEPT_DOCS.length;
  const df = DOC_FREQ.get(term) ?? 0;
  return Math.log(1 + (n - df + 0.5) / (df + 0.5));
}

export type ConceptMatch = {
  /** The winning concept. */
  concept: ConceptDef;
  /** Its BM25 score (always > 0 for a returned match). */
  score: number;
};

/**
 * Return the closest concept to `text`, or null when no lexicon term appears in
 * it (the caller then falls back to the sector library). Ties break by lexicon
 * order, which is deterministic, so the same text always wins the same concept.
 */
export function matchConcept(text: string | null | undefined): ConceptMatch | null {
  const query = tokenize(String(text || ""));
  if (!query.length) return null;

  let best: ConceptMatch | null = null;
  for (const doc of CONCEPT_DOCS) {
    let score = 0;
    for (const term of query) {
      const tf = doc.freq.get(term);
      if (!tf) continue;
      const denom = tf + K1 * (1 - B + (B * doc.length) / AVG_DOC_LENGTH);
      score += idf(term) * ((tf * (K1 + 1)) / denom);
    }
    if (score > 0 && (!best || score > best.score)) best = { concept: doc.def, score };
  }
  return best;
}

/* ------------------------------ Resolution -------------------------------- */

/** Public URL prefix under which the concept photos are served. */
export const CONCEPT_ART_ROOT = CONCEPT_PHOTO_ROOT;

/** Total number of concept photos actually shipped across the lexicon. */
export const CONCEPT_ART_TOTAL = CONCEPT_PHOTO_TOTAL;

/** How many photos a concept ships (0 when the concept has no library folder). */
export function conceptPhotoCount(concept: string | null | undefined): number {
  const count = CONCEPT_PHOTO_COUNTS[String(concept || "")];
  return count && count > 0 ? count : 0;
}

/** Public URL for one photo in the concept library, or null when it has none. */
export function conceptArtSrc(concept: string, index: number): string | null {
  const count = conceptPhotoCount(concept);
  if (!count) return null;
  const safeIndex = ((Math.trunc(index) % count) + count) % count;
  return `${CONCEPT_ART_ROOT}/${concept}/${safeIndex}.webp`;
}

export type ConceptArtResolution = {
  /** Concept id (also the on-disk folder name). */
  concept: string;
  /** Human-facing concept label. */
  label: string;
  /** Parent sector id — used as the card's `data-sector` and as the fallback. */
  sector: string;
  index: number;
  src: string;
};

/**
 * Match `text` to a concept and pick a stable photo from that concept's pool.
 *
 * The index is `(hash(concept) + hash(concept + seed)) mod N`, the same shape as
 * the sector maths, so records rotate through a concept's photos while the same
 * record+seed always resolves to the same picture. Returns null when nothing
 * matches (or the concept has no photos yet), so the caller falls back to
 * `resolveSectorArtForIndustry`.
 */
export function resolveConceptArt(
  text: string | null | undefined,
  seed?: string | number | null,
): ConceptArtResolution | null {
  const match = matchConcept(text);
  if (!match) return null;
  const { id, label, sector } = match.concept;
  const count = conceptPhotoCount(id);
  if (!count) return null;
  const base = hashString(id);
  const spread = hashString(`${id}\u0000${seed ?? ""}`);
  const index = (base + spread) % count;
  return { concept: id, label, sector, index, src: conceptArtSrc(id, index)! };
}

/** Every concept with at least one photo, for tooling and tests. */
export function conceptsWithPhotos(): ConceptDef[] {
  return CONCEPT_LEXICON.filter((concept) => conceptPhotoCount(concept.id) > 0);
}
