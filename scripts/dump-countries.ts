/**
 * Prints the ISO 3166-1 country list from `shared/country-options.ts` as JSON
 * so the offline photo fetcher (`scripts/fetch-sector-photos.py`) can build the
 * country photo layer without duplicating the reference data.
 *
 *   node --import tsx scripts/dump-countries.ts
 */
import { COUNTRY_OPTIONS } from "../shared/country-options";

console.log(JSON.stringify(COUNTRY_OPTIONS.map((option) => [option.code, option.name])));
