/**
 * Prints the concept lexicon as JSON (id, label, match terms) for the offline
 * photo fetcher (`scripts/fetch-sector-photos.py`, MODE=concept). Keeps the
 * vocabulary in one place — `shared/concept-lexicon.ts` — instead of
 * duplicating it in Python.
 *
 * Match terms are the concept label's own tokens (length ≥ 3); the fetcher ranks
 * Commons candidates by how many of them appear in the file title, so a concept
 * pool really depicts that concept.
 *
 *   node --import tsx scripts/dump-concepts.ts > /tmp/concepts.json
 */
import { CONCEPT_LEXICON } from "../shared/concept-lexicon";

const out = CONCEPT_LEXICON.map((concept) => {
  const terms = [...new Set(concept.label.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3))];
  return [concept.id, concept.label, terms];
});

process.stdout.write(JSON.stringify(out));
