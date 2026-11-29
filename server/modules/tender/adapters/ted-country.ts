import type { TenderProvider } from "../provider";
import { getTenderSource } from "../source-registry";
import { toIsoAlpha3 } from "../countries";
import { TED_DEFAULT_QUERY, fetchTedPage } from "./ted";

/**
 * EU — per-country TED (Tenders Electronic Daily) v3 search.
 *
 * The single global `ted` adapter reads the whole EU/EEA result set. This
 * sibling adapter reads the same public API but narrows it to one buyer country,
 * so a national source can be served by TED when the country's own portal has no
 * usable API (bot-protected, JavaScript-rendered, or key-gated). The buyer
 * country is taken from the caller's own `tender_sources` row — resolved through
 * the registry by `params.sourceKey` and mapped to its ISO 3166-1 alpha-3 code,
 * which is the form TED's `buyer-country` query field requires.
 *
 * Because a notice is addressed by its TED publication number the same way
 * regardless of which national source surfaced it, normalisation is shared with
 * the global adapter (see `normaliseTedNotice`).
 */

/** Build TED's expert query for one buyer country, e.g. `… AND buyer-country = AUT`. */
export function tedCountryQuery(alpha3: string): string {
  return `${TED_DEFAULT_QUERY} AND buyer-country = ${alpha3}`;
}

export const tedCountryProvider: TenderProvider = {
  key: "ted_country",
  countryCode: "",
  kind: "government",
  fetch: (params) => {
    const source = params.sourceKey ? getTenderSource(params.sourceKey) : undefined;
    const alpha3 = source ? toIsoAlpha3(source.countryCode) : "";
    if (!alpha3) {
      throw new Error(`EU TED has no buyer-country mapping for source "${params.sourceKey ?? ""}".`);
    }
    return fetchTedPage(params, tedCountryQuery(alpha3));
  },
};
