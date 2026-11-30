import type { TenderSourceKind } from "./provider";

/**
 * Tender Bid — source registry.
 *
 * The canonical, code-owned catalogue of tender sources. `drizzle/0125_tender_bid.sql`
 * seeds `tender_sources` from this list on migration; at runtime each row is
 * administrator-controlled (enabled/disabled, health). Keep this list and the
 * seed in the migration in lockstep — `tender-stage1.contract.test.ts` asserts
 * they match.
 *
 * The country entries are the primary national source per country: 26 that read
 * a national portal or API directly, plus 26 that are served by the shared
 * per-country EU TED adapter (`ted_country`) — 52 in total. The TED-served rows
 * cover every EU member state, the EEA (Norway, Iceland, Liechtenstein) and the
 * neighbouring accession partners (North Macedonia, Moldova), reading the same
 * official EU feed filtered to that buyer country; each is verified to deliver
 * via a live `buyer-country` query. Paraguay (DNCP) was added in Stage 14 reading
 * its live OCDS search API. The national portals that exposed no usable API/feed
 * and never produced a tender were removed (their rows are deleted by
 * `drizzle/0130_tender_source_cleanup.sql`), so the catalogue only lists sources
 * that can actually deliver tenders.
 *
 * The two supranational entries (EU TED, World Bank) are world-wide feeds. They
 * do not carry a single country, but together with the full ISO country map in
 * `countries.ts` they surface tenders from well over a hundred further countries
 * — the desk's country coverage — and act as a resilient fallback for the
 * national sources above.
 */
export type TenderSourceDefinition = {
  /** Stable registry key, unique across the catalogue. */
  key: string;
  label: string;
  /** ISO 3166-1 alpha-2, or "" for supranational sources. */
  countryCode: string;
  kind: TenderSourceKind;
  /** Provider implementation name (see `TenderProvider.key` of the adapter). */
  adapter: string;
};

/** The country sources — one primary source per covered country (52 total). */
export const TENDER_COUNTRY_SOURCES: readonly TenderSourceDefinition[] = [
  { key: "sam_gov", label: "SAM.gov Get Opportunities (United States)", countryCode: "US", kind: "government", adapter: "sam_gov" },
  { key: "uk_find_a_tender", label: "Find a Tender (United Kingdom)", countryCode: "GB", kind: "government", adapter: "find_a_tender" },
  { key: "canada_buys", label: "CanadaBuys (Canada)", countryCode: "CA", kind: "government", adapter: "canada_buys" },
  { key: "de_oeffentlichevergabe", label: "oeffentlichevergabe.de (Germany)", countryCode: "DE", kind: "government", adapter: "oeffentlichevergabe" },
  { key: "fr_boamp", label: "BOAMP / PLACE (France)", countryCode: "FR", kind: "government", adapter: "boamp" },
  { key: "nl_tenderned", label: "TenderNed (Netherlands)", countryCode: "NL", kind: "government", adapter: "tenderned" },
  { key: "es_placsp", label: "Plataforma de Contratacion del Sector Publico (Spain)", countryCode: "ES", kind: "government", adapter: "placsp" },
  { key: "pl_ezamowienia", label: "e-Zamowienia (Poland)", countryCode: "PL", kind: "government", adapter: "ezamowienia" },
  { key: "dk_udbud", label: "udbud.dk (Denmark)", countryCode: "DK", kind: "government", adapter: "udbud" },
  { key: "ch_simap", label: "simap.ch (Switzerland)", countryCode: "CH", kind: "government", adapter: "simap" },
  { key: "au_austender", label: "AusTender (Australia)", countryCode: "AU", kind: "government", adapter: "austender" },
  { key: "ke_ppip", label: "PPIP / e-GP (Kenya)", countryCode: "KE", kind: "government", adapter: "ppip" },
  { key: "za_etenders", label: "eTenders National Treasury (South Africa)", countryCode: "ZA", kind: "government", adapter: "za_etenders" },
  { key: "gh_ghaneps", label: "GHANEPS (Ghana)", countryCode: "GH", kind: "government", adapter: "ghaneps" },
  { key: "ua_prozorro", label: "Prozorro (Ukraine)", countryCode: "UA", kind: "government", adapter: "prozorro" },
  { key: "br_pncp", label: "PNCP Portal Nacional de Contratacoes Publicas (Brazil)", countryCode: "BR", kind: "government", adapter: "pncp" },
  { key: "cl_mercado_publico", label: "Mercado Publico (Chile)", countryCode: "CL", kind: "government", adapter: "mercado_publico" },
  { key: "co_secop_ii", label: "SECOP II (Colombia)", countryCode: "CO", kind: "government", adapter: "secop_ii" },
  { key: "kr_koneps", label: "KONEPS / nara-jangteo (South Korea)", countryCode: "KR", kind: "government", adapter: "koneps" },
  { key: "kz_goszakup", label: "Goszakup (Kazakhstan)", countryCode: "KZ", kind: "government", adapter: "goszakup" },
  { key: "jp_kkj", label: "Kokusai Chotatsu Joho (KKJ, Japan)", countryCode: "JP", kind: "government", adapter: "kkj" },
  { key: "ph_philgeps", label: "PhilGEPS (Philippines)", countryCode: "PH", kind: "government", adapter: "philgeps" },
  { key: "vn_muasamcong", label: "MuaSamCong (Vietnam)", countryCode: "VN", kind: "government", adapter: "muasamcong" },
  { key: "bd_eprocure", label: "e-Procurement (Bangladesh)", countryCode: "BD", kind: "government", adapter: "eprocure_bd" },
  { key: "pk_epms", label: "EPMS / PPRA (Pakistan)", countryCode: "PK", kind: "government", adapter: "pakistan_epms" },
  { key: "at_ted", label: "EU TED (Austria)", countryCode: "AT", kind: "government", adapter: "ted_country" },
  { key: "se_ted", label: "EU TED (Sweden)", countryCode: "SE", kind: "government", adapter: "ted_country" },
  { key: "pt_ted", label: "EU TED (Portugal)", countryCode: "PT", kind: "government", adapter: "ted_country" },
  { key: "gr_ted", label: "EU TED (Greece)", countryCode: "GR", kind: "government", adapter: "ted_country" },
  { key: "cz_ted", label: "EU TED (Czechia)", countryCode: "CZ", kind: "government", adapter: "ted_country" },
  { key: "sk_ted", label: "EU TED (Slovakia)", countryCode: "SK", kind: "government", adapter: "ted_country" },
  { key: "hu_ted", label: "EU TED (Hungary)", countryCode: "HU", kind: "government", adapter: "ted_country" },
  { key: "ro_ted", label: "EU TED (Romania)", countryCode: "RO", kind: "government", adapter: "ted_country" },
  { key: "bg_ted", label: "EU TED (Bulgaria)", countryCode: "BG", kind: "government", adapter: "ted_country" },
  { key: "hr_ted", label: "EU TED (Croatia)", countryCode: "HR", kind: "government", adapter: "ted_country" },
  // Stage 11 — the remaining EU member states, the EEA and the neighbouring
  // accession partners, completing EU/EEA coverage. Each is served by the shared
  // per-country EU TED adapter and verified to return notices for its buyer country.
  { key: "be_ted", label: "EU TED (Belgium)", countryCode: "BE", kind: "government", adapter: "ted_country" },
  { key: "it_ted", label: "EU TED (Italy)", countryCode: "IT", kind: "government", adapter: "ted_country" },
  { key: "fi_ted", label: "EU TED (Finland)", countryCode: "FI", kind: "government", adapter: "ted_country" },
  { key: "ie_ted", label: "EU TED (Ireland)", countryCode: "IE", kind: "government", adapter: "ted_country" },
  { key: "ee_ted", label: "EU TED (Estonia)", countryCode: "EE", kind: "government", adapter: "ted_country" },
  { key: "lv_ted", label: "EU TED (Latvia)", countryCode: "LV", kind: "government", adapter: "ted_country" },
  { key: "lt_ted", label: "EU TED (Lithuania)", countryCode: "LT", kind: "government", adapter: "ted_country" },
  { key: "lu_ted", label: "EU TED (Luxembourg)", countryCode: "LU", kind: "government", adapter: "ted_country" },
  { key: "mt_ted", label: "EU TED (Malta)", countryCode: "MT", kind: "government", adapter: "ted_country" },
  { key: "si_ted", label: "EU TED (Slovenia)", countryCode: "SI", kind: "government", adapter: "ted_country" },
  { key: "cy_ted", label: "EU TED (Cyprus)", countryCode: "CY", kind: "government", adapter: "ted_country" },
  { key: "no_ted", label: "EU TED (Norway)", countryCode: "NO", kind: "government", adapter: "ted_country" },
  { key: "is_ted", label: "EU TED (Iceland)", countryCode: "IS", kind: "government", adapter: "ted_country" },
  { key: "li_ted", label: "EU TED (Liechtenstein)", countryCode: "LI", kind: "government", adapter: "ted_country" },
  { key: "mk_ted", label: "EU TED (North Macedonia)", countryCode: "MK", kind: "government", adapter: "ted_country" },
  { key: "md_ted", label: "EU TED (Moldova)", countryCode: "MD", kind: "government", adapter: "ted_country" },
  // Stage 14 — Paraguay, reading the DNCP OCDS search API directly. Verified
  // live: the endpoint answers HTTP 200 and returns a paged OCDS record set.
  { key: "py_dncp", label: "Contrataciones Abiertas DNCP (Paraguay)", countryCode: "PY", kind: "government", adapter: "paraguay_dncp" },
];

/** Additional supranational/private feeds used as resilient fallbacks. */
export const TENDER_SUPRANATIONAL_SOURCES: readonly TenderSourceDefinition[] = [
  { key: "eu_ted", label: "EU TED (Europe)", countryCode: "", kind: "private", adapter: "ted" },
  { key: "world_bank", label: "World Bank procurement (supranational)", countryCode: "", kind: "private", adapter: "world_bank" },
  { key: "undp", label: "UNDP Procurement Notices (supranational)", countryCode: "", kind: "private", adapter: "undp" },
];

/** The complete source catalogue seeded into `tender_sources`. */
export const TENDER_SOURCES: readonly TenderSourceDefinition[] = [
  ...TENDER_COUNTRY_SOURCES,
  ...TENDER_SUPRANATIONAL_SOURCES,
];

/** Look up a source definition by its registry key. */
export function getTenderSource(key: string): TenderSourceDefinition | undefined {
  return TENDER_SOURCES.find((source) => source.key === key);
}

/** The covered ISO 3166-1 alpha-2 country codes, in registry order. */
export function listTenderCountryCodes(): string[] {
  return TENDER_COUNTRY_SOURCES.map((source) => source.countryCode);
}
