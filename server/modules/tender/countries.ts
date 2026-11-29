/**
 * Tender Bid — best-effort country-name → ISO 3166-1 alpha-2 mapping.
 *
 * Supranational feeds (World Bank and similar) name a tender's country instead of
 * giving a code. This maps the covered countries plus common names so a
 * supranational tender can carry a country; an unknown name becomes an empty
 * string (kept, never guessed to a wrong country).
 */
const COUNTRY_NAME_TO_ISO2: Record<string, string> = {
  "united states": "US",
  "united states of america": "US",
  usa: "US",
  "united kingdom": "GB",
  "great britain": "GB",
  england: "GB",
  scotland: "GB",
  wales: "GB",
  "northern ireland": "GB",
  canada: "CA",
  germany: "DE",
  france: "FR",
  netherlands: "NL",
  "the netherlands": "NL",
  belgium: "BE",
  spain: "ES",
  italy: "IT",
  poland: "PL",
  denmark: "DK",
  finland: "FI",
  ireland: "IE",
  norway: "NO",
  switzerland: "CH",
  australia: "AU",
  india: "IN",
  nigeria: "NG",
  kenya: "KE",
  "south africa": "ZA",
  ghana: "GH",
  "united arab emirates": "AE",
  "saudi arabia": "SA",
  turkey: "TR",
  "türkiye": "TR",
  brazil: "BR",
  mexico: "MX",
  china: "CN",
  japan: "JP",
  indonesia: "ID",
  philippines: "PH",
  vietnam: "VN",
  bangladesh: "BD",
  pakistan: "PK",
  egypt: "EG",
  morocco: "MA",
  tunisia: "TN",
  uganda: "UG",
  tanzania: "TZ",
  ethiopia: "ET",
  "sri lanka": "LK",
  nepal: "NP",
  ukraine: "UA",
  colombia: "CO",
  chile: "CL",
  peru: "PE",
  kazakhstan: "KZ",
  "south korea": "KR",
  korea: "KR",
  "republic of korea": "KR",
  moldova: "MD",
  georgia: "GE",
  serbia: "RS",
};

/** Resolve a country name to its ISO alpha-2 code, or "" when unknown. */
export function toIsoCountryCode(countryName: unknown): string {
  if (typeof countryName !== "string") return "";
  const key = countryName.trim().toLowerCase().replace(/[.,]/g, "");
  if (!key) return "";
  if (COUNTRY_NAME_TO_ISO2[key]) return COUNTRY_NAME_TO_ISO2[key];
  // Try the first segment of names like "India; Sri Lanka".
  const firstSegment = key.split(/[;/(]/)[0]?.trim() ?? "";
  return COUNTRY_NAME_TO_ISO2[firstSegment] ?? "";
}

/**
 * ISO 3166-1 alpha-3 → alpha-2.
 *
 * EU TED identifies a buyer's country by its three-letter code (e.g. the notice
 * field `buyer-country` is returned as `["AUT"]`), so the covered countries plus
 * the wider EU/EEA and common partners are listed here. An unmapped code resolves
 * to "" (kept, never guessed to a wrong country).
 */
const ISO_ALPHA3_TO_ALPHA2: Record<string, string> = {
  AUT: "AT", BEL: "BE", BGR: "BG", HRV: "HR", CYP: "CY", CZE: "CZ", DNK: "DK",
  EST: "EE", FIN: "FI", FRA: "FR", DEU: "DE", GRC: "GR", HUN: "HU", IRL: "IE",
  ITA: "IT", LVA: "LV", LTU: "LT", LUX: "LU", MLT: "MT", NLD: "NL", POL: "PL",
  PRT: "PT", ROU: "RO", SVK: "SK", SVN: "SI", ESP: "ES", SWE: "SE",
  NOR: "NO", ISL: "IS", LIE: "LI", CHE: "CH", GBR: "GB", TUR: "TR", UKR: "UA",
  SRB: "RS", MDA: "MD", GEO: "GE", ALB: "AL", MKD: "MK", MNE: "ME", BIH: "BA",
  USA: "US", CAN: "CA", AUS: "AU", JPN: "JP", KOR: "KR", CHN: "CN", IND: "IN",
  BRA: "BR", MEX: "MX", ZAF: "ZA", KEN: "KE", NGA: "NG", EGY: "EG", MAR: "MA",
  TUN: "TN", UGA: "UG", TZA: "TZ", ETH: "ET", LKA: "LK", NPL: "NP", PAK: "PK",
  BGD: "BD", PHL: "PH", VNM: "VN", IDN: "ID", COL: "CO", CHL: "CL", PER: "PE",
  KAZ: "KZ", SAU: "SA", ARE: "AE", GHA: "GH"
};

/** The inverse (alpha-2 → alpha-3) of {@link ISO_ALPHA3_TO_ALPHA2}. */
const ISO_ALPHA2_TO_ALPHA3: Record<string, string> = Object.fromEntries(
  Object.entries(ISO_ALPHA3_TO_ALPHA2).map(([alpha3, alpha2]) => [alpha2, alpha3]),
);

/**
 * Resolve a buyer country that may be an ISO alpha-2 code, an ISO alpha-3 code,
 * or a country name, to its alpha-2 code — or "" when unknown. This is the
 * tolerant resolver a feed should use when it is not certain which form it
 * receives.
 */
export function toIsoAlpha2(value: unknown): string {
  if (typeof value !== "string") return "";
  const raw = value.trim();
  if (!raw) return "";
  if (/^[A-Za-z]{2}$/.test(raw)) return raw.toUpperCase();
  if (/^[A-Za-z]{3}$/.test(raw)) return ISO_ALPHA3_TO_ALPHA2[raw.toUpperCase()] ?? "";
  return toIsoCountryCode(raw);
}

/** Resolve an ISO alpha-2 code to its ISO alpha-3 code, or "" when unknown. */
export function toIsoAlpha3(value: unknown): string {
  if (typeof value !== "string") return "";
  return ISO_ALPHA2_TO_ALPHA3[value.trim().toUpperCase()] ?? "";
}
